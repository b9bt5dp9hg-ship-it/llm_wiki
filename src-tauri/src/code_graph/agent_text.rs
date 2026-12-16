//! Compact plain text for language models: one symbol per line, always with
//! its location and the id that the follow-up tools accept.
use super::model::{NodeDetail, NodeSummary, RepoHit, SubGraph};

const PER_GROUP: usize = 20;

fn location(node: &NodeSummary) -> String {
    match (&node.file, node.line) {
        (Some(file), Some(line)) => format!("{file}:{line}"),
        (Some(file), None) => file.clone(),
        _ => "no file".to_string(),
    }
}

fn line(node: &NodeSummary) -> String {
    format!("- {} [{}] {} id={}", node.label, node.kind, location(node), node.id)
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
        out.push_str(&format!("\narea: {area}"));
    }
    for group in &detail.relations {
        out.push_str(&format!("\n{} {} ({}):", group.direction, group.relation, group.total));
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
            nodes.iter().map(|n| n.label.as_str()).collect::<Vec<_>>().join(" → ")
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
