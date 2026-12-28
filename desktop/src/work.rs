//! Work on this machine: the repositories under the folders the person names
//! and their worktrees, how much the agents (Claude Code, Codex) used, and
//! how the machine is doing.
//!
//! Everything is read here, on the machine. Git is asked with `git` itself and
//! told not to take its optional locks, so looking writes nothing. Of an
//! agent's session files only the token counts, the folder and the time are
//! read, never what was said. A short summary goes to the box as one note,
//! rewritten at most once an hour; nothing else leaves.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use chrono::{DateTime, Local, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sprite_core::{Sprite, SpriteError};
use sysinfo::{Disks, ProcessesToUpdate, System};

use crate::App;

const DAY: i64 = 86_400;
/// A session file written to this recently counts as a session under way.
const ACTIVE_SECS: i64 = 600;
/// The days of use shown, today included.
const DAYS: i64 = 7;
/// The note is rewritten no more often than this.
const NOTE_EVERY: Duration = Duration::from_secs(3600);

pub struct Work {
    /// The app's own folder: the folders to look in, and the note's id.
    dir: PathBuf,
    home: PathBuf,
    /// Session files already read, by path: read again only when they grew.
    files: Mutex<HashMap<PathBuf, Parsed>>,
    stats: Mutex<Stats>,
    /// The worktrees last found: the only folders `work_open` opens.
    known: Mutex<HashSet<PathBuf>>,
    /// The summary last sent, and when.
    sent: Mutex<Option<(String, Instant)>>,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

fn mtime(path: &Path) -> i64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs() as i64)
}

impl Work {
    pub fn new(dir: PathBuf) -> Arc<Self> {
        let home = PathBuf::from(std::env::var_os("HOME").unwrap_or_else(|| ".".into()));
        Arc::new(Self {
            dir,
            home,
            files: Mutex::default(),
            stats: Mutex::new(Stats::new()),
            known: Mutex::default(),
            sent: Mutex::default(),
        })
    }

    /// The folders repositories are looked for in: the lines of
    /// `work-folders` in the app's folder, else `~/src`.
    pub fn folders(&self) -> Vec<PathBuf> {
        let saved: Vec<PathBuf> = std::fs::read_to_string(self.dir.join("work-folders"))
            .unwrap_or_default()
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(PathBuf::from)
            .collect();
        if saved.is_empty() { vec![self.home.join("src")] } else { saved }
    }

    fn set_folders(&self, folders: &[String]) -> std::io::Result<()> {
        let text: String = folders.iter().map(|f| f.trim()).filter(|f| !f.is_empty()).map(|f| format!("{f}\n")).collect();
        std::fs::write(self.dir.join("work-folders"), text)
    }

    fn note_on(&self) -> bool {
        !self.dir.join("work-note-off").exists()
    }
}

// ---- repositories and their worktrees ----

fn git(at: &Path, args: &[&str]) -> Option<String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(at)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// A badge on a row: a word, and how much it wants the person.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Badge {
    /// `bad`, `warn`, `busy` or `quiet`.
    pub tone: &'static str,
    pub label: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Tree {
    pub path: String,
    pub name: String,
    /// The repository's own folder, not a worktree added to it.
    pub main: bool,
    /// Empty when no branch is checked out.
    pub branch: String,
    pub upstream: String,
    pub ahead: u32,
    pub behind: u32,
    /// Files changed and not committed, new files included.
    pub changed: u32,
    /// Commits here that no remote has.
    pub unpushed: u32,
    /// The branch is already in the repository's main branch.
    pub merged: bool,
    /// The folder is gone though git still lists it.
    pub missing: bool,
    /// When it was last worked on: the last commit, or a changed file.
    pub touched: i64,
    pub subject: String,
    pub badges: Vec<Badge>,
    /// One line on where it stands.
    pub line: String,
    /// Something was left behind here for more than a day.
    pub left: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Repo {
    pub name: String,
    pub path: String,
    pub remote: bool,
    pub touched: i64,
    /// How many of its folders have something left behind.
    pub left: u32,
    pub badges: Vec<Badge>,
    /// One line on where it stands, all its folders together.
    pub line: String,
    pub trees: Vec<Tree>,
}

/// What was left in a repository's folders, as one phrase: "commits not
/// pushed in 2 folders; uncommitted changes in 1 folder".
fn left_in(trees: &[Tree], remote: bool) -> String {
    let left = || trees.iter().filter(|t| t.left);
    let count = |n: usize, what: &str| (n > 0).then(|| format!("{what} in {}", plural(n as u32, "folder", "folders")));
    [
        count(left().filter(|t| t.unpushed > 0 && remote).count(), "commits not pushed"),
        count(left().filter(|t| t.changed > 0).count(), "uncommitted changes"),
        count(left().filter(|t| t.missing).count(), "a folder gone"),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join("; ")
}

/// The words on a repository: what its folders say, together.
fn describe_repo(repo: &mut Repo) {
    let trees = &repo.trees;
    let badge = |tone, label: String| Badge { tone, label };
    let has = |label: &str| trees.iter().any(|t| t.badges.iter().any(|b| b.label == label));
    let mut badges = Vec::new();
    if has("Changing") {
        badges.push(badge("busy", "Changing".into()));
    }
    if has("Unsaved") {
        badges.push(badge("warn", "Unsaved".into()));
    }
    if repo.remote && trees.iter().any(|t| t.unpushed > 0) {
        badges.push(badge("warn", "Not pushed".into()));
    }
    let merged = trees.iter().filter(|t| t.badges.iter().any(|b| b.label == "Merged")).count();
    if merged > 0 {
        badges.push(badge("quiet", format!("{merged} merged")));
    }
    if !repo.remote {
        badges.push(badge("quiet", "No remote".into()));
    }
    if badges.is_empty() {
        badges.push(badge("quiet", "Clean".into()));
    }
    repo.left = trees.iter().filter(|t| t.left).count() as u32;
    let main = &trees[0];
    let mut line = if main.branch.is_empty() {
        "No branch checked out.".to_string()
    } else {
        format!("Branch {}.", main.branch)
    };
    if trees.len() > 1 {
        line += &format!(" {}.", plural(trees.len() as u32 - 1, "worktree", "worktrees"));
    }
    if repo.left > 0 {
        let said = left_in(trees, repo.remote);
        line += &format!(" {}{}.", said[..1].to_uppercase(), &said[1..]);
    } else if trees.len() == 1 {
        line += &format!(" {}", main.line);
    }
    repo.badges = badges;
    repo.line = line;
}

/// Repositories directly in `folder` or one folder further down. A folder
/// with a `.git` folder is one; a worktree (a `.git` file) is found through
/// its repository instead.
fn find_repos(folder: &Path, depth: u8, found: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(folder) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if !entry.file_type().is_ok_and(|t| t.is_dir()) || entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        if path.join(".git").is_dir() {
            found.push(path);
        } else if depth > 0 && !path.join(".git").exists() {
            find_repos(&path, depth - 1, found);
        }
    }
}

fn plural(n: u32, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

/// "2 days", "3 hours", "5 minutes" or "moments".
pub fn span(secs: i64) -> String {
    for (size, word) in [(DAY, "day"), (3600, "hour"), (60, "minute")] {
        if secs >= size {
            let n = (secs as f64 / size as f64).round() as i64;
            return format!("{n} {word}{}", if n == 1 { "" } else { "s" });
        }
    }
    "moments".into()
}

/// The words on a worktree: its badges, the line under its name, and
/// whether something was left behind.
fn describe(tree: &mut Tree, remote: bool, at: i64) {
    let old = at - tree.touched > DAY;
    let mut badges = Vec::new();
    let mut says = Vec::new();
    let badge = |tone, label: String| Badge { tone, label };
    if tree.missing {
        badges.push(badge("warn", "Folder gone".into()));
        says.push("Git lists this worktree, and its folder is gone.".to_string());
    }
    if tree.changed > 0 {
        badges.push(badge(if old { "warn" } else { "busy" }, if old { "Unsaved".into() } else { "Changing".into() }));
        says.push(format!("{} changed and not committed.", plural(tree.changed, "file", "files")));
    }
    if tree.unpushed > 0 && remote {
        badges.push(badge("warn", format!("{} not pushed", tree.unpushed)));
        says.push(format!("{} not pushed.", plural(tree.unpushed, "commit", "commits")));
    }
    if tree.behind > 0 {
        badges.push(badge("quiet", format!("{} behind", tree.behind)));
        says.push(format!("{} behind {}.", plural(tree.behind, "commit", "commits"), tree.upstream));
    }
    let done = !tree.main && tree.merged && tree.changed == 0 && !tree.missing;
    if done {
        badges.push(badge("quiet", "Merged".into()));
        says.push("Its branch is merged, so this worktree can go.".to_string());
    } else if !tree.main && at - tree.touched > 14 * DAY && !tree.missing {
        badges.push(badge("quiet", "Idle".into()));
        says.push(format!("Not touched for {}.", span(at - tree.touched)));
    }
    if !remote && tree.main {
        badges.push(badge("quiet", "No remote".into()));
        says.push("Nothing else has a copy of this repository.".to_string());
    }
    tree.left = tree.missing || (old && (tree.changed > 0 || (tree.unpushed > 0 && remote)));
    if badges.is_empty() {
        badges.push(badge("quiet", "Clean".into()));
        says.push(if remote {
            "Everything is committed and pushed.".to_string()
        } else {
            "Everything is committed.".to_string()
        });
    }
    tree.badges = badges;
    tree.line = says.join(" ");
}

/// One worktree, read with a few `git` calls.
fn read_tree(path: &Path, main: bool, missing: bool, default: &str, remote: bool, at: i64) -> Tree {
    let mut tree = Tree {
        path: path.to_string_lossy().into_owned(),
        name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        main,
        missing,
        ..Tree::default()
    };
    if missing {
        describe(&mut tree, remote, at);
        return tree;
    }
    let mut newest = 0;
    if let Some(status) = git(path, &["status", "--porcelain=v2", "--branch", "--untracked-files=normal"]) {
        for line in status.lines() {
            if let Some(head) = line.strip_prefix("# branch.head ") {
                tree.branch = if head == "(detached)" { String::new() } else { head.to_string() };
            } else if let Some(upstream) = line.strip_prefix("# branch.upstream ") {
                tree.upstream = upstream.to_string();
            } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
                let mut parts = ab.split(' ');
                tree.ahead = parts.next().and_then(|a| a.trim_start_matches('+').parse().ok()).unwrap_or(0);
                tree.behind = parts.next().and_then(|b| b.trim_start_matches('-').parse().ok()).unwrap_or(0);
            } else if !line.starts_with('#') && !line.is_empty() {
                tree.changed += 1;
                // When the work was last touched: the newest of the first changed files.
                if tree.changed <= 40 {
                    let fields = match line.as_bytes()[0] {
                        b'1' => 8,
                        b'2' => 9,
                        b'u' => 10,
                        _ => 1,
                    };
                    if let Some(file) = line.splitn(fields + 1, ' ').nth(fields) {
                        let file = file.split('\t').next().unwrap_or(file);
                        newest = newest.max(mtime(&path.join(file)));
                    }
                }
            }
        }
    }
    if let Some(log) = git(path, &["log", "-1", "--format=%ct%x09%s"]) {
        let (when, subject) = log.trim_end().split_once('\t').unwrap_or((log.trim(), ""));
        newest = newest.max(when.parse().unwrap_or(0));
        tree.subject = subject.to_string();
    }
    tree.touched = newest;
    if remote {
        tree.unpushed = git(path, &["rev-list", "--count", "HEAD", "--not", "--remotes"])
            .and_then(|n| n.trim().parse().ok())
            .unwrap_or(0);
    }
    if !main && !default.is_empty() && tree.branch != default.rsplit('/').next().unwrap_or(default) {
        tree.merged = git(path, &["merge-base", "--is-ancestor", "HEAD", default]).is_some();
    }
    describe(&mut tree, remote, at);
    tree
}

fn read_repo(path: &Path, at: i64) -> Option<Repo> {
    let listed = git(path, &["worktree", "list", "--porcelain"])?;
    let remote = git(path, &["remote"]).is_some_and(|r| !r.trim().is_empty());
    // What "merged" is measured against: the remote's main branch, else a local one.
    let default = git(path, &["symbolic-ref", "-q", "refs/remotes/origin/HEAD"])
        .map(|r| r.trim().to_string())
        .or_else(|| {
            ["refs/heads/main", "refs/heads/master"]
                .into_iter()
                .find(|b| git(path, &["rev-parse", "-q", "--verify", b]).is_some())
                .map(String::from)
        })
        .unwrap_or_default();
    let mut wanted: Vec<(PathBuf, bool)> = Vec::new();
    for block in listed.split("\n\n") {
        let Some(tree) = block.lines().find_map(|l| l.strip_prefix("worktree ")) else {
            continue;
        };
        if block.lines().any(|l| l == "bare") {
            continue;
        }
        wanted.push((PathBuf::from(tree), block.lines().any(|l| l.starts_with("prunable"))));
    }
    let mut trees: Vec<Tree> = std::thread::scope(|scope| {
        let jobs: Vec<_> = wanted
            .iter()
            .enumerate()
            .map(|(i, (tree, prunable))| {
                let default = default.as_str();
                scope.spawn(move || read_tree(tree, i == 0, *prunable || !tree.is_dir(), default, remote, at))
            })
            .collect();
        jobs.into_iter().filter_map(|job| job.join().ok()).collect()
    });
    // The repository's own folder first, then the worktrees, the latest first.
    trees[1..].sort_by(|a, b| b.touched.cmp(&a.touched).then(a.path.cmp(&b.path)));
    let mut repo = Repo {
        name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        path: path.to_string_lossy().into_owned(),
        remote,
        touched: trees.iter().map(|t| t.touched).max().unwrap_or(0),
        trees,
        ..Repo::default()
    };
    describe_repo(&mut repo);
    Some(repo)
}

/// Every repository under `folders`, the one touched last first.
pub fn scan(folders: &[PathBuf]) -> Vec<Repo> {
    let mut paths = Vec::new();
    for folder in folders {
        find_repos(folder, 1, &mut paths);
    }
    paths.sort();
    paths.dedup();
    let at = now();
    let mut repos: Vec<Repo> = std::thread::scope(|scope| {
        let jobs: Vec<_> = paths.iter().map(|path| scope.spawn(move || read_repo(path, at))).collect();
        jobs.into_iter().filter_map(|job| job.join().ok().flatten()).collect()
    });
    repos.sort_by(|a, b| b.touched.cmp(&a.touched).then(a.name.cmp(&b.name)));
    repos
}

// ---- what the agents used ----

#[derive(Clone, Copy, Default, Debug, PartialEq, Serialize)]
pub struct Tokens {
    /// Read and written new: input that was not in the cache, and output.
    pub new: u64,
    /// Read again from the cache.
    pub cached: u64,
}

impl Tokens {
    fn add(&mut self, other: Tokens) {
        self.new += other.new;
        self.cached += other.cached;
    }
}

#[derive(Clone, Debug)]
struct Row {
    cwd: String,
    day: NaiveDate,
    model: String,
    tokens: Tokens,
}

#[derive(Clone, Debug, Default)]
struct Parsed {
    stamp: (i64, u64),
    agent: &'static str,
    rows: Vec<Row>,
    /// Codex says how much of the plan is used: the last it said, and when.
    limits: Option<(i64, Value)>,
}

fn day_of(stamp: &str) -> Option<(NaiveDate, i64)> {
    let at = DateTime::parse_from_rfc3339(stamp).ok()?;
    Some((at.with_timezone(&Local).date_naive(), at.timestamp()))
}

#[derive(Deserialize)]
struct ClaudeLine {
    timestamp: Option<String>,
    cwd: Option<String>,
    message: Option<ClaudeMessage>,
}

#[derive(Deserialize)]
struct ClaudeMessage {
    id: Option<String>,
    model: Option<String>,
    usage: Option<ClaudeUsage>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct ClaudeUsage {
    input_tokens: u64,
    output_tokens: u64,
    cache_creation_input_tokens: u64,
    cache_read_input_tokens: u64,
}

fn sum_rows(rows: impl IntoIterator<Item = Row>) -> Vec<Row> {
    let mut sums: BTreeMap<(String, NaiveDate, String), Tokens> = BTreeMap::new();
    for row in rows {
        sums.entry((row.cwd, row.day, row.model)).or_default().add(row.tokens);
    }
    sums.into_iter().map(|((cwd, day, model), tokens)| Row { cwd, day, model, tokens }).collect()
}

/// A Claude Code session file. One answer is written as several lines with
/// the same message id and the same counts: it is counted once.
fn read_claude(file: impl BufRead) -> Parsed {
    let mut by_id: HashMap<String, Row> = HashMap::new();
    let mut unnamed = Vec::new();
    for line in file.lines().map_while(Result::ok) {
        if !line.contains("\"usage\"") {
            continue;
        }
        let Ok(parsed) = serde_json::from_str::<ClaudeLine>(&line) else { continue };
        let (Some(message), Some(stamp)) = (parsed.message, parsed.timestamp) else {
            continue;
        };
        let (Some(usage), Some((day, _))) = (message.usage, day_of(&stamp)) else {
            continue;
        };
        let tokens = Tokens {
            new: usage.input_tokens + usage.cache_creation_input_tokens + usage.output_tokens,
            cached: usage.cache_read_input_tokens,
        };
        if tokens == Tokens::default() {
            continue;
        }
        let row = Row {
            cwd: parsed.cwd.unwrap_or_default(),
            day,
            model: message.model.unwrap_or_default(),
            tokens,
        };
        match message.id {
            Some(id) => {
                by_id.insert(id, row);
            }
            None => unnamed.push(row),
        }
    }
    Parsed {
        agent: "Claude Code",
        rows: sum_rows(by_id.into_values().chain(unnamed)),
        ..Parsed::default()
    }
}

/// A Codex session file. It says the session's running total after each
/// turn; what a turn used is the difference from the total before.
fn read_codex(file: impl BufRead) -> Parsed {
    let mut rows = Vec::new();
    let mut limits = None;
    let (mut cwd, mut model) = (String::new(), String::from("codex"));
    let mut before = (0u64, 0u64, 0u64);
    for line in file.lines().map_while(Result::ok) {
        let counts = line.contains("\"token_count\"");
        if !counts && !line.contains("\"session_meta\"") && !line.contains("\"turn_context\"") {
            continue;
        }
        let Ok(value) = serde_json::from_str::<Value>(&line) else { continue };
        let payload = &value["payload"];
        if !counts {
            if let Some(dir) = payload["cwd"].as_str() {
                cwd = dir.to_string();
            }
            if let Some(name) = payload["model"].as_str() {
                model = name.to_string();
            }
            continue;
        }
        let Some((day, at)) = value["timestamp"].as_str().and_then(day_of) else {
            continue;
        };
        if payload["rate_limits"].is_object() {
            limits = Some((at, payload["rate_limits"].clone()));
        }
        let total = &payload["info"]["total_token_usage"];
        let Some(input) = total["input_tokens"].as_u64() else { continue };
        let now = (
            input,
            total["cached_input_tokens"].as_u64().unwrap_or(0),
            total["output_tokens"].as_u64().unwrap_or(0),
        );
        // A total that went down is a session that started over.
        let since = if now.0 >= before.0 && now.1 >= before.1 && now.2 >= before.2 {
            (now.0 - before.0, now.1 - before.1, now.2 - before.2)
        } else {
            now
        };
        before = now;
        let tokens = Tokens {
            new: since.0.saturating_sub(since.1) + since.2,
            cached: since.1,
        };
        if tokens != Tokens::default() {
            rows.push(Row {
                cwd: cwd.clone(),
                day,
                model: model.clone(),
                tokens,
            });
        }
    }
    Parsed {
        agent: "Codex",
        rows: sum_rows(rows),
        limits,
        ..Parsed::default()
    }
}

fn session_files(root: &Path, since: i64, found: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => session_files(&path, since, found),
            Ok(kind) if kind.is_file() && path.extension().is_some_and(|e| e == "jsonl") && mtime(&path) >= since => found.push(path),
            _ => {}
        }
    }
}

/// Where the agents keep their sessions.
fn agent_roots(home: &Path) -> [(&'static str, PathBuf); 2] {
    let claude = std::env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from).unwrap_or_else(|| home.join(".claude"));
    let codex = std::env::var_os("CODEX_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".codex"));
    [("Claude Code", claude.join("projects")), ("Codex", codex.join("sessions"))]
}

/// The worktree a folder is in: the longest of `trees` it is inside.
fn tree_of<'a>(cwd: &str, trees: &'a [String]) -> Option<&'a str> {
    let cwd = Path::new(cwd);
    trees.iter().filter(|t| cwd.starts_with(t.as_str())).max_by_key(|t| t.len()).map(String::as_str)
}

impl Work {
    /// What the agents used in the last seven days, from their session files.
    /// `trees` are the worktree folders, to say where the use was.
    pub fn usage(&self, roots: &[(&'static str, PathBuf)], trees: &[String]) -> Value {
        let at = now();
        let today = Local::now().date_naive();
        let first = today - chrono::Duration::days(DAYS - 1);
        let mut files = self.files.lock().unwrap();
        let mut seen = HashSet::new();
        let mut active: Vec<Value> = Vec::new();
        for (agent, root) in roots {
            let mut found = Vec::new();
            session_files(root, at - (DAYS + 1) * DAY, &mut found);
            for path in found {
                let Ok(meta) = std::fs::metadata(&path) else { continue };
                let stamp = (mtime(&path), meta.len());
                if files.get(&path).is_none_or(|p| p.stamp != stamp) {
                    let Ok(file) = std::fs::File::open(&path) else { continue };
                    let reader = BufReader::with_capacity(1 << 16, file);
                    let mut parsed = if *agent == "Codex" { read_codex(reader) } else { read_claude(reader) };
                    parsed.stamp = stamp;
                    files.insert(path.clone(), parsed);
                }
                if at - stamp.0 <= ACTIVE_SECS
                    && let Some(row) = files[&path].rows.last()
                {
                    active.push(json!({ "agent": agent, "tree": tree_of(&row.cwd, trees), "cwd": row.cwd }));
                }
                seen.insert(path);
            }
        }
        files.retain(|path, _| seen.contains(path));

        let mut days: BTreeMap<NaiveDate, BTreeMap<&str, u64>> = (0..DAYS).map(|d| (first + chrono::Duration::days(d), BTreeMap::new())).collect();
        let mut agents: BTreeMap<&str, (Tokens, u32)> = BTreeMap::new();
        let mut by_tree: BTreeMap<String, (Tokens, u32, u32)> = BTreeMap::new();
        let mut models: BTreeMap<String, u64> = BTreeMap::new();
        let mut elsewhere = Tokens::default();
        let mut outside: BTreeMap<String, u64> = BTreeMap::new();
        let mut total = Tokens::default();
        let mut limits: BTreeMap<&str, (i64, Value)> = BTreeMap::new();
        for parsed in files.values() {
            if let Some((when, said)) = &parsed.limits
                && limits.get(parsed.agent).is_none_or(|(old, _)| old < when)
            {
                limits.insert(parsed.agent, (*when, said.clone()));
            }
            let mut counted: HashSet<&str> = HashSet::new();
            let mut in_window = false;
            for row in parsed.rows.iter().filter(|r| r.day >= first && r.day <= today) {
                in_window = true;
                total.add(row.tokens);
                *days.entry(row.day).or_default().entry(parsed.agent).or_default() += row.tokens.new;
                agents.entry(parsed.agent).or_default().0.add(row.tokens);
                *models.entry(row.model.clone()).or_default() += row.tokens.new;
                match tree_of(&row.cwd, trees) {
                    Some(tree) => {
                        let entry = by_tree.entry(tree.to_string()).or_default();
                        entry.0.add(row.tokens);
                        // A session counts once for a worktree, and once more if it ran today.
                        if counted.insert(tree) {
                            entry.1 += 1;
                            if parsed.rows.iter().any(|r| r.day == today && tree_of(&r.cwd, trees) == Some(tree)) {
                                entry.2 += 1;
                            }
                        }
                    }
                    None => {
                        elsewhere.add(row.tokens);
                        *outside.entry(row.cwd.clone()).or_default() += row.tokens.new;
                    }
                }
            }
            if in_window {
                agents.entry(parsed.agent).or_default().1 += 1;
            }
        }
        let mut models: Vec<(String, u64)> = models.into_iter().collect();
        models.sort_by_key(|m| std::cmp::Reverse(m.1));
        let mut outside: Vec<(String, u64)> = outside.into_iter().collect();
        outside.sort_by_key(|o| std::cmp::Reverse(o.1));
        json!({
            "total": total,
            "elsewhere": elsewhere,
            "outside": outside.iter().take(5).map(|(folder, new)| json!({ "folder": folder, "new": new })).collect::<Vec<_>>(),
            "days": days.iter().map(|(day, by)| json!({ "day": day.to_string(), "weekday": day.format("%a").to_string(), "by": by })).collect::<Vec<_>>(),
            "agents": agents.iter().map(|(agent, (tokens, sessions))| json!({
                "agent": agent, "new": tokens.new, "cached": tokens.cached, "sessions": sessions,
                "active": active.iter().filter(|a| a["agent"] == *agent).count(),
            })).collect::<Vec<_>>(),
            "trees": by_tree.iter().map(|(tree, (tokens, sessions, today))| (tree.clone(), json!({ "new": tokens.new, "cached": tokens.cached, "sessions": sessions, "today": today }))).collect::<serde_json::Map<_, _>>(),
            "models": models.iter().take(6).map(|(model, new)| json!({ "model": model, "new": new })).collect::<Vec<_>>(),
            "active": active,
            "limits": limits.iter().map(|(agent, (when, said))| plan_left(agent, *when, said, at)).collect::<Vec<_>>(),
        })
    }
}

/// How much of an agent's plan is used, from what Codex writes with each
/// turn: the short window and the week. A window that has ended since then
/// is said to have started again.
fn plan_left(agent: &str, when: i64, said: &Value, at: i64) -> Value {
    let window = |w: &Value| {
        let minutes = w["window_minutes"].as_i64()?;
        let resets = w["resets_at"].as_i64().unwrap_or(0);
        let over = resets > 0 && resets <= at;
        Some(json!({
            "label": if minutes >= 7 * 24 * 60 { "This week".to_string() } else if minutes % 60 == 0 { format!("{}-hour window", minutes / 60) } else { format!("{minutes}-minute window") },
            "used": if over { 0.0 } else { w["used_percent"].as_f64().unwrap_or(0.0) },
            "resets_at": if over { 0 } else { resets },
            "over": over,
        }))
    };
    let windows: Vec<Value> = [&said["primary"], &said["secondary"]].into_iter().filter_map(window).collect();
    json!({ "agent": agent, "at": when, "plan": said["plan_type"], "windows": windows })
}

// ---- the machine ----

struct Stats {
    system: System,
    /// Bytes the disks had written when last asked, and when that was.
    written: Option<(u64, Instant)>,
    /// Whether `nvidia-smi` answered; not asked again once it did not.
    nvidia: Option<bool>,
}

impl Stats {
    fn new() -> Self {
        Self {
            system: System::new(),
            written: None,
            nvidia: None,
        }
    }
}

/// Bytes written to the physical disks since the machine started.
#[cfg(target_os = "linux")]
fn disk_written() -> Option<u64> {
    let stats = std::fs::read_to_string("/proc/diskstats").ok()?;
    let mut bytes = 0u64;
    for line in stats.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        // Whole disks only: a partition, or a mapped volume on top, would count twice.
        if fields.len() > 9 && Path::new("/sys/block").join(fields[2]).join("device").exists() {
            bytes += fields[9].parse::<u64>().unwrap_or(0) * 512;
        }
    }
    Some(bytes)
}

#[cfg(not(target_os = "linux"))]
fn disk_written() -> Option<u64> {
    None
}

fn nvidia() -> Option<Value> {
    let out = Command::new("nvidia-smi")
        .args(["--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|o| o.status.success())?;
    let text = String::from_utf8_lossy(&out.stdout);
    let fields: Vec<&str> = text.lines().next()?.split(',').map(str::trim).collect();
    (fields.len() == 4).then(|| {
        json!({
            "name": fields[0], "used": fields[1].parse::<f64>().unwrap_or(0.0),
            "memory_mb": fields[2].parse::<u64>().unwrap_or(0), "memory_total_mb": fields[3].parse::<u64>().unwrap_or(0),
        })
    })
}

impl Work {
    /// How the machine is doing now. Processor and disk figures are since
    /// the call before, so the first answer has none.
    pub fn machine(&self) -> Value {
        let mut stats = self.stats.lock().unwrap();
        stats.system.refresh_cpu_usage();
        stats.system.refresh_memory();
        stats.system.refresh_processes(ProcessesToUpdate::All, true);
        let cores = stats.system.cpus().len().max(1);
        let total = stats.system.total_memory();

        // Programs by name: a browser is many processes and one thing to a person.
        let mut groups: HashMap<String, (f32, u64, u64, u32)> = HashMap::new();
        for process in stats.system.processes().values().filter(|p| p.thread_kind().is_none()) {
            let group = groups.entry(process.name().to_string_lossy().into_owned()).or_default();
            group.0 += process.cpu_usage() / cores as f32;
            group.1 += process.memory();
            group.2 += process.disk_usage().written_bytes;
            group.3 += 1;
        }
        let mut top: Vec<(String, (f32, u64, u64, u32))> = groups.into_iter().collect();
        top.sort_by(|a, b| b.1.0.total_cmp(&a.1.0).then(b.1.1.cmp(&a.1.1)));
        let top: Vec<Value> = top
            .iter()
            .take(6)
            .map(|(name, (cpu, memory, _, count))| json!({ "name": name, "cpu": cpu, "memory": memory, "count": count }))
            .collect();

        let disks = Disks::new_with_refreshed_list();
        let disk = disks
            .list()
            .iter()
            .filter(|d| self.home.starts_with(d.mount_point()))
            .max_by_key(|d| d.mount_point().as_os_str().len());
        let written = disk_written();
        let rate = match (written, stats.written) {
            (Some(now), Some((before, at))) if at.elapsed().as_secs_f64() > 0.5 => Some(now.saturating_sub(before) as f64 / at.elapsed().as_secs_f64()),
            _ => None,
        };
        if let Some(now) = written
            && stats.written.is_none_or(|(_, at)| at.elapsed().as_secs_f64() > 0.5)
        {
            stats.written = Some((now, Instant::now()));
        }
        let gpu = if stats.nvidia == Some(false) {
            None
        } else {
            let answer = nvidia();
            stats.nvidia = Some(answer.is_some());
            answer
        };
        json!({
            "name": System::host_name(),
            "cores": cores,
            "cpu": stats.system.global_cpu_usage(),
            "load": System::load_average().one,
            "memory": total.saturating_sub(stats.system.available_memory()),
            "memory_total": total,
            "disk_free": disk.map(|d| d.available_space()),
            "disk_total": disk.map(|d| d.total_space()),
            "write_rate": rate,
            "written": written,
            "gpu": gpu,
            "top": top,
        })
    }
}

// ---- the note for the box ----

fn short(n: u64) -> String {
    match n {
        0..1_000 => n.to_string(),
        1_000..1_000_000 => format!("{:.0}k", n as f64 / 1e3),
        1_000_000..1_000_000_000 => format!("{:.1}M", n as f64 / 1e6),
        _ => format!("{:.1}B", n as f64 / 1e9),
    }
}

/// The summary as the lines of a note: its title, then what was left
/// behind, what was worked on, and what the agents used. Only names,
/// branches and counts: no paths, nothing from a file.
pub fn summary(host: &str, repos: &[Repo], usage: &Value, disk: Option<(u64, u64)>, at: i64) -> Vec<String> {
    let mut lines = vec![format!("Work on {host}"), String::new()];
    // What was left in the last month, a line a repository; older than that, only their names.
    let month = 30 * DAY;
    let mut left: Vec<String> = repos
        .iter()
        .filter(|r| r.left > 0 && at - r.touched <= month)
        .map(|repo| {
            let oldest = repo.trees.iter().filter(|t| t.left).map(|t| at - t.touched).max().unwrap_or(0);
            format!("- {}: {}, for {}.", repo.name, left_in(&repo.trees, repo.remote), span(oldest))
        })
        .collect();
    let older: Vec<&str> = repos.iter().filter(|r| r.left > 0 && at - r.touched > month).map(|r| r.name.as_str()).collect();
    if !older.is_empty() {
        let named = older.iter().take(4).copied().collect::<Vec<_>>().join(", ");
        let more = if older.len() > 4 {
            format!(" and {} more", older.len() - 4)
        } else {
            String::new()
        };
        left.push(format!("- Untouched for over a month, with something left: {named}{more}."));
    }
    lines.push("Left behind".into());
    if left.is_empty() {
        lines.push("- Nothing has been left for more than a day.".into());
    }
    lines.extend(left);
    lines.push(String::new());

    lines.push("Worked on this week".into());
    let recent: Vec<&Repo> = repos.iter().filter(|r| at - r.touched <= DAYS * DAY).collect();
    if recent.is_empty() {
        lines.push("- Nothing.".into());
    }
    for repo in recent {
        let extra = repo.trees.len() - 1;
        let used = repo.trees.iter().map(|t| usage["trees"][&t.path]["new"].as_u64().unwrap_or(0)).sum::<u64>();
        let mut line = format!("- {}: last touched {} ago", repo.name, span(at - repo.touched));
        if extra > 0 {
            line += &format!(", {}", plural(extra as u32, "worktree", "worktrees"));
        }
        if used > 0 {
            line += &format!(", {} agent tokens", short(used));
        }
        lines.push(line + ".");
    }
    lines.push(String::new());

    lines.push("Agent use, last 7 days".into());
    let agents = usage["agents"].as_array().cloned().unwrap_or_default();
    if agents.is_empty() {
        lines.push("- None.".into());
    }
    for agent in agents {
        lines.push(format!(
            "- {}: {} new tokens in {}.",
            agent["agent"].as_str().unwrap_or(""),
            short(agent["new"].as_u64().unwrap_or(0)),
            plural(agent["sessions"].as_u64().unwrap_or(0) as u32, "session", "sessions")
        ));
    }
    if let Some((free, total)) = disk.filter(|d| d.1 > 0) {
        lines.push(String::new());
        lines.push(format!("Disk: {:.0} GB free of {:.0} GB.", free as f64 / 1e9, total as f64 / 1e9));
    }
    lines
}

impl Work {
    /// The summary of now, and the worktree folders it was made from.
    fn summary_now(&self) -> Vec<String> {
        let repos = scan(&self.folders());
        let trees: Vec<String> = repos.iter().flat_map(|r| r.trees.iter().map(|t| t.path.clone())).collect();
        let usage = self.usage(&agent_roots(&self.home), &trees);
        let disks = Disks::new_with_refreshed_list();
        let disk = disks
            .list()
            .iter()
            .filter(|d| self.home.starts_with(d.mount_point()))
            .max_by_key(|d| d.mount_point().as_os_str().len());
        let host = System::host_name().unwrap_or_else(|| "this machine".into());
        summary(&host, &repos, &usage, disk.map(|d| (d.available_space(), d.total_space())), now())
    }

    /// Write the summary into its note and send it. The note is made the
    /// first time; after that the same one is rewritten. A box out of reach
    /// gets it at the next sync.
    fn send(&self, sprite: &Arc<Sprite>, lines: Vec<String>) -> Result<(), SpriteError> {
        let reach = |done: Result<(), SpriteError>| match done {
            Err(SpriteError::Offline { .. } | SpriteError::Locked) => Ok(()),
            other => other,
        };
        let id_file = self.dir.join("work-note");
        let id = std::fs::read_to_string(&id_file).unwrap_or_default().trim().to_string();
        if !id.is_empty()
            && let Ok(note) = sprite.clone().open_note(id)
        {
            note.apply_lines(note.blocks(), lines)?;
            return reach(note.sync().map(|_| ()));
        }
        let id = sprite.create_note(lines.join("\n"))?;
        std::fs::write(&id_file, &id).map_err(|e| SpriteError::Storage { reason: e.to_string() })?;
        reach(sprite.sync().map(|_| ()))
    }

    /// Send the summary if it says something new and an hour has passed, or
    /// at once with `now`. Answers whether a note went.
    pub fn send_summary(&self, sprite: &Arc<Sprite>, now: bool) -> Result<bool, SpriteError> {
        if !now && (!self.note_on() || self.sent.lock().unwrap().as_ref().is_some_and(|(_, at)| at.elapsed() < NOTE_EVERY)) {
            return Ok(false);
        }
        let lines = self.summary_now();
        let body = lines.join("\n");
        if !now && self.sent.lock().unwrap().as_ref().is_some_and(|(sent, _)| *sent == body) {
            return Ok(false);
        }
        self.send(sprite, lines)?;
        *self.sent.lock().unwrap() = Some((body, Instant::now()));
        Ok(true)
    }

    /// While the app runs: look every ten minutes whether a summary is due.
    /// A box that is not paired, locked or away is tried again next time.
    /// The note the summary is written to; empty before the first one.
    pub fn note_id(&self) -> String {
        std::fs::read_to_string(self.dir.join("work-note")).map(|id| id.trim().to_string()).unwrap_or_default()
    }

    pub fn keep_sending(self: Arc<Self>, sprite: Arc<Sprite>) {
        std::thread::spawn(move || {
            loop {
                std::thread::sleep(Duration::from_secs(600));
                if let Err(e) = self.send_summary(&sprite, false)
                    && !matches!(e, SpriteError::NotPaired)
                {
                    eprintln!("sprite-desktop: the work summary was not sent: {e}");
                }
            }
        });
    }
}

// ---- what the window asks ----

async fn blocking<T: Send + 'static>(work: &tauri::State<'_, Arc<Work>>, call: impl FnOnce(Arc<Work>) -> T + Send + 'static) -> Result<T, String> {
    let work = work.inner().clone();
    tauri::async_runtime::spawn_blocking(move || call(work)).await.map_err(|e| e.to_string())
}

/// The repositories and their worktrees, and the settings of this page.
#[tauri::command]
pub async fn work_repos(work: tauri::State<'_, Arc<Work>>) -> Result<Value, String> {
    blocking(&work, |work| {
        let folders = work.folders();
        let repos = scan(&folders);
        *work.known.lock().unwrap() = repos.iter().flat_map(|r| r.trees.iter().map(|t| PathBuf::from(&t.path))).collect();
        json!({
            "repos": repos,
            "folders": folders.iter().map(|f| f.to_string_lossy().into_owned()).collect::<Vec<_>>(),
            "home": work.home.to_string_lossy(),
            "note": work.note_on(),
            "at": now(),
        })
    })
    .await
}

/// What the agents used. `trees` are the worktree folders `work_repos` gave.
#[tauri::command]
pub async fn work_usage(work: tauri::State<'_, Arc<Work>>, trees: Vec<String>) -> Result<Value, String> {
    blocking(&work, move |work| work.usage(&agent_roots(&work.home), &trees)).await
}

#[tauri::command]
pub async fn work_machine(work: tauri::State<'_, Arc<Work>>) -> Result<Value, String> {
    blocking(&work, |work| work.machine()).await
}

/// Change where repositories are looked for; one folder a line.
#[tauri::command]
pub async fn work_set_folders(work: tauri::State<'_, Arc<Work>>, folders: Vec<String>) -> Result<(), String> {
    for folder in folders.iter().map(|f| f.trim()).filter(|f| !f.is_empty()) {
        if !Path::new(folder).is_absolute() || !Path::new(folder).is_dir() {
            return Err(format!("{folder} is not a folder on this machine. Give its whole path."));
        }
    }
    work.set_folders(&folders).map_err(|e| e.to_string())
}

/// Whether the summary goes to the box as a note.
#[tauri::command]
pub async fn work_set_note(work: tauri::State<'_, Arc<Work>>, on: bool) -> Result<bool, String> {
    let mark = work.dir.join("work-note-off");
    let done = if on {
        match std::fs::remove_file(&mark) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    } else {
        std::fs::write(&mark, b"")
    };
    done.map(|()| on).map_err(|e| e.to_string())
}

/// Send the summary now, whatever was sent before.
#[tauri::command]
pub async fn work_send_note(app: tauri::State<'_, App>, work: tauri::State<'_, Arc<Work>>) -> Result<(), String> {
    let sprite = app.sprite.clone();
    blocking(&work, move |work| work.send_summary(&sprite, true).map(|_| ()).map_err(|e| e.to_string())).await?
}

/// Open a terminal in a worktree, or the folder itself. Only folders the
/// last look found.
#[tauri::command]
pub async fn work_open(work: tauri::State<'_, Arc<Work>>, path: String, what: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    if !work.known.lock().unwrap().contains(&path) || !path.is_dir() {
        return Err("That folder is not one of the worktrees on this page.".into());
    }
    let mut command = match (what.as_str(), cfg!(target_os = "macos")) {
        ("terminal", true) => {
            let mut c = Command::new("open");
            c.args(["-a", "Terminal"]).arg(&path);
            c
        }
        ("terminal", false) => {
            let mut c = Command::new(
                std::env::var_os("TERMINAL")
                    .filter(|t| !t.is_empty())
                    .unwrap_or_else(|| "xdg-terminal-exec".into()),
            );
            c.current_dir(&path);
            c
        }
        ("folder", mac) => {
            let mut c = Command::new(if mac { "open" } else { "xdg-open" });
            c.arg(&path);
            c
        }
        _ => return Err("Nothing here opens that.".into()),
    };
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("It did not open: {e}"))
}

#[cfg(test)]
#[path = "work_tests.rs"]
mod tests;
