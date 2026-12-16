use std::collections::HashSet;
use std::fmt::Write as _;
use std::time::Instant;

use wiki_code_graph_tests::code_graph::index::CodeGraphIndex;

const RELATIONS: [&str; 4] = ["calls", "imports", "contains", "references"];
/// A quarter of all edges point at these few nodes, so the graph has hubs
/// like real code graphs (shared helpers, entry points).
const HUBS: u64 = 100;

struct Lcg(u64);

impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        self.0 >> 33
    }
}

/// Deterministic node-link graph in the shape graphify writes.
fn synthetic(nodes: usize, edges: usize, communities: u32, seed: u64) -> Vec<u8> {
    let mut rng = Lcg(seed);
    let mut out = String::with_capacity(nodes * 160 + edges * 80);
    out.push_str("{\"directed\":false,\"multigraph\":false,\"graph\":{},\"nodes\":[");
    for i in 0..nodes {
        let community = rng.next() % u64::from(communities);
        if i > 0 {
            out.push(',');
        }
        write!(
            out,
            "{{\"id\":\"n{i}\",\"label\":\"sym{}\",\"file_type\":\"code\",\"source_file\":\"src/m{}.ts\",\"source_location\":\"L{}\",\"community\":{community},\"community_name\":\"area {community}\"}}",
            i % 3000,
            i % 900,
            i % 500 + 1
        )
        .unwrap();
    }
    out.push_str("],\"links\":[");
    let n = nodes as u64;
    for k in 0..edges {
        let source = rng.next() % n;
        let mut target = if rng.next() % 4 == 0 { rng.next() % HUBS } else { rng.next() % n };
        if target == source {
            target = (target + 1) % n;
        }
        if k > 0 {
            out.push(',');
        }
        write!(
            out,
            "{{\"source\":\"n{source}\",\"target\":\"n{target}\",\"relation\":\"{}\",\"confidence\":\"EXTRACTED\"}}",
            RELATIONS[k % RELATIONS.len()]
        )
        .unwrap();
    }
    out.push_str("],\"built_at_commit\":\"0000000\"}");
    out.into_bytes()
}

#[test]
fn large_graph_stays_capped() {
    let bytes = synthetic(22_000, 59_000, 618, 7);
    let started = Instant::now();
    let g = CodeGraphIndex::from_json_bytes(&bytes).unwrap();
    eprintln!(
        "loaded {} nodes, {} edges ({} bytes) in {:?}",
        g.meta().node_count,
        g.meta().edge_count,
        bytes.len(),
        started.elapsed()
    );
    assert_eq!((g.meta().node_count, g.meta().skipped_edges), (22_000, 0));

    let o = g.overview(60);
    assert_eq!(o.communities.len(), 618);
    assert!(o.links.len() <= 120, "{} links", o.links.len());
    let largest: HashSet<u32> = o.communities.iter().take(60).map(|c| c.id).collect();
    assert!(o
        .links
        .iter()
        .all(|l| largest.contains(&l.a) && largest.contains(&l.b)));

    // Every node has a community, so the highest degree over all community
    // tops is the highest degree in the graph.
    let hub = o
        .communities
        .iter()
        .flat_map(|c| c.top.iter())
        .max_by_key(|n| n.degree)
        .unwrap();
    let s = g.neighborhood(&hub.id, 2, 400, None).unwrap();
    assert!(s.nodes.len() <= 400, "{} nodes", s.nodes.len());
    assert!(s.truncated);
    assert_eq!(s.nodes[0].id, hub.id);

    assert!(g.search("sym1", 50).len() <= 50);
}
