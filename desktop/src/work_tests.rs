use super::*;
use std::io::Cursor;

fn run(at: &Path, args: &[&str]) {
    let done = Command::new("git")
        .arg("-C")
        .arg(at)
        .args(args)
        .env("GIT_AUTHOR_NAME", "T")
        .env("GIT_AUTHOR_EMAIL", "t@example.invalid")
        .env("GIT_COMMITTER_NAME", "T")
        .env("GIT_COMMITTER_EMAIL", "t@example.invalid")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .output()
        .unwrap();
    assert!(done.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&done.stderr));
}

/// A repository with a remote, one worktree whose branch is merged and one
/// with a commit nobody else has, and a changed file in the main folder.
#[test]
fn a_repository_and_its_worktrees_are_read() {
    let dir = tempfile::tempdir().unwrap();
    let src = dir.path().join("src");
    let repo = src.join("alpha");
    let remote = dir.path().join("alpha.git");
    std::fs::create_dir_all(&repo).unwrap();
    run(dir.path(), &["init", "-q", "--bare", "-b", "main", remote.to_str().unwrap()]);
    run(&repo, &["init", "-q", "-b", "main"]);
    std::fs::write(repo.join("a.txt"), "one\n").unwrap();
    run(&repo, &["add", "."]);
    run(&repo, &["commit", "-q", "-m", "First"]);
    run(&repo, &["remote", "add", "origin", remote.to_str().unwrap()]);
    run(&repo, &["push", "-q", "-u", "origin", "main"]);

    let merged = dir.path().join("trees/merged");
    let ahead = dir.path().join("trees/ahead");
    run(&repo, &["worktree", "add", "-q", "-b", "done", merged.to_str().unwrap()]);
    run(&repo, &["worktree", "add", "-q", "-b", "more", ahead.to_str().unwrap()]);
    std::fs::write(ahead.join("b.txt"), "two\n").unwrap();
    run(&ahead, &["add", "."]);
    run(&ahead, &["commit", "-q", "-m", "Second"]);
    std::fs::write(repo.join("a.txt"), "changed\n").unwrap();
    std::fs::write(repo.join("new file.txt"), "new\n").unwrap();
    // A folder that is no repository, and a repository one folder further down.
    std::fs::create_dir_all(src.join("group/beta")).unwrap();
    run(&src.join("group/beta"), &["init", "-q", "-b", "main"]);

    let repos = scan(&[src]);
    assert_eq!(repos.iter().map(|r| r.name.as_str()).collect::<Vec<_>>(), ["alpha", "beta"]);
    let alpha = &repos[0];
    assert!(alpha.remote);
    assert_eq!(alpha.trees.len(), 3);
    assert_eq!((alpha.left, alpha.line.as_str()), (0, "Branch main. 2 worktrees."));
    assert_eq!(
        alpha.badges.iter().map(|b| b.label.as_str()).collect::<Vec<_>>(),
        ["Changing", "Not pushed", "1 merged"]
    );
    let main = &alpha.trees[0];
    assert!(main.main);
    assert_eq!(
        (main.branch.as_str(), main.upstream.as_str(), main.changed, main.unpushed),
        ("main", "origin/main", 2, 0)
    );
    assert_eq!(
        main.badges,
        [Badge {
            tone: "busy",
            label: "Changing".into()
        }]
    );
    assert!(!main.left);
    assert!(main.touched > 0);

    let tree = |name: &str| alpha.trees.iter().find(|t| t.name == name).unwrap();
    assert!(tree("merged").merged);
    assert_eq!(
        tree("merged").badges,
        [Badge {
            tone: "quiet",
            label: "Merged".into()
        }]
    );
    assert_eq!(
        (tree("ahead").unpushed, tree("ahead").merged, tree("ahead").subject.as_str()),
        (1, false, "Second")
    );
    assert_eq!(
        tree("ahead").badges,
        [Badge {
            tone: "warn",
            label: "1 not pushed".into()
        }]
    );

    let beta = &repos[1];
    assert!(!beta.remote);
    assert_eq!(
        beta.trees[0].badges,
        [Badge {
            tone: "quiet",
            label: "No remote".into()
        }]
    );
}

#[test]
fn work_left_for_more_than_a_day_is_marked() {
    let mut tree = Tree {
        main: true,
        changed: 3,
        touched: 1_000,
        ..Tree::default()
    };
    describe(&mut tree, true, 1_000 + 2 * DAY);
    assert!(tree.left);
    assert_eq!(
        tree.badges,
        [Badge {
            tone: "warn",
            label: "Unsaved".into()
        }]
    );
    assert_eq!(tree.line, "3 files changed and not committed.");

    let mut clean = Tree {
        main: true,
        touched: 1_000,
        ..Tree::default()
    };
    describe(&mut clean, true, 1_000 + 30 * DAY);
    assert!(!clean.left);
    assert_eq!(clean.line, "Everything is committed and pushed.");
}

#[test]
fn a_claude_answer_written_twice_is_counted_once() {
    let lines = r#"{"type":"user","timestamp":"2026-12-28T10:00:00.000Z","cwd":"/w/a","message":{"role":"user","content":"what is my \"usage\" today"}}
{"type":"assistant","timestamp":"2026-12-28T10:00:01.000Z","cwd":"/w/a","message":{"id":"m1","model":"claude-x","usage":{"input_tokens":10,"cache_creation_input_tokens":100,"cache_read_input_tokens":1000,"output_tokens":5}}}
{"type":"assistant","timestamp":"2026-12-28T10:00:02.000Z","cwd":"/w/a","message":{"id":"m1","model":"claude-x","usage":{"input_tokens":10,"cache_creation_input_tokens":100,"cache_read_input_tokens":1000,"output_tokens":5}}}
{"type":"assistant","timestamp":"2026-12-28T10:05:00.000Z","cwd":"/w/a/sub","message":{"id":"m2","model":"claude-x","usage":{"input_tokens":1,"output_tokens":2}}}
not json "usage"
"#;
    let parsed = read_claude(Cursor::new(lines));
    assert_eq!(parsed.agent, "Claude Code");
    let total = parsed.rows.iter().fold(Tokens::default(), |mut sum, row| {
        sum.add(row.tokens);
        sum
    });
    assert_eq!(total, Tokens { new: 115 + 3, cached: 1000 });
    assert_eq!(parsed.rows.len(), 2);
}

#[test]
fn codex_use_is_the_change_in_its_running_total() {
    let lines = r#"{"timestamp":"2026-12-27T10:48:17.295Z","type":"session_meta","payload":{"cwd":"/w/b"}}
{"timestamp":"2026-12-27T10:49:00.000Z","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":1000,"cached_input_tokens":600,"output_tokens":50}},"rate_limits":{"primary":{"used_percent":8.0,"window_minutes":300,"resets_at":100},"secondary":{"used_percent":3.0,"window_minutes":10080,"resets_at":9999999999},"plan_type":"plus"}}}
{"timestamp":"2026-12-27T10:50:00.000Z","type":"event_msg","payload":{"type":"token_count","info":null,"rate_limits":null}}
{"timestamp":"2026-12-27T10:51:00.000Z","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":3000,"cached_input_tokens":2000,"output_tokens":80}}}}
"#;
    let parsed = read_codex(Cursor::new(lines));
    assert_eq!(parsed.rows.len(), 1);
    assert_eq!(parsed.rows[0].cwd, "/w/b");
    // 400 + 50 new and 600 cached, then 600 + 30 new and 1400 cached.
    assert_eq!(parsed.rows[0].tokens, Tokens { new: 1080, cached: 2000 });

    let (when, said) = parsed.limits.unwrap();
    let left = plan_left("Codex", when, &said, 5_000);
    assert_eq!(left["plan"], "plus");
    // The short window ended before now: it has started again.
    assert_eq!(
        left["windows"][0],
        json!({ "label": "5-hour window", "used": 0.0, "resets_at": 0, "over": true })
    );
    assert_eq!(left["windows"][1]["label"], "This week");
    assert_eq!(left["windows"][1]["used"], 3.0);
}

#[test]
fn use_is_summed_by_worktree_agent_and_day() {
    let dir = tempfile::tempdir().unwrap();
    let work = Work::new(dir.path().join("state"));
    let today = Local::now();
    let stamp = today.to_rfc3339();
    let old = (today - chrono::Duration::days(30)).to_rfc3339();
    let claude = dir.path().join("claude/p");
    let codex = dir.path().join("codex/2026");
    std::fs::create_dir_all(&claude).unwrap();
    std::fs::create_dir_all(&codex).unwrap();
    std::fs::write(
        claude.join("s1.jsonl"),
        format!(
            r#"{{"timestamp":"{stamp}","cwd":"/w/alpha/deep","message":{{"id":"a","model":"claude-x","usage":{{"input_tokens":100,"output_tokens":20}}}}}}
{{"timestamp":"{stamp}","cwd":"/w/alpha-trees/one","message":{{"id":"b","model":"claude-x","usage":{{"input_tokens":7,"cache_read_input_tokens":900}}}}}}
{{"timestamp":"{old}","cwd":"/w/alpha","message":{{"id":"c","model":"claude-x","usage":{{"input_tokens":5000}}}}}}
{{"timestamp":"{stamp}","cwd":"/elsewhere","message":{{"id":"d","model":"claude-y","usage":{{"output_tokens":3}}}}}}
"#
        ),
    )
    .unwrap();
    std::fs::write(
        codex.join("r.jsonl"),
        format!(
            r#"{{"timestamp":"{stamp}","type":"turn_context","payload":{{"cwd":"/w/alpha","model":"gpt-x"}}}}
{{"timestamp":"{stamp}","type":"event_msg","payload":{{"type":"token_count","info":{{"total_token_usage":{{"input_tokens":50,"cached_input_tokens":10,"output_tokens":4}}}}}}}}
"#
        ),
    )
    .unwrap();
    let roots = [("Claude Code", dir.path().join("claude")), ("Codex", dir.path().join("codex"))];
    let trees = ["/w/alpha".to_string(), "/w/alpha-trees/one".to_string()];
    let usage = work.usage(&roots, &trees);

    assert_eq!(usage["total"], json!({ "new": 120 + 7 + 3 + 44, "cached": 910 }));
    assert_eq!(usage["elsewhere"]["new"], 3);
    assert_eq!(usage["trees"]["/w/alpha"], json!({ "new": 164, "cached": 10, "sessions": 2, "today": 2 }));
    assert_eq!(
        usage["trees"]["/w/alpha-trees/one"],
        json!({ "new": 7, "cached": 900, "sessions": 1, "today": 1 })
    );
    let days = usage["days"].as_array().unwrap();
    assert_eq!(days.len(), 7);
    assert_eq!(days[6]["by"], json!({ "Claude Code": 130, "Codex": 44 }));
    assert_eq!(
        usage["agents"][0],
        json!({ "agent": "Claude Code", "new": 130, "cached": 900, "sessions": 1, "active": 1 })
    );
    assert_eq!(usage["models"][0], json!({ "model": "claude-x", "new": 127 }));
    assert_eq!(usage["active"].as_array().unwrap().len(), 2);

    // Asked again with nothing changed, the files are not read again and the sums stand.
    assert_eq!(work.usage(&roots, &trees)["total"], usage["total"]);
}

#[test]
fn the_summary_names_what_was_left_and_no_paths() {
    let at = 100 * DAY;
    let mut left = Tree {
        path: "/home/someone/src/alpha".into(),
        name: "alpha".into(),
        main: true,
        branch: "main".into(),
        unpushed: 3,
        touched: at - 2 * DAY,
        ..Tree::default()
    };
    describe(&mut left, true, at);
    let mut fresh = Tree {
        path: "/home/someone/trees/x".into(),
        name: "x".into(),
        branch: "topic".into(),
        changed: 1,
        touched: at - 60,
        ..Tree::default()
    };
    describe(&mut fresh, true, at);
    let mut alpha = Repo {
        name: "alpha".into(),
        path: "/home/someone/src/alpha".into(),
        remote: true,
        touched: at - 60,
        trees: vec![left, fresh],
        ..Repo::default()
    };
    describe_repo(&mut alpha);
    assert_eq!(alpha.line, "Branch main. 1 worktree. Commits not pushed in 1 folder.");
    assert_eq!(alpha.badges.iter().map(|b| b.label.as_str()).collect::<Vec<_>>(), ["Changing", "Not pushed"]);
    let mut old = Tree {
        main: true,
        branch: "main".into(),
        changed: 2,
        touched: at - 90 * DAY,
        ..Tree::default()
    };
    describe(&mut old, false, at);
    let mut gamma = Repo {
        name: "gamma".into(),
        touched: at - 90 * DAY,
        trees: vec![old],
        ..Repo::default()
    };
    describe_repo(&mut gamma);
    let repos = [alpha, gamma];
    let usage = json!({
        "trees": { "/home/someone/src/alpha": { "new": 2_500_000 } },
        "agents": [{ "agent": "Claude Code", "new": 2_500_000, "sessions": 1 }],
    });
    let lines = summary("box-desk", &repos, &usage, Some((500_000_000_000, 1_000_000_000_000)), at);
    assert_eq!(
        lines,
        [
            "Work on box-desk",
            "",
            "Left behind",
            "- alpha: commits not pushed in 1 folder, for 2 days.",
            "- Untouched for over a month, with something left: gamma.",
            "",
            "Worked on this week",
            "- alpha: last touched 1 minute ago, 1 worktree, 2.5M agent tokens.",
            "",
            "Agent use, last 7 days",
            "- Claude Code: 2.5M new tokens in 1 session.",
            "",
            "Disk: 500 GB free of 1000 GB.",
        ]
    );
    assert!(!lines.join("\n").contains("/home"));
}

#[test]
fn the_machine_answers_with_its_figures() {
    let dir = tempfile::tempdir().unwrap();
    let work = Work::new(dir.path().to_path_buf());
    let machine = work.machine();
    assert!(machine["cores"].as_u64().unwrap() >= 1);
    assert!(machine["memory_total"].as_u64().unwrap() > 0);
    assert!(machine["top"].as_array().is_some_and(|top| !top.is_empty()));
}
