use crate::{
    database::{self, Library},
    speech,
};
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    Manager, State, WebviewUrl, WebviewWindowBuilder,
};

type Result<T> = std::result::Result<T, &'static str>;
const STORAGE: &str = "library_unavailable";
const INVALID: &str = "invalid_request";
struct Job {
    id: String,
    cancel: Arc<AtomicBool>,
}
struct Studio {
    library: Mutex<Library>,
    resources: PathBuf,
    job: Mutex<Option<Job>>,
    _test_dir: Option<tempfile::TempDir>,
}
impl Studio {
    fn library(&self) -> Result<std::sync::MutexGuard<'_, Library>> {
        self.library.lock().map_err(|_| STORAGE)
    }
}

#[tauri::command]
fn list_takes(state: State<'_, Studio>) -> Result<Vec<Value>> {
    state.library()?.list().map_err(|_| STORAGE)
}

#[tauri::command]
fn get_take_media(id: String, state: State<'_, Studio>) -> Result<Response> {
    if !database::valid_id(&id) {
        return Err(INVALID);
    }
    state
        .library()?
        .media(&id)
        .map(Response::new)
        .map_err(|_| STORAGE)
}

// A single binary IPC body avoids expanding large recordings to JSON number arrays.
// The first four bytes are the little-endian metadata byte length.
fn frame<'a>(
    request: &'a Request<'_>,
    max_header: usize,
    max_data: usize,
) -> Result<(&'a [u8], &'a [u8])> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(INVALID);
    };
    let len = u32::from_le_bytes(bytes.get(..4).ok_or(INVALID)?.try_into().unwrap()) as usize;
    if !(1..=max_header).contains(&len)
        || bytes.len() <= len + 4
        || bytes.len() > len + 4 + max_data
    {
        return Err(INVALID);
    }
    Ok(bytes[4..].split_at(len))
}

#[tauri::command]
fn save_take(request: Request<'_>, state: State<'_, Studio>) -> Result<Value> {
    let (meta, media) = frame(&request, 8 * 1024 * 1024, database::MAX_MEDIA)?;
    let take = serde_json::from_slice(meta).map_err(|_| INVALID)?;
    state.library()?.save(take, media).map_err(|_| STORAGE)
}

#[tauri::command]
fn update_note(
    id: String,
    expected_revision: i64,
    note: String,
    state: State<'_, Studio>,
) -> Result<Value> {
    state
        .library()?
        .edit(&id, expected_revision, &note)
        .map_err(|_| STORAGE)
}

#[tauri::command]
fn delete_take(id: String, state: State<'_, Studio>) -> Result<bool> {
    if !database::valid_id(&id) {
        return Err(INVALID);
    }
    state.library()?.delete(&id).map_err(|_| STORAGE)
}

#[tauri::command]
async fn analyze_audio(request: Request<'_>, state: State<'_, Studio>) -> Result<Value> {
    let (meta, audio) = frame(&request, 128, speech::MAX_WAV)?;
    let id = std::str::from_utf8(meta).map_err(|_| INVALID)?;
    if !database::valid_id(id) {
        return Err(INVALID);
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut job = state.job.lock().map_err(|_| INVALID)?;
        if job.is_some() {
            return Err("busy");
        }
        *job = Some(Job {
            id: id.into(),
            cancel: cancel.clone(),
        });
    }
    let root = state.resources.clone();
    let data = audio.to_vec();
    let result =
        tauri::async_runtime::spawn_blocking(move || speech::analyze(&root, &data, &cancel)).await;
    *state.job.lock().map_err(|_| INVALID)? = None;
    result.map_err(|_| "speech_unavailable")?
}

#[tauri::command]
fn cancel_analyze(request_id: String, state: State<'_, Studio>) -> Result<()> {
    if let Some(job) = state.job.lock().map_err(|_| INVALID)?.as_ref() {
        if job.id == request_id {
            job.cancel.store(true, Ordering::Release);
        }
    }
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            list_takes,
            get_take_media,
            save_take,
            update_note,
            delete_take,
            analyze_audio,
            cancel_analyze
        ])
        .setup(|app| {
            let test_dir = if std::env::args_os().any(|a| a == "--smoke-test") {
                Some(
                    tempfile::Builder::new()
                        .prefix("articulate-native-")
                        .tempdir()?,
                )
            } else {
                None
            };
            let profile = match &test_dir {
                Some(dir) => dir.path().to_owned(),
                None => app.path().app_local_data_dir()?,
            };
            let resources = app.path().resource_dir()?;
            let library = Library::open(&profile.join("library"))
                .map_err(|_| std::io::Error::other(STORAGE))?;
            app.manage(Studio {
                library: Mutex::new(library),
                resources,
                job: Mutex::new(None),
                _test_dir: test_dir,
            });
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Articulate")
                .data_directory(profile.join("WebView2"))
                .inner_size(1280.0, 860.0)
                .min_inner_size(390.0, 600.0)
                .on_navigation(|url| {
                    url.scheme() == "http"
                        && url.host_str() == Some("tauri.localhost")
                        && url.port().is_none()
                })
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Could not initialize Articulate");
    app.run(|app, event| {
        if let tauri::RunEvent::ExitRequested { .. } = event {
            // Give the worker time to terminate and reap its child before TempDir cleanup.
            let state = app.state::<Studio>();
            for _ in 0..200 {
                if let Ok(slot) = state.job.lock() {
                    if let Some(job) = slot.as_ref() {
                        job.cancel.store(true, Ordering::Release);
                    } else {
                        break;
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }
    });
}
