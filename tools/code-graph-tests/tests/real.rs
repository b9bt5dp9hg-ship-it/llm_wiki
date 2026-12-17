//! Opt-in check against real graphs:
//! CODE_GRAPH_REAL=/a/graph.json:/b/graph.json cargo test --release --test real -- --ignored --nocapture
use std::time::Instant;

use wiki_code_graph_tests::code_graph::index::CodeGraphIndex;

#[test]
#[ignore = "needs CODE_GRAPH_REAL"]
fn answers_stay_capped_on_real_graphs() {
    let paths = std::env::var("CODE_GRAPH_REAL").expect("CODE_GRAPH_REAL");
    let mut checked = 0;
    for path in std::env::split_paths(&paths) {
        let bytes = std::fs::read(&path).unwrap();
        let started = Instant::now();
        let g = CodeGraphIndex::from_json_bytes(&bytes).unwrap();
        let loaded = started.elapsed();
        let started = Instant::now();
        let o = g.overview(60);
        let overview = started.elapsed();
        assert!(o.links.len() <= 120);
        let hub = o.communities.iter().flat_map(|c| c.top.iter()).max_by_key(|n| n.degree).unwrap();
        let started = Instant::now();
        let around = g.neighborhood(&hub.id, 2, 400, None).unwrap();
        let neighborhood = started.elapsed();
        assert!(around.nodes.len() <= 400);
        let started = Instant::now();
        assert!(g.search("server", 50).len() <= 50);
        eprintln!(
            "graph {checked}: {} nodes, {} edges, {} skipped, {} areas · load {loaded:?} · overview {overview:?} · neighborhood {neighborhood:?} · search {:?}",
            g.meta().node_count, g.meta().edge_count, g.meta().skipped_edges, o.communities.len(), started.elapsed()
        );
        checked += 1;
    }
    assert!(checked > 0);
}
