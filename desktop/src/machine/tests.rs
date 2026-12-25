use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use super::*;

/// What "tell Sprite" was given, in place of a box.
#[derive(Default, Clone)]
struct Told(Arc<Mutex<Vec<(String, String)>>>);

impl Tell for Told {
    fn tell(&self, thread: &str, text: &str) -> Result<(), String> {
        self.0.lock().unwrap().push((thread.into(), text.into()));
        Ok(())
    }
}

struct Desk {
    root: PathBuf,
    engine: Arc<Engine>,
    told: Told,
}

impl Drop for Desk {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

impl Desk {
    /// A desktop of its own under the temp folder, with `inbox/` to watch.
    fn new() -> Desk {
        static N: AtomicU32 = AtomicU32::new(0);
        let root = std::env::temp_dir().join(format!("sprite-machine-test-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("inbox")).unwrap();
        let root = root.canonicalize().unwrap();
        let told = Told::default();
        let engine = Engine::new(root.join("config"), root.join("data"), Box::new(told.clone()));
        Desk { root, engine, told }
    }

    fn inbox(&self) -> PathBuf {
        self.root.join("inbox")
    }

    fn allow(&self, text: &str) {
        std::fs::write(
            self.root.join("config/machine-allow.toml"),
            text.replace("INBOX", &self.inbox().to_string_lossy()),
        )
        .unwrap();
    }

    fn flow(&self, id: &str, text: &str) {
        std::fs::write(
            self.root.join(format!("config/machine-workflows/{id}.toml")),
            text.replace("INBOX", &self.inbox().to_string_lossy()),
        )
        .unwrap();
    }

    fn tick(&self) -> Vec<Active> {
        self.engine.tick("2026-12-25", "10:00")
    }

    fn last(&self, id: &str) -> Run {
        self.engine.runs().into_iter().find(|r| r.workflow == id).expect("a run")
    }
}

const ECHO: &str = "folders = ['INBOX']\n[[commands]]\nprogram = 'echo'\nargs = ['...']\n";

#[test]
fn a_file_appearing_starts_a_run() {
    let desk = Desk::new();
    desk.allow(ECHO);
    desk.flow(
        "scans",
        "name = 'Scans'\nenabled = true\n[trigger]\nfolder = 'INBOX'\npattern = '*.txt'\n\
         [[steps]]\nrun = ['echo', 'arrived', '{file}']\n[[steps]]\nread = '{file}'\n\
         [[steps]]\ntell = '{name}: {output}'\nthread = 'Inbox'\n",
    );
    std::fs::write(desk.inbox().join("old.txt"), "was here").unwrap();
    // What was already there starts nothing, however often it is looked at.
    assert!(desk.tick().is_empty());
    assert!(desk.tick().is_empty());

    std::fs::write(desk.inbox().join("note.txt"), "hello {file}").unwrap();
    std::fs::write(desk.inbox().join("note.pdf"), "not asked for").unwrap();
    // Seen once: it may still be being written. Unchanged at the next look: it starts.
    assert!(desk.tick().is_empty());
    let mut started = desk.tick();
    assert_eq!(started.len(), 1);
    assert!(desk.tick().is_empty(), "one file starts one run");
    desk.engine.advance(started.remove(0));

    let run = desk.last("scans");
    let file = desk.inbox().join("note.txt");
    assert_eq!((run.state, run.outcome.as_str(), run.started_by.as_str()), (State::Done, "done", "file"));
    assert_eq!(run.file.as_deref(), Some(file.as_path()));
    assert_eq!(run.steps.len(), 3);
    assert_eq!(run.steps[0].output, format!("arrived {}", file.display()));
    assert_eq!(run.steps[1].output, "hello {file}");
    // The box got the file's text as text: `{file}` inside it was not filled in.
    assert_eq!(*desk.told.0.lock().unwrap(), vec![("Inbox".to_string(), "note.txt: hello {file}".to_string())]);

    // A change to the file starts another run.
    std::fs::write(&file, "hello again, longer").unwrap();
    assert!(desk.tick().is_empty());
    assert_eq!(desk.tick().len(), 1);
}

#[test]
fn a_workflow_that_is_off_or_outside_the_allowed_folders_is_not_started() {
    let desk = Desk::new();
    desk.allow(ECHO);
    let flow = "name = 'Off'\nenabled = ENABLED\n[trigger]\nfolder = 'FOLDER'\n[[steps]]\nrun = ['echo', 'hi']\n";
    desk.flow("off", &flow.replace("ENABLED", "false").replace("FOLDER", "INBOX"));
    let outside = desk.root.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    desk.flow("outside", &flow.replace("ENABLED", "true").replace("FOLDER", &outside.to_string_lossy()));
    desk.tick();
    std::fs::write(desk.inbox().join("a"), "a").unwrap();
    std::fs::write(outside.join("a"), "a").unwrap();
    assert!(desk.tick().is_empty());
    assert!(desk.tick().is_empty());
    let list = desk.engine.list();
    let problem = list["workflows"].as_array().unwrap().iter().find(|w| w["id"] == "outside").unwrap()["problem"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(problem.contains("not in the allow-list"), "{problem}");
}

#[test]
fn a_command_outside_the_allow_list_is_refused() {
    let desk = Desk::new();
    desk.allow("folders = ['INBOX']\nhosts = ['nas']\n[[commands]]\nprogram = 'echo'\nargs = ['one', 't*']\n[[commands]]\nprogram = 'uptime'\nhost = 'nas'\n");
    let marker = desk.root.join("made");
    let run = |id: &str, steps: &str| {
        desk.flow(id, &format!("name = 'T'\n{steps}"));
        desk.engine.advance(desk.engine.start(id, "you", None).unwrap());
        desk.last(id)
    };

    // Another program: refused, and the steps after it never happen.
    let refused = run(
        "touch",
        &format!("[[steps]]\nrun = ['touch', '{}']\n[[steps]]\nrun = ['echo', 'one', 'two']\n", marker.display()),
    );
    assert_eq!((refused.state, refused.outcome.as_str()), (State::Done, "failed"));
    assert!(refused.reason.contains("is not in the allow-list"), "{}", refused.reason);
    assert_eq!(refused.steps.len(), 1);
    assert!(!refused.steps[0].ok);
    assert!(!marker.exists());

    // The allowed program with arguments the patterns do not cover.
    for args in ["'one', 'other'", "'one'", "'one', 'two', 'three'"] {
        let refused = run("args", &format!("[[steps]]\nrun = ['echo', {args}]\n"));
        assert_eq!(refused.outcome, "failed", "{args}");
    }
    assert_eq!(run("ok", "[[steps]]\nrun = ['echo', 'one', 'two']\n").outcome, "done");

    // No shell: what a shell would act on is one argument like any other. `t*` lets it
    // through, and echo writes it out as it is.
    let plain = run("shell", &format!("[[steps]]\nrun = ['echo', 'one', 'two; touch {}']\n", marker.display()));
    assert_eq!(plain.steps[0].output, format!("one two; touch {}", marker.display()));
    assert!(!marker.exists());

    // ssh: a host not named, a command that is local only, a command not for that host.
    for step in [
        "ssh = 'other'\ncommand = ['uptime']",
        "ssh = 'nas'\ncommand = ['echo', 'one', 'two']",
        "ssh = 'nas'\ncommand = ['uptime', '-p']",
    ] {
        let refused = run("ssh", &format!("[[steps]]\n{step}\n"));
        assert_eq!(refused.outcome, "failed", "{step}");
        assert!(refused.reason.contains("is not in the allow-list"), "{}", refused.reason);
    }
    // And `uptime` is allowed on the host only, not here.
    assert_eq!(run("local", "[[steps]]\nrun = ['uptime']\n").outcome, "failed");

    // A file outside the allowed folders is not read; nor is one reached through a link inside them.
    let secret = desk.root.join("secret.txt");
    std::fs::write(&secret, "secret").unwrap();
    let refused = run("read", &format!("[[steps]]\nread = '{}'\n", secret.display()));
    assert!(refused.reason.contains("is not in a folder the allow-list names"), "{}", refused.reason);
    #[cfg(unix)]
    {
        let link = desk.inbox().join("link.txt");
        std::os::unix::fs::symlink(&secret, &link).unwrap();
        let refused = run("link", &format!("[[steps]]\nread = '{}'\n", link.display()));
        assert_eq!(refused.outcome, "failed");
        assert!(!refused.steps[0].output.contains("secret\n") && refused.steps[0].output != "secret");
    }

    // Without an allow-list nothing runs.
    std::fs::remove_file(desk.root.join("config/machine-allow.toml")).unwrap();
    let refused = run("none", "[[steps]]\nrun = ['echo', 'one', 'two']\n");
    assert!(refused.reason.contains("nothing is allowed"), "{}", refused.reason);
}

#[test]
fn ssh_sends_only_plain_words() {
    let desk = Desk::new();
    desk.allow("hosts = ['nas']\n[[commands]]\nprogram = 'ls'\nargs = ['...']\nhost = 'nas'\n");
    desk.flow("far", "name = 'Far'\n[[steps]]\nssh = 'nas'\ncommand = ['ls', '/tmp; reboot']\n");
    desk.engine.advance(desk.engine.start("far", "you", None).unwrap());
    let run = desk.last("far");
    assert_eq!(run.outcome, "failed");
    assert!(run.reason.contains("plain words"), "{}", run.reason);
}

#[test]
fn an_approval_gate_waits_and_continues() {
    let desk = Desk::new();
    desk.allow(ECHO);
    desk.flow(
        "gate",
        "name = 'Gate'\n[[steps]]\nrun = ['echo', 'before']\n[[steps]]\napprove = 'Go on after {output}?'\n[[steps]]\nrun = ['echo', 'after']\n",
    );

    desk.engine.advance(desk.engine.start("gate", "you", None).unwrap());
    let waiting = desk.last("gate");
    assert_eq!(
        (waiting.state, waiting.question.as_str(), waiting.steps.len()),
        (State::Waiting, "Go on after before?", 1)
    );
    assert_eq!(desk.engine.list()["workflows"][1]["runs"][0]["state"], "waiting");

    let carried = desk.engine.answer(&waiting.id, true).expect("it was waiting");
    assert!(desk.engine.answer(&waiting.id, true).is_none(), "one answer only");
    desk.engine.advance(carried);
    let done = desk.last("gate");
    assert_eq!((done.state, done.outcome.as_str()), (State::Done, "done"));
    assert_eq!(
        done.steps.iter().map(|s| s.output.as_str()).collect::<Vec<_>>(),
        ["before", "You allowed it.", "after"]
    );

    // Refused: the run ends there and the next step never happens.
    desk.engine.advance(desk.engine.start("gate", "you", None).unwrap());
    let waiting = desk.last("gate");
    assert!(desk.engine.answer(&waiting.id, false).is_none());
    let refused = desk.last("gate");
    assert_eq!((refused.state, refused.outcome.as_str(), refused.steps.len()), (State::Done, "refused", 2));

    // A run waiting when the app closes has stopped when it opens again.
    desk.engine.advance(desk.engine.start("gate", "you", None).unwrap());
    let again = Engine::new(desk.root.join("config"), desk.root.join("data"), Box::new(desk.told.clone()));
    let stopped = again.runs().remove(0);
    assert_eq!((stopped.state, stopped.outcome.as_str()), (State::Done, "stopped"));
    assert!(again.answer(&stopped.id, true).is_none());
}

#[test]
fn a_broken_file_is_reported_and_never_run() {
    let desk = Desk::new();
    desk.allow(ECHO);
    let marker = desk.inbox().join("ran");
    // The first step is fine; the second is not a step. Nothing of it runs.
    desk.flow(
        "half",
        &format!(
            "name = 'Half'\nenabled = true\n[[steps]]\nrun = ['echo', 'x']\n[[steps]]\nrun = ['echo']\nread = '{}'\n",
            marker.display()
        ),
    );
    desk.flow("syntax", "name = 'Syntax\n[[steps]]\n");
    desk.flow("empty", "name = 'Empty'\nsteps = []\n");
    desk.flow("extra", "name = 'Extra'\nshell = 'rm -rf'\n[[steps]]\nrun = ['echo']\n");
    desk.flow("two", "name = 'Two'\n[trigger]\nfolder = 'INBOX'\nat = '07:30'\n[[steps]]\nrun = ['echo']\n");
    desk.flow("fine", "name = 'Fine'\n[[steps]]\nrun = ['echo']\n");

    let list = desk.engine.list();
    let flows = list["workflows"].as_array().unwrap();
    let broken = |id: &str| flows.iter().find(|w| w["id"] == id).unwrap()["broken"].as_str().unwrap().to_string();
    assert!(broken("half").contains("step 2"), "{}", broken("half"));
    for id in ["syntax", "empty", "extra", "two"] {
        assert!(!broken(id).is_empty(), "{id}");
    }
    assert_eq!(broken("fine"), "");
    assert_eq!(broken("example"), "");

    let refused = desk.engine.start("half", "you", None).err().expect("a broken file starts nothing");
    assert!(refused.contains("broken"), "{refused}");
    assert!(desk.tick().is_empty());
    assert!(desk.engine.runs().is_empty());
    assert!(desk.engine.enable("half", true).is_err());
}

#[test]
fn the_example_is_shipped_off_with_echo_only() {
    let desk = Desk::new();
    let flows = desk.root.join("config/machine-workflows");
    let example = def::parse(&std::fs::read_to_string(flows.join("example.toml")).unwrap()).unwrap();
    assert!(!example.enabled);
    let folder = example.trigger.folder.clone().unwrap();
    assert!(folder.starts_with(std::env::temp_dir()));
    let allow = Allow::parse(&std::fs::read_to_string(desk.root.join("config/machine-allow.toml")).unwrap()).unwrap();
    assert_eq!(allow.commands.iter().map(|c| c.program.as_str()).collect::<Vec<_>>(), ["echo"]);
    assert_eq!((allow.folders.as_slice(), allow.hosts.len()), (&[folder][..], 0));

    // The switch changes the one line and keeps the rest of the file.
    assert!(desk.tick().is_empty());
    desk.engine.enable("example", true).unwrap();
    let text = std::fs::read_to_string(flows.join("example.toml")).unwrap();
    assert!(text.contains("enabled = true") && text.contains("# An example") && def::parse(&text).unwrap().enabled);
    // It is not put back the next time the app starts, once the person removed it.
    std::fs::remove_file(flows.join("example.toml")).unwrap();
    Engine::new(desk.root.join("config"), desk.root.join("data"), Box::new(desk.told.clone()));
    assert!(!Path::new(&flows.join("example.toml")).exists());
}

#[test]
fn a_time_of_day_starts_it_once_that_day() {
    let desk = Desk::new();
    desk.allow(ECHO);
    desk.flow(
        "morning",
        "name = 'Morning'\nenabled = true\n[trigger]\nat = '07:30'\n[[steps]]\nrun = ['echo', 'up']\n",
    );
    assert!(desk.engine.tick("2026-12-25", "07:29").is_empty());
    assert_eq!(desk.engine.tick("2026-12-25", "07:30").len(), 1);
    assert!(desk.engine.tick("2026-12-25", "07:30").is_empty());
    assert_eq!(desk.engine.tick("2026-12-26", "07:30").len(), 1);
}

#[test]
fn a_command_is_stopped_at_its_time_limit_and_its_output_is_capped() {
    let slow = exec::run(&["sleep".into(), "5".into()], std::time::Duration::from_millis(200)).unwrap_err();
    assert!(slow.contains("was stopped"), "{slow}");
    let much = exec::run(
        &["head".into(), "-c".into(), "100000".into(), "/dev/zero".into()],
        std::time::Duration::from_secs(5),
    )
    .unwrap();
    assert!(much.len() <= def::OUTPUT_MOST);
    assert!(exec::run(&["false".into()], std::time::Duration::from_secs(5)).is_err());
    assert!(def::like("*.txt", "a.txt") && !def::like("*.txt", "a.txt.sh") && def::like("a?c*", "abcdef") && !def::like("", "x") && def::like("*", ""));
}
