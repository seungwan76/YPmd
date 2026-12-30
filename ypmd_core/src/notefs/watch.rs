//! Debounced vault filesystem watcher (mirrors `core/notefs/watch.go`).

use crate::{CoreError, CoreResult, WatchEvent};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher as NotifyWatcher};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

pub struct VaultWatcher {
    _watcher: RecommendedWatcher,
}

impl VaultWatcher {
    /// Watch `root_dir` recursively and invoke `on_event` after debouncing bursts (180 ms).
    pub fn start<F>(root_dir: &Path, mut on_event: F) -> CoreResult<Self>
    where
        F: FnMut(WatchEvent) + Send + 'static,
    {
        let root_owned: PathBuf = root_dir.canonicalize().unwrap_or_else(|_| root_dir.to_path_buf());
        let (tx, rx) = mpsc::channel::<notify::Result<Event>>();

        let mut watcher = notify::recommended_watcher(move |res| {
            let _ = tx.send(res);
        })
        .map_err(|e| CoreError::Other(format!("파일 감시 초기화 실패: {e}")))?;

        watcher
            .watch(&root_owned, RecursiveMode::Recursive)
            .map_err(|e| CoreError::Other(format!("폴더 감시 시작 실패: {e}")))?;

        thread::spawn(move || {
            let debounce = Duration::from_millis(180);
            let mut pending: HashSet<String> = HashSet::new();
            let mut deadline: Option<Instant> = None;

            loop {
                let timeout = match deadline {
                    Some(dl) => dl.saturating_duration_since(Instant::now()),
                    None => Duration::from_secs(3600),
                };

                match rx.recv_timeout(timeout) {
                    Ok(Ok(ev)) => {
                        if matches!(
                            ev.kind,
                            EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
                        ) {
                            let mut any = false;
                            for p in ev.paths {
                                if let Ok(rel) = p.strip_prefix(&root_owned) {
                                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                                    // Skip hidden files / temp atomic write files
                                    if rel_str
                                        .split('/')
                                        .any(|seg| seg.starts_with('.'))
                                    {
                                        continue;
                                    }
                                    pending.insert(rel_str);
                                    any = true;
                                }
                            }
                            if any {
                                deadline = Some(Instant::now() + debounce);
                            }
                        }
                    }
                    Ok(Err(_)) => {}
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if !pending.is_empty() {
                            let mut paths: Vec<String> = pending.drain().collect();
                            paths.sort();
                            deadline = None;
                            on_event(WatchEvent {
                                kind: "changed".to_string(),
                                paths,
                            });
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        Ok(Self { _watcher: watcher })
    }
}
