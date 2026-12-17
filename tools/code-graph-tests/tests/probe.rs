mod common;

use std::fs;

use common::write;
use wiki_code_graph_tests::code_graph::probe::probe_folder;

#[test]
fn detects_code_repositories() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fs::create_dir(d.join(".git")).unwrap();
    for f in ["src/a.ts", "src/b.ts", "src/c.rs", "README.md"] {
        write(&d.join(f), "x");
    }
    let p = probe_folder(d);
    assert_eq!((p.is_git, p.code_files, p.total_files, p.is_code_repo), (true, 3, 4, true));
    assert!(!p.has_graph);
}

#[test]
fn docs_repository_stays_in_wiki() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fs::create_dir(d.join(".git")).unwrap();
    write(&d.join("a.ts"), "x");
    for i in 0..9 {
        write(&d.join(format!("{i}.md")), "x");
    }
    assert!(!probe_folder(d).is_code_repo);
}

#[test]
fn plain_folder_is_not_code() {
    let tmp = tempfile::tempdir().unwrap();
    for i in 0..5 {
        write(&tmp.path().join(format!("{i}.ts")), "x");
    }
    assert!(!probe_folder(tmp.path()).is_code_repo);
}

#[test]
fn skips_dependency_folders() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    fs::create_dir(d.join(".git")).unwrap();
    for i in 0..50 {
        write(&d.join(format!("node_modules/x/{i}.js")), "x");
    }
    for f in ["1.md", "2.md", "3.md", "a.ts"] {
        write(&d.join(f), "x");
    }
    let p = probe_folder(d);
    assert_eq!((p.code_files, p.total_files), (1, 4));
}
