//! Known code repositories and what can be said about them cheaply, without
//! parsing their graphs.
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

const GRAPH_FILE: [&str; 2] = ["graphify-out", "graph.json"];
const GIT_TIMEOUT: Duration = Duration::from_secs(3);
/// graphify writes `built_at_commit` as the last key of the file.
const TAIL_BYTES: u64 = 4096;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeRepo {
    pub id: String,
    pub name: String,
    pub root: PathBuf,
    pub graph_path: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoStatus {
    #[serde(flatten)]
    pub repo: CodeRepo,
    pub exists: bool,
    pub has_graph: bool,
    /// Milliseconds since the Unix epoch.
    pub graph_modified: Option<i64>,
    pub built_at_commit: Option<String>,
    pub head_commit: Option<String>,
    /// `None` when either commit is unknown.
    pub fresh: Option<bool>,
}

/// A command that never opens a console window on Windows.
pub(super) fn quiet_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command
}

fn now_ms() -> i64 {
    millis(SystemTime::now())
}

fn millis(time: SystemTime) -> i64 {
    time.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Missing file: empty list. A damaged file is set aside, never overwritten.
pub fn load_registry(path: &Path) -> Vec<CodeRepo> {
    let Ok(bytes) = fs::read(path) else {
        return Vec::new();
    };
    match serde_json::from_slice(&bytes) {
        Ok(repos) => repos,
        Err(error) => {
            eprintln!("[code graph] repository list is damaged and was set aside: {error}");
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            let _ = fs::rename(path, path.with_file_name(format!("{name}.broken-{}", now_ms())));
            Vec::new()
        }
    }
}

pub fn save_registry(path: &Path, repos: &[CodeRepo]) -> Result<(), String> {
    let describe = |e: std::io::Error| format!("Could not save the repository list: {e}");
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(describe)?;
    }
    let json = serde_json::to_vec_pretty(repos).map_err(|e| e.to_string())?;
    let temporary = path.with_extension(format!("json.tmp-{}", std::process::id()));
    fs::write(&temporary, json).map_err(describe)?;
    fs::rename(&temporary, path).map_err(|e| {
        let _ = fs::remove_file(&temporary);
        describe(e)
    })
}

/// Registers a folder; a folder that is already known keeps its entry.
pub fn add_repo(repos: &mut Vec<CodeRepo>, root: &Path) -> Result<CodeRepo, String> {
    let canonical = canonical(root).map_err(|e| format!("Folder is not readable: {e}"))?;
    if !canonical.is_dir() {
        return Err("Not a folder".to_string());
    }
    Ok(push_repo(repos, canonical))
}

pub fn remove_repo(repos: &mut Vec<CodeRepo>, id: &str) -> bool {
    let before = repos.len();
    repos.retain(|repo| repo.id != id);
    repos.len() != before
}

fn push_repo(repos: &mut Vec<CodeRepo>, root: PathBuf) -> CodeRepo {
    if let Some(known) = repos.iter().find(|repo| repo.root == root) {
        return known.clone();
    }
    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Code".to_string());
    let base = slug(&name);
    let mut id = base.clone();
    let mut suffix = 2;
    while repos.iter().any(|repo| repo.id == id) {
        id = format!("{base}-{suffix}");
        suffix += 1;
    }
    let repo = CodeRepo {
        id,
        name,
        graph_path: root.join(GRAPH_FILE[0]).join(GRAPH_FILE[1]),
        root,
    };
    repos.push(repo.clone());
    repo
}

fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-');
    if out.is_empty() { "repo" } else { out }.to_string()
}

fn canonical(path: &Path) -> std::io::Result<PathBuf> {
    let full = fs::canonicalize(path)?;
    // Windows returns `\\?\C:\…`, which other programs do not accept as cwd.
    #[cfg(windows)]
    if let Some(plain) = full.to_str().and_then(|p| p.strip_prefix(r"\\?\")) {
        if !plain.starts_with("UNC") {
            return Ok(PathBuf::from(plain));
        }
    }
    Ok(full)
}

/// Repository roots served by `graphify.serve` entries of an MCP client
/// configuration. Nothing else in that file is looked at.
pub fn discover_roots(client_config: &str) -> Vec<PathBuf> {
    let Ok(config) = serde_json::from_str::<Value>(client_config) else {
        return Vec::new();
    };
    let projects = config.get("projects").and_then(Value::as_object);
    let scopes = std::iter::once(&config).chain(projects.into_iter().flat_map(|p| p.values()));
    let mut roots = Vec::new();
    for servers in scopes.filter_map(|scope| scope.get("mcpServers")?.as_object()) {
        for server in servers.values() {
            let args: Vec<&str> = server
                .get("args")
                .and_then(Value::as_array)
                .map(|args| args.iter().filter_map(Value::as_str).collect())
                .unwrap_or_default();
            if !args.contains(&"graphify.serve") {
                continue;
            }
            for graph in args.iter().map(Path::new).filter(|p| p.ends_with("graphify-out/graph.json")) {
                if let Some(root) = graph.parent().and_then(Path::parent) {
                    if root.is_absolute() && !roots.iter().any(|known| known == root) {
                        roots.push(root.to_path_buf());
                    }
                }
            }
        }
    }
    roots
}

/// First start: take over the graphs an MCP client already serves.
pub fn initial_repos(
    client_config: Option<&str>,
    graph_exists: impl Fn(&Path) -> bool,
) -> Vec<CodeRepo> {
    let mut repos = Vec::new();
    for root in client_config.map(discover_roots).unwrap_or_default() {
        if graph_exists(&root.join(GRAPH_FILE[0]).join(GRAPH_FILE[1])) {
            let root = canonical(&root).unwrap_or(root);
            push_repo(&mut repos, root);
        }
    }
    repos
}

pub fn repo_status(repo: &CodeRepo) -> RepoStatus {
    let exists = repo.root.is_dir();
    let graph = fs::metadata(&repo.graph_path).ok().filter(|m| m.is_file());
    let built_at_commit = graph.as_ref().and_then(|_| read_built_at_commit_tail(&repo.graph_path));
    let head_commit = if exists { head_commit(&repo.root) } else { None };
    RepoStatus {
        repo: repo.clone(),
        exists,
        has_graph: graph.is_some(),
        graph_modified: graph.and_then(|m| m.modified().ok()).map(millis),
        fresh: is_fresh(built_at_commit.as_deref(), head_commit.as_deref()),
        built_at_commit,
        head_commit,
    }
}

pub fn head_commit(root: &Path) -> Option<String> {
    let mut child = quiet_command("git")
        .arg("-C")
        .arg(root)
        .args(["rev-parse", "HEAD"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let deadline = Instant::now() + GIT_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return None,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut out = String::new();
    child.stdout.take()?.read_to_string(&mut out).ok()?;
    let commit = out.trim();
    (commit.len() >= 40 && commit.chars().all(|c| c.is_ascii_hexdigit())).then(|| commit.to_string())
}

/// Reads only the end of the file, so it stays cheap for very large graphs.
pub fn read_built_at_commit_tail(graph: &Path) -> Option<String> {
    let mut file = fs::File::open(graph).ok()?;
    let length = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(length.saturating_sub(TAIL_BYTES))).ok()?;
    let mut bytes = Vec::new();
    file.take(TAIL_BYTES).read_to_end(&mut bytes).ok()?;
    let tail = String::from_utf8_lossy(&bytes);
    let key = "\"built_at_commit\"";
    let rest = &tail[tail.rfind(key)? + key.len()..];
    let value = rest.trim_start().strip_prefix(':')?.trim_start().strip_prefix('"')?;
    let commit = &value[..value.find('"')?];
    (!commit.is_empty()).then(|| commit.to_string())
}

/// Fresh when one commit is a prefix of the other (short against full hash).
pub fn is_fresh(built: Option<&str>, head: Option<&str>) -> Option<bool> {
    let (built, head) = (built?, head?);
    if built.is_empty() || head.is_empty() {
        return None;
    }
    Some(built.starts_with(head) || head.starts_with(built))
}

/// Resolves a graph's relative file path; the result is always an existing
/// file inside the repository, also after following links.
pub fn resolve_repo_file(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel);
    let plain = rel
        .components()
        .all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    if !plain || rel.as_os_str().is_empty() {
        return Err("File is outside the repository".to_string());
    }
    let root = canonical(root).map_err(|e| format!("Folder is not readable: {e}"))?;
    let file = canonical(&root.join(rel)).map_err(|e| format!("File is not readable: {e}"))?;
    if !file.starts_with(&root) {
        return Err("File is outside the repository".to_string());
    }
    if !file.is_file() {
        return Err("Not a file".to_string());
    }
    Ok(file)
}
