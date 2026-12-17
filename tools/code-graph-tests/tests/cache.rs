mod common;

use std::fs;
use std::sync::Arc;

use common::{graph_repo, MINI};
use wiki_code_graph_tests::code_graph::cache::GraphCache;
use wiki_code_graph_tests::code_graph::model::CodeGraphError;

#[test]
fn reuses_index_until_file_changes() {
    let tmp = tempfile::tempdir().unwrap();
    let r = graph_repo(tmp.path(), "One", MINI);
    let c = GraphCache::new(3);
    assert!(Arc::ptr_eq(&c.get(&r).unwrap(), &c.get(&r).unwrap()));
    let bigger = MINI.replacen("\"nodes\": [", "\"nodes\": [{\"id\": \"extra\", \"label\": \"extra\"},", 1);
    assert_ne!(bigger, MINI);
    fs::write(&r.graph_path, bigger).unwrap();
    assert_eq!(c.get(&r).unwrap().meta().node_count, 13);
}

#[test]
fn keeps_last_good_index_on_parse_error() {
    let tmp = tempfile::tempdir().unwrap();
    let r = graph_repo(tmp.path(), "One", MINI);
    let c = GraphCache::new(3);
    assert_eq!(c.get(&r).unwrap().meta().node_count, 12);
    fs::write(&r.graph_path, "{\"nodes\": [").unwrap();
    assert_eq!(c.get(&r).unwrap().meta().node_count, 12);
    assert!(c.last_error(&r).is_some());
    fs::write(&r.graph_path, "{\"nodes\": [{").unwrap();
    assert!(c.last_error(&r).is_none(), "a newer version has not failed yet");
    assert_eq!(c.get(&r).unwrap().meta().node_count, 12);
    assert!(matches!(GraphCache::new(3).get(&r), Err(CodeGraphError::Parse(_))));
    fs::write(&r.graph_path, MINI).unwrap();
    assert_eq!(c.get(&r).unwrap().meta().node_count, 12);
    assert!(c.last_error(&r).is_none());
}

#[test]
fn evicts_least_recently_used() {
    let tmp = tempfile::tempdir().unwrap();
    let (a, b, d) = (
        graph_repo(tmp.path(), "a", MINI),
        graph_repo(tmp.path(), "b", MINI),
        graph_repo(tmp.path(), "d", MINI),
    );
    let c = GraphCache::new(2);
    let a1 = c.get(&a).unwrap();
    c.get(&b).unwrap();
    c.get(&d).unwrap();
    assert!(!Arc::ptr_eq(&a1, &c.get(&a).unwrap()));
}

#[test]
fn invalidate_forces_a_reload() {
    let tmp = tempfile::tempdir().unwrap();
    let r = graph_repo(tmp.path(), "One", MINI);
    let c = GraphCache::new(2);
    let first = c.get(&r).unwrap();
    c.invalidate(&r.id);
    assert!(!Arc::ptr_eq(&first, &c.get(&r).unwrap()));
}
