# Code graph reader tests

Run `cargo test --manifest-path tools/code-graph-tests/Cargo.toml`.
This small harness tests the same `code_graph` module used by the Tauri
application without linking the webview and vector-database dependencies.

The module reads `graphify-out/graph.json` (networkx node-link format, edges
under `links` or `edges`) into an index and answers capped queries: search,
name resolution, node details grouped by relation, neighborhoods, communities,
an overview with links between the largest communities, shortest paths and
dependents. Node degree counts incident edges except `contains`.

`fixtures/mini-graph.json` is a hand-written synthetic graph; `tests/scale.rs`
generates a deterministic graph of 22,000 nodes and 59,000 edges and checks
that every answer stays capped. It prints the load time without asserting on it.
