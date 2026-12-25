use crate::core::serial::SerialManager;
use crate::ipc::common::validate_output_path;
use crate::types::Knowledge;
use modulink_core::log_analysis::{
    analyze_at_log, analyze_log_text, analyze_raw_log, LogAnalysisReport, LogFrame,
};
use tauri::State;

#[tauri::command]
pub async fn analyze_log(
    manager: State<'_, SerialManager>,
    knowledge: State<'_, Knowledge>,
    port: String,
    session_generation: Option<u64>,
    log_port: Option<String>,
    log_generation: Option<u64>,
    file_path: Option<String>,
) -> Result<LogAnalysisReport, String> {
    let (error_codes, log_patterns) = {
        let knowledge = knowledge.0.read();
        (
            knowledge.error_codes.clone(),
            knowledge.log_patterns.clone(),
        )
    };

    let source = file_path
        .as_deref()
        .map(|p| validate_output_path(p, &["txt", "log"]))
        .transpose()?;
    let session = if source.is_none() {
        Some(manager.get_generation(&port, session_generation.ok_or("请重新选择 AT 口")?)?)
    } else {
        None
    };
    let log = if let (None, Some(name)) = (&source, log_port) {
        Some(manager.get_generation(&name, log_generation.ok_or("请重新选择日志口")?)?)
    } else {
        None
    };

    tauri::async_runtime::spawn_blocking(move || {
        let lookup =
            |code_type: &str, code: u32| error_codes.get(&format!("{code_type}:{code}")).cloned();
        if let Some(path) = source {
            use std::io::Read;
            const LIMIT: u64 = 40 * 1024 * 1024;
            let mut content = String::new();
            std::fs::File::open(path)
                .and_then(|file| file.take(LIMIT + 1).read_to_string(&mut content))
                .map_err(|e| format!("读取日志失败，请检查路径及 UTF-8 编码。{e}"))?;
            if content.len() as u64 > LIMIT || content.lines().take(500_001).count() > 500_000 {
                return Err("单次分析最多支持 40 MiB、50 万行，请分段导入".to_string());
            }
            return Ok(analyze_log_text(&content, &log_patterns, &lookup));
        }
        let frames = |s: std::sync::Arc<crate::core::serial::Session>| {
            s.history_snapshot()
                .into_iter()
                .map(|f| LogFrame {
                    ts: f.ts,
                    dir: f.dir,
                    text: f.text,
                })
                .collect::<Vec<_>>()
        };
        let at = session
            .map(frames)
            .filter(|v| !v.is_empty())
            .map(|v| analyze_at_log(&v, &lookup));
        let raw = log
            .map(frames)
            .filter(|v| !v.is_empty())
            .map(|v| analyze_raw_log(&v, &log_patterns));
        Ok(LogAnalysisReport { at, raw })
    })
    .await
    .map_err(|e| format!("分析任务异常: {e}"))?
}
