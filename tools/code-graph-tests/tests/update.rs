#![cfg(unix)]
mod common;

use std::fs;
use std::path::{Path, PathBuf};

use common::script;
use wiki_code_graph_tests::code_graph::update::{
    build_command, parse_job_id, parse_wait_result, run_update, Runner, UpdateError, UpdateEvent,
    UpdateGuard,
};

#[test]
fn direct_command_never_forces() {
    let (bin, args) =
        build_command(&Runner::Direct, Path::new("/opt/graphify"), Path::new("/Shelf/One"), "One");
    assert_eq!(bin, PathBuf::from("/opt/graphify"));
    assert_eq!(args, ["update", "/Shelf/One"]);
    assert!(!args.iter().any(|a| a == "--force"));
}

#[test]
fn sammellauf_command_is_a_user_request() {
    let (bin, args) = build_command(
        &Runner::Sammellauf { bin: "/bin/sl".into() },
        Path::new("/opt/graphify"),
        Path::new("/Shelf/One"),
        "One",
    );
    assert_eq!(bin, PathBuf::from("/bin/sl"));
    assert_eq!(
        args,
        [
            "add", "--name", "Code-Graph One", "--cwd", "/Shelf/One", "--nutzerauftrag",
            "LLM Wiki: Graph aktualisieren", "--", "/opt/graphify", "update", "."
        ]
    );
    assert!(!args.iter().any(|a| a == "--ort" || a == "--force"));
}

#[test]
fn parses_job_id_and_result() {
    assert_eq!(parse_job_id("Ort: lokal\n1216-160000-abcdef\n").as_deref(), Some("1216-160000-abcdef"));
    assert_eq!(parse_job_id("1216-160000-abcdef\n\n").as_deref(), Some("1216-160000-abcdef"));
    assert_eq!(parse_job_id("kein Auftrag"), None);
    assert_eq!(parse_job_id("1216-160000-ABCDEG"), None);
    assert_eq!(
        parse_wait_result("x\nERGEBNIS 1216-160000-abcdef grün exit=0\n"),
        Some(("grün".into(), 0))
    );
    assert_eq!(
        parse_wait_result("ERGEBNIS 1216-160000-abcdef rot exit=1"),
        Some(("rot".into(), 1))
    );
    assert_eq!(parse_wait_result("nichts"), None);
}

#[test]
fn direct_run_reports_failure_tail() {
    let tmp = tempfile::tempdir().unwrap();
    let fake = script(&tmp.path().join("graphify"), "echo Updating\necho \"error: fewer nodes\" >&2\nexit 1");
    let mut ev = Vec::new();
    match run_update(&Runner::Direct, &fake, tmp.path(), "One", None, &mut |e| ev.push(e)) {
        Err(UpdateError::Failed { code: 1, tail }) => assert!(tail.contains("fewer nodes")),
        r => panic!("{r:?}"),
    }
    assert!(matches!(ev.first(), Some(UpdateEvent::Running)));
    assert!(ev.iter().any(|e| matches!(e, UpdateEvent::Line(l) if l == "Updating")));
    assert!(matches!(ev.last(), Some(UpdateEvent::Failed { .. })));
}

#[test]
fn missing_binary_is_reported() {
    let mut ev = Vec::new();
    let r = run_update(&Runner::Direct, Path::new("/Shelf/none"), Path::new("/"), "One", None, &mut |e| ev.push(e));
    assert!(matches!(r, Err(UpdateError::Spawn(_))));
    assert!(matches!(ev.last(), Some(UpdateEvent::Failed { .. })));
}

#[test]
fn sammellauf_run_queues_then_waits() {
    let tmp = tempfile::tempdir().unwrap();
    let log = tmp.path().join("args.log");
    let fake_sl = script(
        &tmp.path().join("sammellauf"),
        &format!(
            "echo \"$@\" >> \"{}\"\ncase \"$1\" in add) echo 1216-160000-abcdef ;; wait) echo \"ERGEBNIS 1216-160000-abcdef grün exit=0\" ;; esac",
            log.display()
        ),
    );
    let mut ev = Vec::new();
    let runner = Runner::Sammellauf { bin: fake_sl };
    assert!(run_update(&runner, Path::new("/opt/graphify"), tmp.path(), "One", None, &mut |e| ev.push(e)).is_ok());
    assert!(matches!(&ev[..], [UpdateEvent::Queued { job_id }, UpdateEvent::Done] if job_id == "1216-160000-abcdef"));
    assert!(fs::read_to_string(log).unwrap().contains("wait 1216-160000-abcdef"));
}

#[test]
fn sammellauf_failure_carries_the_log_tail() {
    let tmp = tempfile::tempdir().unwrap();
    let fake_sl = script(
        &tmp.path().join("sammellauf"),
        "case \"$1\" in add) echo 1216-160000-abcdef ;; wait) echo \"ERGEBNIS 1216-160000-abcdef rot exit=3\"; exit 3 ;; log) echo \"error: fewer nodes\" ;; esac",
    );
    let mut ev = Vec::new();
    let runner = Runner::Sammellauf { bin: fake_sl };
    match run_update(&runner, Path::new("/opt/graphify"), tmp.path(), "One", None, &mut |e| ev.push(e)) {
        Err(UpdateError::Failed { code: 3, tail }) => assert!(tail.contains("fewer nodes")),
        r => panic!("{r:?}"),
    }
}

#[test]
fn guard_allows_one_update_per_repo() {
    let g = UpdateGuard::default();
    let a = g.try_begin("one").unwrap();
    assert!(g.try_begin("one").is_none());
    assert!(g.try_begin("two").is_some());
    drop(a);
    assert!(g.try_begin("one").is_some());
}
