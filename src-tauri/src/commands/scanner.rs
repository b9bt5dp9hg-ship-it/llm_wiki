//! Desktop commands for the Scanner area. Reading is done in `crate::scanner`;
//! the only write path is a whitelisted hand-off to the existing sorter binary.
use std::process::Stdio;

use crate::scanner::{find_binary, home_dir, now_seconds, overview, ScannerAction, ScannerOverview};

#[tauri::command]
pub async fn scanner_overview() -> Result<ScannerOverview, String> {
    let home = home_dir()?;
    tokio::task::spawn_blocking(move || overview(&home, now_seconds()))
        .await
        .map_err(|e| e.to_string())
}

/// Hands one whitelisted job to the sorter and returns at once; progress shows
/// up in the work status the view already polls. Refuses while a job is running.
#[tauri::command]
pub async fn scanner_run(action: ScannerAction) -> Result<(), String> {
    let home = home_dir()?;
    let current = tokio::task::spawn_blocking({
        let home = home.clone();
        move || overview(&home, now_seconds())
    })
    .await
    .map_err(|e| e.to_string())?;
    if current.status.as_ref().is_some_and(|s| s.active) {
        return Err("busy".to_string());
    }
    let override_bin = std::env::var("LLMWIKI_SCANSORT_BIN").ok();
    let binary = find_binary(&home, override_bin.as_deref()).ok_or_else(|| "sorter-not-found".to_string())?;
    let mut child = tokio::process::Command::new(binary)
        .args(action.args())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(false)
        .spawn()
        .map_err(|e| e.to_string())?;
    tokio::spawn(async move {
        let _ = child.wait().await;
    });
    Ok(())
}
