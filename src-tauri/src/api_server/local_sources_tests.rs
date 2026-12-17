use super::*;
use std::fs;

#[test]
fn desktop_preserves_non_http_ids_with_an_exact_marker() {
    let root = super::super::tests::test_project_dir();
    let path = root.to_str().unwrap();
    let marker = root.join(".llm-wiki/project.json");
    fs::create_dir_all(marker.parent().unwrap()).unwrap();
    let id = "research.v1";
    let registered = ProjectEntry {
        id: id.into(),
        name: "Example".into(),
        path: path.into(),
        current: false,
    };
    let select = |value| resolve_desktop_root(vec![registered.clone()], None, value, Some(path));
    assert!(!valid_project_id(id));
    fs::write(&marker, r#"{"id":"other"}"#).unwrap();
    assert!(select(id).is_err());
    fs::write(&marker, r#"{"id":"research.v1"}"#).unwrap();
    assert_eq!(select(id).unwrap(), root);
    assert!(select("research").is_err());
    assert!(select("current").is_err());
    assert!(select(path).is_err());
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn desktop_sees_a_new_registration_even_when_an_older_alias_is_listed() {
    let root = super::super::tests::test_project_dir();
    let path = root.to_str().unwrap();
    let marker = root.join(".llm-wiki/project.json");
    fs::create_dir_all(marker.parent().unwrap()).unwrap();
    fs::write(&marker, r#"{"id":"desktop"}"#).unwrap();
    let mut state = json!({"projectRegistry":{"old":{"path":path}}});
    let select = |snapshot: &Value| {
        let projects = super::super::projects_from_state(Some(snapshot));
        resolve_desktop_root(projects, Some(snapshot), "desktop", Some(path))
    };
    assert!(select(&state).is_err());
    state["projectRegistry"]["desktop"] = json!({"path":path,"lastOpened":20});
    assert_eq!(select(&state).unwrap(), root);
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn desktop_can_use_a_registered_identity_hidden_by_a_legacy_alias() {
    let root = super::super::tests::test_project_dir();
    let path = root.to_str().unwrap();
    let marker = root.join(".llm-wiki/project.json");
    fs::create_dir_all(marker.parent().unwrap()).unwrap();
    let state = json!({"projectRegistry": {
        "p": {"id": "p", "path": path, "lastOpened": 20},
        "old": {"id": "old", "path": path}
    }});
    let listed = ProjectEntry {
        id: "old".into(),
        name: "Example".into(),
        path: path.into(),
        current: true,
    };
    let select = |id, selected: Option<&str>| {
        resolve_desktop_root(vec![listed.clone()], Some(&state), id, selected)
    };
    // A shadowed registration alone is insufficient without matching disk evidence.
    assert!(select("p", Some(path)).is_err());
    fs::write(&marker, r#"{"id":"other"}"#).unwrap();
    assert!(select("p", Some(path)).is_err());
    assert!(select("other", Some(path)).is_err());
    fs::write(&marker, r#"{"id":"p"}"#).unwrap();
    assert_eq!(select("p", Some(path)).unwrap(), root);
    assert_eq!(select("p", None).unwrap(), root);
    assert!(select("p", Some("/unregistered")).is_err());
    assert!(select("old", None).is_err());
    assert!(select("current", Some(path)).is_err());
    assert!(select(path, Some(path)).is_err());
    assert!(resolve_desktop_root(vec![listed.clone()], None, "p", Some(path)).is_err());
    let other_path = json!({"projectRegistry":{"p":{"path":"/elsewhere"}}});
    assert!(
        resolve_desktop_root(vec![listed.clone()], Some(&other_path), "p", Some(path)).is_err()
    );
    let copy = ProjectEntry {
        id: "p".into(),
        path: "/copy".into(),
        ..listed.clone()
    };
    let copies = vec![listed, copy];
    assert!(resolve_desktop_root(copies.clone(), Some(&state), "p", None).is_err());
    assert_eq!(
        resolve_desktop_root(copies, Some(&state), "p", Some(path)).unwrap(),
        root
    );
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn workspace_preview_requires_a_current_regular_project_file() {
    let root = super::super::tests::test_project_dir();
    fs::create_dir_all(root.join(".llm-wiki")).unwrap();
    fs::write(root.join(".llm-wiki/project.json"), r#"{"id":"demo"}"#).unwrap();
    fs::create_dir_all(root.join("raw/sources/inbox")).unwrap();
    fs::write(root.join("wiki/index.md"), "Example").unwrap();
    fs::write(root.join("raw/sources/inbox/letter.PDF"), "Example").unwrap();
    fs::write(root.join("wiki/.private.md"), "Example").unwrap();
    fs::write(root.join("raw/sources/inbox/key.pem"), "Example").unwrap();
    fs::write(root.join("outside.md"), "Example").unwrap();
    let allowed = |path| check_workspace_file(&root, path).is_ok();
    assert!(allowed("wiki/index.md"));
    assert!(allowed("raw/sources/inbox/letter.PDF"));
    assert!(!allowed("wiki/missing.md"));
    assert!(!allowed("wiki/../outside.md"));
    assert!(!allowed("outside.md"));
    assert!(!allowed("wiki/.private.md"));
    assert!(!allowed("raw/sources/inbox"));
    assert!(!allowed("raw/sources/inbox/key.pem"));
    assert!(check_project(&root, "copy", Action::Open).is_err());
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(root.join("outside.md"), root.join("wiki/alias.md")).unwrap();
        symlink(&root, root.join("raw/sources/link")).unwrap();
        assert!(!allowed("wiki/alias.md"));
        assert!(!allowed("raw/sources/link/outside.md"));
    }
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn enqueue_requires_a_matching_project_marker() {
    let root = super::super::tests::test_project_dir();
    assert!(check_project(&root, "p", Action::Status).is_ok());
    assert!(check_project(&root, "p", Action::Enqueue).is_err());
    fs::create_dir_all(root.join(".llm-wiki")).unwrap();
    fs::write(root.join(".llm-wiki/project.json"), r#"{"id":"p"}"#).unwrap();
    assert!(check_project(&root, "p", Action::Enqueue).is_ok());
    assert!(check_project(&root, "other", Action::Enqueue).is_err());
    assert!(check_project(&root, "other", Action::Open).is_err());
    fs::remove_dir_all(&root).unwrap();
    assert!(check_project(&root, "p", Action::Status).is_err());
}

#[test]
fn document_listing_keeps_only_regular_pdfs_with_local_timestamps() {
    let root = super::super::tests::test_project_dir();
    assert!(documents(&root).unwrap().is_empty());
    let dir = root.join("raw/sources/inbox");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("a.PDF"), "synthetic").unwrap();
    fs::write(dir.join("notes.txt"), "ignore").unwrap();
    fs::write(root.join("wiki/unrelated.pdf"), "ignore").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(dir.join("a.PDF"), dir.join("b.pdf")).unwrap();
        symlink(root.join("wiki"), dir.join("linked")).unwrap();
    }
    let rows = documents(&root).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].path, "raw/sources/inbox/a.PDF");
    assert!(rows[0].added_at > 0);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn only_post_to_explicit_routes_uses_the_local_bridge() {
    for (endpoint, action) in [
        ("sources/status", Action::Status),
        ("sources/enqueue", Action::Enqueue),
        ("sources/open", Action::Inbox),
        ("pages/open", Action::Open),
    ] {
        let path = format!("/api/v1/projects/id/{endpoint}");
        assert_eq!(route(&Method::Post, &path), Some(("id", action)));
        assert_eq!(route(&Method::Get, &path), None);
    }
    assert_eq!(
        route(&Method::Post, "/api/v1/projects/id/sources/rescan"),
        None
    );
}

#[test]
fn inbox_opens_one_existing_pdf_without_retry_or_aliases() {
    let root = super::super::tests::test_project_dir();
    let folder = root.join("raw/sources");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("Report.pdf"), "a").unwrap();
    fs::write(folder.join("notes.md"), "b").unwrap();
    fs::write(root.join("wiki/page.md"), "c").unwrap();
    let open = |body: Value| parse(&root, Action::Inbox, &body.to_string());
    let path = "raw/sources/Report.pdf";
    let sha = "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb";
    let request = open(json!({"path":path,"sha256":sha})).unwrap();
    assert_eq!(json!(Action::Inbox), "inbox");
    assert_eq!(request.paths, vec![path]);
    assert!(!request.retry);
    assert!(open(json!({"path":path})).is_err());
    assert!(open(json!({"paths":[path],"sha256":sha})).is_err());
    assert!(open(json!({"path":path,"sha256":sha,"retry":true})).is_err());
    for wrong in [
        sha.to_uppercase(),
        "0".repeat(64),
        "z".repeat(64),
        sha[..63].to_string(),
    ] {
        assert!(open(json!({"path":path,"sha256":wrong})).is_err());
    }
    for rejected in [
        "wiki/page.md",
        "raw/sources/notes.md",
        "raw/sources/missing.pdf",
        "raw/sources/report.pdf",
        "raw/sources/../sources/Report.pdf",
    ] {
        assert!(open(json!({"path":rejected,"sha256":sha})).is_err());
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(folder.join("Report.pdf"), folder.join("link.pdf")).unwrap();
        assert!(open(json!({"path":"raw/sources/link.pdf","sha256":sha})).is_err());
    }
    // Same path and length, different contents since the client selected it.
    fs::remove_file(root.join(path)).unwrap();
    fs::write(root.join(path), "b").unwrap();
    let error = open(json!({"path":path,"sha256":sha})).err().unwrap();
    assert!(!error.contains(path) && !error.contains(sha));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn local_credentials_must_come_from_header_and_loopback_socket() {
    let local = "127.0.0.1:42".parse().unwrap();
    let other = "192.0.2.1:42".parse().unwrap();
    let v6 = "[::1]:42".parse().unwrap();
    assert!(allowed(Some(&local), true));
    assert!(allowed(Some(&v6), true));
    assert!(!allowed(Some(&local), false));
    assert!(!allowed(Some(&other), true));
    assert!(!allowed(None, true));
}

#[test]
fn source_case_matches_disk_without_folding_distinct_names_or_rejecting_nfd() {
    let root = super::super::tests::test_project_dir();
    let folder = root.join("raw/sources/Letters");
    fs::create_dir_all(&folder).unwrap();
    fs::write(folder.join("Report.pdf"), "a").unwrap();
    fs::write(folder.join("café.pdf"), "b").unwrap();
    let alias = "raw/sources/Letters/report.pdf";
    let mut names = HashMap::new();
    assert!(check_spelling(&root, alias, &mut names).is_err());
    assert!(check_spelling(&root, "raw/sources/letters/Report.pdf", &mut names).is_err());
    assert!(check_spelling(&root, "raw/sources/Letters/cafe\u{301}.pdf", &mut names).is_ok());
    let body = json!({"paths": [alias]}).to_string();
    assert!(parse(&root, Action::Enqueue, &body).is_err());
    if root.join(alias).exists() {
        assert!(parse(&root, Action::Status, &body).is_err());
    } else {
        fs::write(root.join(alias), "different").unwrap();
        let both = json!({"paths": [alias, "raw/sources/Letters/Report.pdf"]}).to_string();
        assert!(parse(&root, Action::Enqueue, &both).is_ok());
    }
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn request_validates_its_action_paths_and_batch_size() {
    let root = super::super::tests::test_project_dir();
    fs::create_dir_all(root.join("raw/sources")).unwrap();
    fs::write(root.join("raw/sources/a.pdf"), "a").unwrap();
    fs::write(root.join("wiki/a.md"), "# a").unwrap();
    let make = |action, value: Value| parse(&root, action, &value.to_string());
    assert!(make(Action::Open, json!({"path":"wiki/a.md"})).is_ok());
    let batch = make(
        Action::Enqueue,
        json!({"paths":["raw/sources/a.pdf"],"retry":true}),
    )
    .unwrap();
    assert!(batch.retry);
    assert!(make(Action::Status, json!({"paths":["raw/sources/missing.pdf"]})).is_ok());
    assert!(make(
        Action::Enqueue,
        json!({"paths":["raw/sources/missing.pdf"]})
    )
    .is_err());
    assert!(make(Action::Status, json!({"paths":[]})).is_err());
    assert!(make(
        Action::Status,
        json!({"paths":vec!["raw/sources/a.pdf";101]})
    )
    .is_err());
    assert!(make(
        Action::Status,
        json!({"paths":["raw/sources/a.pdf"],"projectPath":"/"})
    )
    .is_err());
    for path in [
        "wiki/a.md",
        "/raw/sources/a.pdf",
        "raw/sources/./a.pdf",
        "raw/sources/missing/../../../a.pdf",
        "raw/sources/../a.pdf",
        "raw/sources/a.pdf:ads.pdf",
        "raw/sources/a.pdf\\b.pdf",
        "raw/sources//a.pdf",
        "raw/sources/invalid.txt",
    ] {
        assert!(make(Action::Status, json!({"paths":[path]})).is_err());
    }
    assert!(make(Action::Open, json!({"path":"wiki/../wiki/a.md"})).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn headers_contain_frontmatter_only_and_ignore_links() {
    let root = super::super::tests::test_project_dir();
    let dir = root.join("wiki/sources/sub");
    fs::create_dir_all(&dir).unwrap();
    let header = "---\nsources: [a.pdf]\n---\n";
    fs::write(dir.join("a.md"), format!("{header}# body")).unwrap();
    fs::write(dir.join("other.txt"), header).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(dir.join("a.md"), dir.join("b.md")).unwrap();
        symlink(&dir, root.join("wiki/sources/link")).unwrap();
        assert!(check_path(&root, "wiki/sources/link/a.md", Action::Open).is_err());
        assert!(check_path(&root, "wiki/sources/sub/b.md", Action::Open).is_err());
    }
    let result = headers(&root).unwrap();
    assert_eq!(result.len(), 1);
    assert_eq!(result[0].path, "wiki/sources/sub/a.md");
    assert_eq!(result[0].header, header);
    fs::write(
        dir.join("bad.md"),
        format!("---\n{}\n---\n", "a".repeat(65536)),
    )
    .unwrap();
    assert!(headers(&root).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn replies_are_consumed_once_and_abandoned_requests_are_removed() {
    let (pending, receiver) = Pending::register(json!({"action":"status"})).unwrap();
    assert!(claim("unrelated").is_err());
    assert!(complete("unrelated", json!({"ok":true})).is_err());
    assert!(complete(&pending.id, json!({"ok":true})).is_err());
    let payload = claim(&pending.id).unwrap();
    assert_eq!(payload["requestId"], pending.id);
    assert_eq!(payload["action"], "status");
    assert!(claim(&pending.id).is_err());
    assert!(complete(&pending.id, json!({"ok":true})).is_ok());
    assert!(complete(&pending.id, json!({"ok":true})).is_err());
    assert_eq!(receiver.try_recv().unwrap(), json!({"ok":true}));
    let (abandoned, _receiver) = Pending::register(json!({})).unwrap();
    let id = abandoned.id.clone();
    drop(abandoned);
    assert!(claim(&id).is_err());
    assert!(complete(&id, json!({"ok":true})).is_err());
}

#[test]
fn keyword_only_queries_never_invoke_an_embedding_provider() {
    let req: super::super::SearchRequest = serde_json::from_value(json!({
        "query":"private", "keywordOnly":true, "queryEmbedding":[0.2]
    }))
    .unwrap();
    assert_eq!(
        req.embedding(|| panic!("must not load configuration"))
            .unwrap(),
        None
    );
    let req: super::super::SearchRequest = serde_json::from_value(json!({
        "query":"public", "queryEmbedding":[0.2]
    }))
    .unwrap();
    assert_eq!(req.embedding(|| None).unwrap(), Some(vec![0.2]));
}
