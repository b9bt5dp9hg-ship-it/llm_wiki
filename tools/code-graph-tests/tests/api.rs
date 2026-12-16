use wiki_code_graph_tests::code_graph::api::{parse_code_route, CodeRoute};

#[test]
fn matches_code_routes() {
    assert_eq!(parse_code_route("GET", &["code"]), Some(CodeRoute::Repos));
    assert_eq!(parse_code_route("POST", &["code", "search"]), Some(CodeRoute::Search));
    assert_eq!(parse_code_route("POST", &["code", "one", "node"]), Some(CodeRoute::Node { repo: "one".into() }));
    assert_eq!(parse_code_route("POST", &["code", "search", "path"]), Some(CodeRoute::Path { repo: "search".into() }));
    assert_eq!(
        parse_code_route("POST", &["code", "one", "dependents"]),
        Some(CodeRoute::Dependents { repo: "one".into() })
    );
    assert_eq!(parse_code_route("GET", &["code", "one", "node"]), None);
    assert_eq!(parse_code_route("POST", &["code"]), None);
    assert_eq!(parse_code_route("POST", &["code", "one", "update"]), None);
}
