//! Compact plain text for language models: one symbol per line, always with
//! its location and the id that the follow-up tools accept.
use super::model::{NodeDetail, NodeSummary, RepoHit, SubGraph};
use super::probe::CODE_EXTENSIONS;

const PER_GROUP: usize = 20;
const MAX_FIELD_CHARS: usize = 200;

/// Text from a graph stays on its line and short: it may come from any repository.
fn clean(text: &str) -> String {
    let mut words = text.split_whitespace().collect::<Vec<_>>().join(" ");
    words.retain(|c| !c.is_control());
    match words.char_indices().nth(MAX_FIELD_CHARS) {
        Some((end, _)) => format!("{}…", &words[..end]),
        None => words,
    }
}

fn location(node: &NodeSummary) -> String {
    match (&node.file, node.line) {
        (Some(file), Some(line)) => format!("{}:{line}", clean(file)),
        (Some(file), None) => clean(file),
        _ => "no file".to_string(),
    }
}

fn line(node: &NodeSummary) -> String {
    format!("- {} [{}] {} id={}", clean(&node.label), clean(&node.kind), location(node), clean(&node.id))
}

pub fn format_hits(hits: &[RepoHit]) -> String {
    if hits.is_empty() {
        return "No code symbols found.".to_string();
    }
    hits.iter()
        .map(|hit| format!("{} repo={}", line(&hit.node), hit.repo_name))
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn format_detail(repo_name: &str, detail: &NodeDetail) -> String {
    let mut out = format!("{} repo={repo_name}", line(&detail.node));
    if let Some(area) = &detail.community_name {
        out.push_str(&format!("\narea: {}", clean(area)));
    }
    for group in &detail.relations {
        out.push_str(&format!("\n{} {} ({}):", group.direction, clean(&group.relation), group.total));
        let shown = group.nodes.len().min(PER_GROUP);
        for node in &group.nodes[..shown] {
            out.push_str(&format!("\n  {}", line(node)));
        }
        if group.total > shown {
            out.push_str(&format!("\n  … {} more", group.total - shown));
        }
    }
    out
}

/// Members without the node the question was about (always the first one).
pub fn format_subgraph(graph: &SubGraph) -> String {
    let others = graph.nodes.get(1..).unwrap_or_default();
    if others.is_empty() {
        return "Nothing in the graph depends on it.".to_string();
    }
    let mut out = others.iter().map(line).collect::<Vec<_>>().join("\n");
    if graph.truncated {
        out.push_str("\n… more were cut off");
    }
    out
}

pub fn format_path(path: Option<&[NodeSummary]>) -> String {
    match path {
        Some(nodes) if !nodes.is_empty() => {
            let names = nodes.iter().map(|n| clean(&n.label)).collect::<Vec<_>>().join(" → ");
            let steps = nodes.iter().map(line).collect::<Vec<_>>().join("\n");
            format!("{names}\n{steps}")
        }
        _ => "No path found.".to_string(),
    }
}

pub fn format_candidates(name: &str, nodes: &[NodeSummary]) -> String {
    let shown = nodes.iter().take(PER_GROUP).map(line).collect::<Vec<_>>().join("\n");
    format!("\"{name}\" is ambiguous ({} symbols). Repeat with one of these ids:\n{shown}", nodes.len())
}

pub fn routing_rules(repos: &[String]) -> String {
    if repos.is_empty() {
        return "- No code repositories are registered; answer from the wiki tools.\n".to_string();
    }
    format!(
        "- Code repositories with a code graph: {}.\n\
         - Questions about source code (functions, classes, files, callers, dependencies, impact of a change) go to code.search, then code.node, code.path or code.dependents with an id from the results. Do not use wiki.search for source code.\n\
         - Everything else goes to wiki.search and wiki.read_page.\n",
        repos.join(", ")
    )
}

/// Words of a question that can only be code: `quoted`, camelCase, snake_case,
/// calls with `()` and source file paths. Ordinary prose yields nothing.
pub fn code_terms(question: &str) -> Vec<String> {
    let mut terms: Vec<String> = Vec::new();
    for (position, part) in question.split('`').enumerate() {
        let quoted = position % 2 == 1 && question.matches('`').count() > position;
        for word in part.split_whitespace().filter(|w| !w.contains("://")) {
            let word = word.trim_start_matches(|c: char| !c.is_alphanumeric() && c != '_' && c != '.');
            let word = word.trim_end_matches(|c: char| !c.is_alphanumeric() && c != '_' && c != ')');
            let word = if word.ends_with("()") { word } else { word.trim_end_matches(')') };
            let word = word.trim_end_matches(|c: char| !c.is_alphanumeric() && !"_()".contains(c));
            if word.len() > 1 && (quoted || looks_like_code(word)) && !terms.iter().any(|t| t == word) {
                terms.push(word.to_string());
            }
        }
    }
    terms
}

fn looks_like_code(word: &str) -> bool {
    if word.ends_with("()") || is_source_path(word) {
        return true;
    }
    let chars: Vec<char> = word.chars().collect();
    let name = chars.iter().all(|c| c.is_alphanumeric() || *c == '_' || *c == '.');
    let snake = chars.windows(3).any(|w| w[0].is_alphanumeric() && w[1] == '_' && w[2].is_alphanumeric());
    let camel = chars.windows(2).any(|w| w[0].is_lowercase() && w[1].is_uppercase());
    name && (snake || camel)
}

pub fn is_source_path(word: &str) -> bool {
    word.rsplit_once('.').is_some_and(|(stem, extension)| {
        stem.chars().any(char::is_alphanumeric) && CODE_EXTENSIONS.contains(&extension)
    })
}
