# Code graph and scanner reader tests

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

## Looking at the Code area in a browser

The `preview` example answers the Code area's calls with this module, so the
interface can be checked against real graphs without the desktop app or its
profile. It is read-only and listens on 127.0.0.1 only:

```sh
npx vite build --config tools/code-preview/vite.config.ts
cargo run --release --manifest-path tools/code-graph-tests/Cargo.toml --example preview -- dist-code-preview /path/to/repo
```

Add `?lang=de` or `?theme=dark` to the address to change the look.

The same crate also builds `src-tauri/src/scanner` (the Scanner area's reader and
action whitelist), so its unit tests run without the desktop dependencies.
