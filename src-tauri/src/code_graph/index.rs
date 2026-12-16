//! In-memory index over one graphify `graph.json` (networkx node-link format).
//! Every query returns a capped answer so large graphs stay responsive.
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};

use serde::Deserialize;

use super::model::{
    parse_line, CodeGraphError, CommunityLink, CommunitySummary, EdgeView, GraphMeta, NodeDetail,
    NodeSummary, Overview, RelationGroup, Resolve, SubGraph,
};

/// Relations along which a change in the target can affect the source.
pub const AFFECTED_RELATIONS: [&str; 15] = [
    "calls",
    "indirect_call",
    "references",
    "imports",
    "imports_from",
    "dynamic_import",
    "re_exports",
    "inherits",
    "extends",
    "implements",
    "uses",
    "mixes_in",
    "embeds",
    "defines",
    "requires",
];

/// Structural relation that does not count towards a node's degree.
const CONTAINS: &str = "contains";
const COMMUNITY_TOP: usize = 5;

#[derive(Deserialize)]
struct RawGraph {
    nodes: Vec<RawNode>,
    #[serde(default)]
    links: Vec<RawEdge>,
    #[serde(default)]
    edges: Vec<RawEdge>,
    #[serde(default)]
    built_at_commit: Option<String>,
}

#[derive(Deserialize)]
struct RawNode {
    id: String,
    label: Option<String>,
    file_type: Option<String>,
    source_file: Option<String>,
    source_location: Option<String>,
    community: Option<u32>,
    community_name: Option<String>,
}

#[derive(Deserialize)]
struct RawEdge {
    source: String,
    target: String,
    #[serde(default)]
    relation: String,
}

struct Edge {
    source: usize,
    target: usize,
    relation: usize,
}

/// graphify labels functions `name()` and methods `.name()`; people and models
/// write just the name.
fn plain_name(label: &str) -> String {
    let label = label.trim();
    let label = label.strip_suffix("()").unwrap_or(label);
    label.strip_prefix('.').unwrap_or(label).to_lowercase()
}

/// Nodes are stored sorted by id, so a lower node index means a lower id and
/// "then by id" tie-breaks compare indices.
pub struct CodeGraphIndex {
    meta: GraphMeta,
    nodes: Vec<NodeSummary>,
    /// Lowercase names without graphify's call decoration, see `plain_name`.
    lower_labels: Vec<String>,
    lower_files: Vec<String>,
    by_id: HashMap<String, usize>,
    relations: Vec<String>,
    edges: Vec<Edge>,
    outgoing: Vec<Vec<usize>>,
    incoming: Vec<Vec<usize>>,
    /// Members per community, highest degree first.
    communities: BTreeMap<u32, Vec<usize>>,
    community_names: HashMap<u32, String>,
}

// The index is shared between threads behind an `Arc`.
const _: fn() = || {
    fn assert_send_sync<T: Send + Sync>() {}
    assert_send_sync::<CodeGraphIndex>();
};

impl CodeGraphIndex {
    pub fn from_json_bytes(bytes: &[u8]) -> Result<Self, CodeGraphError> {
        let raw: RawGraph =
            serde_json::from_slice(bytes).map_err(|e| CodeGraphError::Parse(e.to_string()))?;

        let mut raw_nodes = raw.nodes;
        raw_nodes.sort_by(|a, b| a.id.cmp(&b.id));
        raw_nodes.dedup_by(|later, first| later.id == first.id);

        let count = raw_nodes.len();
        let mut nodes = Vec::with_capacity(count);
        let mut lower_labels = Vec::with_capacity(count);
        let mut lower_files = Vec::with_capacity(count);
        let mut by_id = HashMap::with_capacity(count);
        let mut community_names = HashMap::new();
        for (index, node) in raw_nodes.into_iter().enumerate() {
            if let (Some(community), Some(name)) = (node.community, node.community_name) {
                community_names.entry(community).or_insert(name);
            }
            let label = node.label.unwrap_or_else(|| node.id.clone());
            lower_labels.push(plain_name(&label));
            lower_files.push(node.source_file.as_deref().unwrap_or("").to_lowercase());
            by_id.insert(node.id.clone(), index);
            nodes.push(NodeSummary {
                id: node.id,
                label,
                kind: node.file_type.unwrap_or_default(),
                file: node.source_file,
                line: node.source_location.as_deref().and_then(parse_line),
                community: node.community,
                degree: 0,
            });
        }

        let mut relations: Vec<String> = Vec::new();
        let mut relation_ids: HashMap<String, usize> = HashMap::new();
        let mut edges = Vec::new();
        let mut outgoing = vec![Vec::new(); count];
        let mut incoming = vec![Vec::new(); count];
        let mut skipped_edges = 0;
        for edge in raw.links.into_iter().chain(raw.edges) {
            let (Some(&source), Some(&target)) = (by_id.get(&edge.source), by_id.get(&edge.target))
            else {
                skipped_edges += 1;
                continue;
            };
            let relation = *relation_ids.entry(edge.relation).or_insert_with_key(|name| {
                relations.push(name.clone());
                relations.len() - 1
            });
            if relations[relation] != CONTAINS {
                nodes[source].degree += 1;
                nodes[target].degree += 1;
            }
            outgoing[source].push(edges.len());
            incoming[target].push(edges.len());
            edges.push(Edge { source, target, relation });
        }

        let mut communities: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
        for (index, node) in nodes.iter().enumerate() {
            if let Some(community) = node.community {
                communities.entry(community).or_default().push(index);
            }
        }
        for members in communities.values_mut() {
            members.sort_unstable_by_key(|&i| (Reverse(nodes[i].degree), i));
        }

        Ok(CodeGraphIndex {
            meta: GraphMeta {
                node_count: count,
                edge_count: edges.len(),
                skipped_edges,
                built_at_commit: raw.built_at_commit,
            },
            nodes,
            lower_labels,
            lower_files,
            by_id,
            relations,
            edges,
            outgoing,
            incoming,
            communities,
            community_names,
        })
    }

    pub fn meta(&self) -> &GraphMeta {
        &self.meta
    }

    /// Exact name, then name prefix, then name contains, then file path
    /// contains; ties by degree (descending), then id.
    pub fn search(&self, q: &str, limit: usize) -> Vec<NodeSummary> {
        self.search_ranked(q, limit).into_iter().map(|(_, node)| node).collect()
    }

    /// Like `search`, with the kind of match (0 is the exact name) so that hits
    /// from several graphs can be merged.
    pub fn search_ranked(&self, q: &str, limit: usize) -> Vec<(u8, NodeSummary)> {
        let q = plain_name(q);
        if q.is_empty() || limit == 0 {
            return Vec::new();
        }
        let mut hits: Vec<(u8, Reverse<u32>, usize)> = Vec::new();
        for (index, label) in self.lower_labels.iter().enumerate() {
            let tier = if *label == q {
                0
            } else if label.starts_with(&q) {
                1
            } else if label.contains(&q) {
                2
            } else if self.lower_files[index].contains(&q) {
                3
            } else {
                continue;
            };
            hits.push((tier, Reverse(self.nodes[index].degree), index));
        }
        hits.sort_unstable();
        hits.into_iter()
            .take(limit)
            .map(|(tier, _, index)| (tier, self.nodes[index].clone()))
            .collect()
    }

    /// Symbols of one source file, given its path or the end of it.
    pub fn in_file(&self, path: &str, limit: usize) -> Vec<NodeSummary> {
        let path = path.trim().trim_start_matches("./").to_lowercase();
        if path.is_empty() {
            return Vec::new();
        }
        let mut found: Vec<usize> = (0..self.nodes.len())
            .filter(|&i| {
                self.lower_files[i]
                    .strip_suffix(&path)
                    .is_some_and(|folder| folder.is_empty() || folder.ends_with('/'))
            })
            .collect();
        found.sort_unstable_by_key(|&i| self.rank(i));
        found.into_iter().take(limit).map(|i| self.nodes[i].clone()).collect()
    }

    /// An exact id wins; otherwise the case-insensitive exact name decides.
    pub fn resolve(&self, id_or_label: &str) -> Resolve {
        if let Some(&index) = self.by_id.get(id_or_label) {
            return Resolve::One(self.nodes[index].clone());
        }
        let q = plain_name(id_or_label);
        let mut matches: Vec<usize> = (0..self.nodes.len())
            .filter(|&i| !q.is_empty() && self.lower_labels[i] == q)
            .collect();
        // Written out exactly as in the graph, `.save()` means the method only.
        let written = id_or_label.trim();
        if matches.iter().filter(|&&i| self.nodes[i].label == written).count() == 1 {
            matches.retain(|&i| self.nodes[i].label == written);
        }
        matches.sort_unstable_by_key(|&i| self.rank(i));
        match matches.len() {
            0 => Resolve::NotFound,
            1 => Resolve::One(self.nodes[matches[0]].clone()),
            _ => Resolve::Many(matches.into_iter().map(|i| self.nodes[i].clone()).collect()),
        }
    }

    /// Neighbors grouped by direction ("out" before "in") and relation name;
    /// each group holds at most `per_group` nodes.
    pub fn node(&self, id: &str, per_group: usize) -> Option<NodeDetail> {
        let index = *self.by_id.get(id)?;
        let mut groups: BTreeMap<(u8, &str), Vec<usize>> = BTreeMap::new();
        for &e in &self.outgoing[index] {
            let edge = &self.edges[e];
            groups
                .entry((0, self.relations[edge.relation].as_str()))
                .or_default()
                .push(edge.target);
        }
        for &e in &self.incoming[index] {
            let edge = &self.edges[e];
            groups
                .entry((1, self.relations[edge.relation].as_str()))
                .or_default()
                .push(edge.source);
        }
        let relations = groups
            .into_iter()
            .map(|((direction, relation), mut members)| {
                members.sort_unstable_by_key(|&i| self.rank(i));
                RelationGroup {
                    relation: relation.to_string(),
                    direction: if direction == 0 { "out" } else { "in" }.to_string(),
                    total: members.len(),
                    nodes: members
                        .into_iter()
                        .take(per_group)
                        .map(|i| self.nodes[i].clone())
                        .collect(),
                }
            })
            .collect();
        let node = self.nodes[index].clone();
        Some(NodeDetail {
            community_name: node.community.map(|c| self.community_name(c)),
            node,
            relations,
        })
    }

    /// Undirected neighborhood up to `depth` hops, at most `limit` nodes.
    /// With `relations`, only those relations are followed and returned.
    pub fn neighborhood(
        &self,
        id: &str,
        depth: u8,
        limit: usize,
        relations: Option<&[String]>,
    ) -> Option<SubGraph> {
        let start = *self.by_id.get(id)?;
        let mask: Option<Vec<bool>> = relations.map(|wanted| {
            self.relations
                .iter()
                .map(|r| wanted.iter().any(|w| w == r))
                .collect()
        });
        let allowed = |relation: usize| mask.as_ref().map_or(true, |m| m[relation]);
        let (order, truncated) = self.reach(start, depth, limit, |u, next| {
            for &e in &self.outgoing[u] {
                if allowed(self.edges[e].relation) {
                    next.push(self.edges[e].target);
                }
            }
            for &e in &self.incoming[u] {
                if allowed(self.edges[e].relation) {
                    next.push(self.edges[e].source);
                }
            }
        });
        Some(self.subgraph(order, truncated, allowed))
    }

    /// Members of one community, highest degree first, at most `limit`.
    pub fn community(&self, id: u32, limit: usize) -> Option<SubGraph> {
        let members = self.communities.get(&id)?;
        let order = members.iter().take(limit).copied().collect();
        Some(self.subgraph(order, members.len() > limit, |_| true))
    }

    /// All communities by size; links only between the `max_linked` largest,
    /// at most `2 * max_linked`, heaviest first.
    pub fn overview(&self, max_linked: usize) -> Overview {
        let mut ranked: Vec<(u32, &Vec<usize>)> =
            self.communities.iter().map(|(&id, members)| (id, members)).collect();
        ranked.sort_unstable_by_key(|&(id, members)| (Reverse(members.len()), id));

        let communities = ranked
            .iter()
            .map(|&(id, members)| CommunitySummary {
                id,
                name: self.community_name(id),
                size: members.len(),
                top: members
                    .iter()
                    .take(COMMUNITY_TOP)
                    .map(|&i| self.nodes[i].clone())
                    .collect(),
            })
            .collect();

        let linked: HashSet<u32> = ranked.iter().take(max_linked).map(|&(id, _)| id).collect();
        let mut weights: HashMap<(u32, u32), u32> = HashMap::new();
        for edge in &self.edges {
            let (Some(a), Some(b)) = (
                self.nodes[edge.source].community,
                self.nodes[edge.target].community,
            ) else {
                continue;
            };
            if a != b && linked.contains(&a) && linked.contains(&b) {
                *weights.entry((a.min(b), a.max(b))).or_default() += 1;
            }
        }
        let mut links: Vec<CommunityLink> = weights
            .into_iter()
            .map(|((a, b), weight)| CommunityLink { a, b, weight })
            .collect();
        links.sort_unstable_by_key(|l| (Reverse(l.weight), l.a, l.b));
        links.truncate(max_linked.saturating_mul(2));

        Overview {
            meta: self.meta.clone(),
            communities,
            links,
        }
    }

    /// Shortest path by breadth-first search over all relations, neighbors in
    /// id order. Directed follows source to target only.
    pub fn path(&self, from: &str, to: &str, directed: bool) -> Option<Vec<NodeSummary>> {
        let start = *self.by_id.get(from)?;
        let goal = *self.by_id.get(to)?;
        if start == goal {
            return Some(vec![self.nodes[start].clone()]);
        }
        let mut previous: HashMap<usize, usize> = HashMap::from([(start, start)]);
        let mut queue = VecDeque::from([start]);
        let mut next = Vec::new();
        while let Some(u) = queue.pop_front() {
            next.clear();
            next.extend(self.outgoing[u].iter().map(|&e| self.edges[e].target));
            if !directed {
                next.extend(self.incoming[u].iter().map(|&e| self.edges[e].source));
            }
            next.sort_unstable();
            next.dedup();
            for &v in &next {
                if previous.contains_key(&v) {
                    continue;
                }
                previous.insert(v, u);
                if v == goal {
                    let mut path = vec![goal];
                    let mut current = goal;
                    while current != start {
                        current = previous[&current];
                        path.push(current);
                    }
                    path.reverse();
                    return Some(path.into_iter().map(|i| self.nodes[i].clone()).collect());
                }
                queue.push_back(v);
            }
        }
        None
    }

    /// Nodes that may be affected by a change to `id`: walks incoming edges
    /// whose relation is in `AFFECTED_RELATIONS`.
    pub fn dependents(&self, id: &str, depth: u8, limit: usize) -> Option<SubGraph> {
        let start = *self.by_id.get(id)?;
        let affected: Vec<bool> = self
            .relations
            .iter()
            .map(|r| AFFECTED_RELATIONS.contains(&r.as_str()))
            .collect();
        let (order, truncated) = self.reach(start, depth, limit, |u, next| {
            for &e in &self.incoming[u] {
                if affected[self.edges[e].relation] {
                    next.push(self.edges[e].source);
                }
            }
        });
        Some(self.subgraph(order, truncated, |relation| affected[relation]))
    }

    fn rank(&self, index: usize) -> (Reverse<u32>, usize) {
        (Reverse(self.nodes[index].degree), index)
    }

    fn community_name(&self, id: u32) -> String {
        self.community_names
            .get(&id)
            .cloned()
            .unwrap_or_else(|| format!("Bereich {id}"))
    }

    /// Breadth-first walk from `start`. Returns `start` followed by the reached
    /// nodes, nearer hops first, then by degree and id, capped at `limit`
    /// nodes, and whether anything was cut off.
    fn reach(
        &self,
        start: usize,
        depth: u8,
        limit: usize,
        mut neighbors: impl FnMut(usize, &mut Vec<usize>),
    ) -> (Vec<usize>, bool) {
        let mut seen = HashSet::from([start]);
        let mut frontier = vec![start];
        let mut reached: Vec<(u8, usize)> = Vec::new();
        let mut next = Vec::new();
        for hop in 1..=depth {
            let mut following = Vec::new();
            for &u in &frontier {
                next.clear();
                neighbors(u, &mut next);
                for &v in &next {
                    if seen.insert(v) {
                        reached.push((hop, v));
                        following.push(v);
                    }
                }
            }
            if following.is_empty() {
                break;
            }
            frontier = following;
        }
        reached.sort_unstable_by_key(|&(hop, v)| (hop, self.rank(v)));
        let keep = limit.saturating_sub(1);
        let truncated = reached.len() > keep;
        let mut order = vec![start];
        order.extend(reached.into_iter().take(keep).map(|(_, v)| v));
        (order, truncated)
    }

    /// Nodes in the given order plus the allowed edges between them.
    fn subgraph(
        &self,
        order: Vec<usize>,
        truncated: bool,
        allowed: impl Fn(usize) -> bool,
    ) -> SubGraph {
        let included: HashSet<usize> = order.iter().copied().collect();
        let mut edges = Vec::new();
        for &u in &order {
            for &e in &self.outgoing[u] {
                let edge = &self.edges[e];
                if included.contains(&edge.target) && allowed(edge.relation) {
                    edges.push(EdgeView {
                        source: self.nodes[edge.source].id.clone(),
                        target: self.nodes[edge.target].id.clone(),
                        relation: self.relations[edge.relation].clone(),
                    });
                }
            }
        }
        SubGraph {
            nodes: order.into_iter().map(|i| self.nodes[i].clone()).collect(),
            edges,
            truncated,
        }
    }
}
