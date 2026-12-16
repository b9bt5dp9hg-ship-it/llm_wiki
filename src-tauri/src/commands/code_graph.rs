//! Desktop commands for the Code area. The work is done in `crate::code_graph`;
//! everything here that touches the disk runs off the UI thread.
use std::path::PathBuf;
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

use super::cli_resolver::{child_path_env, find_cli_command};
use crate::code_graph::model::{NodeDetail, NodeSummary, Overview, RepoHit, SubGraph};
use crate::code_graph::probe::{probe_folder, FolderProbe, CODE_EXTENSIONS};
use crate::code_graph::registry::resolve_repo_file;
use crate::code_graph::state::{CodeGraphState, RepoListItem, MAX_NODES, NOT_FOUND};
use crate::code_graph::update::{run_update, Runner, UpdateEvent};

type Code<'a> = State<'a, Arc<CodeGraphState>>;

const UPDATE_EVENT: &str = "code-graph-update";
const LINKED_AREAS: usize = 60;
const PER_GROUP: usize = 50;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    repo_id: String,
    phase: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    job_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

impl UpdateProgress {
    fn new(repo_id: &str, event: UpdateEvent) -> Self {
        let (phase, job_id, message) = match event {
            UpdateEvent::Queued { job_id } => ("queued", Some(job_id), None),
            UpdateEvent::Running => ("running", None, None),
            UpdateEvent::Line(line) => ("line", None, Some(line)),
            UpdateEvent::Done => ("done", None, None),
            UpdateEvent::Failed { tail, .. } => ("failed", None, Some(tail)),
        };
        UpdateProgress { repo_id: repo_id.to_string(), phase, job_id, message }
    }
}

async fn off_thread<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("Code graph task failed: {error}"))?
}

fn found<T>(result: Option<T>) -> Result<T, String> {
    result.ok_or_else(|| NOT_FOUND.to_string())
}

#[tauri::command]
pub async fn code_repos_list(state: Code<'_>) -> Result<Vec<RepoListItem>, String> {
    let state = state.inner().clone();
    off_thread(move || Ok(state.list())).await
}

#[tauri::command]
pub async fn code_repo_add(state: Code<'_>, root: String) -> Result<RepoListItem, String> {
    let state = state.inner().clone();
    off_thread(move || state.add(&PathBuf::from(root))).await
}

#[tauri::command]
pub async fn code_repo_remove(state: Code<'_>, id: String) -> Result<(), String> {
    let state = state.inner().clone();
    off_thread(move || state.remove(&id)).await
}

#[tauri::command]
pub async fn code_folder_probe(path: String) -> Result<FolderProbe, String> {
    off_thread(move || Ok(probe_folder(&PathBuf::from(path)))).await
}

#[tauri::command]
pub async fn code_graph_overview(state: Code<'_>, repo_id: String) -> Result<Overview, String> {
    let state = state.inner().clone();
    off_thread(move || Ok(state.index(&repo_id)?.overview(LINKED_AREAS))).await
}

#[tauri::command]
pub async fn code_graph_search(
    state: Code<'_>,
    repo_id: Option<String>,
    query: String,
    limit: usize,
) -> Result<Vec<RepoHit>, String> {
    let state = state.inner().clone();
    off_thread(move || state.search(repo_id.as_deref(), &query, limit)).await
}

#[tauri::command]
pub async fn code_graph_node(
    state: Code<'_>,
    repo_id: String,
    node_id: String,
) -> Result<NodeDetail, String> {
    let state = state.inner().clone();
    off_thread(move || found(state.index(&repo_id)?.node(&node_id, PER_GROUP))).await
}

#[tauri::command]
pub async fn code_graph_neighborhood(
    state: Code<'_>,
    repo_id: String,
    node_id: String,
    depth: u8,
    limit: usize,
    relations: Option<Vec<String>>,
) -> Result<SubGraph, String> {
    let state = state.inner().clone();
    off_thread(move || {
        let index = state.index(&repo_id)?;
        found(index.neighborhood(&node_id, depth.clamp(1, 2), limit.min(MAX_NODES), relations.as_deref()))
    })
    .await
}

#[tauri::command]
pub async fn code_graph_community(
    state: Code<'_>,
    repo_id: String,
    community: u32,
    limit: usize,
) -> Result<SubGraph, String> {
    let state = state.inner().clone();
    off_thread(move || found(state.index(&repo_id)?.community(community, limit.min(MAX_NODES)))).await
}

#[tauri::command]
pub async fn code_graph_path(
    state: Code<'_>,
    repo_id: String,
    from: String,
    to: String,
    directed: bool,
) -> Result<Option<Vec<NodeSummary>>, String> {
    let state = state.inner().clone();
    off_thread(move || Ok(state.index(&repo_id)?.path(&from, &to, directed))).await
}

#[tauri::command]
pub async fn code_graph_dependents(
    state: Code<'_>,
    repo_id: String,
    node_id: String,
    depth: u8,
    limit: usize,
) -> Result<SubGraph, String> {
    let state = state.inner().clone();
    off_thread(move || {
        found(state.index(&repo_id)?.dependents(&node_id, depth.clamp(1, 3), limit.min(MAX_NODES)))
    })
    .await
}

/// Starts a rebuild and returns; progress follows as `code-graph-update` events.
#[tauri::command]
pub async fn code_graph_update(
    app: AppHandle,
    state: Code<'_>,
    repo_id: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    let repo = state.repo(&repo_id)?;
    let ticket = state.updates.try_begin(&repo.id).ok_or("busy")?;
    let graphify =
        find_cli_command("graphify", &[]).await.map_err(|_| "graphify-missing".to_string())?;
    let runner = match find_cli_command("sammellauf", &[]).await {
        Ok(bin) => Runner::Sammellauf { bin },
        Err(_) => Runner::Direct,
    };
    let path = child_path_env().await;
    tauri::async_runtime::spawn_blocking(move || {
        let _ticket = ticket;
        let mut emit = |event: UpdateEvent| {
            if matches!(event, UpdateEvent::Done) {
                state.reload(&repo.id);
            }
            let _ = app.emit(UPDATE_EVENT, UpdateProgress::new(&repo.id, event));
        };
        if let Err(error) =
            run_update(&runner, &graphify, &repo.root, &repo.name, path.as_deref(), &mut emit)
        {
            eprintln!("[code graph] update of {} failed: {error:?}", repo.id);
        }
    });
    Ok(())
}

/// Shows a source file. Only known text formats are opened, and in the text
/// editor: the default app for a script may run it instead of showing it.
#[tauri::command]
pub async fn code_open_file(
    app: AppHandle,
    state: Code<'_>,
    repo_id: String,
    file: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    off_thread(move || {
        let path = resolve_repo_file(&state.repo(&repo_id)?.root, &file)?;
        if cfg!(target_os = "macos") && is_text(&path) {
            let status = std::process::Command::new("/usr/bin/open")
                .arg("-t")
                .arg(&path)
                .status()
                .map_err(|error| format!("Failed to open the file: {error}"))?;
            if status.success() {
                return Ok(());
            }
        }
        app.opener()
            .reveal_item_in_dir(&path)
            .map_err(|error| format!("Failed to show the file: {error}"))
    })
    .await
}

fn is_text(path: &std::path::Path) -> bool {
    let extension = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase();
    CODE_EXTENSIONS.contains(&extension.as_str())
        || ["md", "txt", "json", "yaml", "yml", "toml", "css", "html", "xml", "sql"]
            .contains(&extension.as_str())
}

/// The state shared by the desktop UI, the chat agent and the local API.
pub fn managed_state(app: &AppHandle) -> Result<Arc<CodeGraphState>, tauri::Error> {
    let registry = app.path().app_data_dir()?.join("code-projects.json");
    let client_config = app.path().home_dir().ok().map(|home| home.join(".claude.json"));
    Ok(Arc::new(CodeGraphState::new(registry, client_config)))
}
