fn main() {
    #[cfg(feature = "shell")]
    {
        let manifest = tauri_build::AppManifest::new().commands(&[
            "list_takes",
            "get_take_media",
            "save_take",
            "update_note",
            "delete_take",
            "analyze_audio",
            "cancel_analyze",
        ]);
        tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
            .expect("Could not build the desktop application");
    }
}
