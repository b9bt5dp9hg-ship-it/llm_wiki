mod common;

use std::fs;
use std::path::Path;

use common::{graph_repo, MINI};
use wiki_code_graph_tests::code_graph::state::{CodeGraphState, Lookup};

fn state(dir: &Path, graphs: &[&str]) -> CodeGraphState {
    let servers = graphs
        .iter()
        .map(|g| format!("\"{g}\":{{\"args\":[\"-m\",\"graphify.serve\",\"{}\"]}}", dir.join(g).join("graphify-out/graph.json").display()))
        .collect::<Vec<_>>()
        .join(",");
    let config = dir.join("config.json");
    fs::write(&config, format!("{{\"mcpServers\":{{{servers}}}}}")).unwrap();
    CodeGraphState::new(dir.join("data/code-projects.json"), Some(config))
}

#[test]
fn first_start_takes_over_known_graphs_once() {
    let tmp = tempfile::tempdir().unwrap();
    graph_repo(tmp.path(), "One", MINI);
    let s = state(tmp.path(), &["One", "Gone"]);
    assert_eq!(s.repo_names(), ["One"]);
    assert!(s.registry_path().exists());
    s.remove("one").unwrap();
    // A removed repository does not come back on the next start.
    assert!(state(tmp.path(), &["One"]).repo_names().is_empty());
}

#[test]
fn search_puts_exact_names_first_across_repositories() {
    let tmp = tempfile::tempdir().unwrap();
    graph_repo(tmp.path(), "One", MINI);
    graph_repo(
        tmp.path(),
        "Two",
        r#"{"nodes":[{"id":"u","label":"updateAll"},{"id":"a","label":"a"},{"id":"b","label":"b"},{"id":"c","label":"c"},{"id":"d","label":"d"}],
            "links":[{"source":"a","target":"u","relation":"calls"},{"source":"b","target":"u","relation":"calls"},{"source":"c","target":"u","relation":"calls"},{"source":"d","target":"u","relation":"calls"},{"source":"d","target":"u","relation":"uses"}]}"#,
    );
    let s = state(tmp.path(), &["One", "Two"]);
    let hits = s.search(None, "update", 10).unwrap();
    assert_eq!(
        hits.iter().map(|h| (h.repo_name.as_str(), h.node.id.as_str())).collect::<Vec<_>>(),
        [("One", "app_update"), ("One", "srv_update"), ("Two", "u")]
    );
    assert_eq!(s.search(Some("TWO"), "update", 10).unwrap().len(), 1);
    assert_eq!(s.search(None, "e", 500).unwrap().len().min(51), s.search(None, "e", 50).unwrap().len());
    assert_eq!(s.search(Some("nope"), "update", 10).unwrap_err(), "repo-missing");
}

#[test]
fn one_broken_graph_does_not_hide_the_others() {
    let tmp = tempfile::tempdir().unwrap();
    graph_repo(tmp.path(), "One", MINI);
    graph_repo(tmp.path(), "Two", "{");
    let s = state(tmp.path(), &["One", "Two"]);
    assert_eq!(s.search(None, "verifyPurchase", 10).unwrap().len(), 1);
    assert!(s.search(Some("two"), "x", 10).is_err());
    assert!(s.list().iter().any(|r| r.id == "two" && r.load_error.is_some()));
}

#[test]
fn lookups_use_stable_error_codes() {
    let tmp = tempfile::tempdir().unwrap();
    let one = graph_repo(tmp.path(), "One", MINI);
    let s = state(tmp.path(), &["One"]);
    assert!(matches!(s.lookup("one", "verifyPurchase").unwrap(), Lookup::Found(n) if n.id == "srv_verify"));
    assert!(matches!(s.lookup("one", "update").unwrap(), Lookup::Ambiguous(c) if c.len() == 2));
    assert_eq!(s.lookup("one", "nope").unwrap_err(), "not-found");
    assert_eq!(s.index("nope").err().unwrap(), "repo-missing");
    fs::remove_file(&one.graph_path).unwrap();
    assert_eq!(CodeGraphState::new(s.registry_path().to_path_buf(), None).index("one").err().unwrap(), "graph-missing");
}

#[test]
fn chat_context_only_for_known_code_names() {
    let tmp = tempfile::tempdir().unwrap();
    graph_repo(tmp.path(), "One", MINI);
    let s = state(tmp.path(), &["One"]);
    let t = s.chat_context("Wer ruft verifyPurchase auf?").unwrap();
    assert!(t.contains("server/verify.ts:3") && t.contains("in calls (1)") && t.contains("handleRequest"), "{t}");
    let t = s.chat_context("Was macht server/db.ts?").unwrap();
    assert!(t.contains("id=srv_update"), "{t}");
    let t = s.chat_context("Erklär `update`").unwrap();
    assert!(t.contains("id=app_update") && t.contains("id=srv_update"), "{t}");
    assert!(s.chat_context("Welche Fristen gelten im Mietrecht?").is_none());
    assert!(s.chat_context("Was ist unknownSymbol?").is_none());
}
