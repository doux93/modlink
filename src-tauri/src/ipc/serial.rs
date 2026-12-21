use crate::core::serial::{OpenPortInfo, PortInfo, SerialManager};
use tauri::State;

#[tauri::command]
pub fn list_serial_ports() -> Vec<PortInfo> {
    SerialManager::list_ports()
}

#[tauri::command]
pub async fn open_serial(
    app: tauri::AppHandle,
    manager: State<'_, SerialManager>,
    port: String,
    baud: u32,
    record_logs: Option<bool>,
    paths: State<'_, crate::app_paths::AppPaths>,
) -> Result<OpenPortInfo, String> {
    let dir = record_logs
        .unwrap_or(false)
        .then(|| paths.user_data_dir.join("serial-logs"));
    let manager = manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.open(app, &port, baud, dir.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_log_directory(
    app: tauri::AppHandle,
    paths: State<'_, crate::app_paths::AppPaths>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = paths.user_data_dir.join("serial-logs");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(dir.to_string_lossy().into_owned(), None::<String>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn close_serial(
    manager: State<'_, SerialManager>,
    port: String,
    session_generation: u64,
) -> Result<(), String> {
    let manager = manager.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        manager.close_generation(&port, session_generation)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_serial_ports(manager: State<'_, SerialManager>) -> Vec<OpenPortInfo> {
    manager.open_ports()
}

#[tauri::command]
pub async fn serial_write(
    app: tauri::AppHandle,
    manager: State<'_, SerialManager>,
    port: String,
    session_generation: u64,
    data: String,
    is_hex: bool,
    append_newline: bool,
) -> Result<(), String> {
    manager
        .get_generation(&port, session_generation)?
        .write_raw(&app, &data, is_hex, append_newline)
        .await
}
