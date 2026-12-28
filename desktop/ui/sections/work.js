// Work on this machine: the repositories and their worktrees, what the
// agents used, and how the machine is doing. Everything comes from the Rust
// side, which reads it here; the box is only sent the summary note.
//
// The left column is the page; the right column says more about what is
// picked, and about the machine when nothing is.
(() => {
  const { call } = sprite;
  const root = $('s-work');
  const DAY = 86400;

  let repos = null;       // what `work_repos` last said
  let usage = null;       // what `work_usage` last said
  let machine = null;     // what `work_machine` last said
  let picked = { kind: 'machine' };
  let older = false;      // the repositories untouched for a month are shown
  let timers = [];
  let busy = false;
  const drawn = {};       // what each part last drew, so a redraw does not take a click

  // ---- words ----

  const tokens = n => n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n || 0);
  const size = b => b >= 1e12 ? (b / 1e12).toFixed(1) + ' TB' : b >= 1e9 ? (b / 1e9).toFixed(b >= 1e10 ? 0 : 1) + ' GB' : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : Math.round((b || 0) / 1e3) + ' kB';
  const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const percent = n => (n < 10 && n > 0 ? n.toFixed(1) : Math.round(n)) + '%';
  // "now", "12 min", "3 h", "2 days": how long since.
  const since = at => {
    if (!at) return '';
    const s = Math.max(0, Date.now() / 1000 - at);
    if (s < 120) return 'now';
    if (s < 3600) return Math.round(s / 60) + ' min';
    if (s < DAY) return Math.round(s / 3600) + ' h';
    const days = Math.round(s / DAY);
    return count(days, 'day', 'days');
  };
  const home = path => repos && path.startsWith(repos.home) ? '~' + path.slice(repos.home.length) : path;

  // ---- small pieces ----

  const badge = b => el('span', 'w-badge ' + b.tone, b.label);
  const heading = (text, sub) => {
    const h = el('h2', '', text);
    if (sub) h.append(el('span', 'w-sub', sub));
    return h;
  };
  const bar = (share, cls) => {
    const track = el('span', 'w-bar');
    const fill = el('span', cls || '');
    fill.style.width = Math.max(0, Math.min(100, share * 100)) + '%';
    track.append(fill);
    return track;
  };
  const button = (text, cls, act) => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = async event => {
      event.stopPropagation();
      b.disabled = true;
      try { await act(); } catch (e) { sprite.banner(String(e)); }
      b.disabled = false;
    };
    return b;
  };
  // A row or tile that opens something on the right: by a click, or Enter.
  const opens = (node, what) => {
    const on = picked.kind === what.kind && picked.path === what.path;
    node.classList.toggle('on', on);
    node.tabIndex = 0;
    node.setAttribute('role', 'button');
    node.setAttribute('aria-pressed', String(on));
    const open = () => { picked = on ? { kind: 'machine' } : what; draw(true); };
    node.onclick = open;
    node.onkeydown = event => { if ((event.key === 'Enter' || event.key === ' ') && event.target === node) { event.preventDefault(); open(); } };
    return node;
  };
  const fresh = (key, value) => {
    const text = JSON.stringify(value);
    if (drawn[key] === text) return false;
    drawn[key] = text;
    return true;
  };

  // ---- the page ----

  const parts = {};
  function build() {
    if (parts.main) return;
    const main = el('div', 'w-main');
    const inner = el('div', 'w-inner');
    for (const name of ['machine', 'use', 'repos', 'about']) inner.append(parts[name] = el('section', 'w-' + name));
    main.append(inner);
    parts.main = main;
    parts.side = el('aside', 'w-side');
    parts.side.setAttribute('aria-label', 'Details');
    root.append(main, parts.side);
  }

  function tile(label, value, share, warn) {
    const t = el('div', 'w-tile');
    t.append(el('span', 'w-label', label), el('strong', '', value), bar(share ?? 0, warn ? 'warn' : ''));
    return opens(t, { kind: 'machine' });
  }

  function drawMachine(force) {
    if (!machine || !(fresh('machine', [machine, picked.kind]) || force)) return;
    const m = machine;
    const tiles = [
      tile('Processor', percent(m.cpu), m.cpu / 100, m.cpu > 90),
      tile('Memory', size(m.memory) + ' of ' + size(m.memory_total), m.memory / m.memory_total, m.memory / m.memory_total > 0.9),
    ];
    if (m.disk_total) tiles.push(tile('Disk free', size(m.disk_free), 1 - m.disk_free / m.disk_total, m.disk_free / m.disk_total < 0.1));
    // Writing: 200 MB a second fills the bar; half of that for a while is worth a look.
    if (m.write_rate != null) tiles.push(tile('Writing to disk', size(m.write_rate) + '/s', m.write_rate / 2e8, m.write_rate > 1e8));
    if (m.gpu) tiles.push(tile('Graphics', percent(m.gpu.used), m.gpu.used / 100, false));
    const row = el('div', 'w-tiles');
    row.append(...tiles);
    parts.machine.replaceChildren(heading('This machine', m.name || ''), row);
  }

  function drawUse(force) {
    if (!usage || !(fresh('use', [usage, picked.kind]) || force)) return;
    const u = usage;
    const most = Math.max(1, ...u.days.map(d => Object.values(d.by).reduce((a, b) => a + b, 0)));
    const chart = el('div', 'w-chart');
    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-label', 'New tokens a day: ' + u.days.map(d => d.weekday + ' ' + tokens(Object.values(d.by).reduce((a, b) => a + b, 0))).join(', '));
    for (const d of u.days) {
      const col = el('div', 'w-col');
      const stack = el('div', 'w-stack');
      for (const [agent, n] of Object.entries(d.by)) {
        const piece = el('span', agent === 'Codex' ? 'codex' : 'claude');
        piece.style.height = (n / most * 100) + '%';
        piece.title = agent + ': ' + tokens(n);
        stack.append(piece);
      }
      col.append(stack, el('span', 'w-day', d.weekday));
      chart.append(col);
    }
    const running = u.active.length;
    const text = el('div', 'w-use-text');
    text.append(
      el('strong', '', tokens(u.total.new) + ' new tokens in 7 days'),
      el('small', '', tokens(u.total.cached) + ' more read again from the cache. ' + (running ? count(running, 'session', 'sessions') + ' running now.' : 'No session is running now.')),
    );
    const legend = el('div', 'w-legend');
    for (const a of u.agents) {
      const line = el('span', '');
      line.append(el('i', a.agent === 'Codex' ? 'codex' : 'claude'), a.agent + ' ' + tokens(a.new));
      legend.append(line);
    }
    text.append(legend);
    const block = el('div', 'w-use-block');
    block.append(text, chart);
    parts.use.replaceChildren(heading('Agent use'), opens(block, { kind: 'usage' }));
  }

  // What a repository's agents used: its folders together.
  const used = repo => repo.trees.reduce((sum, t) => {
    const u = usage && usage.trees[t.path];
    return u ? { new: sum.new + u.new, sessions: sum.sessions + u.sessions, today: sum.today + u.today } : sum;
  }, { new: 0, sessions: 0, today: 0 });

  function repoRow(repo) {
    const row = el('li', 'w-row');
    const [first, ...rest] = repo.badges;
    const text = el('div', 'w-text');
    const name = el('div', 'w-name');
    name.append(el('strong', '', repo.name), ...rest.map(badge));
    const u = used(repo);
    const share = usage && usage.total.new ? u.new / usage.total.new : 0;
    text.append(name, el('small', '', repo.line + (u.new ? ' ' + tokens(u.new) + ' agent tokens this week' + (share >= 0.01 ? ', ' + percent(share * 100) + ' of all.' : '.') : '')));
    row.append(el('span', 'w-first', ''), text, el('span', 'w-when', since(repo.touched)));
    row.firstChild.append(badge(first));
    return opens(row, { kind: 'repo', path: repo.path });
  }

  function drawRepos(force) {
    if (!repos || !(fresh('repos', [repos.repos, usage && usage.trees, usage && usage.total, picked, older]) || force)) return;
    const now = Date.now() / 1000;
    const within = (r, days) => now - r.touched <= days * DAY;
    const left = repos.repos.filter(r => r.left && within(r, 30));
    const week = repos.repos.filter(r => !left.includes(r) && within(r, 7));
    const month = repos.repos.filter(r => !left.includes(r) && !within(r, 7) && within(r, 30));
    const rest = repos.repos.filter(r => !within(r, 30));
    const group = (title, sub, list) => {
      if (!list.length) return [];
      const rows = el('ul', 'w-rows');
      rows.append(...list.map(repoRow));
      const box = el('div', 'w-group');
      box.append(heading(title, sub), rows);
      return [box];
    };
    const out = [
      ...group('Left behind', 'not committed or not pushed for more than a day', left),
      ...group('This week', '', week),
      ...group('Earlier this month', '', month),
    ];
    if (!left.length && !week.length && !month.length) out.push(el('p', 'empty', repos.repos.length ? 'Nothing was touched in the last month.' : 'No repository was found in ' + repos.folders.map(home).join(', ') + '.'));
    if (rest.length) {
      if (older) out.push(...group('Older', 'untouched for over a month', rest));
      const leftOld = rest.filter(r => r.left).length;
      const more = el('button', 'quiet w-more', older ? 'Hide the older ones' : 'Show ' + count(rest.length, 'older repository', 'older repositories') + (leftOld ? ', ' + leftOld + ' with something left' : ''));
      more.type = 'button';
      more.onclick = () => { older = !older; draw(true); };
      out.push(more);
    }
    parts.repos.replaceChildren(...out);
    const badgeCount = $('work-count');
    badgeCount.hidden = !left.length;
    badgeCount.textContent = left.length;
    badgeCount.title = count(left.length, 'repository', 'repositories') + ' with something left behind';
  }

  function drawAbout(force) {
    if (!repos || !(fresh('about', [repos.folders, repos.note]) || force)) return;
    const folders = el('textarea', '');
    folders.rows = Math.max(2, repos.folders.length + 1);
    folders.value = repos.folders.join('\n');
    folders.spellcheck = false;
    folders.setAttribute('aria-label', 'Folders to look in, one a line');
    const save = button('Look here', '', async () => {
      await call('work_set_folders', { folders: folders.value.split('\n') });
      drawn.repos = '';
      await load();
    });
    const note = el('input');
    note.type = 'checkbox';
    note.checked = repos.note;
    note.onchange = async () => {
      try { repos.note = await call('work_set_note', { on: note.checked }); } catch (e) { sprite.banner(String(e)); note.checked = repos.note; }
    };
    const check = el('label', 'check');
    check.append(note, 'Send a short summary to your box as a note, at most once an hour');
    const said = el('span', 'small', '');
    const send = button('Send it now', 'quiet', async () => {
      said.textContent = 'Sending…';
      try { await call('work_send_note'); said.textContent = 'Sent. It is the note "Work on ' + ((machine && machine.name) || 'this machine') + '".'; }
      catch (e) { said.textContent = String(e); }
    });
    const row = el('div', 'row start');
    row.append(save);
    const sendRow = el('div', 'row start');
    sendRow.append(send, said);
    parts.about.replaceChildren(
      heading('What this page looks at'),
      el('p', 'w-note', 'Repositories in these folders, one folder further down too, and each one\'s worktrees wherever they are. Of the agents\' sessions only the token counts are read. The note holds names and counts, never paths or file contents.'),
      folders, row, check, sendRow,
    );
  }

  // ---- the right column ----

  const facts = pairs => {
    const dl = el('dl', 'facts');
    for (const [k, v] of pairs) if (v != null && v !== '') dl.append(el('dt', '', k), el('dd', '', v));
    return dl;
  };
  const block = (title, ...nodes) => {
    const b = el('div', 'w-block');
    b.append(el('h3', '', title), ...nodes);
    return b;
  };

  function sideMachine() {
    const m = machine;
    if (!m) return [el('p', 'empty', 'Reading the machine…')];
    const top = el('ul', 'w-top');
    for (const p of m.top) {
      const li = el('li', '');
      li.append(el('span', 'w-prog', p.name + (p.count > 1 ? ' ×' + p.count : '')), el('span', 'num', percent(p.cpu)), el('span', 'num', size(p.memory)));
      top.append(li);
    }
    const head = el('li', 'w-top-head');
    head.append(el('span', 'w-prog', 'Program'), el('span', '', 'Processor'), el('span', '', 'Memory'));
    top.prepend(head);
    return [
      el('h2', '', m.name || 'This machine'),
      block('Now', facts([
        ['Processor', percent(m.cpu) + ' of ' + count(m.cores, 'core', 'cores')],
        ['Load', m.load.toFixed(1) + ' waiting to run'],
        ['Memory', size(m.memory) + ' of ' + size(m.memory_total)],
        ['Disk', m.disk_total ? size(m.disk_free) + ' free of ' + size(m.disk_total) : ''],
        ['Writing to disk', m.write_rate != null ? size(m.write_rate) + ' a second' : ''],
        ['Written since start', m.written != null ? size(m.written) : ''],
        ['Graphics', m.gpu ? percent(m.gpu.used) + ', ' + size(m.gpu.memory_mb * 1e6) + ' of ' + size(m.gpu.memory_total_mb * 1e6) : ''],
      ])),
      block('Using the most', top),
      el('p', 'w-note', m.gpu ? m.gpu.name : ''),
    ];
  }

  function sideUsage() {
    const u = usage;
    if (!u) return [el('p', 'empty', 'Adding up the sessions…')];
    const out = [el('h2', '', 'Agent use'), el('p', 'w-note', 'The last 7 days, from the session files the agents keep on this machine.')];
    for (const a of u.agents) {
      const limit = u.limits.find(l => l.agent === a.agent);
      const nodes = [facts([
        ['New tokens', tokens(a.new)],
        ['Read again from the cache', tokens(a.cached)],
        ['Sessions', String(a.sessions)],
        ['Running now', String(a.active)],
      ])];
      if (limit) {
        for (const w of limit.windows) {
          const line = el('div', 'w-limit');
          const when = w.resets_at ? 'starts again ' + new Date(w.resets_at * 1000).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'has started again since it was last used';
          line.append(el('span', '', w.label + ': ' + (w.over ? 'nothing used, it ' + when : percent(w.used) + ' used, ' + when)), bar(w.used / 100, w.used > 80 ? 'warn' : ''));
          nodes.push(line);
        }
        nodes.push(el('p', 'w-note', 'As ' + a.agent + ' last said, ' + sprite.ago(limit.at) + '.'));
      } else {
        nodes.push(el('p', 'w-note', a.agent + ' does not write down how much of its plan is left, so that is not shown.'));
      }
      out.push(block(a.agent, ...nodes));
    }
    if (!u.agents.length) out.push(el('p', 'empty', 'No agent ran in the last 7 days.'));
    if (u.models.length) out.push(block('By model', facts(u.models.map(m => [m.model, tokens(m.new)]))));
    if (u.elsewhere.new) out.push(block('Outside the repositories on this page', el('p', 'w-note', tokens(u.elsewhere.new) + ' new tokens were used in folders that are not one of these repositories.'), facts(u.outside.map(o => [home(o.folder) || 'No folder recorded', tokens(o.new)]))));
    return out;
  }

  function sideRepo(repo) {
    const u = used(repo);
    const open = el('div', 'w-actions');
    open.append(
      button('Open a terminal here', 'main', () => call('work_open', { path: repo.path, what: 'terminal' })),
      button('Open the folder', '', () => call('work_open', { path: repo.path, what: 'folder' })),
    );
    const path = el('p', 'w-path', home(repo.path));
    const trees = repo.trees.map(t => {
      const box = el('div', 'w-tree');
      const name = el('div', 'w-name');
      name.append(el('strong', '', t.main ? 'The repository itself' : t.name), ...t.badges.map(badge));
      const tu = usage && usage.trees[t.path];
      const where = [t.branch ? 'Branch ' + t.branch : 'No branch', t.touched ? 'touched ' + (since(t.touched) === 'now' ? 'just now' : since(t.touched) + ' ago') : ''].filter(Boolean).join(', ') + '.';
      box.append(name, el('small', '', where + ' ' + t.line));
      if (t.subject) box.append(el('small', 'w-commit', 'Last commit: ' + t.subject));
      if (tu) box.append(el('small', '', tokens(tu.new) + ' agent tokens in ' + count(tu.sessions, 'session', 'sessions') + (tu.today ? ', ' + tu.today + ' today' : '') + '.'));
      if (!t.main && !t.missing) {
        const acts = el('div', 'w-tree-acts');
        acts.append(el('span', 'w-path', home(t.path)),
          button('Terminal', 'quiet', () => call('work_open', { path: t.path, what: 'terminal' })),
          button('Folder', 'quiet', () => call('work_open', { path: t.path, what: 'folder' })));
        box.append(acts);
      }
      return box;
    });
    return [
      el('h2', '', repo.name),
      path,
      block('Where it stands', el('p', '', repo.line + (repo.touched ? ' Last touched ' + (since(repo.touched) === 'now' ? 'just now.' : since(repo.touched) + ' ago.') : ''))),
      open,
      block('Agent use, 7 days', el('p', '', u.new
        ? tokens(u.new) + ' new tokens in ' + count(u.sessions, 'session', 'sessions') + (u.today ? ', ' + u.today + ' of them today' : '') + (usage.total.new ? '. That is ' + percent(u.new / usage.total.new * 100) + ' of everything the agents used.' : '.')
        : usage ? 'No agent worked here in the last 7 days.' : 'Adding up the sessions…')),
      block(repo.trees.length > 1 ? count(repo.trees.length, 'folder', 'folders') : 'Folder', ...trees),
    ];
  }

  function drawSide(force) {
    const repo = picked.kind === 'repo' && repos && repos.repos.find(r => r.path === picked.path);
    if (picked.kind === 'repo' && repos && !repo) picked = { kind: 'machine' };
    const about = picked.kind === 'repo' ? [repo, usage && usage.total, usage && repo && repo.trees.map(t => usage.trees[t.path])] : picked.kind === 'usage' ? usage : machine;
    if (!(fresh('side', [picked, about]) || force)) return;
    const keep = parts.side.scrollTop;
    parts.side.replaceChildren(...(picked.kind === 'repo' && repo ? sideRepo(repo) : picked.kind === 'usage' ? sideUsage() : sideMachine()));
    parts.side.scrollTop = force ? 0 : keep;
  }

  function draw(force) {
    build();
    drawMachine(force);
    drawUse(force);
    drawRepos(force);
    drawAbout(false);
    drawSide(force);
  }

  // ---- reading ----

  async function load() {
    if (busy) return;
    busy = true;
    try {
      repos = await call('work_repos');
      draw();
      usage = await call('work_usage', { trees: repos.repos.flatMap(r => r.trees.map(t => t.path)) });
      draw();
      sprite.sub('work', count(repos.repos.length, 'repository', 'repositories') + ' in ' + repos.folders.map(home).join(', '));
    } catch (e) { sprite.banner(String(e)); }
    busy = false;
  }

  async function look() {
    try { machine = await call('work_machine'); draw(); } catch (e) { sprite.banner(String(e)); }
  }

  sprite.section('work', {
    local: true,
    // From another page: this repository, with its folders on the right.
    open(path) { picked = { kind: 'repo', path }; sprite.go('work'); },
    show() {
      build();
      if (!repos) parts.repos.replaceChildren(el('p', 'empty', 'Looking through the repositories…'));
      draw();
      load();
      look();
      for (const t of timers) clearInterval(t);
      timers = [setInterval(look, 3000), setInterval(load, 60000)];
      addEventListener('focus', load);
    },
    hide() {
      for (const t of timers) clearInterval(t);
      timers = [];
      removeEventListener('focus', load);
    },
  });
})();
