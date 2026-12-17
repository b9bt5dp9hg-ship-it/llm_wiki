//! Decides whether a picked folder is a code repository (code area) or a
//! collection of documents (wiki import).
use std::collections::VecDeque;
use std::fs;
use std::path::Path;

use serde::Serialize;

const MAX_FILES: u32 = 5000;
const SKIPPED: [&str; 13] = [
    ".git", "node_modules", "target", "build", "dist", ".worktrees", "Library", "Temp", "obj",
    ".venv", "graphify-out", "Pods", "__pycache__",
];
pub const CODE_EXTENSIONS: [&str; 26] = [
    "rs", "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "cs", "swift", "kt", "java", "go", "rb",
    "php", "c", "h", "cpp", "hpp", "m", "mm", "gd", "lua", "dart", "scala", "sh",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderProbe {
    pub is_git: bool,
    pub code_files: u32,
    pub total_files: u32,
    pub has_graph: bool,
    pub is_code_repo: bool,
}

/// Counts at most 5000 files, outer folders first; links are not followed.
pub fn probe_folder(root: &Path) -> FolderProbe {
    let (mut code_files, mut total_files) = (0u32, 0u32);
    let mut folders = VecDeque::from([root.to_path_buf()]);
    'walk: while let Some(folder) = folders.pop_front() {
        let Ok(entries) = fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if SKIPPED.contains(&name.as_ref()) {
                continue;
            }
            if kind.is_dir() {
                folders.push_back(entry.path());
            } else if kind.is_file() {
                total_files += 1;
                let extension = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
                if extension.is_some_and(|e| CODE_EXTENSIONS.contains(&e.as_str())) {
                    code_files += 1;
                }
                if total_files >= MAX_FILES {
                    break 'walk;
                }
            }
        }
    }
    // `.git` is a file in linked worktrees and submodules.
    let is_git = root.join(".git").exists();
    FolderProbe {
        is_git,
        code_files,
        total_files,
        has_graph: root.join("graphify-out/graph.json").is_file(),
        is_code_repo: is_git && total_files > 0 && code_files * 5 >= total_files,
    }
}
