//! Output types of the code graph reader. Everything here is serialized to the
//! frontend in camelCase; nothing depends on Tauri or the filesystem.
use std::fmt;

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodeGraphError {
    Io(String),
    Parse(String),
}

impl fmt::Display for CodeGraphError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CodeGraphError::Io(message) => write!(f, "could not read graph.json: {message}"),
            CodeGraphError::Parse(message) => write!(f, "could not parse graph.json: {message}"),
        }
    }
}

impl std::error::Error for CodeGraphError {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeSummary {
    pub id: String,
    pub label: String,
    pub kind: String,
    pub file: Option<String>,
    pub line: Option<u32>,
    pub community: Option<u32>,
    /// Incident edges, not counting `contains`.
    pub degree: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EdgeView {
    pub source: String,
    pub target: String,
    pub relation: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubGraph {
    pub nodes: Vec<NodeSummary>,
    pub edges: Vec<EdgeView>,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommunitySummary {
    pub id: u32,
    pub name: String,
    pub size: usize,
    /// At most five members, highest degree first.
    pub top: Vec<NodeSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommunityLink {
    /// Always `a < b`.
    pub a: u32,
    pub b: u32,
    pub weight: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphMeta {
    pub node_count: usize,
    pub edge_count: usize,
    /// Edges whose source or target is not a known node.
    pub skipped_edges: usize,
    pub built_at_commit: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    pub meta: GraphMeta,
    pub communities: Vec<CommunitySummary>,
    pub links: Vec<CommunityLink>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelationGroup {
    pub relation: String,
    /// `"out"` when the node is the edge source, `"in"` when it is the target.
    pub direction: String,
    /// Size of the whole group; `nodes` may be capped.
    pub total: usize,
    pub nodes: Vec<NodeSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeDetail {
    pub node: NodeSummary,
    pub community_name: Option<String>,
    pub relations: Vec<RelationGroup>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepoHit {
    pub repo_id: String,
    pub repo_name: String,
    pub node: NodeSummary,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Resolve {
    One(NodeSummary),
    Many(Vec<NodeSummary>),
    NotFound,
}

/// First line number of a graphify location such as `L185` or `L10-L20`.
pub fn parse_line(loc: &str) -> Option<u32> {
    let rest = loc.trim();
    let rest = rest.strip_prefix('L').unwrap_or(rest);
    let digits = rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len());
    rest[..digits].parse().ok()
}
