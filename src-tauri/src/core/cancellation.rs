use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

/// 轮询取消标志，用于 tokio::select! 中可中断等待。公共版本供 lib.rs 复用。
pub async fn wait_cancel(cancel: &Arc<AtomicBool>) {
    loop {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}
