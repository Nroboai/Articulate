pub mod database;
#[cfg(feature = "shell")]
mod shell;
pub mod speech;

#[cfg(feature = "shell")]
pub use shell::run;
