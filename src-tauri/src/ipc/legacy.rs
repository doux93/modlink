use crate::app_paths::AppPaths;
use crate::core::legacy_import::{export_legacy_ini, import_legacy_ini, QuickCmdsFile};
use crate::core::serial::SerialManager;
use crate::ipc::common::validate_output_path;
use tauri::State;

#[tauri::command]
pub fn import_legacy(path: String) -> Result<QuickCmdsFile, String> {
    use std::io::Read;
    let mut content = String::new();
    const LIMIT: u64 = 5 * 1024 * 1024;
    std::fs::File::open(&path)
        .and_then(|f| f.take(LIMIT + 1).read_to_string(&mut content))
        .map_err(|e| format!("读取失败: {e}"))?;
    if content.len() as u64 > LIMIT {
        return Err("INI 文件超过 5 MiB，未导入".into());
    }
    let name = std::path::Path::new(&path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "导入配置".into());
    let data = import_legacy_ini(&content, &name);
    if data.groups.iter().all(|g| g.items.is_empty()) {
        return Err("未找到有效指令，已保留当前配置".into());
    }
    Ok(data)
}

#[tauri::command]
pub fn save_text_file(path: String, content: String) -> Result<(), String> {
    if content.len() > 20 * 1024 * 1024 {
        return Err("导出内容超过 20 MiB 限制".into());
    }
    let path = validate_output_path(&path, &["txt", "log", "html", "mlbackup"])?;
    crate::atomic_file::write(&path, content.as_bytes())
}

static QUICK_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[tauri::command]
pub fn save_quickcmds(paths: State<'_, AppPaths>, data: QuickCmdsFile) -> Result<(), String> {
    let _guard = QUICK_LOCK.lock().map_err(|_| "快捷指令保存锁不可用")?;
    crate::quickcmd_file::save(&paths.quickcmds_file(), &data)
}

#[tauri::command]
pub fn load_quickcmds(paths: State<'_, AppPaths>) -> Result<Option<QuickCmdsFile>, String> {
    let _guard = QUICK_LOCK.lock().map_err(|_| "快捷指令保存锁不可用")?;
    crate::quickcmd_file::load(&paths.quickcmds_file())
}

#[tauri::command]
pub fn restore_quickcmds(paths: State<'_, AppPaths>) -> Result<QuickCmdsFile, String> {
    let _guard = QUICK_LOCK.lock().map_err(|_| "快捷指令保存锁不可用")?;
    crate::quickcmd_file::restore(&paths.quickcmds_file())
}

#[tauri::command]
pub fn export_legacy(path: String, data: QuickCmdsFile) -> Result<(), String> {
    let ini = export_legacy_ini(&data)?;
    let path = validate_output_path(&path, &["ini"])?;
    crate::atomic_file::write(&path, ini.as_bytes())
}

#[tauri::command]
pub async fn export_session_log(
    manager: State<'_, SerialManager>,
    port: String,
    session_generation: u64,
    path: String,
) -> Result<usize, String> {
    let path = validate_output_path(&path, &["txt", "log"])?;
    let session = manager.get_generation(&port, session_generation)?;
    tauri::async_runtime::spawn_blocking(move || {
        let frames = session.history_snapshot();
        let mut output = String::new();
        for frame in &frames {
            output.push_str(&crate::core::recording::format_line(frame));
        }
        crate::atomic_file::write(&path, output.as_bytes())?;
        Ok(frames.len())
    })
    .await
    .map_err(|e| e.to_string())?
}
