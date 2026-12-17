//! Scanner area: a read-only view of what the BRUNIQO scan sorter keeps on disk
//! (work status, intake folder, review folder, filing index, deadlines) plus a
//! small whitelist of actions that hand work to the existing sorter binary.
//! The sorter itself (OCR, splitting, naming, filing) stays the Swift engine.
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const SUPPORT_DIR: &str = "Library/Application Support/de.bruniqo.scan-sortierer";
const MAX_REVIEW: usize = 200;
const MAX_RECENT: usize = 30;
const MAX_DEADLINES: usize = 60;
/// A work status not touched for this long is shown as idle, not as running.
const STALE_SECONDS: f64 = 15.0 * 60.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkStatus {
    pub phase: String,
    pub text: String,
    pub progress: f64,
    pub pages: u32,
    pub documents: u32,
    pub filed: u32,
    pub wiki_sources: Vec<String>,
    pub updated: f64,
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewItem {
    pub name: String,
    /// Reason the sorter parked the file (text after `__` in the file name).
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FiledItem {
    pub scanned: String,
    pub document_date: String,
    pub sender: String,
    pub subject: String,
    pub folder: String,
    pub path: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Deadline {
    pub id: String,
    pub date: String,
    pub kind: String,
    pub title: String,
    pub action: String,
    pub parties: String,
    pub case_number: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannerOverview {
    pub available: bool,
    pub status: Option<WorkStatus>,
    pub intake_waves: u32,
    pub review: Vec<ReviewItem>,
    pub review_total: usize,
    pub recent: Vec<FiledItem>,
    pub deadlines: Vec<Deadline>,
    pub deadlines_open: usize,
    pub health: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawStatus {
    #[serde(default)]
    phase: String,
    #[serde(default)]
    text: String,
    #[serde(default)]
    fortschritt: f64,
    #[serde(default)]
    aktualisiert: f64,
    #[serde(default)]
    seiten_gesamt: u32,
    #[serde(default)]
    dokumente_gesamt: u32,
    #[serde(default)]
    dokumente_abgelegt: u32,
    #[serde(default)]
    wiki_quellen: Vec<String>,
}

#[derive(Deserialize)]
struct RawDeadlines {
    #[serde(default)]
    fristen: Vec<RawDeadline>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawDeadline {
    #[serde(default)]
    id: String,
    #[serde(default)]
    datum: String,
    #[serde(default)]
    art: String,
    #[serde(default)]
    titel: String,
    #[serde(default)]
    handlung: String,
    #[serde(default)]
    beteiligte: String,
    #[serde(default)]
    aktenzeichen: String,
    #[serde(default)]
    status: String,
}

#[derive(Deserialize)]
struct RawHealth {
    #[serde(default)]
    gemeldet: Vec<String>,
}

pub fn parse_status(json: &str, now: f64) -> Option<WorkStatus> {
    let raw: RawStatus = serde_json::from_str(json).ok()?;
    let finished = raw.phase == "wiki-uebergeben" || raw.phase == "fertig" || raw.fortschritt >= 1.0;
    let fresh = now - raw.aktualisiert <= STALE_SECONDS;
    Some(WorkStatus {
        phase: raw.phase,
        text: raw.text,
        progress: raw.fortschritt.clamp(0.0, 1.0),
        pages: raw.seiten_gesamt,
        documents: raw.dokumente_gesamt,
        filed: raw.dokumente_abgelegt,
        wiki_sources: raw.wiki_quellen,
        updated: raw.aktualisiert,
        active: fresh && !finished,
    })
}

/// Open deadlines sorted by date; the sorter keeps "vermutlich-erledigt" apart.
pub fn parse_deadlines(json: &str) -> (Vec<Deadline>, usize) {
    let Ok(raw) = serde_json::from_str::<RawDeadlines>(json) else {
        return (Vec::new(), 0);
    };
    let mut open: Vec<Deadline> = raw
        .fristen
        .into_iter()
        .filter(|f| f.status == "offen")
        .map(|f| Deadline {
            id: f.id,
            date: f.datum,
            kind: f.art,
            title: f.titel,
            action: f.handlung,
            parties: f.beteiligte,
            case_number: f.aktenzeichen,
        })
        .collect();
    open.sort_by(|a, b| {
        // Entries without a date go last.
        (a.date.is_empty(), &a.date, &a.id).cmp(&(b.date.is_empty(), &b.date, &b.id))
    });
    let total = open.len();
    open.truncate(MAX_DEADLINES);
    (open, total)
}

/// `_index.csv` has no header: scanned;document date;sender;subject;folder;path;original.
pub fn parse_index(csv: &str, limit: usize) -> Vec<FiledItem> {
    let mut rows: Vec<FiledItem> = csv
        .lines()
        .filter_map(|line| {
            let cols: Vec<&str> = line.split(';').collect();
            if cols.len() < 6 || cols[0].is_empty() {
                return None;
            }
            Some(FiledItem {
                scanned: cols[0].to_string(),
                document_date: cols[1].to_string(),
                sender: cols[2].to_string(),
                subject: cols[3].to_string(),
                folder: cols[4].to_string(),
                path: cols[5].to_string(),
            })
        })
        .collect();
    rows.reverse();
    rows.truncate(limit);
    rows
}

pub fn review_reason(file_name: &str) -> Option<String> {
    let stem = file_name.strip_suffix(".pdf").unwrap_or(file_name);
    let (_, reason) = stem.rsplit_once("__")?;
    (!reason.is_empty()).then(|| reason.to_string())
}

fn read(path: &Path) -> Option<String> {
    fs::read_to_string(path).ok()
}

fn count_entries(dir: &Path) -> u32 {
    fs::read_dir(dir)
        .map(|it| it.flatten().filter(|e| !e.file_name().to_string_lossy().starts_with('.')).count() as u32)
        .unwrap_or(0)
}

fn list_review(dir: &Path) -> (Vec<ReviewItem>, usize) {
    let mut names: Vec<String> = fs::read_dir(dir)
        .map(|it| {
            it.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| !n.starts_with('.') && n.to_lowercase().ends_with(".pdf"))
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    let total = names.len();
    names.truncate(MAX_REVIEW);
    let items = names
        .into_iter()
        .map(|name| ReviewItem { reason: review_reason(&name), name })
        .collect();
    (items, total)
}

/// The home directory the sorter's files live under; `LLMWIKI_SCANNER_HOME` is for tests and previews.
pub fn home_dir() -> Result<PathBuf, String> {
    std::env::var_os("LLMWIKI_SCANNER_HOME")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .ok_or_else(|| "HOME is not set".to_string())
}

pub fn now_seconds() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

/// Reads everything for the Scanner view from `home`. Never writes.
pub fn overview(home: &Path, now: f64) -> ScannerOverview {
    let support = home.join(SUPPORT_DIR);
    let intake = home.join("Scan-Eingang");
    let review_dir = home.join("Scan-Pruefen");
    let out = home.join("Scan-Ausgang");
    let available = support.is_dir() || intake.is_dir() || out.is_dir();

    let status = read(&support.join("arbeitsstatus.json")).and_then(|j| parse_status(&j, now));
    let (review, review_total) = list_review(&review_dir);
    let recent = read(&out.join("_index.csv")).map(|c| parse_index(&c, MAX_RECENT)).unwrap_or_default();
    let (deadlines, deadlines_open) =
        read(&support.join("fristen.json")).map(|j| parse_deadlines(&j)).unwrap_or_default();
    let health = read(&support.join("gesundheit.json"))
        .and_then(|j| serde_json::from_str::<RawHealth>(&j).ok())
        .map(|h| h.gemeldet)
        .unwrap_or_default();

    ScannerOverview {
        available,
        status,
        intake_waves: count_entries(&intake.join("wellen")),
        review,
        review_total,
        recent,
        deadlines,
        deadlines_open,
        health,
    }
}

/// Actions the view may hand to the sorter binary. Anything else is refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ScannerAction {
    /// Process everything waiting in the intake now.
    Uebernehmen,
    /// Judge what was filed without AI after the fact.
    Nachholen,
    /// Re-split, correct and archive the review folder.
    Prueffaelle,
    /// Detect deadlines from new scans (no wiki sweep).
    FristenNurAuftraege,
}

impl ScannerAction {
    pub fn args(self) -> &'static [&'static str] {
        match self {
            Self::Uebernehmen => &["--uebernehmen"],
            Self::Nachholen => &["--nachholen"],
            Self::Prueffaelle => &["--prueffaelle"],
            Self::FristenNurAuftraege => &["--fristen", "--nur-auftraege"],
        }
    }
}

/// The sorter binary: explicit override, then the installed app, then a build next to the sources.
pub fn find_binary(home: &Path, env_override: Option<&str>) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(p) = env_override.filter(|p| !p.is_empty()) {
        candidates.push(PathBuf::from(p));
    }
    candidates.push(home.join("Applications/BRUNIQO Scan-Sortierer.app/Contents/MacOS/ScanSortierer"));
    candidates.into_iter().find(|p| p.is_file())
}

#[cfg(test)]
mod tests;
