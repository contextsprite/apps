//! Machine workflows: workflows that live on this desktop and use what is
//! on it. They are files under `machine-workflows/` in the app's config
//! folder, are started by things that happen on this machine, and run only
//! while the app is running. The box never sees them as workflows.
//!
//! A run is a small state machine: it is `running` through its steps in
//! order, `waiting` at a step that asks for a yes, and `done` with an
//! outcome. Every run is written to `machine-runs/` in the app's data
//! folder, after each step.
//!
//! What a run may touch is in one file, `machine-allow.toml`: the folders
//! that may be read, the exact commands, the ssh hosts. A step outside it
//! ends the run and says why.

mod def;
mod exec;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use def::{Allow, Kind, Workflow};

/// What is kept of one step's output in the run's record, and sent to the box at most.
const KEPT: usize = 4 * 1024;
const TELL_MOST: usize = 8 * 1024;
/// How many runs are kept on disk, over all workflows.
const RUNS_KEPT: usize = 200;

/// The way to the box, for "tell Sprite".
pub trait Tell: Send + Sync {
    fn tell(&self, thread: &str, text: &str) -> Result<(), String>;
}

impl Tell for Arc<sprite_core::Sprite> {
    fn tell(&self, thread: &str, text: &str) -> Result<(), String> {
        let threads = self.threads().map_err(|e| e.to_string())?;
        let found = threads.iter().find(|t| t.id == thread).or_else(|| threads.iter().find(|t| t.title == thread));
        let id = found.ok_or(format!("There is no chat thread \"{thread}\" on the box."))?.id.clone();
        self.say(id, text.to_string(), vec![]).map(|_| ()).map_err(|e| e.to_string())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Running,
    Waiting,
    Done,
}

/// One run, as recorded.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Run {
    pub id: String,
    pub workflow: String,
    pub name: String,
    /// `file`, `time` or `you`.
    pub started_by: String,
    pub file: Option<PathBuf>,
    pub started_at: u64,
    pub ended_at: u64,
    pub state: State,
    /// `done`, `failed`, `refused` or `stopped`; empty until it ends.
    pub outcome: String,
    /// Why it failed or stopped, in a sentence.
    pub reason: String,
    /// What it is waiting for a yes to.
    pub question: String,
    /// The step it is at, from 0.
    pub next: usize,
    pub steps: Vec<Entry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub at: u64,
    pub kind: String,
    pub text: String,
    pub output: String,
    pub ok: bool,
}

/// A run under way, with the workflow as it was when the run started: a
/// file edited meanwhile does not change a run.
pub struct Active {
    pub run: Run,
    flow: Workflow,
    /// The output of the last step that had one, for `{output}` in a later text.
    output: String,
    approved: bool,
}

struct Loaded {
    id: String,
    flow: Result<Workflow, String>,
}

/// What was last seen of a watched folder.
struct Watch {
    folder: PathBuf,
    pattern: Option<String>,
    /// Each file's time and size, and whether a run was started for that.
    files: HashMap<PathBuf, ((SystemTime, u64), bool)>,
}

#[derive(Default)]
struct Inner {
    waiting: HashMap<String, Active>,
    watches: HashMap<String, Watch>,
    /// The day each time-of-day workflow last started.
    fired: HashMap<String, String>,
    count: u64,
}

pub struct Engine {
    config: PathBuf,
    data: PathBuf,
    tell: Box<dyn Tell>,
    inner: Mutex<Inner>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// The start of `text`, cut where a character ends.
fn trimmed(text: &str, most: usize) -> String {
    if text.len() <= most {
        return text.to_string();
    }
    let mut end = most;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n… (cut)", &text[..end])
}

/// The app's config folder: `$SPRITE_DESKTOP_CONFIG_DIR`, else the usual one.
pub fn config_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("SPRITE_DESKTOP_CONFIG_DIR") {
        return PathBuf::from(dir);
    }
    let config = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_else(|| ".".into())).join(".config"));
    config.join("sprite-desktop")
}

impl Engine {
    /// `config` holds the workflows and the allow-list; `data` gets the runs.
    pub fn new(config: PathBuf, data: PathBuf, tell: Box<dyn Tell>) -> Arc<Engine> {
        let engine = Arc::new(Engine {
            config,
            data,
            tell,
            inner: Mutex::default(),
        });
        engine.first_time();
        let _ = std::fs::create_dir_all(engine.runs_dir());
        // Runs live only while the app does: what was under way when it closed has stopped.
        for mut run in engine.runs() {
            if run.state != State::Done {
                engine.end(&mut run, "stopped", "The app closed before it finished.");
            }
        }
        engine
    }

    /// Look for something to start every two seconds, for as long as the app runs.
    pub fn watch(self: &Arc<Self>) {
        let engine = self.clone();
        std::thread::spawn(move || {
            loop {
                let clock = chrono::Local::now();
                let day = clock.format("%Y-%m-%d").to_string();
                let time = clock.format("%H:%M").to_string();
                for active in engine.tick(&day, &time) {
                    engine.clone().go(active);
                }
                std::thread::sleep(Duration::from_secs(2));
            }
        });
    }

    /// Carry a run on, off the caller's thread.
    fn go(self: Arc<Self>, active: Active) {
        std::thread::spawn(move || self.advance(active));
    }

    fn flows_dir(&self) -> PathBuf {
        self.config.join("machine-workflows")
    }

    fn allow_file(&self) -> PathBuf {
        self.config.join("machine-allow.toml")
    }

    fn runs_dir(&self) -> PathBuf {
        self.data.join("machine-runs")
    }

    /// The first time, an example is put there: switched off, with a folder
    /// under the temp folder and `echo` as the only command allowed.
    fn first_time(&self) {
        if self.flows_dir().exists() || std::fs::create_dir_all(self.flows_dir()).is_err() {
            return;
        }
        let folder = std::env::temp_dir().join("sprite-machine-example");
        let _ = std::fs::create_dir_all(&folder);
        let quoted = toml::Value::String(folder.to_string_lossy().into_owned()).to_string();
        let example = format!(
            "# An example of a machine workflow. It lives on this desktop only and runs\n\
             # only while the app is running. Switch it on in the app, or here.\n\
             name = \"Example: a text file arrives\"\n\
             enabled = false\n\
             \n\
             # What starts it: a file appearing or changing in a folder (with a name\n\
             # pattern), or a time of day (`at = \"07:30\"`). Run now always works.\n\
             [trigger]\n\
             folder = {quoted}\n\
             pattern = \"*.txt\"\n\
             \n\
             # Steps run in order. `{{file}}` is the file that started the run.\n\
             [[steps]]\n\
             run = [\"echo\", \"A file arrived:\", \"{{file}}\"]\n\
             \n\
             [[steps]]\n\
             approve = \"Read the file?\"\n\
             \n\
             [[steps]]\n\
             read = \"{{file}}\"\n\
             \n\
             # Other steps:\n\
             #   ssh = \"host\"  with  command = [\"uptime\"]     a command on another machine\n\
             #   tell = \"New file {{name}}:\\n{{output}}\"  with  thread = \"a thread's title\"\n\
             #                                               tells Sprite, in that chat thread\n"
        );
        let _ = std::fs::write(self.flows_dir().join("example.toml"), example);
        if !self.allow_file().exists() {
            let allow = format!(
                "# What machine workflows may touch on this desktop. Anything not here is refused.\n\
                 \n\
                 # Folders that may be watched and read from, with everything under them.\n\
                 folders = [{quoted}]\n\
                 \n\
                 # Hosts that ssh may go to.\n\
                 hosts = []\n\
                 \n\
                 # Commands: the program as the step writes it, and one pattern for each\n\
                 # argument in order (`*` and `?`). A last pattern of \"...\" lets any more\n\
                 # arguments through. With `host = \"name\"` the command is for that ssh\n\
                 # host and not for this machine.\n\
                 [[commands]]\n\
                 program = \"echo\"\n\
                 args = [\"...\"]\n"
            );
            let _ = std::fs::write(self.allow_file(), allow);
        }
    }

    /// The allow-list as it is now. Nothing is allowed when it is missing or cannot be read.
    fn allow(&self) -> Result<Allow, String> {
        match std::fs::read_to_string(self.allow_file()) {
            Ok(text) => Allow::parse(&text).map_err(|e| format!("The allow-list cannot be read, so nothing is allowed: {e}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                Err(format!("There is no allow-list at {}, so nothing is allowed.", self.allow_file().display()))
            }
            Err(e) => Err(format!("The allow-list cannot be read, so nothing is allowed: {e}")),
        }
    }

    fn load(&self) -> Vec<Loaded> {
        let mut all = Vec::new();
        for entry in std::fs::read_dir(self.flows_dir()).into_iter().flatten().flatten() {
            let path = entry.path();
            let (Some(id), Some("toml")) = (path.file_stem().and_then(|s| s.to_str()), path.extension().and_then(|e| e.to_str())) else {
                continue;
            };
            let flow = std::fs::read_to_string(&path).map_err(|e| e.to_string()).and_then(|text| def::parse(&text));
            all.push(Loaded { id: id.to_string(), flow });
        }
        all.sort_by(|a, b| a.id.cmp(&b.id));
        all
    }

    fn one(&self, id: &str) -> Result<Workflow, String> {
        let found = self.load().into_iter().find(|l| l.id == id).ok_or("That workflow is no longer there.")?;
        found.flow.map_err(|e| format!("The workflow's file is broken: {e}"))
    }

    // ---- the record ----

    fn save(&self, run: &Run) {
        let path = self.runs_dir().join(format!("{}.json", run.id));
        let part = path.with_extension("part");
        let written = serde_json::to_vec_pretty(run).map_err(|e| e.to_string()).and_then(|bytes| {
            std::fs::write(&part, bytes)
                .and_then(|()| std::fs::rename(&part, &path))
                .map_err(|e| e.to_string())
        });
        if let Err(e) = written {
            eprintln!("sprite-desktop: the run {} was not recorded: {e}", run.id);
        }
    }

    /// Every recorded run, the newest first.
    pub fn runs(&self) -> Vec<Run> {
        let mut all: Vec<Run> = std::fs::read_dir(self.runs_dir())
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| serde_json::from_slice(&std::fs::read(e.path()).ok()?).ok())
            .collect();
        all.sort_by(|a, b| b.id.cmp(&a.id));
        all
    }

    fn end(&self, run: &mut Run, outcome: &str, reason: &str) {
        run.state = State::Done;
        run.outcome = outcome.into();
        run.reason = reason.into();
        run.question.clear();
        run.ended_at = now();
        self.save(run);
    }

    // ---- starting ----

    /// Begin a run of a workflow. A broken file starts nothing.
    pub fn start(&self, id: &str, by: &str, file: Option<PathBuf>) -> Result<Active, String> {
        let flow = self.one(id)?;
        let n = {
            let mut inner = self.inner.lock().unwrap();
            inner.count += 1;
            inner.count
        };
        let millis = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let run = Run {
            id: format!("{millis:015}-{n:04}"),
            workflow: id.into(),
            name: flow.name.clone(),
            started_by: by.into(),
            file,
            started_at: now(),
            ended_at: 0,
            state: State::Running,
            outcome: String::new(),
            reason: String::new(),
            question: String::new(),
            next: 0,
            steps: Vec::new(),
        };
        self.save(&run);
        // Old runs go, the oldest first.
        for old in self.runs().into_iter().skip(RUNS_KEPT).filter(|r| r.state == State::Done) {
            let _ = std::fs::remove_file(self.runs_dir().join(format!("{}.json", old.id)));
        }
        Ok(Active {
            run,
            flow,
            output: String::new(),
            approved: false,
        })
    }

    /// What the triggers start now. `day` and `time` are this machine's
    /// clock, as `2026-12-25` and `07:30`.
    pub fn tick(&self, day: &str, time: &str) -> Vec<Active> {
        let allow = self.allow().unwrap_or_default();
        let mut due: Vec<(String, &str, Option<PathBuf>)> = Vec::new();
        {
            let mut inner = self.inner.lock().unwrap();
            let loaded = self.load();
            let on: Vec<(&str, &Workflow)> = loaded
                .iter()
                .filter_map(|l| Some((l.id.as_str(), l.flow.as_ref().ok().filter(|f| f.enabled)?)))
                .collect();
            // A workflow that is off, broken or gone is not watched: switched
            // on again, it starts from what is in the folder then.
            inner.watches.retain(|id, _| on.iter().any(|(on, _)| *on == id.as_str()));
            for (id, flow) in on {
                if let Some(folder) = &flow.trigger.folder {
                    // A folder the allow-list does not name is not looked into.
                    let Some(real) = allow.inside(folder) else {
                        inner.watches.remove(id);
                        continue;
                    };
                    let pattern = flow.trigger.pattern.clone();
                    let first = !inner.watches.get(id).is_some_and(|w| w.folder == real && w.pattern == pattern);
                    if first {
                        inner.watches.insert(
                            id.into(),
                            Watch {
                                folder: real.clone(),
                                pattern: pattern.clone(),
                                files: HashMap::new(),
                            },
                        );
                    }
                    let watch = inner.watches.get_mut(id).unwrap();
                    let mut there = Vec::new();
                    for entry in std::fs::read_dir(&real).into_iter().flatten().flatten() {
                        let Ok(meta) = entry.metadata() else { continue };
                        let name = entry.file_name().to_string_lossy().into_owned();
                        if !meta.is_file() || pattern.as_ref().is_some_and(|p| !def::like(p, &name)) {
                            continue;
                        }
                        let stamp = (meta.modified().unwrap_or(UNIX_EPOCH), meta.len());
                        let path = entry.path();
                        there.push(path.clone());
                        match watch.files.get_mut(&path) {
                            // What was there when the watching began starts nothing.
                            None => drop(watch.files.insert(path, (stamp, first))),
                            Some((seen, started)) if *seen != stamp => (*seen, *started) = (stamp, false),
                            // The same on two looks: it has been written out, so it starts a run.
                            Some((_, started)) if !*started => {
                                *started = true;
                                due.push((id.into(), "file", Some(path)));
                            }
                            Some(_) => {}
                        }
                    }
                    watch.files.retain(|path, _| there.contains(path));
                } else if flow.trigger.at().is_some_and(|(h, m)| format!("{h:02}:{m:02}") == time) && inner.fired.get(id).is_none_or(|d| d != day) {
                    inner.fired.insert(id.into(), day.into());
                    due.push((id.into(), "time", None));
                }
            }
        }
        due.into_iter().filter_map(|(id, by, file)| self.start(&id, by, file).ok()).collect()
    }

    // ---- running ----

    /// Take the run through its steps until it ends or has to wait for a yes.
    pub fn advance(&self, mut a: Active) {
        loop {
            let Some(step) = a.flow.steps.get(a.run.next).cloned() else {
                return self.end(&mut a.run, "done", "");
            };
            let (kind, text) = step.words();
            let mut entry = Entry {
                at: now(),
                kind: kind.into(),
                text,
                output: String::new(),
                ok: true,
            };
            match step.kind() {
                Ok(Kind::Approve(question)) if !a.approved => {
                    a.run.state = State::Waiting;
                    a.run.question = self.fill(&question, &a);
                    self.save(&a.run);
                    self.inner.lock().unwrap().waiting.insert(a.run.id.clone(), a);
                    return;
                }
                Ok(Kind::Approve(_)) => {
                    a.approved = false;
                    entry.output = "You allowed it.".into();
                }
                Ok(kind) => match self.step(kind, step.timeout, &a) {
                    Ok(output) => {
                        entry.output = trimmed(&output, KEPT);
                        if !output.is_empty() {
                            a.output = output;
                        }
                    }
                    Err(why) => {
                        entry.ok = false;
                        entry.output = trimmed(&why, KEPT);
                        a.run.steps.push(entry);
                        let reason = format!("Step {} stopped the run: {}", a.run.next + 1, trimmed(&why, 400));
                        return self.end(&mut a.run, "failed", &reason);
                    }
                },
                Err(why) => {
                    entry.ok = false;
                    a.run.steps.push(entry);
                    return self.end(&mut a.run, "failed", &why);
                }
            }
            a.run.steps.push(entry);
            a.run.next += 1;
            self.save(&a.run);
        }
    }

    /// The person's answer to a waiting run. `None` when it is not waiting
    /// (answered already, or gone); else the run, to carry on when allowed.
    pub fn answer(&self, run: &str, allow: bool) -> Option<Active> {
        let mut a = self.inner.lock().unwrap().waiting.remove(run)?;
        if !allow {
            let (kind, text) = a.flow.steps[a.run.next].words();
            a.run.steps.push(Entry {
                at: now(),
                kind: kind.into(),
                text,
                output: "You refused it.".into(),
                ok: false,
            });
            self.end(&mut a.run, "refused", "You refused it.");
            return None;
        }
        a.approved = true;
        a.run.state = State::Running;
        a.run.question.clear();
        self.save(&a.run);
        Some(a)
    }

    /// Text for a person or for the box, with what the run knows put in.
    /// Never used for a command.
    fn fill(&self, text: &str, a: &Active) -> String {
        let file = a.run.file.as_ref().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default();
        let name = a
            .run
            .file
            .as_ref()
            .and_then(|f| f.file_name())
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        // The output goes in last, so nothing inside it is filled in again.
        text.replace("{file}", &file).replace("{name}", &name).replace("{output}", &a.output)
    }

    /// Do one step. `Err` ends the run with those words.
    fn step(&self, kind: Kind, timeout: Option<u64>, a: &Active) -> Result<String, String> {
        // Read again at every step: taking something off the list counts at once.
        let allow = self.allow()?;
        let timeout = Duration::from_secs(timeout.unwrap_or(def::TIMEOUT));
        // In a path or an argument only `{file}` is filled in: the path of
        // the file that started the run. What a file holds, what a command
        // wrote and what the box said never get there.
        let with_file = |text: &str| -> Result<String, String> {
            if !text.contains("{file}") {
                return Ok(text.to_string());
            }
            let file = a.run.file.as_ref().ok_or("This step uses {file}, and no file started this run.")?;
            Ok(text.replace("{file}", &file.to_string_lossy()))
        };
        match kind {
            Kind::Read(path) => {
                let path = PathBuf::from(with_file(&path)?);
                if !path.is_absolute() {
                    return Err(format!("{} is not a full path.", path.display()));
                }
                if !path.exists() {
                    return Err(format!("{} is not there.", path.display()));
                }
                let real = allow
                    .inside(&path)
                    .ok_or(format!("{} is not in a folder the allow-list names.", path.display()))?;
                if !real.is_file() {
                    return Err(format!("{} is not a file.", path.display()));
                }
                let mut bytes = Vec::new();
                let file = std::fs::File::open(&real).map_err(|e| format!("{} could not be read: {e}", path.display()))?;
                file.take(def::READ_MOST + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|e| format!("{} could not be read: {e}", path.display()))?;
                Ok(trimmed(&String::from_utf8_lossy(&bytes), def::READ_MOST as usize))
            }
            Kind::Run(argv) => {
                let mut filled = vec![argv[0].clone()];
                for arg in &argv[1..] {
                    filled.push(with_file(arg)?);
                }
                if !allow.command(None, &filled) {
                    return Err(format!("The command `{}` is not in the allow-list.", def::shown(&filled)));
                }
                exec::run(&filled, timeout)
            }
            Kind::Ssh(host, argv) => {
                if !allow.hosts.contains(&host) || host.starts_with('-') {
                    return Err(format!("The host `{host}` is not in the allow-list."));
                }
                if !allow.command(Some(&host), &argv) {
                    return Err(format!("The command `{}` on `{host}` is not in the allow-list.", def::shown(&argv)));
                }
                // The far side hands the words to a shell, so only words a
                // shell reads as themselves are sent, and nothing is filled in.
                let plain = |word: &String| !word.is_empty() && word.chars().all(|c| c.is_ascii_alphanumeric() || "_-./=:,@%+".contains(c));
                if let Some(word) = argv.iter().find(|w| !plain(w)) {
                    return Err(format!(
                        "Over ssh a command may only have plain words (letters, digits and _-./=:,@%+); `{word}` is not one."
                    ));
                }
                let mut ssh: Vec<String> = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "--"].map(String::from).to_vec();
                ssh.push(host);
                ssh.extend(argv);
                exec::run(&ssh, timeout)
            }
            Kind::Tell(text, thread) => {
                let text = trimmed(&self.fill(&text, a), TELL_MOST);
                self.tell.tell(&thread, &text)?;
                Ok(text)
            }
            Kind::Approve(_) => Ok(String::new()),
        }
    }

    // ---- for the app ----

    /// Everything "On this machine" shows.
    pub fn list(&self) -> Value {
        let allow = self.allow();
        let runs = self.runs();
        let flows: Vec<Value> = self
            .load()
            .into_iter()
            .map(|l| {
                let mine: Vec<&Run> = runs.iter().filter(|r| r.workflow == l.id).take(10).collect();
                match l.flow {
                    Err(broken) => json!({ "id": l.id, "name": l.id, "broken": broken, "enabled": false, "lines": [], "runs": mine }),
                    Ok(flow) => {
                        // Why its trigger will not start it, if it will not.
                        let problem = match (&flow.trigger.folder, &allow) {
                            (Some(folder), Ok(_)) if !folder.exists() => format!("The folder {} is not there.", folder.display()),
                            (Some(folder), Ok(allow)) if allow.inside(folder).is_none() => {
                                format!("The folder {} is not in the allow-list, so it is not watched.", folder.display())
                            }
                            _ => String::new(),
                        };
                        let lines: Vec<Value> = flow
                            .steps
                            .iter()
                            .map(|s| s.words())
                            .map(|(kind, text)| json!({ "kind": kind, "text": text }))
                            .collect();
                        json!({
                            "id": l.id, "name": flow.name, "broken": "", "enabled": flow.enabled, "problem": problem,
                            "trigger": flow.trigger.words(), "lines": lines, "runs": mine,
                        })
                    }
                }
            })
            .collect();
        json!({
            "folder": self.flows_dir(),
            "allow_file": self.allow_file(),
            "allow_problem": allow.err().unwrap_or_default(),
            "workflows": flows,
        })
    }

    /// Switch a workflow's trigger on or off, by changing that one line of its file.
    pub fn enable(&self, id: &str, on: bool) -> Result<(), String> {
        self.one(id)?;
        let path = self.flows_dir().join(format!("{id}.toml"));
        let text = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
        let line = format!("enabled = {on}");
        let mut lines: Vec<&str> = text.lines().collect();
        // The line is among those before the first table.
        let top = lines.iter().position(|l| l.trim_start().starts_with('[')).unwrap_or(lines.len());
        let is = |l: &&str| l.trim_start().strip_prefix("enabled").is_some_and(|rest| rest.trim_start().starts_with('='));
        match lines[..top].iter().position(is) {
            Some(at) => lines[at] = &line,
            None => lines.insert(0, &line),
        }
        let new = lines.join("\n") + "\n";
        // Only a file that still reads, and now says what was asked, is written.
        match def::parse(&new) {
            Ok(flow) if flow.enabled == on => std::fs::write(&path, new).map_err(|e| e.to_string()),
            _ => Err(format!("Could not change the file by itself; set `enabled = {on}` in {}.", path.display())),
        }
    }
}

// ---- what the window asks ----

type Machine<'a> = tauri::State<'a, Arc<Engine>>;

async fn off<T: Send + 'static>(engine: &Machine<'_>, call: impl FnOnce(Arc<Engine>) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let engine = Arc::clone(engine);
    tauri::async_runtime::spawn_blocking(move || call(engine)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn machine_workflows(engine: Machine<'_>) -> Result<Value, String> {
    off(&engine, |engine| Ok(engine.list())).await
}

#[tauri::command]
pub async fn machine_run(engine: Machine<'_>, id: String) -> Result<(), String> {
    off(&engine, move |engine| {
        let active = engine.start(&id, "you", None)?;
        engine.go(active);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn machine_answer(engine: Machine<'_>, run: String, allow: bool) -> Result<(), String> {
    off(&engine, move |engine| {
        if let Some(active) = engine.answer(&run, allow) {
            engine.go(active);
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn machine_enable(engine: Machine<'_>, id: String, enabled: bool) -> Result<(), String> {
    off(&engine, move |engine| engine.enable(&id, enabled)).await
}
