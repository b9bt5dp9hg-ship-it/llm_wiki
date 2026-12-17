use super::*;

fn temp_home(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("llmwiki-scanner-{}-{}", tag, std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn status_is_active_only_while_fresh_and_unfinished() {
    let json = r#"{"phase":"ocr","text":"OCR: 2 von 9","fortschritt":0.2,"aktualisiert":1000.0,
        "seitenGesamt":9,"dokumenteGesamt":0,"dokumenteAbgelegt":0,"wikiQuellen":[]}"#;
    assert!(parse_status(json, 1100.0).unwrap().active);
    assert!(!parse_status(json, 1000.0 + STALE_SECONDS + 1.0).unwrap().active);
    let done = r#"{"phase":"wiki-uebergeben","text":"fertig","fortschritt":0.94,"aktualisiert":1000.0}"#;
    assert!(!parse_status(done, 1001.0).unwrap().active);
    assert!(parse_status("{kaputt", 0.0).is_none());
}

#[test]
fn progress_is_clamped() {
    let json = r#"{"phase":"ocr","text":"","fortschritt":7.5,"aktualisiert":0}"#;
    assert_eq!(parse_status(json, 1.0).unwrap().progress, 1.0);
}

#[test]
fn deadlines_keep_open_only_and_sort_undated_last() {
    let json = r#"{"fristen":[
        {"id":"b","datum":"2027-02-01","art":"klage","titel":"B","status":"offen"},
        {"id":"a","datum":"2027-01-15","art":"beobachten","titel":"A","status":"offen"},
        {"id":"x","datum":"2026-01-01","art":"zahlung","titel":"X","status":"vermutlich-erledigt"},
        {"id":"n","datum":"","art":"sonstige","titel":"N","status":"offen"}]}"#;
    let (list, total) = parse_deadlines(json);
    assert_eq!(total, 3);
    assert_eq!(list.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(), ["a", "b", "n"]);
    assert_eq!(parse_deadlines("nonsense"), (Vec::new(), 0));
}

#[test]
fn index_returns_newest_first_and_skips_short_rows() {
    let csv = "2026-08-08;~2026-08-08;A;Betreff-A;Scan-Pruefen;/p/a.pdf;orig.pdf\n\
               kaputt;zeile\n\
               2026-08-09;2026-07-22;B;Betreff-B;privat/03_Finanzen;/p/b.pdf;orig.pdf\n";
    let rows = parse_index(csv, 10);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].sender, "B");
    assert_eq!(parse_index(csv, 1).len(), 1);
}

#[test]
fn review_reason_is_text_after_last_double_underscore() {
    assert_eq!(
        review_reason("2025-04-10_Amtsgericht_Schreiben__fortsetzung-fehlt.pdf").as_deref(),
        Some("fortsetzung-fehlt")
    );
    assert_eq!(review_reason("2026-01-01_Name_Titel.pdf"), None);
    assert_eq!(review_reason("Name__.pdf"), None);
}

#[test]
fn overview_reads_a_fake_home_and_writes_nothing() {
    let home = temp_home("overview");
    let support = home.join(SUPPORT_DIR);
    fs::create_dir_all(&support).unwrap();
    fs::create_dir_all(home.join("Scan-Eingang/wellen/w1")).unwrap();
    fs::create_dir_all(home.join("Scan-Pruefen")).unwrap();
    fs::create_dir_all(home.join("Scan-Ausgang")).unwrap();
    fs::write(home.join("Scan-Pruefen/x__unlesbar.pdf"), b"%PDF").unwrap();
    fs::write(home.join("Scan-Pruefen/.DS_Store"), b"").unwrap();
    fs::write(support.join("gesundheit.json"), r#"{"gemeldet":["platz-knapp"]}"#).unwrap();
    fs::write(support.join("fristen.json"), r#"{"fristen":[{"id":"1","datum":"2027-01-01","status":"offen"}]}"#).unwrap();
    let before = fs::read_dir(&home).unwrap().count();

    let o = overview(&home, 0.0);
    assert!(o.available);
    assert_eq!(o.intake_waves, 1);
    assert_eq!(o.review_total, 1);
    assert_eq!(o.review[0].reason.as_deref(), Some("unlesbar"));
    assert_eq!(o.deadlines_open, 1);
    assert_eq!(o.health, ["platz-knapp"]);
    assert!(o.status.is_none());
    assert_eq!(fs::read_dir(&home).unwrap().count(), before);
    let _ = fs::remove_dir_all(&home);
}

#[test]
fn overview_of_an_empty_home_is_unavailable_not_an_error() {
    let home = temp_home("leer");
    let o = overview(&home, 0.0);
    assert!(!o.available);
    assert!(o.review.is_empty() && o.recent.is_empty() && o.deadlines.is_empty());
    let _ = fs::remove_dir_all(&home);
}

#[test]
fn only_whitelisted_actions_deserialize() {
    let ok: ScannerAction = serde_json::from_str(r#""fristen-nur-auftraege""#).unwrap();
    assert_eq!(ok.args(), ["--fristen", "--nur-auftraege"]);
    assert!(serde_json::from_str::<ScannerAction>(r#""rm -rf""#).is_err());
    assert!(serde_json::from_str::<ScannerAction>(r#""--fristen-alles""#).is_err());
}

#[test]
fn binary_lookup_prefers_override_and_requires_a_file() {
    let home = temp_home("bin");
    assert!(find_binary(&home, None).is_none());
    let bin = home.join("scansort");
    fs::write(&bin, b"#!/bin/sh").unwrap();
    assert_eq!(find_binary(&home, Some(bin.to_str().unwrap())), Some(bin.clone()));
    assert!(find_binary(&home, Some("/nonexistent/x")).is_none());
    let _ = fs::remove_dir_all(&home);
}
