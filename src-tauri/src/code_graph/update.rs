//! Rebuilds a graph with the installed graphify, through the shared run queue
//! when there is one. Never passes `--force`.
use std::collections::{HashSet, VecDeque};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Arc, Mutex, PoisonError};

use super::registry::quiet_command;

const TAIL_LINES: usize = 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Runner {
    Sammellauf { bin: PathBuf },
    Direct,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpdateEvent {
    Queued { job_id: String },
    Running,
    Line(String),
    Done,
    Failed { code: i32, tail: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpdateError {
    Spawn(String),
    Failed { code: i32, tail: String },
}

pub fn build_command(
    runner: &Runner,
    graphify: &Path,
    root: &Path,
    name: &str,
) -> (PathBuf, Vec<String>) {
    let text = |path: &Path| path.to_string_lossy().into_owned();
    match runner {
        Runner::Direct => (graphify.to_path_buf(), vec!["update".into(), text(root)]),
        Runner::Sammellauf { bin } => (
            bin.clone(),
            vec![
                "add".into(),
                "--name".into(),
                format!("Code-Graph {name}"),
                "--cwd".into(),
                text(root),
                "--nutzerauftrag".into(),
                "LLM Wiki: Graph aktualisieren".into(),
                "--".into(),
                text(graphify),
                "update".into(),
                ".".into(),
            ],
        ),
    }
}

/// The last non-empty line, if it looks like `1216-160000-abcdef`.
pub fn parse_job_id(output: &str) -> Option<String> {
    let line = output.lines().rev().map(str::trim).find(|l| !l.is_empty())?;
    let parts: Vec<&str> = line.split('-').collect();
    let digits = |s: &str, n: usize| s.len() == n && s.bytes().all(|b| b.is_ascii_digit());
    let hex = |s: &str| s.len() == 6 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    matches!(parts[..], [day, time, tag] if digits(day, 4) && digits(time, 6) && hex(tag))
        .then(|| line.to_string())
}

/// Reads `ERGEBNIS <id> <verdict> exit=<n>`.
pub fn parse_wait_result(output: &str) -> Option<(String, i32)> {
    output.lines().rev().find_map(|line| {
        let mut words = line.trim().strip_prefix("ERGEBNIS ")?.split_whitespace();
        words.next()?;
        let verdict = words.next()?.to_string();
        let code = words.find_map(|w| w.strip_prefix("exit=")?.parse().ok())?;
        Some((verdict, code))
    })
}

/// Blocks until the rebuild ended. The last event is always `Done` or `Failed`.
/// `path_env` is the PATH for the started programs; apps opened from the Dock
/// inherit a minimal one that lacks script interpreters.
pub fn run_update(
    runner: &Runner,
    graphify: &Path,
    root: &Path,
    name: &str,
    path_env: Option<&str>,
    on_event: &mut dyn FnMut(UpdateEvent),
) -> Result<(), UpdateError> {
    let result = match runner {
        Runner::Direct => run_direct(graphify, root, name, path_env, on_event),
        Runner::Sammellauf { bin } => run_queued(runner, bin, graphify, root, name, path_env, on_event),
    };
    on_event(match &result {
        Ok(()) => UpdateEvent::Done,
        Err(UpdateError::Failed { code, tail }) => UpdateEvent::Failed { code: *code, tail: tail.clone() },
        Err(UpdateError::Spawn(message)) => UpdateEvent::Failed { code: -1, tail: message.clone() },
    });
    result
}

fn run_direct(
    graphify: &Path,
    root: &Path,
    name: &str,
    path_env: Option<&str>,
    on_event: &mut dyn FnMut(UpdateEvent),
) -> Result<(), UpdateError> {
    let (bin, args) = build_command(&Runner::Direct, graphify, root, name);
    let mut started = false;
    let (code, tail) = run(command(&bin, &args, path_env), &mut |line| {
        if !started {
            started = true;
            on_event(UpdateEvent::Running);
        }
        if let Some(line) = line {
            on_event(UpdateEvent::Line(line.to_string()));
        }
    })?;
    if code == 0 { Ok(()) } else { Err(UpdateError::Failed { code, tail }) }
}

fn run_queued(
    runner: &Runner,
    bin: &Path,
    graphify: &Path,
    root: &Path,
    name: &str,
    path_env: Option<&str>,
    on_event: &mut dyn FnMut(UpdateEvent),
) -> Result<(), UpdateError> {
    let (program, args) = build_command(runner, graphify, root, name);
    let added = command(&program, &args, path_env)
        .output()
        .map_err(|e| UpdateError::Spawn(e.to_string()))?;
    let stdout = String::from_utf8_lossy(&added.stdout);
    let Some(job_id) = parse_job_id(&stdout).filter(|_| added.status.success()) else {
        let all = format!("{stdout}\n{}", String::from_utf8_lossy(&added.stderr));
        return Err(UpdateError::Failed { code: added.status.code().unwrap_or(-1), tail: tail_of(&all) });
    };
    on_event(UpdateEvent::Queued { job_id: job_id.clone() });

    let (status, waited) =
        run(command(bin, &["wait".into(), job_id.clone()], path_env), &mut |_| {})?;
    let code = parse_wait_result(&waited).map_or(status, |(_, code)| code);
    if code == 0 {
        return Ok(());
    }
    let lines = TAIL_LINES.to_string();
    let log = command(bin, &["log".into(), job_id, "--zeilen".into(), lines], path_env).output();
    let tail = log
        .map(|out| tail_of(&String::from_utf8_lossy(&out.stdout)))
        .ok()
        .filter(|tail| !tail.is_empty())
        .unwrap_or(waited);
    Err(UpdateError::Failed { code, tail })
}

fn command(bin: &Path, args: &[String], path_env: Option<&str>) -> Command {
    let mut command = quiet_command(bin);
    command.args(args).stdin(Stdio::null());
    if let Some(path) = path_env {
        command.env("PATH", path);
    }
    command
}

fn tail_of(text: &str) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(TAIL_LINES)..].join("\n")
}

/// Streams both outputs. `on_line(None)` reports the successful start.
fn run(
    mut command: Command,
    on_line: &mut dyn FnMut(Option<&str>),
) -> Result<(i32, String), UpdateError> {
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| UpdateError::Spawn(e.to_string()))?;
    on_line(None);
    let (sender, lines) = mpsc::channel();
    let outputs: [Option<Box<dyn Read + Send>>; 2] = [
        child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
        child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
    ];
    for output in outputs.into_iter().flatten() {
        let sender = sender.clone();
        std::thread::spawn(move || {
            // Split on bytes: one invalid character must not end the stream.
            for line in BufReader::new(output).split(b'\n').map_while(Result::ok) {
                let line = String::from_utf8_lossy(&line).trim_end().to_string();
                if sender.send(line).is_err() {
                    break;
                }
            }
        });
    }
    drop(sender);
    let mut tail = VecDeque::with_capacity(TAIL_LINES);
    for line in lines.iter().filter(|l| !l.is_empty()) {
        on_line(Some(&line));
        if tail.len() == TAIL_LINES {
            tail.pop_front();
        }
        tail.push_back(line);
    }
    let status = child.wait().map_err(|e| UpdateError::Spawn(e.to_string()))?;
    Ok((status.code().unwrap_or(-1), Vec::from(tail).join("\n")))
}

/// At most one rebuild per repository at a time.
#[derive(Default)]
pub struct UpdateGuard {
    busy: Arc<Mutex<HashSet<String>>>,
}

/// Frees the repository again when dropped.
pub struct UpdateTicket {
    repo_id: String,
    busy: Arc<Mutex<HashSet<String>>>,
}

impl UpdateGuard {
    pub fn try_begin(&self, repo_id: &str) -> Option<UpdateTicket> {
        let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        busy.insert(repo_id.to_string())
            .then(|| UpdateTicket { repo_id: repo_id.to_string(), busy: self.busy.clone() })
    }
}

impl Drop for UpdateTicket {
    fn drop(&mut self) {
        let mut busy = self.busy.lock().unwrap_or_else(PoisonError::into_inner);
        busy.remove(&self.repo_id);
    }
}
