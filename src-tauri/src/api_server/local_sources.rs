//! Narrow, authenticated bridge to the main webview. Only the UI owns the
//! active ingest queue, its pause state and the project-switch lifecycle.
use super::{api_path_parts, err, load_projects, ok, read_project_id, ApiResponse, ProjectEntry};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{hash_map::Entry, HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Read};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, Webview};
use tauri_plugin_store::StoreExt;
use tiny_http::Method;
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;
use walkdir::WalkDir;

const INVALID_PATH: &str = "Invalid or inaccessible project file";
const UNAVAILABLE: &str = "Project unavailable";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Action {
    Status,
    Enqueue,
    Inbox,
    Open,
}

pub(super) fn route<'a>(method: &Method, path: &'a str) -> Option<(&'a str, Action)> {
    if *method != Method::Post {
        return None;
    }
    match api_path_parts(path)?.as_slice() {
        ["projects", id, "sources", "status"] => Some((*id, Action::Status)),
        ["projects", id, "sources", "enqueue"] => Some((*id, Action::Enqueue)),
        ["projects", id, "sources", "open"] => Some((*id, Action::Inbox)),
        ["projects", id, "pages", "open"] => Some((*id, Action::Open)),
        _ => None,
    }
}

pub(super) fn allowed(peer: Option<&SocketAddr>, authenticated: bool) -> bool {
    authenticated && peer.is_some_and(|p| p.ip().is_loopback())
}

fn valid_project_id(id: &str) -> bool {
    !id.is_empty()
        && !id.eq_ignore_ascii_case("current")
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

// Do not use the current project or accept absolute path aliases. Registering
// a second folder with the same ID must not redirect a queued job.
fn project(app: &AppHandle, id: &str, action: Action) -> Result<ProjectEntry, &'static str> {
    if !valid_project_id(id) {
        return Err(UNAVAILABLE);
    }
    let mut projects = load_projects(app).into_iter().filter(|p| p.id == id);
    let p = projects.next().ok_or(UNAVAILABLE)?;
    if projects.next().is_some() {
        return Err(UNAVAILABLE);
    }
    check_project(Path::new(&p.path), id, action)?;
    Ok(p)
}

fn check_project(root: &Path, id: &str, action: Action) -> Result<(), &'static str> {
    check_root(root, id, action == Action::Enqueue)
}

fn check_root(root: &Path, id: &str, require_marker: bool) -> Result<(), &'static str> {
    if !root.is_absolute() || !root.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
        return Err(UNAVAILABLE);
    }
    if confined_file(root, ".llm-wiki/project.json")? {
        if read_project_id(root.to_str().ok_or(UNAVAILABLE)?).as_deref() != Some(id) {
            return Err(UNAVAILABLE);
        }
    } else if require_marker {
        return Err(UNAVAILABLE);
    }
    for file in [".llm-wiki/ingest-queue.json", ".llm-wiki/ingest-cache.json"] {
        confined_file(root, file)?;
    }
    Ok(())
}

// Each component must be a real directory or a regular file. Missing entries
// are distinct from broken links, permission failures and other I/O errors.
fn confined_file(root: &Path, rel: &str) -> Result<bool, &'static str> {
    for part in rel.split('/') {
        if matches!(part, "" | "." | "..")
            || part.contains(['\\', ':'])
            || part.chars().any(char::is_control)
            || part.ends_with(['.', ' '])
        {
            return Err(INVALID_PATH);
        }
    }
    let mut path = root.to_path_buf();
    let mut parts = rel.split('/').peekable();
    while let Some(part) = parts.next() {
        path.push(part);
        match path.symlink_metadata() {
            Ok(meta) if parts.peek().is_none() && meta.is_file() => return Ok(true),
            Ok(meta) if parts.peek().is_some() && meta.is_dir() => (),
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(false),
            _ => return Err(INVALID_PATH),
        }
    }
    Err(INVALID_PATH)
}

fn check_path(root: &Path, rel: &str, action: Action) -> Result<bool, &'static str> {
    let (prefix, extension) = match action {
        Action::Open => ("wiki/", ".md"),
        _ => ("raw/sources/", ".pdf"),
    };
    if !rel.starts_with(prefix) || !rel.to_ascii_lowercase().ends_with(extension) {
        return Err(INVALID_PATH);
    }
    let exists = confined_file(root, rel)?;
    if !exists && action != Action::Status {
        return Err(INVALID_PATH);
    }
    Ok(exists)
}

// Case-insensitive lookups may succeed for an alias the queue would see as
// a distinct key. Match each component against real directory entries, once
// per directory per batch. Canonically equivalent Unicode remains valid.
fn check_spelling(
    root: &Path,
    rel: &str,
    names: &mut HashMap<PathBuf, HashSet<String>>,
) -> Result<(), &'static str> {
    let mut parent = root.to_path_buf();
    for part in rel.split('/') {
        let entries = match names.entry(parent.clone()) {
            Entry::Occupied(slot) => slot.into_mut(),
            Entry::Vacant(slot) => {
                let mut found = HashSet::new();
                for entry in fs::read_dir(&parent).map_err(|_| INVALID_PATH)? {
                    if let Some(name) = entry.map_err(|_| INVALID_PATH)?.file_name().to_str() {
                        found.insert(name.nfc().collect());
                    }
                }
                slot.insert(found)
            }
        };
        if !entries.contains(&part.nfc().collect::<String>()) {
            return Err(INVALID_PATH);
        }
        parent.push(part);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Batch {
    paths: Vec<String>,
    #[serde(default)]
    retry: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    path: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct InboxDocument {
    path: String,
    sha256: String,
}

// Verify the selected document immediately before issuing its ticket. Neither
// the digest nor the PDF contents are sent to the webview or error response.
fn verify_document(root: &Path, document: &InboxDocument) -> Result<(), &'static str> {
    if document.sha256.len() != 64
        || !document
            .sha256
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(INVALID_PATH);
    }
    let path = root
        .canonicalize()
        .map_err(|_| INVALID_PATH)?
        .join(&document.path);
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK);
    }
    let mut file = options.open(&path).map_err(|_| INVALID_PATH)?;
    let before = file.metadata().map_err(|_| INVALID_PATH)?;
    if !before.is_file() {
        return Err(INVALID_PATH);
    }
    let mut digest = Sha256::new();
    let bytes = std::io::copy(&mut file, &mut digest).map_err(|_| INVALID_PATH)?;
    if bytes != before.len()
        || format!("{:x}", digest.finalize()) != document.sha256
        || !confined_file(root, &document.path)?
    {
        return Err(INVALID_PATH);
    }
    let after = path.symlink_metadata().map_err(|_| INVALID_PATH)?;
    if !after.is_file()
        || before.len() != after.len()
        || before.modified().map_err(|_| INVALID_PATH)?
            != after.modified().map_err(|_| INVALID_PATH)?
    {
        return Err(INVALID_PATH);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if before.dev() != after.dev() || before.ino() != after.ino() {
            return Err(INVALID_PATH);
        }
    }
    Ok(())
}

fn parse(root: &Path, action: Action, body: &str) -> Result<Batch, &'static str> {
    if action == Action::Inbox {
        let document: InboxDocument = serde_json::from_str(body).map_err(|_| INVALID_PATH)?;
        check_path(root, &document.path, action)?;
        check_spelling(root, &document.path, &mut HashMap::new())?;
        verify_document(root, &document)?;
        return Ok(Batch {
            paths: vec![document.path],
            retry: false,
        });
    }
    let batch = if action == Action::Open {
        let page: Page = serde_json::from_str(body).map_err(|_| "Expected a page path")?;
        Batch {
            paths: vec![page.path],
            retry: false,
        }
    } else {
        serde_json::from_str(body).map_err(|_| "Expected source paths")?
    };
    if !(1..=100).contains(&batch.paths.len()) || (batch.retry && action != Action::Enqueue) {
        return Err("Invalid batch size or retry flag");
    }
    let mut seen = HashSet::new();
    let mut names = HashMap::new();
    for path in &batch.paths {
        if !seen.insert(path) {
            return Err("Duplicate source path");
        }
        if check_path(root, path, action)? && action != Action::Open {
            check_spelling(root, path, &mut names)?;
        }
    }
    Ok(batch)
}

// An event is only a wake-up signal. The main webview must claim the verified
// payload once, so a forged or replayed event cannot start work.
struct Request {
    payload: Option<Value>,
    reply: mpsc::Sender<Value>,
}

static PENDING: LazyLock<Mutex<HashMap<String, Request>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

struct Pending {
    id: String,
}

impl Pending {
    fn register(mut payload: Value) -> Result<(Self, mpsc::Receiver<Value>), ()> {
        let mut pending = PENDING.lock().map_err(|_| ())?;
        if pending.len() >= 8 {
            return Err(());
        }
        let id = Uuid::new_v4().to_string();
        let (reply, receiver) = mpsc::channel();
        payload["requestId"] = Value::String(id.clone());
        pending.insert(
            id.clone(),
            Request {
                payload: Some(payload),
                reply,
            },
        );
        Ok((Self { id }, receiver))
    }
}

impl Drop for Pending {
    fn drop(&mut self) {
        if let Ok(mut pending) = PENDING.lock() {
            pending.remove(&self.id);
        }
    }
}

fn claim(id: &str) -> Result<Value, &'static str> {
    let error = "Unknown or expired request";
    PENDING
        .lock()
        .map_err(|_| error)?
        .get_mut(id)
        .and_then(|request| request.payload.take())
        .ok_or(error)
}

fn complete(id: &str, result: Value) -> Result<(), &'static str> {
    let error = "Unknown or expired request";
    let mut pending = PENDING.lock().map_err(|_| error)?;
    if pending
        .get(id)
        .is_some_and(|request| request.payload.is_some())
    {
        return Err(error);
    }
    let request = pending.remove(id).ok_or(error)?;
    request.reply.send(result).map_err(|_| error)
}

#[tauri::command]
pub(crate) fn claim_local_source_request(
    webview: Webview,
    request_id: String,
) -> Result<Value, &'static str> {
    if webview.label() != "main" {
        return Err("Invalid sender");
    }
    claim(&request_id)
}

#[tauri::command]
pub(crate) fn complete_local_source_request(
    webview: Webview,
    request_id: String,
    result: Value,
) -> Result<(), &'static str> {
    if webview.label() != "main" {
        return Err("Invalid sender");
    }
    complete(&request_id, result)
}

pub(super) fn handle(app: &AppHandle, id: &str, action: Action, body: &str) -> ApiResponse {
    let Ok(p) = project(app, id, action) else {
        return err(404, UNAVAILABLE);
    };
    let batch = match parse(Path::new(&p.path), action, body) {
        Ok(batch) => batch,
        Err(message) => return err(400, message),
    };
    let payload = json!({
        "action": action,
        "projectId": p.id,
        "projectPath": p.path,
        "paths": batch.paths,
        "retry": batch.retry,
    });
    let Ok((ticket, receiver)) = Pending::register(payload) else {
        return err(503, "Too many pending requests");
    };
    if app
        .emit_to(
            "main",
            "local-source-request",
            json!({"requestId":ticket.id}),
        )
        .is_err()
    {
        return err(503, "Desktop unavailable");
    }
    let Ok(result) = receiver.recv_timeout(Duration::from_secs(20)) else {
        return err(504, "Desktop did not confirm the request");
    };
    if result.get("ok").and_then(Value::as_bool) != Some(true) {
        return err(409, "Desktop could not complete the request");
    }
    if matches!(action, Action::Open | Action::Inbox) {
        let Some(window) = app.get_webview_window("main") else {
            return err(503, "Window unavailable");
        };
        if window
            .unminimize()
            .and_then(|_| window.show())
            .and_then(|_| window.set_focus())
            .is_err()
        {
            return err(503, "Cannot activate window");
        }
    }
    ok(result)
}

#[derive(Serialize)]
pub(crate) struct SourceHeader {
    path: String,
    header: String,
}

// Fetch in one command, without sending document bodies to the renderer or
// walking linked directories. An incomplete read must never look like proof
// that the source has not yet been ingested.
fn source_files(
    root: &Path,
    parent: &str,
    extension: &str,
    mut visit: impl FnMut(&Path, String) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    let mut folder = root.to_path_buf();
    for part in [parent, "sources"] {
        folder.push(part);
        match folder.symlink_metadata() {
            Ok(meta) if meta.is_dir() => (),
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            _ => return Err(INVALID_PATH),
        }
    }
    for entry in WalkDir::new(&folder).follow_root_links(false) {
        let entry = entry.map_err(|_| INVALID_PATH)?;
        if !entry.file_type().is_file()
            || !entry
                .path()
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
        {
            continue;
        }
        let path = entry
            .path()
            .strip_prefix(root)
            .ok()
            .and_then(Path::to_str)
            .ok_or(INVALID_PATH)?
            .replace(std::path::MAIN_SEPARATOR, "/");
        if !confined_file(root, &path)? {
            return Err(INVALID_PATH);
        }
        visit(entry.path(), path)?;
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SourceDocument {
    path: String,
    added_at: u64,
}

fn documents(root: &Path) -> Result<Vec<SourceDocument>, &'static str> {
    let mut rows = Vec::new();
    source_files(root, "raw", "pdf", |file, path| {
        let metadata = file.symlink_metadata().map_err(|_| INVALID_PATH)?;
        if !metadata.is_file() {
            return Err(INVALID_PATH);
        }
        let added_at = metadata
            .created()
            .or_else(|_| metadata.modified())
            .map_err(|_| INVALID_PATH)?
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        rows.push(SourceDocument { path, added_at });
        Ok(())
    })?;
    Ok(rows)
}

fn headers(root: &Path) -> Result<Vec<SourceHeader>, &'static str> {
    let mut rows = Vec::new();
    let mut remaining = 32 * 1024 * 1024_usize;
    source_files(root, "wiki", "md", |file, path| {
        let file = fs::File::open(file).map_err(|_| INVALID_PATH)?;
        let mut reader = BufReader::new(file).take(65536);
        let mut header = String::new();
        loop {
            let start = header.len();
            let bytes = reader.read_line(&mut header).map_err(|_| INVALID_PATH)?;
            let delimiter = header[start..].trim_start_matches('\u{feff}').trim_end() == "---";
            if start == 0 && !delimiter {
                break;
            }
            if bytes == 0 {
                return Err("Incomplete or oversized source header");
            }
            if start > 0 && delimiter {
                remaining = remaining
                    .checked_sub(header.len() + path.len())
                    .ok_or("Header limit reached")?;
                rows.push(SourceHeader { path, header });
                break;
            }
        }
        Ok(())
    })?;
    Ok(rows)
}

fn resolve_desktop_root(
    projects: Vec<ProjectEntry>,
    state: Option<&Value>,
    id: &str,
    selected: Option<&str>,
) -> Result<PathBuf, &'static str> {
    // Desktop IDs are opaque marker values, not HTTP path segments. Some
    // existing projects use names like "research.v1". Never accept a path
    // fallback or the HTTP alias for the currently active project.
    if id.trim().is_empty() || id.eq_ignore_ascii_case("current") || Path::new(id).is_absolute() {
        return Err(UNAVAILABLE);
    }
    // The local API lists a directory only once. An older registration can
    // mask the desktop UUID there. Keep the public API's IDs unchanged and
    // require both the registry and the marker to confirm any hidden UUID.
    let registered = state
        .and_then(|s| s.get("projectRegistry"))
        .and_then(|r| r.get(id))
        .and_then(|p| p.get("path"))
        .and_then(Value::as_str)
        .map(super::normalize_path);
    let mut matches = projects.into_iter().filter(|p| {
        let path = Path::new(&p.path);
        selected.is_none_or(|chosen| path == Path::new(chosen))
            && (p.id == id || registered.as_deref().is_some_and(|s| path == Path::new(s)))
    });
    let entry = matches.next().ok_or(UNAVAILABLE)?;
    if matches.next().is_some() {
        return Err(UNAVAILABLE);
    }
    let root = PathBuf::from(entry.path);
    check_root(&root, id, entry.id != id)?;
    Ok(root)
}

fn desktop_root(
    app: &AppHandle,
    id: &str,
    selected: Option<&str>,
) -> Result<PathBuf, &'static str> {
    // The store is live before its debounced save and before the HTTP cache
    // expires. Use the same registration for both the list and the ID check.
    let state = app
        .get_store("app-state.json")
        .map(|store| {
            json!({
                "projectRegistry": store.get("projectRegistry"),
                "recentProjects": store.get("recentProjects"),
            })
        })
        .or_else(|| super::read_app_state(app));
    resolve_desktop_root(
        super::projects_from_state(state.as_ref()),
        state.as_ref(),
        id,
        selected,
    )
}

// The general file tree can contain symbolic links. After resolving the
// project, check each component of the saved reference on disk again.
fn check_workspace_file(root: &Path, rel: &str) -> Result<(), &'static str> {
    if rel.split('/').any(|part| part.starts_with('.')) {
        return Err(INVALID_PATH);
    }
    let extension = rel
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase());
    let allowed = (rel.starts_with("wiki/") && extension.as_deref() == Some("md"))
        || (rel.starts_with("raw/sources/")
            && matches!(
                extension.as_deref(),
                Some(
                    "pdf"
                        | "md"
                        | "txt"
                        | "doc"
                        | "docx"
                        | "xls"
                        | "xlsx"
                        | "odt"
                        | "rtf"
                        | "eml"
                        | "png"
                        | "jpg"
                        | "jpeg"
                        | "webp"
                )
            ));
    if !allowed || !confined_file(root, rel)? {
        return Err(INVALID_PATH);
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn verify_workspace_file(
    app: AppHandle,
    webview: Webview,
    project_id: String,
    project_path: String,
    relative_path: String,
) -> Result<(), &'static str> {
    if webview.label() != "main" {
        return Err("Invalid sender");
    }
    tauri::async_runtime::spawn_blocking(move || {
        // A copied project can share its original's UUID. Never redirect a
        // click to another directory merely because the IDs match.
        let root = desktop_root(&app, &project_id, Some(&project_path))?;
        check_workspace_file(&root, &relative_path)
    })
    .await
    .map_err(|_| INVALID_PATH)?
}

#[tauri::command]
pub(crate) async fn list_local_source_documents(
    app: AppHandle,
    webview: Webview,
    project_id: String,
    project_path: Option<String>,
) -> Result<Vec<SourceDocument>, &'static str> {
    if webview.label() != "main" {
        return Err("Invalid sender");
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root = desktop_root(&app, &project_id, project_path.as_deref())?;
        documents(&root)
    })
    .await
    .map_err(|_| "Could not list source documents")?
}

#[tauri::command]
pub(crate) async fn list_local_source_headers(
    app: AppHandle,
    webview: Webview,
    project_id: String,
    project_path: Option<String>,
) -> Result<Vec<SourceHeader>, &'static str> {
    if webview.label() != "main" {
        return Err("Invalid sender");
    }
    tauri::async_runtime::spawn_blocking(move || {
        let root = desktop_root(&app, &project_id, project_path.as_deref())?;
        headers(&root)
    })
    .await
    .map_err(|_| "Could not read source headers")?
}

#[cfg(test)]
#[path = "local_sources_tests.rs"]
mod tests;
