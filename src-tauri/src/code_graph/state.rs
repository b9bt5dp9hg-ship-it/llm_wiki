//! One place for everything the desktop UI, the chat agent and the local API
//! ask about code repositories. Errors are stable codes or readable text.
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};

use serde::Serialize;

use super::agent_text::{code_terms, format_candidates, format_detail, format_hits, is_source_path};
use super::cache::GraphCache;
use super::index::CodeGraphIndex;
use super::model::{NodeSummary, RepoHit, Resolve};
use super::registry::{
    add_repo, initial_repos, load_registry, remove_repo, repo_status, save_registry, CodeRepo,
    RepoStatus,
};
use super::update::UpdateGuard;

pub const REPO_MISSING: &str = "repo-missing";
pub const GRAPH_MISSING: &str = "graph-missing";
pub const NOT_FOUND: &str = "not-found";
pub const MAX_HITS: usize = 50;
pub const MAX_NODES: usize = 400;
/// Searching all repositories keeps every graph in use, so the cache must hold
/// more than a typical number of repositories.
const CACHED_GRAPHS: usize = 8;
/// Limits of the context for models that cannot call the code tools.
const CONTEXT_TERMS: usize = 4;
const CONTEXT_NEIGHBORS: usize = 12;
const CONTEXT_FILE_SYMBOLS: usize = 15;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Lookup {
    Found(NodeSummary),
    Ambiguous(Vec<NodeSummary>),
}

/// Status plus the reason why the newest graph file is not in use.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoListItem {
    #[serde(flatten)]
    pub status: RepoStatus,
    pub load_error: Option<String>,
}

impl std::ops::Deref for RepoListItem {
    type Target = CodeRepo;
    fn deref(&self) -> &CodeRepo {
        &self.status.repo
    }
}

impl std::fmt::Debug for CodeGraphState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CodeGraphState").field("registry_path", &self.registry_path).finish_non_exhaustive()
    }
}

pub struct CodeGraphState {
    registry_path: PathBuf,
    client_config: Option<PathBuf>,
    /// `None` until first used.
    repos: Mutex<Option<Vec<CodeRepo>>>,
    cache: GraphCache,
    pub updates: UpdateGuard,
}

impl CodeGraphState {
    /// `client_config` is read once, when there is no repository list yet.
    pub fn new(registry_path: PathBuf, client_config: Option<PathBuf>) -> Self {
        CodeGraphState {
            registry_path,
            client_config,
            repos: Mutex::new(None),
            cache: GraphCache::new(CACHED_GRAPHS),
            updates: UpdateGuard::default(),
        }
    }

    pub fn registry_path(&self) -> &Path {
        &self.registry_path
    }

    fn with_repos<T>(&self, use_repos: impl FnOnce(&mut Vec<CodeRepo>) -> T) -> T {
        let mut guard = self.repos.lock().unwrap_or_else(PoisonError::into_inner);
        use_repos(guard.get_or_insert_with(|| {
            if self.registry_path.exists() {
                return load_registry(&self.registry_path);
            }
            let config = self.client_config.as_ref().and_then(|p| std::fs::read_to_string(p).ok());
            let repos = initial_repos(config.as_deref(), |graph| graph.is_file());
            if let Err(error) = save_registry(&self.registry_path, &repos) {
                eprintln!("[code graph] {error}");
            }
            repos
        }))
    }

    /// Applies a change only when it could also be saved.
    fn change<T>(
        &self,
        apply: impl FnOnce(&mut Vec<CodeRepo>) -> Result<T, String>,
    ) -> Result<T, String> {
        self.with_repos(|repos| {
            let mut changed = repos.clone();
            let result = apply(&mut changed)?;
            save_registry(&self.registry_path, &changed)?;
            *repos = changed;
            Ok(result)
        })
    }

    fn repos(&self) -> Vec<CodeRepo> {
        self.with_repos(|repos| repos.clone())
    }

    pub fn repo_names(&self) -> Vec<String> {
        self.repos().into_iter().map(|repo| repo.name).collect()
    }

    pub fn list(&self) -> Vec<RepoListItem> {
        self.repos().iter().map(|repo| self.item(repo)).collect()
    }

    fn item(&self, repo: &CodeRepo) -> RepoListItem {
        RepoListItem { status: repo_status(repo), load_error: self.cache.last_error(&repo.id) }
    }

    pub fn add(&self, root: &Path) -> Result<RepoListItem, String> {
        let repo = self.change(|repos| add_repo(repos, root))?;
        Ok(self.item(&repo))
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        self.change(|repos| {
            if remove_repo(repos, id) { Ok(()) } else { Err(REPO_MISSING.to_string()) }
        })?;
        self.cache.invalidate(id);
        Ok(())
    }

    /// By id, or by name without regard to case.
    pub fn repo(&self, key: &str) -> Result<CodeRepo, String> {
        let key = key.trim();
        let repos = self.repos();
        repos
            .iter()
            .find(|repo| repo.id == key)
            .or_else(|| repos.iter().find(|repo| repo.name.eq_ignore_ascii_case(key)))
            .cloned()
            .ok_or_else(|| REPO_MISSING.to_string())
    }

    pub fn index(&self, key: &str) -> Result<Arc<CodeGraphIndex>, String> {
        self.load(&self.repo(key)?)
    }

    fn load(&self, repo: &CodeRepo) -> Result<Arc<CodeGraphIndex>, String> {
        self.cache.get(repo).map_err(|error| {
            if repo.graph_path.is_file() { error.to_string() } else { GRAPH_MISSING.to_string() }
        })
    }

    pub fn reload(&self, repo_id: &str) {
        self.cache.invalidate(repo_id);
    }

    /// Best name match first, then degree. Without `repo`, every repository
    /// whose graph can be read takes part.
    pub fn search(&self, repo: Option<&str>, query: &str, limit: usize) -> Result<Vec<RepoHit>, String> {
        let limit = limit.clamp(1, MAX_HITS);
        let repos = match repo {
            Some(key) => vec![self.repo(key)?],
            None => self.repos().into_iter().filter(|r| r.graph_path.is_file()).collect(),
        };
        let mut hits = Vec::new();
        for candidate in &repos {
            let index = match self.load(candidate) {
                Ok(index) => index,
                Err(error) if repo.is_some() => return Err(error),
                Err(error) => {
                    eprintln!("[code graph] {} skipped in search: {error}", candidate.id);
                    continue;
                }
            };
            for (tier, node) in index.search_ranked(query, limit) {
                let hit = RepoHit { repo_id: candidate.id.clone(), repo_name: candidate.name.clone(), node };
                hits.push((tier, std::cmp::Reverse(hit.node.degree), hit));
            }
        }
        // Stable: equal hits keep the order of the repositories.
        hits.sort_by_key(|(tier, degree, _)| (*tier, *degree));
        Ok(hits.into_iter().take(limit).map(|(_, _, hit)| hit).collect())
    }

    /// Accepts a node id or an exact name.
    pub fn lookup(&self, repo: &str, id_or_label: &str) -> Result<Lookup, String> {
        match self.index(repo)?.resolve(id_or_label) {
            Resolve::One(node) => Ok(Lookup::Found(node)),
            Resolve::Many(nodes) => Ok(Lookup::Ambiguous(nodes)),
            Resolve::NotFound => Err(NOT_FOUND.to_string()),
        }
    }

    /// What the graphs know about the code names in a question, for models that
    /// answer in one go and cannot call tools. `None` when it names no known code.
    pub fn chat_context(&self, question: &str) -> Option<String> {
        let terms = code_terms(question);
        if terms.is_empty() {
            return None;
        }
        let repos: Vec<CodeRepo> =
            self.repos().into_iter().filter(|r| r.graph_path.is_file()).collect();
        let mut sections = Vec::new();
        for term in terms.iter().take(CONTEXT_TERMS) {
            for repo in &repos {
                let Ok(index) = self.load(repo) else { continue };
                if is_source_path(term) {
                    let symbols: Vec<RepoHit> = index
                        .in_file(term, CONTEXT_FILE_SYMBOLS)
                        .into_iter()
                        .map(|node| RepoHit { repo_id: repo.id.clone(), repo_name: repo.name.clone(), node })
                        .collect();
                    if !symbols.is_empty() {
                        sections.push(format!("{term}:\n{}", format_hits(&symbols)));
                    }
                    continue;
                }
                match index.resolve(term) {
                    Resolve::One(node) => sections.extend(
                        index.node(&node.id, CONTEXT_NEIGHBORS).map(|d| format_detail(&repo.name, &d)),
                    ),
                    Resolve::Many(nodes) => {
                        sections.push(format!("repo={} {}", repo.name, format_candidates(term, &nodes)))
                    }
                    Resolve::NotFound => {}
                }
            }
        }
        (!sections.is_empty()).then(|| sections.join("\n\n"))
    }
}
