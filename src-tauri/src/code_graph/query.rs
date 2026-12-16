//! The four questions agents may ask about code, shared by the chat agent and
//! the local API. Answers carry text for a model and data for programs.
use serde_json::{json, Value};

use super::agent_text::{format_candidates, format_detail, format_hits, format_path, format_subgraph};
use super::model::NodeSummary;
use super::registry::CodeRepo;
use super::state::{CodeGraphState, Lookup, GRAPH_MISSING, MAX_HITS, NOT_FOUND, REPO_MISSING};

pub const CODE_TOOLS: [&str; 4] = ["code.search", "code.node", "code.path", "code.dependents"];
const DEFAULT_HITS: usize = 10;
const DETAIL_NODES: usize = 50;
const DEPENDENT_NODES: usize = 100;
const MAX_DEPTH: usize = 3;

#[derive(Debug, Clone, PartialEq)]
pub struct Answer {
    pub text: String,
    /// False for an empty result, so agents can tell it from evidence.
    pub found: bool,
    /// Response fields besides `text`.
    pub data: Value,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Failure {
    Invalid(String),
    Missing(String),
    /// `candidates` are capped, `total` is not.
    Ambiguous { text: String, candidates: Vec<NodeSummary>, total: usize },
    Other(String),
}

/// Runs one of `CODE_TOOLS`. An ambiguous name is an answer, not an error.
pub fn run_tool(state: &CodeGraphState, tool: &str, input: &Value) -> Result<Answer, String> {
    let Some(question) = CODE_TOOLS.contains(&tool).then(|| &tool["code.".len()..]) else {
        return Err(format!("Unknown code tool: {tool}"));
    };
    match ask(state, question, text(input, "repo"), input) {
        Ok(answer) => Ok(answer),
        Err(Failure::Ambiguous { text, candidates, total }) => {
            Ok(Answer { text, found: true, data: json!({ "candidates": candidates, "total": total }) })
        }
        Err(Failure::Invalid(error) | Failure::Missing(error) | Failure::Other(error)) => Err(error),
    }
}

/// `question` is `search`, `node`, `path` or `dependents`.
pub fn ask(
    state: &CodeGraphState,
    question: &str,
    repo: Option<&str>,
    input: &Value,
) -> Result<Answer, Failure> {
    if question == "search" {
        return search(state, repo, input);
    }
    let repo = choose_repo(state, repo)?;
    let index = state.index(&repo.id).map_err(|code| explain(state, &code, &repo.name))?;
    let flag = |key: &str| input.get(key).and_then(Value::as_bool);
    match question {
        "node" => {
            let node = resolve(state, &repo, input, "id")?;
            let detail = index.node(&node.id, DETAIL_NODES).ok_or_else(|| missing(&node.id, &repo))?;
            Ok(Answer { text: format_detail(&repo.name, &detail), found: true, data: json!({ "detail": detail }) })
        }
        "path" => {
            let from = resolve(state, &repo, input, "from")?;
            let to = resolve(state, &repo, input, "to")?;
            let path = index.path(&from.id, &to.id, flag("directed").unwrap_or(true));
            Ok(Answer { text: format_path(path.as_deref()), found: path.is_some(), data: json!({ "path": path }) })
        }
        "dependents" => {
            let node = resolve(state, &repo, input, "id")?;
            let depth = number(input, "depth").unwrap_or(1).clamp(1, MAX_DEPTH) as u8;
            let graph = index
                .dependents(&node.id, depth, DEPENDENT_NODES)
                .ok_or_else(|| missing(&node.id, &repo))?;
            Ok(Answer {
                text: format_subgraph(&graph),
                found: graph.nodes.len() > 1,
                data: json!({ "graph": graph }),
            })
        }
        other => Err(Failure::Invalid(format!("Unknown code question: {other}"))),
    }
}

fn search(state: &CodeGraphState, repo: Option<&str>, input: &Value) -> Result<Answer, Failure> {
    let query = required(input, "query")?;
    let limit = number(input, "topK").or_else(|| number(input, "top_k")).unwrap_or(DEFAULT_HITS);
    let hits = state
        .search(repo, query, limit.clamp(1, MAX_HITS))
        .map_err(|code| explain(state, &code, repo.unwrap_or_default()))?;
    Ok(Answer { text: format_hits(&hits), found: !hits.is_empty(), data: json!({ "results": hits }) })
}

fn choose_repo(state: &CodeGraphState, repo: Option<&str>) -> Result<CodeRepo, Failure> {
    let names = state.repo_names();
    match (repo, names.as_slice()) {
        (Some(key), _) => state.repo(key).map_err(|code| explain(state, &code, key)),
        (None, [only]) => state.repo(only).map_err(|code| explain(state, &code, only)),
        (None, _) => Err(Failure::Invalid(format!("repo is required. {}", registered(&names)))),
    }
}

fn resolve(
    state: &CodeGraphState,
    repo: &CodeRepo,
    input: &Value,
    key: &str,
) -> Result<NodeSummary, Failure> {
    let name = required(input, key)?;
    match state.lookup(&repo.id, name) {
        Ok(Lookup::Found(node)) => Ok(node),
        Ok(Lookup::Ambiguous(mut candidates)) => {
            let (text, total) = (format_candidates(name, &candidates), candidates.len());
            candidates.truncate(MAX_HITS);
            Err(Failure::Ambiguous { text, candidates, total })
        }
        Err(code) if code == NOT_FOUND => Err(missing(name, repo)),
        Err(code) => Err(explain(state, &code, &repo.name)),
    }
}

fn missing(name: &str, repo: &CodeRepo) -> Failure {
    Failure::Missing(format!(
        "\"{name}\" is not in the code graph of {}. Find the right name with code.search.",
        repo.name
    ))
}

fn registered(names: &[String]) -> String {
    if names.is_empty() {
        "No code repositories are registered.".to_string()
    } else {
        format!("Registered code repositories: {}.", names.join(", "))
    }
}

fn explain(state: &CodeGraphState, code: &str, repo: &str) -> Failure {
    match code {
        REPO_MISSING => {
            Failure::Missing(format!("Unknown code repository \"{repo}\". {}", registered(&state.repo_names())))
        }
        GRAPH_MISSING => Failure::Missing(format!(
            "{repo} has no code graph yet. It can be created in the Code area of LLM Wiki."
        )),
        other => Failure::Other(other.to_string()),
    }
}

fn text<'a>(input: &'a Value, key: &str) -> Option<&'a str> {
    input.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

fn required<'a>(input: &'a Value, key: &str) -> Result<&'a str, Failure> {
    text(input, key).ok_or_else(|| Failure::Invalid(format!("{key} is required")))
}

fn number(input: &Value, key: &str) -> Option<usize> {
    input.get(key).and_then(Value::as_u64).map(|n| usize::try_from(n).unwrap_or(usize::MAX))
}
