//! What a machine workflow is, as written in its file, and the allow-list
//! that says what any of them may touch.
//!
//! The words follow the box's workflows where they can: a workflow has a
//! name, something that starts it and states it goes through. Here the
//! states are a plain list of steps, taken in order.

use std::path::{Path, PathBuf};

use serde::Deserialize;

/// The most that is read from a file, and kept of a command's output.
pub const READ_MOST: u64 = 64 * 1024;
pub const OUTPUT_MOST: usize = 16 * 1024;
/// How long a command may take when its step does not say; and the most it may ask for.
pub const TIMEOUT: u64 = 60;
pub const TIMEOUT_MOST: u64 = 600;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Workflow {
    pub name: String,
    /// Whether its trigger starts it. "Run now" works either way.
    #[serde(default)]
    pub enabled: bool,
    /// What starts it by itself. Without one it only runs from the app.
    #[serde(default)]
    pub trigger: Trigger,
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Trigger {
    /// A file appears or changes in this folder...
    pub folder: Option<PathBuf>,
    /// ...with a name like this (`*` and `?`). Every file without one.
    pub pattern: Option<String>,
    /// A time of day, `HH:MM` on this machine's clock.
    pub at: Option<String>,
}

/// One step. Exactly one of `read`, `run`, `ssh`, `approve` and `tell` says what it is.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    /// Read this file as text. `{file}` is the file that started the run.
    pub read: Option<String>,
    /// Run this command here: the program, then its arguments.
    pub run: Option<Vec<String>>,
    /// Run `command` on this host over ssh.
    pub ssh: Option<String>,
    pub command: Option<Vec<String>>,
    /// Ask the person this before going on.
    pub approve: Option<String>,
    /// Send this text to a chat thread on the box.
    pub tell: Option<String>,
    /// The thread for `tell`: its id or its title.
    pub thread: Option<String>,
    /// Seconds a command may take.
    pub timeout: Option<u64>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    Read(String),
    Run(Vec<String>),
    Ssh(String, Vec<String>),
    Approve(String),
    Tell(String, String),
}

impl Step {
    pub fn kind(&self) -> Result<Kind, String> {
        let said = [
            self.read.is_some(),
            self.run.is_some(),
            self.ssh.is_some(),
            self.approve.is_some(),
            self.tell.is_some(),
        ];
        if said.iter().filter(|s| **s).count() != 1 {
            return Err("a step must be exactly one of read, run, ssh, approve and tell".into());
        }
        if self.command.is_some() != self.ssh.is_some() {
            return Err("`command` goes with `ssh`, and `ssh` needs a `command`".into());
        }
        if self.thread.is_some() != self.tell.is_some() {
            return Err("`thread` goes with `tell`, and `tell` needs a `thread`".into());
        }
        if self.timeout.is_some() && self.run.is_none() && self.ssh.is_none() {
            return Err("`timeout` is for a command".into());
        }
        if self.timeout.is_some_and(|t| t == 0 || t > TIMEOUT_MOST) {
            return Err(format!("`timeout` is 1 to {TIMEOUT_MOST} seconds"));
        }
        let command = |argv: &Vec<String>| match argv.first() {
            Some(program) if !program.is_empty() => Ok(argv.clone()),
            _ => Err("a command needs a program".to_string()),
        };
        Ok(if let Some(path) = &self.read {
            Kind::Read(path.clone())
        } else if let Some(argv) = &self.run {
            Kind::Run(command(argv)?)
        } else if let Some(host) = &self.ssh {
            Kind::Ssh(host.clone(), command(self.command.as_ref().unwrap())?)
        } else if let Some(question) = &self.approve {
            Kind::Approve(question.clone())
        } else {
            Kind::Tell(self.tell.clone().unwrap(), self.thread.clone().unwrap())
        })
    }

    /// The step in words, for the list in the app.
    pub fn words(&self) -> (&'static str, String) {
        match self.kind() {
            Ok(Kind::Read(path)) => ("read", format!("Read {path}")),
            Ok(Kind::Run(argv)) => ("run", format!("Run {}", shown(&argv))),
            Ok(Kind::Ssh(host, argv)) => ("ssh", format!("On {host}, run {}", shown(&argv))),
            Ok(Kind::Approve(question)) => ("approve", format!("Wait for your yes: {question}")),
            Ok(Kind::Tell(text, thread)) => ("tell", format!("Tell Sprite in \"{thread}\": {text}")),
            Err(e) => ("broken", e),
        }
    }
}

/// A command as a person would read it. Only for showing: nothing is ever run from this.
pub fn shown(argv: &[String]) -> String {
    argv.iter()
        .map(|a| if a.is_empty() || a.contains(' ') { format!("{a:?}") } else { a.clone() })
        .collect::<Vec<_>>()
        .join(" ")
}

impl Trigger {
    pub fn at(&self) -> Option<(u32, u32)> {
        let (h, m) = self.at.as_ref()?.split_once(':')?;
        let (h, m) = (h.parse::<u32>().ok()?, m.parse::<u32>().ok()?);
        (h < 24 && m < 60 && m.to_string().len() <= 2).then_some((h, m))
    }

    pub fn words(&self) -> String {
        match (&self.folder, &self.at) {
            (Some(folder), _) => format!(
                "When a file {}appears or changes in {}",
                self.pattern.as_ref().map(|p| format!("named {p} ")).unwrap_or_default(),
                folder.display()
            ),
            (None, Some(at)) => format!("Every day at {at}"),
            (None, None) => "When you press Run now".into(),
        }
    }
}

/// Read one workflow file. `Err` is why it is broken: such a file is never run, not even in part.
pub fn parse(text: &str) -> Result<Workflow, String> {
    let flow: Workflow = toml::from_str(text).map_err(|e| e.message().to_string())?;
    if flow.name.trim().is_empty() {
        return Err("it needs a name".into());
    }
    let t = &flow.trigger;
    if t.folder.is_some() && t.at.is_some() {
        return Err("one trigger only: a folder or a time of day".into());
    }
    if t.pattern.is_some() && t.folder.is_none() {
        return Err("`pattern` goes with `folder`".into());
    }
    if t.folder.as_ref().is_some_and(|f| !f.is_absolute()) {
        return Err("the trigger's folder must be a full path".into());
    }
    if t.at.is_some() && t.at().is_none() {
        return Err("`at` is a time of day like 07:30".into());
    }
    if flow.steps.is_empty() {
        return Err("it has no steps".into());
    }
    for (n, step) in flow.steps.iter().enumerate() {
        step.kind().map_err(|e| format!("step {}: {e}", n + 1))?;
    }
    Ok(flow)
}

/// What machine workflows may touch on this desktop. One file; anything
/// not in it is refused.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Allow {
    /// Folders that may be watched and read from, with everything under them.
    #[serde(default)]
    pub folders: Vec<PathBuf>,
    /// Hosts that ssh may go to, as written in the step.
    #[serde(default)]
    pub hosts: Vec<String>,
    #[serde(default)]
    pub commands: Vec<Command>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Command {
    /// The program exactly as the step writes it.
    pub program: String,
    /// One pattern for each argument, in order (`*` and `?`). A last
    /// pattern of `...` lets any more arguments through.
    #[serde(default)]
    pub args: Vec<String>,
    /// For a command over ssh: the host it may run on. Without one the
    /// command is for this machine only.
    pub host: Option<String>,
}

impl Allow {
    pub fn parse(text: &str) -> Result<Allow, String> {
        toml::from_str(text).map_err(|e| e.message().to_string())
    }

    /// Whether this command may run: here, or on `host`.
    pub fn command(&self, host: Option<&str>, argv: &[String]) -> bool {
        let Some((program, args)) = argv.split_first() else { return false };
        self.commands.iter().any(|c| {
            if c.program != *program || c.host.as_deref() != host {
                return false;
            }
            let (open, patterns) = match c.args.split_last() {
                Some((last, before)) if last == "..." => (true, before),
                _ => (false, &c.args[..]),
            };
            (args.len() == patterns.len() || (open && args.len() > patterns.len())) && patterns.iter().zip(args).all(|(p, a)| like(p, a))
        })
    }

    /// The real path of `path` if it is in an allowed folder. Links are
    /// followed first, so one inside an allowed folder cannot lead out of it.
    pub fn inside(&self, path: &Path) -> Option<PathBuf> {
        let real = path.canonicalize().ok()?;
        self.folders
            .iter()
            .filter(|f| f.is_absolute())
            .filter_map(|f| f.canonicalize().ok())
            .any(|f| real.starts_with(f))
            .then_some(real)
    }
}

/// Whether `text` is like `pattern`, where `*` is any run of characters and `?` any one.
pub fn like(pattern: &str, text: &str) -> bool {
    let (p, t): (Vec<char>, Vec<char>) = (pattern.chars().collect(), text.chars().collect());
    let (mut pi, mut ti, mut star) = (0, 0, None);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || (p[pi] != '*' && p[pi] == t[ti])) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some((pi, ti));
            pi += 1;
        } else if let Some((sp, st)) = star {
            pi = sp + 1;
            ti = st + 1;
            star = Some((sp, st + 1));
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|c| *c == '*')
}
