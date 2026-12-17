//! Shows the Code area in a browser with the real graph code and without the
//! desktop app or its profile. Read-only, reachable from this computer only:
//! npx vite build --config tools/code-preview/vite.config.ts
//! cargo run --manifest-path tools/code-graph-tests/Cargo.toml --example preview -- dist-code-preview /path/to/repo …
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use serde_json::{json, Value};
use wiki_code_graph_tests::code_graph::state::{CodeGraphState, MAX_NODES, NOT_FOUND};

fn main() {
    let mut args = std::env::args().skip(1);
    let site = PathBuf::from(args.next().expect("folder of the built preview"));
    let site = site.canonicalize().expect("folder of the built preview");
    let registry = std::env::temp_dir().join(format!("code-preview-{}.json", std::process::id()));
    let state = Arc::new(CodeGraphState::new(registry, None));
    for root in args {
        state.add(Path::new(&root)).expect("repository folder");
    }
    let port = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4173);
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("free port");
    println!("http://127.0.0.1:{port}/tools/code-preview/index.html");
    for stream in listener.incoming().flatten() {
        let (state, site) = (state.clone(), site.clone());
        std::thread::spawn(move || drop(serve(stream, &state, &site, port)));
    }
}

fn serve(stream: TcpStream, state: &CodeGraphState, site: &Path, port: u16) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut first = String::new();
    reader.read_line(&mut first)?;
    let mut length = 0usize;
    let (mut host, mut origin) = (String::new(), None);
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            match name.to_ascii_lowercase().as_str() {
                "content-length" => length = value.trim().parse().unwrap_or(0),
                "host" => host = value.trim().to_string(),
                "origin" => origin = Some(value.trim().to_string()),
                _ => {}
            }
        }
    }
    let path = first.split_whitespace().nth(1).unwrap_or("/").split('?').next().unwrap_or("/").to_string();
    // Other web pages must not read code through a name that points here.
    let own = [format!("127.0.0.1:{port}"), format!("localhost:{port}")].contains(&host)
        && origin.map_or(true, |origin| origin == format!("http://{host}"));
    let (status, kind, body) = match path.strip_prefix("/invoke/") {
        _ if !own => (403, "text/plain", b"forbidden".to_vec()),
        Some(_) if !first.starts_with("POST ") => (405, "text/plain", b"POST only".to_vec()),
        Some(command) => {
            let mut raw = vec![0; length.min(1 << 20)];
            reader.read_exact(&mut raw)?;
            let args: Value = serde_json::from_slice(&raw).unwrap_or(Value::Null);
            let answer = match invoke(state, command, &args) {
                Ok(value) => json!({ "ok": value }),
                Err(error) => json!({ "error": error }),
            };
            (200, "application/json", answer.to_string().into_bytes())
        }
        None => file(site, &path),
    };
    let mut stream = stream;
    write!(stream, "HTTP/1.1 {status} -\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len())?;
    stream.write_all(&body)
}

fn file(site: &Path, path: &str) -> (u16, &'static str, Vec<u8>) {
    let kind = match path.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript",
        Some("css") => "text/css",
        Some("jpg") => "image/jpeg",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    };
    let wanted = Path::new(path.trim_start_matches('/'));
    let plain = wanted.components().all(|part| matches!(part, Component::Normal(_)));
    let body = plain
        .then(|| site.join(wanted).canonicalize().ok())
        .flatten()
        .filter(|file| file.starts_with(site))
        .and_then(|file| std::fs::read(file).ok());
    match body {
        Some(body) => (200, kind, body),
        None => (404, "text/plain", b"not found".to_vec()),
    }
}

/// The same calls as `src-tauri/src/commands/code_graph.rs`, without Tauri.
fn invoke(state: &CodeGraphState, command: &str, args: &Value) -> Result<Value, String> {
    let text = |key: &str| args[key].as_str().unwrap_or_default();
    let number = |key: &str| args[key].as_u64().unwrap_or_default() as usize;
    let index = || state.index(text("repoId"));
    fn value<T: Serialize>(result: T) -> Result<Value, String> {
        serde_json::to_value(result).map_err(|error| error.to_string())
    }
    fn found<T: Serialize>(result: Option<T>) -> Result<Value, String> {
        value(result.ok_or(NOT_FOUND)?)
    }
    match command {
        "code_repos_list" => value(state.list()),
        "code_graph_overview" => value(index()?.overview(60)),
        "code_graph_search" => value(state.search(args["repoId"].as_str(), text("query"), number("limit"))?),
        "code_graph_node" => found(index()?.node(text("nodeId"), 50)),
        "code_graph_neighborhood" => {
            let relations: Option<Vec<String>> = serde_json::from_value(args["relations"].clone()).unwrap_or(None);
            let depth = number("depth").clamp(1, 2) as u8;
            found(index()?.neighborhood(text("nodeId"), depth, number("limit").min(MAX_NODES), relations.as_deref()))
        }
        "code_graph_community" => found(index()?.community(number("community") as u32, number("limit").min(MAX_NODES))),
        "code_graph_path" => value(index()?.path(text("from"), text("to"), args["directed"].as_bool().unwrap_or(true))),
        "code_graph_dependents" => {
            found(index()?.dependents(text("nodeId"), number("depth").clamp(1, 3) as u8, number("limit").min(MAX_NODES)))
        }
        _ => Err(format!("{command} is not available in the preview")),
    }
}
