use wiki_code_graph_tests::code_graph::index::CodeGraphIndex;
use wiki_code_graph_tests::code_graph::model::{parse_line, CodeGraphError, NodeSummary, Resolve};

fn mini() -> CodeGraphIndex {
    CodeGraphIndex::from_json_bytes(include_bytes!("../fixtures/mini-graph.json")).unwrap()
}

fn ids(nodes: &[NodeSummary]) -> Vec<&str> {
    nodes.iter().map(|n| n.id.as_str()).collect()
}

fn sorted(mut ids: Vec<&str>) -> Vec<&str> {
    ids.sort_unstable();
    ids
}

#[test]
fn loads_mini_graph() {
    let m = mini().meta().clone();
    assert_eq!((m.node_count, m.edge_count, m.skipped_edges), (12, 12, 0));
    assert_eq!(m.built_at_commit.as_deref(), Some("abc1234"));
}

#[test]
fn parses_line_numbers() {
    assert_eq!(parse_line("L185"), Some(185));
    assert_eq!(parse_line("L10-L20"), Some(10));
    assert_eq!(parse_line(""), None);
    assert_eq!(parse_line("abc"), None);
}

#[test]
fn search_disambiguates_by_file() {
    let h = mini().search("UPD", 10);
    assert_eq!(ids(&h), ["app_update", "srv_update"]);
    assert_eq!((h[0].file.as_deref(), h[0].line), (Some("client/app.ts"), Some(40)));
    assert_eq!(h[1].file.as_deref(), Some("server/db.ts"));
}

#[test]
fn search_matches_paths_and_ignores_blank() {
    assert_eq!(ids(&mini().search("verify.ts", 10)), ["srv_verify"]);
    assert!(mini().search("   ", 10).is_empty());
}

#[test]
fn resolve_returns_candidates_for_ambiguous_label() {
    let g = mini();
    assert!(matches!(g.resolve("update"), Resolve::Many(ref c) if c.len() == 2));
    assert!(matches!(g.resolve("app_update"), Resolve::One(_)));
    assert!(matches!(g.resolve("verifyPurchase"), Resolve::One(_)));
    assert!(matches!(g.resolve("nope"), Resolve::NotFound));
}

#[test]
fn node_detail_groups_relations() {
    let d = mini().node("app_update", 50).unwrap();
    let k: Vec<_> = d
        .relations
        .iter()
        .map(|r| (r.direction.as_str(), r.relation.as_str()))
        .collect();
    assert_eq!(k, [("out", "calls"), ("out", "references"), ("in", "calls"), ("in", "contains")]);
    assert_eq!(d.community_name.as_deref(), Some("Client"));
    assert!(mini().node("missing", 50).is_none());
}

#[test]
fn neighborhood_is_capped_and_ranked() {
    let g = mini();
    let s = g.neighborhood("app_update", 1, 100, None).unwrap();
    assert_eq!((s.nodes.len(), s.edges.len(), s.truncated), (5, 5, false));
    let c = g.neighborhood("app_update", 1, 3, None).unwrap();
    assert_eq!(sorted(ids(&c.nodes)), ["app_main", "app_update", "srv_handle"]);
    assert!(c.truncated);
}

#[test]
fn neighborhood_respects_relation_filter() {
    let s = mini()
        .neighborhood("app_main", 2, 100, Some(&["calls".to_string()]))
        .unwrap();
    assert_eq!(sorted(ids(&s.nodes)), ["app_main", "app_update", "store_save"]);
    assert_eq!(s.edges.len(), 2);
    assert!(s.edges.iter().all(|e| e.relation == "calls"));
}

#[test]
fn community_and_overview() {
    let g = mini();
    let c = g.community(1, 10).unwrap();
    assert_eq!((c.nodes.len(), c.edges.len()), (4, 3));
    let o = g.overview(60);
    assert_eq!(
        o.communities
            .iter()
            .map(|c| (c.id, c.name.as_str(), c.size))
            .collect::<Vec<_>>(),
        [(0, "Client", 6), (1, "Server", 4), (2, "Doku", 2)]
    );
    assert_eq!(
        o.links.iter().map(|l| (l.a, l.b, l.weight)).collect::<Vec<_>>(),
        [(0, 1, 1), (1, 2, 1)]
    );
}

#[test]
fn shortest_paths() {
    let g = mini();
    assert_eq!(
        ids(&g.path("app_main", "srv_verify", true).unwrap()),
        ["app_main", "app_update", "srv_handle", "srv_verify"]
    );
    assert!(g.path("srv_verify", "app_main", true).is_none());
    assert_eq!(
        ids(&g.path("srv_verify", "app_main", false).unwrap()),
        ["srv_verify", "srv_handle", "app_update", "app_main"]
    );
    assert!(g.path("lonely", "app_main", false).is_none());
}

#[test]
fn dependents_follow_affected_relations() {
    let s = mini().dependents("srv_handle", 2, 100).unwrap();
    assert_eq!(
        sorted(ids(&s.nodes)),
        ["app_main", "app_update", "concept_sync", "doc_readme", "srv_handle"]
    );
}

#[test]
fn tolerant_parsing() {
    let j = br#"{"nodes":[{"id":"a","label":"A","x":1},{"id":"b","label":"B"}],"edges":[{"source":"a","target":"b","relation":"calls"},{"source":"a","target":"ghost","relation":"calls"}]}"#;
    let g = CodeGraphIndex::from_json_bytes(j).unwrap();
    assert_eq!((g.meta().edge_count, g.meta().skipped_edges), (1, 1));
    assert!(matches!(
        CodeGraphIndex::from_json_bytes(&j[..40]),
        Err(CodeGraphError::Parse(_))
    ));
}

/// graphify writes functions as `name()` and methods as `.name()`.
#[test]
fn names_match_without_call_decoration() {
    let json = br#"{"nodes":[
        {"id":"f","label":"verifyPurchase()","source_file":"server/verify.ts"},
        {"id":"g","label":"verifyPurchaseLater()"},
        {"id":"m","label":".save()","source_file":"a.ts"},
        {"id":"n","label":"save()","source_file":"b.ts"},
        {"id":"q","label":"Runs.Value()"}],"links":[
        {"source":"f","target":"g","relation":"calls"},{"source":"q","target":"g","relation":"calls"}]}"#;
    let g = CodeGraphIndex::from_json_bytes(json).unwrap();
    for name in ["verifyPurchase", "verifyPurchase()", "VERIFYPURCHASE"] {
        assert!(matches!(g.resolve(name), Resolve::One(ref n) if n.id == "f"), "{name}");
        assert_eq!(g.search_ranked(name, 5)[0].0, 0, "{name}");
    }
    assert!(matches!(g.resolve(".save()"), Resolve::One(ref n) if n.id == "m"));
    assert!(matches!(g.resolve("save"), Resolve::Many(ref c) if c.len() == 2));
    assert!(matches!(g.resolve("Runs.Value"), Resolve::One(ref n) if n.id == "q"));
    assert_eq!(ids(&g.search("verifyPurchase", 5)), ["f", "g"]);
    assert!(g.search("()", 5).is_empty());
}

#[test]
fn areas_without_a_name_get_a_neutral_one() {
    let g = CodeGraphIndex::from_json_bytes(br#"{"nodes":[{"id":"a","label":"a","community":7}],"links":[]}"#).unwrap();
    assert_eq!(g.overview(5).communities[0].name, "#7");
}
