//! Opt-in per-connection logs. File operations run outside the serial reader.
//! One bounded queue, one writer, at most eight volumes per connection.
use super::serial::Frame;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender};
use tauri::Emitter;

const VOLUME: usize = 8 * 1024 * 1024;
const KEEP: usize = 8;

pub struct Recording {
    sender: SyncSender<String>,
    warned: AtomicBool,
    app: tauri::AppHandle,
    port: String,
}

struct Volumes {
    base: PathBuf,
    file: File,
    used: usize,
    index: usize,
}
impl Volumes {
    fn new(base: PathBuf) -> io::Result<Self> {
        let file = Self::create(&base, 0)?;
        Ok(Self {
            base,
            file,
            used: 0,
            index: 0,
        })
    }
    fn create(base: &Path, n: usize) -> io::Result<File> {
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(base.with_extension(format!("{n:06}.log")))
    }
    fn append(&mut self, line: &str) -> io::Result<()> {
        if self.used > 0 && self.used + line.len() > VOLUME {
            self.file.sync_data()?;
            self.index += 1;
            self.file = Self::create(&self.base, self.index)?;
            self.used = 0;
            if self.index >= KEEP {
                let old = self
                    .base
                    .with_extension(format!("{:06}.log", self.index - KEEP));
                if let Err(e) = fs::remove_file(old) {
                    if e.kind() != io::ErrorKind::NotFound {
                        return Err(e);
                    }
                }
            }
        }
        self.file.write_all(line.as_bytes())?;
        self.used += line.len();
        Ok(())
    }
}

pub fn format_line(frame: &Frame) -> String {
    let direction = if frame.dir == "tx" { ">>" } else { "<<" };
    format!(
        "[{}] {} {}\n",
        frame.ts,
        direction,
        frame.hex.as_deref().unwrap_or(&frame.text)
    )
}

impl Recording {
    pub fn start(
        app: &tauri::AppHandle,
        dir: &Path,
        port: &str,
        generation: u64,
    ) -> Result<Self, String> {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let label: String = port
            .chars()
            .filter(char::is_ascii_alphanumeric)
            .take(32)
            .collect();
        let base = dir.join(format!(
            "serial-{}-{label}-{}-{generation}",
            chrono::Utc::now().timestamp_millis(),
            std::process::id()
        ));
        let mut volumes = Volumes::new(base).map_err(|e| format!("无法创建串口日志：{e}"))?;
        let (sender, receiver) = sync_channel::<String>(512);
        let notify = app.clone();
        let name = port.to_string();
        std::thread::Builder::new()
            .name("serial-recorder".into())
            .spawn(move || {
                for line in receiver {
                    if let Err(e) = volumes.append(&line) {
                        let _ =
                            notify.emit("serial://warning", format!("{name} 自动记录已中止：{e}"));
                        return;
                    }
                }
                if let Err(e) = volumes.file.sync_data() {
                    let _ = notify.emit("serial://warning", format!("{name} 日志同步失败：{e}"));
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self {
            sender,
            warned: AtomicBool::new(false),
            app: app.clone(),
            port: port.into(),
        })
    }
    pub fn record(&self, frame: &Frame) {
        if self.sender.try_send(format_line(frame)).is_err()
            && !self.warned.swap(true, Ordering::Relaxed)
        {
            let _ = self.app.emit(
                "serial://warning",
                format!("{} 日志队列已满或写入失败，自动记录不完整", self.port),
            );
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rotation_and_existing_files() {
        let dir = std::env::temp_dir().join(format!("modulink-recorder-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let base = dir.join("test");
        let mut v = Volumes::new(base.clone()).unwrap();
        assert!(Volumes::new(base.clone()).is_err());
        for _ in 0..KEEP {
            v.used = VOLUME;
            v.append("OK\n").unwrap();
        }
        drop(v);
        assert!(!base.with_extension("000000.log").exists());
        assert_eq!(
            fs::read_to_string(base.with_extension("000008.log")).unwrap(),
            "OK\n"
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
