mod common;

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use common::{graph_repo, repo_at, write, MINI};
use wiki_code_graph_tests::code_graph::registry::{
    add_repo, discover_roots, head_commit, initial_repos, is_fresh, load_registry,
    read_built_at_commit_tail, remove_repo, repo_status, resolve_repo_file, save_registry,
};

#[test]
fn add_is_idempotent_and_ids_unique() {
    let tmp = tempfile::tempdir().unwrap();
    let (x, y) = (tmp.path().join("x/app"), tmp.path().join("y/app"));
    fs::create_dir_all(&x).unwrap();
    fs::create_dir_all(&y).unwrap();
    let mut repos = Vec::new();
    let r1 = add_repo(&mut repos, &x).unwrap();
    let r2 = add_repo(&mut repos, &x).unwrap();
    let r3 = add_repo(&mut repos, &y).unwrap();
    assert_eq!(repos.len(), 2);
    assert_eq!(r1.id, r2.id);
    assert_eq!((r1.id.as_str(), r3.id.as_str()), ("app", "app-2"));
    assert!(r1.graph_path.ends_with("graphify-out/graph.json"));
    assert!(remove_repo(&mut repos, "app"));
    assert!(!remove_repo(&mut repos, "app"));
    assert_eq!(repos.len(), 1);
}

#[test]
fn add_rejects_missing_folders() {
    let mut repos = Vec::new();
    assert!(add_repo(&mut repos, Path::new("/Shelf/gone")).is_err());
    assert!(repos.is_empty());
}

#[test]
fn registry_roundtrip_and_corrupt_file() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("nested/code-projects.json");
    let repos = vec![repo_at(Path::new("/Shelf/One"))];
    save_registry(&path, &repos).unwrap();
    assert_eq!(load_registry(&path), repos);
    fs::write(&path, "{").unwrap();
    assert!(load_registry(&path).is_empty());
    assert!(fs::read_dir(path.parent().unwrap()).unwrap().any(|e| e
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with("code-projects.json.broken-")));
}

#[test]
fn discovers_graphify_serve_roots_only() {
    let cfg = r#"{"mcpServers":{"g1":{"command":"/bin/lazy","args":["g1","--","/py","-m","graphify.serve","/Shelf/One/graphify-out/graph.json"],"env":{"TOKEN":"x"}},
        "other":{"command":"node","args":["/Shelf/x.js"]}},"projects":{"/Shelf":{"mcpServers":{"g2":{"command":"/py","args":["-m","graphify.serve","/Shelf/Two/graphify-out/graph.json"]}}}}}"#;
    assert_eq!(discover_roots(cfg), [PathBuf::from("/Shelf/One"), PathBuf::from("/Shelf/Two")]);
    assert!(discover_roots("kein json").is_empty());
    let repos = initial_repos(Some(cfg), |p| p == Path::new("/Shelf/One/graphify-out/graph.json"));
    assert_eq!(repos.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["One"]);
    assert!(initial_repos(None, |_| true).is_empty());
}

#[test]
fn status_marks_missing_root_and_missing_graph() {
    let gone = repo_status(&repo_at(Path::new("/Shelf/gone")));
    assert_eq!((gone.exists, gone.has_graph, gone.fresh), (false, false, None));
    let tmp = tempfile::tempdir().unwrap();
    let empty = repo_status(&repo_at(tmp.path()));
    assert_eq!((empty.exists, empty.has_graph), (true, false));
    let built = repo_status(&graph_repo(tmp.path(), "built", MINI));
    assert_eq!((built.exists, built.has_graph), (true, true));
    assert_eq!(built.built_at_commit.as_deref(), Some("abc1234"));
    assert!(built.graph_modified.unwrap() > 0);
}

#[test]
fn status_serializes_flat_camel_case() {
    let json = serde_json::to_value(repo_status(&repo_at(Path::new("/Shelf/gone")))).unwrap();
    for key in ["id", "name", "root", "graphPath", "exists", "hasGraph", "graphModified", "builtAtCommit", "headCommit", "fresh"] {
        assert!(json.get(key).is_some(), "{key}");
    }
}

#[test]
fn freshness_from_commits() {
    assert_eq!(is_fresh(Some("abc1234"), Some("abc1234f00d")), Some(true));
    assert_eq!(is_fresh(Some("abc1234"), Some("def5678")), Some(false));
    assert_eq!(is_fresh(None, Some("abc")), None);
    assert_eq!(is_fresh(Some(""), Some("abc")), None);
    let tmp = tempfile::tempdir().unwrap();
    let repo = graph_repo(tmp.path(), "One", MINI);
    assert_eq!(read_built_at_commit_tail(&repo.graph_path).as_deref(), Some("abc1234"));
}

#[test]
fn head_commit_reads_git() {
    let tmp = tempfile::tempdir().unwrap();
    let (git_dir, plain) = (tmp.path().join("git"), tmp.path().join("plain"));
    fs::create_dir_all(&plain).unwrap();
    write(&git_dir.join("a.txt"), "a");
    for args in [
        &["init", "-q"][..],
        &["add", "."],
        &["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "a"],
    ] {
        assert!(Command::new("git").arg("-C").arg(&git_dir).args(args).status().unwrap().success());
    }
    assert_eq!(head_commit(&git_dir).unwrap().len(), 40);
    assert!(head_commit(&plain).is_none());
}

#[cfg(unix)]
#[test]
fn resolve_repo_file_rejects_escape() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("repo");
    write(&root.join("a/b.ts"), "x");
    write(&tmp.path().join("secret.txt"), "x");
    std::os::unix::fs::symlink(tmp.path().join("secret.txt"), root.join("link-outside")).unwrap();
    assert!(resolve_repo_file(&root, "a/b.ts").unwrap().ends_with("a/b.ts"));
    for bad in ["../secret.txt", "/etc/hosts", "link-outside", "a/missing.ts", ""] {
        assert!(resolve_repo_file(&root, bad).is_err(), "{bad}");
    }
}
