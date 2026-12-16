//! Parsed graphs, reloaded when the file changes. A graph that is being
//! rewritten or is damaged never replaces the last good one.
use std::collections::HashMap;
use std::fs;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::SystemTime;

use super::index::CodeGraphIndex;
use super::model::CodeGraphError;
use super::registry::CodeRepo;

type Stamp = (Option<SystemTime>, u64);

struct Entry {
    repo_id: String,
    path: std::path::PathBuf,
    stamp: Stamp,
    index: Arc<CodeGraphIndex>,
}

#[derive(Default)]
struct Inner {
    /// Least recently used first.
    entries: Vec<Entry>,
    /// The stamp tells which version of the file failed (`None`: unreadable).
    errors: HashMap<String, (Option<Stamp>, CodeGraphError)>,
}

pub struct GraphCache {
    capacity: usize,
    inner: Mutex<Inner>,
    /// One load at a time, so parallel requests do not parse the same graph.
    loading: Mutex<()>,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl GraphCache {
    pub fn new(capacity: usize) -> Self {
        GraphCache { capacity: capacity.max(1), inner: Mutex::default(), loading: Mutex::default() }
    }

    pub fn get(&self, repo: &CodeRepo) -> Result<Arc<CodeGraphIndex>, CodeGraphError> {
        if let Some(known) = self.known(repo, self.stamp(repo)) {
            return known;
        }
        let _loading = locked(&self.loading);
        let stamp = self.stamp(repo);
        if let Some(known) = self.known(repo, stamp) {
            return known;
        }
        let loaded = fs::read(&repo.graph_path)
            .map_err(|e| CodeGraphError::Io(e.to_string()))
            .and_then(|bytes| CodeGraphIndex::from_json_bytes(&bytes));
        let mut inner = locked(&self.inner);
        match loaded {
            Ok(index) => {
                let index = Arc::new(index);
                inner.errors.remove(&repo.id);
                inner.entries.retain(|e| e.repo_id != repo.id);
                while inner.entries.len() >= self.capacity {
                    inner.entries.remove(0);
                }
                inner.entries.push(Entry {
                    repo_id: repo.id.clone(),
                    path: repo.graph_path.clone(),
                    stamp: stamp.unwrap_or((None, 0)),
                    index: index.clone(),
                });
                Ok(index)
            }
            Err(error) => {
                inner.errors.insert(repo.id.clone(), (stamp, error.clone()));
                last_good(&inner, repo).ok_or(error)
            }
        }
    }

    /// Why the file as it is now is not in use, if loading it has failed.
    pub fn last_error(&self, repo: &CodeRepo) -> Option<String> {
        let current = self.stamp(repo)?;
        match locked(&self.inner).errors.get(&repo.id) {
            Some((Some(failed), error)) if *failed == current => Some(error.to_string()),
            _ => None,
        }
    }

    pub fn invalidate(&self, repo_id: &str) {
        let mut inner = locked(&self.inner);
        inner.entries.retain(|e| e.repo_id != repo_id);
        inner.errors.remove(repo_id);
    }

    fn stamp(&self, repo: &CodeRepo) -> Option<Stamp> {
        let meta = fs::metadata(&repo.graph_path).ok()?;
        Some((meta.modified().ok(), meta.len()))
    }

    /// Answer without reading the file: the current index, or the known
    /// failure of exactly this version.
    fn known(
        &self,
        repo: &CodeRepo,
        stamp: Option<Stamp>,
    ) -> Option<Result<Arc<CodeGraphIndex>, CodeGraphError>> {
        let stamp = stamp?;
        let mut inner = locked(&self.inner);
        let position = inner
            .entries
            .iter()
            .position(|e| e.repo_id == repo.id && e.path == repo.graph_path);
        if let Some(position) = position {
            let entry = inner.entries.remove(position);
            let (current, index) = (entry.stamp == stamp, entry.index.clone());
            inner.entries.push(entry);
            if current {
                inner.errors.remove(&repo.id);
                return Some(Ok(index));
            }
        }
        let failed = match inner.errors.get(&repo.id) {
            Some((Some(failed), error)) if *failed == stamp => error.clone(),
            _ => return None,
        };
        Some(last_good(&inner, repo).ok_or(failed))
    }
}

fn last_good(inner: &Inner, repo: &CodeRepo) -> Option<Arc<CodeGraphIndex>> {
    inner
        .entries
        .iter()
        .find(|e| e.repo_id == repo.id && e.path == repo.graph_path)
        .map(|e| e.index.clone())
}
