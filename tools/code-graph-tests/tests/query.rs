mod common;

use std::path::Path;

use common::{graph_repo, MINI};
use serde_json::{json, Value};
use wiki_code_graph_tests::code_graph::api::{answer, CodeRoute};
use wiki_code_graph_tests::code_graph::query::{run_tool, CODE_TOOLS};
use wiki_code_graph_tests::code_graph::state::CodeGraphState;

fn state(dir: &Path, names: &[&str]) -> CodeGraphState {
    let s = CodeGraphState::new(dir.join("code-projects.json"), None);
    for name in names {
        graph_repo(dir, name, MINI);
        s.add(&dir.join(name)).unwrap();
    }
    s
}

#[test]
fn agent_tools_answer_with_text() {
    let tmp = tempfile::tempdir().unwrap();
    let s = state(tmp.path(), &["One", "Two"]);
    let hits = run_tool(&s, "code.search", &json!({"query": "verify", "repo": "one"})).unwrap();
    assert!(hits.found && hits.text.contains("server/verify.ts:3") && hits.text.contains("repo=One"), "{}", hits.text);
    let node = run_tool(&s, "code.node", &json!({"repo": "One", "id": "verifyPurchase"})).unwrap();
    assert!(node.text.contains("in calls (1)"), "{}", node.text);
    let path = run_tool(&s, "code.path", &json!({"repo": "one", "from": "app_main", "to": "srv_verify", "directed": true})).unwrap();
    assert!(path.text.starts_with("main → update → handleRequest → verifyPurchase\n"), "{}", path.text);
    let deps = run_tool(&s, "code.dependents", &json!({"repo": "one", "id": "srv_handle", "depth": 9})).unwrap();
    assert!(deps.found && deps.text.contains("app_update"), "{}", deps.text);
    assert!(CODE_TOOLS.iter().all(|tool| tool.starts_with("code.")) && CODE_TOOLS.len() == 4);
}

#[test]
fn ambiguous_names_come_back_as_candidates_for_agents() {
    let tmp = tempfile::tempdir().unwrap();
    let s = state(tmp.path(), &["One"]);
    let t = run_tool(&s, "code.node", &json!({"repo": "one", "id": "update"})).unwrap().text;
    assert!(t.contains("id=app_update") && t.contains("id=srv_update"), "{t}");
}

#[test]
fn agent_errors_name_the_way_out() {
    let tmp = tempfile::tempdir().unwrap();
    let s = state(tmp.path(), &["One", "Two"]);
    let fails = |tool: &str, input: Value| run_tool(&s, tool, &input).unwrap_err();
    assert!(fails("code.node", json!({"id": "main"})).contains("One, Two"));
    assert!(fails("code.search", json!({"query": "x", "repo": "nope"})).contains("One, Two"));
    assert!(fails("code.node", json!({"repo": "one", "id": "nothing"})).contains("code.search"));
    assert!(fails("code.search", json!({"query": "  "})).contains("query"));
    assert!(fails("code.unknown", json!({})).contains("code.unknown"));
    // With a single repository there is nothing to choose.
    let single = tempfile::tempdir().unwrap();
    assert!(run_tool(&state(single.path(), &["One"]), "code.node", &json!({"id": "main"})).is_ok());
    assert!(!run_tool(&s, "code.search", &json!({"query": "zzz"})).unwrap().found);
}

#[test]
fn api_answers_with_data_and_status() {
    let tmp = tempfile::tempdir().unwrap();
    let s = state(tmp.path(), &["One"]);
    let one = || "one".to_string();
    let (status, body) = answer(&s, &CodeRoute::Repos, "");
    assert_eq!((status, &body["ok"], &body["repos"][0]["id"]), (200, &json!(true), &json!("one")));
    let (status, body) = answer(&s, &CodeRoute::Search, r#"{"query":"verify","topK":1}"#);
    assert_eq!((status, &body["results"][0]["node"]["id"]), (200, &json!("srv_verify")));
    assert!(body["text"].as_str().unwrap().contains("verifyPurchase"));
    let (status, body) = answer(&s, &CodeRoute::Node { repo: one() }, r#"{"id":"update"}"#);
    assert_eq!((status, &body["ok"], body["candidates"].as_array().unwrap().len()), (409, &json!(false), 2));
    assert!(body["error"].as_str().unwrap().contains("id=app_update"));
    let (status, body) = answer(&s, &CodeRoute::Node { repo: one() }, r#"{"id":"srv_verify"}"#);
    assert_eq!((status, &body["detail"]["node"]["line"]), (200, &json!(3)));
    let (status, body) = answer(&s, &CodeRoute::Path { repo: one() }, r#"{"from":"lonely","to":"srv_verify"}"#);
    assert_eq!((status, &body["path"]), (200, &Value::Null));
    let (status, body) = answer(&s, &CodeRoute::Dependents { repo: one() }, r#"{"id":"srv_handle"}"#);
    assert_eq!((status, &body["graph"]["nodes"][0]["id"]), (200, &json!("srv_handle")));
    assert_eq!(answer(&s, &CodeRoute::Search, "{").0, 400);
    assert_eq!(answer(&s, &CodeRoute::Search, r#"{"query":""}"#).0, 400);
    assert_eq!(answer(&s, &CodeRoute::Node { repo: "nope".into() }, r#"{"id":"x"}"#).0, 404);
    assert_eq!(answer(&s, &CodeRoute::Node { repo: one() }, r#"{"id":"nothing"}"#).0, 404);
}

#[test]
fn very_common_names_return_a_capped_list() {
    let tmp = tempfile::tempdir().unwrap();
    let nodes: Vec<_> = (0..300).map(|i| json!({"id": format!("n{i}"), "label": "main()", "file_type": "code"})).collect();
    common::graph_repo(tmp.path(), "One", &json!({"nodes": nodes, "links": []}).to_string());
    let s = CodeGraphState::new(tmp.path().join("code-projects.json"), None);
    s.add(&tmp.path().join("One")).unwrap();
    let (status, body) = answer(&s, &CodeRoute::Node { repo: "one".into() }, r#"{"id":"main"}"#);
    assert_eq!((status, body["candidates"].as_array().unwrap().len(), &body["total"]), (409, 50, &json!(300)));
    assert!(body["error"].as_str().unwrap().contains("300"));
}
