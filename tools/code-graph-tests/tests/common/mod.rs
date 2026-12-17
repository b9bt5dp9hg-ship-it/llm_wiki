//! Shared helpers: every path is synthetic or inside a temporary directory.
#![allow(dead_code)]
use std::fs;
use std::path::{Path, PathBuf};

use wiki_code_graph_tests::code_graph::index::CodeGraphIndex;
use wiki_code_graph_tests::code_graph::registry::CodeRepo;

pub const MINI: &str = include_str!("../../fixtures/mini-graph.json");

pub fn mini() -> CodeGraphIndex {
    CodeGraphIndex::from_json_bytes(MINI.as_bytes()).unwrap()
}

pub fn repo_at(root: &Path) -> CodeRepo {
    CodeRepo {
        id: root.file_name().unwrap().to_string_lossy().to_lowercase(),
        name: root.file_name().unwrap().to_string_lossy().into_owned(),
        root: root.to_path_buf(),
        graph_path: root.join("graphify-out/graph.json"),
    }
}

/// Creates `<base>/<name>/graphify-out/graph.json` with the given content.
pub fn graph_repo(base: &Path, name: &str, graph: &str) -> CodeRepo {
    let root = base.join(name);
    write(&root.join("graphify-out/graph.json"), graph);
    repo_at(&root)
}

pub fn write(path: &Path, content: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, content).unwrap();
}

#[cfg(unix)]
pub fn script(path: &Path, body: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt;
    write(path, &format!("#!/bin/sh\n{body}\n"));
    fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    path.to_path_buf()
}
