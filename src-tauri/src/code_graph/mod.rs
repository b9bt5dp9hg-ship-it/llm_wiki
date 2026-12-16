//! Native reader for graphify code graphs (`graphify-out/graph.json`).
//! Free of Tauri so the test harness in `tools/code-graph-tests` can link it.
pub mod agent_text;
pub mod api;
pub mod cache;
pub mod index;
pub mod model;
pub mod probe;
pub mod query;
pub mod registry;
pub mod state;
pub mod update;
