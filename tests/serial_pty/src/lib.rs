//! Linux PTYs exercise the production serial reader, queue, cancellation and OS
//! handle lifetime. Only the Tauri event sink is substituted for this harness.
#![cfg(target_os = "linux")]
#![allow(dead_code, unused_imports)]
extern crate self as tauri;
#[derive(Clone)]
pub struct AppHandle;
pub trait Emitter {
    fn emit<T: serde::Serialize>(&self, _: &str, _: T) -> Result<(), ()> {
        Ok(())
    }
}
impl Emitter for AppHandle {}
#[path = "../../../src-tauri/src/core/cancellation.rs"]
mod execution;
#[path = "../../../src-tauri/src/core/recording.rs"]
mod recording;
#[path = "../../../src-tauri/src/core/serial.rs"]
mod serial;
#[cfg(test)]
mod tests {
    use super::*;
    use serialport::{SerialPort, TTYPort};
    use std::io::{Read, Write};
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };
    use tokio::time::{sleep, Duration, Instant};
    fn pair() -> (TTYPort, String) {
        let (mut master, slave) = TTYPort::pair().unwrap();
        let name = slave.name().unwrap();
        master.set_timeout(Duration::from_secs(2)).unwrap();
        drop(slave);
        (master, name)
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn reopen_and_old_generation_100() {
        let manager = serial::SerialManager::default();
        let (_master, port) = pair();
        for _ in 0..100 {
            let current = manager
                .open(AppHandle, &port, 115200, None)
                .unwrap()
                .generation;
            let old = manager.get(&port).unwrap();
            assert!(manager.open(AppHandle, &port, 115200, None).is_err());
            assert!(manager.close_generation(&port, current - 1).is_err());
            manager.close_generation(&port, current).unwrap();
            assert!(old.channel_lost());
            assert!(old.write_raw(&AppHandle, "AT", false, true).await.is_err());
        }
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn concurrent_4_ports_partial_replies_and_disconnect() {
        let manager = serial::SerialManager::default();
        let mut tasks = vec![];
        for i in 0..4 {
            let manager = manager.clone();
            tasks.push(tokio::spawn(async move {
                let (mut m, name) = pair();
                let generation = manager
                    .open(AppHandle, &name, 115200, None)
                    .unwrap()
                    .generation;
                let session = manager.get_generation(&name, generation).unwrap();
                let device = std::thread::spawn(move || {
                    let mut buf = [0; 4];
                    m.read_exact(&mut buf).unwrap();
                    assert_eq!(&buf, b"AT\r\n");
                    m.write_all(b"\r\nport").unwrap();
                    std::thread::sleep(Duration::from_millis(380));
                    m.write_all(format!("{}\r\nOK\r\n", i).as_bytes()).unwrap();
                    m.read_exact(&mut buf).unwrap();
                });
                let cancel = Arc::new(AtomicBool::new(false));
                let _guard = session.acquire_exclusive().await;
                let r = session
                    .send_at_locked(&AppHandle, "AT", 3000, &cancel)
                    .await
                    .unwrap();
                assert_eq!(r.lines, vec![format!("port{}", i)]);
                assert_eq!(r.final_code, "OK");
                let r = session
                    .send_at_locked(&AppHandle, "AT", 3000, &cancel)
                    .await
                    .unwrap();
                assert_eq!(r.final_code, "DISCONNECTED");
                device.join().unwrap();
                manager.close_generation(&name, generation).unwrap();
            }));
        }
        for t in tasks {
            t.await.unwrap();
        }
    }
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn cancel_active_120_second_wait_and_quarantine_late_final() {
        let manager = serial::SerialManager::default();
        let (mut m, name) = pair();
        let generation = manager
            .open(AppHandle, &name, 115200, None)
            .unwrap()
            .generation;
        let session = manager.get(&name).unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let c = cancel.clone();
        let _guard = session.acquire_exclusive().await;
        tokio::spawn(async move {
            sleep(Duration::from_millis(90)).await;
            c.store(true, Ordering::SeqCst);
        });
        let t = Instant::now();
        let r = session
            .send_at_locked(&AppHandle, "AT", 120000, &cancel)
            .await
            .unwrap();
        assert_eq!(r.final_code, "CANCELLED");
        assert!(t.elapsed() < Duration::from_secs(1));
        println!("cancel waited {:?} including 90ms delay", t.elapsed());
        cancel.store(false, Ordering::SeqCst);
        assert!(session
            .send_at_locked(&AppHandle, "AT", 100, &cancel)
            .await
            .is_err());
        m.write_all(b"OK\r\n").unwrap();
        for _ in 0..100 {
            if !session.channel_lost() {
                break;
            }
            sleep(Duration::from_millis(10)).await;
        }
        assert!(!session.channel_lost());
        manager.close_generation(&name, generation).unwrap();
    }
}
