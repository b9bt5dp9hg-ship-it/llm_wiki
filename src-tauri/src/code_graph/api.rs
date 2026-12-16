//! Routes of the local API below `/api/v1/code`.
use serde_json::{json, Value};

use super::query::{ask, Answer, Failure};
use super::state::CodeGraphState;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodeRoute {
    Repos,
    Search,
    Node { repo: String },
    Path { repo: String },
    Dependents { repo: String },
}

pub fn parse_code_route(method: &str, parts: &[&str]) -> Option<CodeRoute> {
    let repo = |repo: &&str| repo.to_string();
    match (method, parts) {
        ("GET", ["code"]) => Some(CodeRoute::Repos),
        ("POST", ["code", "search"]) => Some(CodeRoute::Search),
        ("POST", ["code", id, "node"]) => Some(CodeRoute::Node { repo: repo(id) }),
        ("POST", ["code", id, "path"]) => Some(CodeRoute::Path { repo: repo(id) }),
        ("POST", ["code", id, "dependents"]) => Some(CodeRoute::Dependents { repo: repo(id) }),
        _ => None,
    }
}

/// HTTP status and JSON body. Errors look like everywhere else in the API:
/// `{ "ok": false, "error": … }`.
pub fn answer(state: &CodeGraphState, route: &CodeRoute, body: &str) -> (u16, Value) {
    let (question, repo) = match route {
        CodeRoute::Repos => return (200, json!({ "ok": true, "repos": state.list() })),
        CodeRoute::Search => ("search", None),
        CodeRoute::Node { repo } => ("node", Some(repo.as_str())),
        CodeRoute::Path { repo } => ("path", Some(repo.as_str())),
        CodeRoute::Dependents { repo } => ("dependents", Some(repo.as_str())),
    };
    let input: Value = match serde_json::from_str(body) {
        Ok(input) => input,
        Err(error) => return failed(400, format!("Invalid JSON: {error}")),
    };
    let repo = repo.or_else(|| {
        input.get("repo").and_then(Value::as_str).map(str::trim).filter(|repo| !repo.is_empty())
    });
    match ask(state, question, repo, &input) {
        Ok(Answer { text, mut data, .. }) => {
            data["ok"] = json!(true);
            data["text"] = json!(text);
            (200, data)
        }
        Err(Failure::Invalid(error)) => failed(400, error),
        Err(Failure::Missing(error)) => failed(404, error),
        Err(Failure::Ambiguous { text, candidates, total }) => {
            (409, json!({ "ok": false, "error": text, "candidates": candidates, "total": total }))
        }
        Err(Failure::Other(error)) => failed(500, error),
    }
}

fn failed(status: u16, error: String) -> (u16, Value) {
    (status, json!({ "ok": false, "error": error }))
}
