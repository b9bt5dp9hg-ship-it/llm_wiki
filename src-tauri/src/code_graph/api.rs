//! Routes of the local API below `/api/v1/code`.

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodeRoute {
    Repos,
    Search,
    Node { repo: String },
    Path { repo: String },
    Dependents { repo: String },
}

pub fn parse_code_route(method: &str, parts: &[&str]) -> Option<CodeRoute> {
    let repo = |repo: &&str| repo.to_string();
    match (method, parts) {
        ("GET", ["code"]) => Some(CodeRoute::Repos),
        ("POST", ["code", "search"]) => Some(CodeRoute::Search),
        ("POST", ["code", id, "node"]) => Some(CodeRoute::Node { repo: repo(id) }),
        ("POST", ["code", id, "path"]) => Some(CodeRoute::Path { repo: repo(id) }),
        ("POST", ["code", id, "dependents"]) => Some(CodeRoute::Dependents { repo: repo(id) }),
        _ => None,
    }
}
