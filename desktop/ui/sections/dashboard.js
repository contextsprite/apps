// Today (the section is still named dashboard): what the person has to decide,
// their day, what is due, and, folded away, what was done and told today.
(() => {
  const { call, ago, since, words } = sprite;
  const { card, fill, button, chevron, count, h2, fold, group, openNote, openOver } = sprite.cards;
  const root = $('s-dashboard');
  root.dataset.pane = 'main';
  const col = el('div', 'col');
  root.append(col);
  let timer = 0;
  let openPage = null; // { id, title } when a page view is open
  let pageGen = 0;

  let d = null, mind = null, done = [];
  let failed = '';
  const opened = new Map();   // what the person opened or closed
  // What was answered here since the page came into view. Its card says what
  // came of it, and moves to what is done when nothing more is asked of them.
  const held = new Map();
  const SEEN_MS = 1800;      // how long it says so before it moves
  const busy = new Set();    // what was being worked on
  const fresh = new Set();   // what Sprite answered since, not looked at yet
  let order = [];             // the cards' places, for as long

  // The parts of a card, here and under an answer.
  sprite.cardParts = parts => parts.flatMap(p => {
    const nodes = p.title ? [el('b', '', p.title)] : [];
    if (!p.lines.length) nodes.push(el('p', 'empty', p.empty));
    for (const l of p.lines) {
      const line = el('div', 'line');
      line.append(el('span', 'lead', l.lead), el('span', '', [l.title, l.detail].filter(Boolean).join(' · ')), el('span', 'figure', l.figure));
      nodes.push(line);
    }
    return nodes;
  });


  // ---- what there is to decide ----

  const isApproval = id => id.startsWith('approval:');

  // Everything that waits for the person: questions, suggestions and matters
  // of Sprite's own, what it waits to be handed, and what wants to go out.
  function asks() {
    const out = [];
    if (mind) {
      for (const t of mind.things) if (t.asks) out.push(t);
      for (const t of mind.missing) out.push({ ...t, missing: true });
    }
    for (const a of d ? d.approvals : []) {
      if (a.open) out.push({ id: 'approval:' + a.id, line: a.question || a.title, think: '', sub: a.title, next: a.note, at: a.at, facts: a.facts, whole: a.text, pairs: a.choices, choices: [], picks: [], how: [], talk: {} });
    }
    return out;
  }

  function came(h) {
    const talk = h.now.talk || {};
    const was = done.find(x => x.id === h.now.id);
    const out = { said: 'You: ' + h.label, text: '' };
    if (isApproval(h.now.id)) {
      const a = d && d.approvals.find(x => 'approval:' + x.id === h.now.id);
      out.text = a && !a.open ? a.answer : '';
      return out;
    }
    const last = talk.thread ? talk : (was && was.talk) || {};
    if (last.thread) {
      out.text = last.text;
      if (last.state === 'failed') { out.failed = true; out.retry = [h.word, h.ids]; }
      return out;
    }
    if (h.thread) { out.text = 'This goes on in a conversation.'; out.open = () => openOver(h.thread, h.now.line); return out; }
    if (was && was.said) out.text = was.said;
    if (was && was.undo) out.undo = async () => { await call('done_undo', { id: h.now.id }); held.delete(h.now.id); await load(); };
    return out;
  }

  const working = t => {
    const was = done.find(x => x.id === t.id);
    return (t.talk && t.talk.state === 'working') || (was && was.talk.state === 'working');
  };

  // Nothing more is asked of them: it may move, unless they are writing in it.
  function settled(h, waits) {
    const id = h.now.id, now = came(h);
    if (waits.has(id) || working(h.now) || now.failed || now.open) { h.until = 0; return false; }
    if (!h.until) { h.until = Date.now() + SEEN_MS; setTimeout(draw, SEEN_MS + 20); }
    const node = [...col.querySelectorAll('.needs > *')].find(n => n._key === 't:' + id);
    return Date.now() >= h.until && !(node && (node._sending || node.querySelector('textarea')));
  }

  // What was done today: as the box lists it, what was let go out, and what
  // was answered here that the box has no list for.
  function past(waits, decide) {
    const here = new Set(decide.map(t => t.id)), out = done.filter(w => !here.has(w.id) && !waits.has(w.id));
    const today = new Date().setHours(0, 0, 0, 0) / 1000, none = { state: '', text: '', thread: '' };
    for (const a of d.approvals) {
      const id = 'approval:' + a.id;
      if (!a.open && !here.has(id) && (held.has(id) || a.at >= today)) out.push({ id, line: a.question || a.title, word: '', said: a.answer, at: a.at, talk: none });
    }
    for (const [id, h] of held) {
      if (here.has(id) || waits.has(id) || out.some(w => w.id === id)) continue;
      out.push({ id, line: h.now.line, word: h.label, said: '', at: h.at, talk: h.now.talk || none });
    }
    // In their own words, where it was answered here.
    const said = w => { const h = held.get(w.id); return h ? { ...w, word: h.label, at: h.at } : w; };
    return out.map(said).sort((a, b) => b.at - a.at);
  }

  async function answer(t, word, ids) {
    const named = ids.length ? t.picks.filter(p => ids.includes(p.id)).map(p => p.name).join(', ') : '';
    const pair = (t.pairs || []).find(([w]) => w === word);
    let thread = '';
    if (isApproval(t.id)) await call('answer_wait', { kind: 'approval', id: t.id.slice(9), word });
    else thread = await call('mind_answer', { id: t.id, word, picked: ids });
    held.set(t.id, { now: t, word, ids, label: named || (pair ? pair[1] : sprite.cards.cap(word)), thread, at: Date.now() / 1000 });
  }

  async function leave(t, later) {
    await call('mind_leave', { id: t.id, later });
    held.delete(t.id);
    await load();
    sprite.toast(later ? 'Back tomorrow morning' : 'Put away', later ? null : async () => { await call('done_undo', { id: t.id }); await load(); });
  }

  function askCard(t, first, waits) {
    const h = held.get(t.id);
    const open = opened.has(t.id) ? opened.get(t.id) : !!h || first;
    // Work that takes longer is one line, until there is something to say.
    if (working(t)) {
      return ['w:' + t.id, t.line, () => {
        const row = el('div', 'still');
        row.append(el('span', 't', t.line), el('span', 'busy', 'Working on it'));
        return row;
      }];
    }
    const result = h ? came(h) : t.talk && t.talk.state === 'answered' ? { said: '', text: t.talk.text } : null;
    const thread = (t.talk && t.talk.thread) || '';
    const asking = waits.has(t.id);
    const menu = [];
    if (t.note) menu.push(['Open note', () => openNote(t.note)]);
    if (thread) menu.push(['Open the conversation', () => openOver(thread, t.line)]);
    if (!isApproval(t.id) && asking) menu.push(['Remind me tomorrow', () => leave(t, true)], ['Put away', () => leave(t, false)]);
    const under = t.sub || (t.think || t.next || '').split('\n')[0];
    return ['t:' + t.id, JSON.stringify([t, h && [h.word, h.ids], result, first, asking]), () => card({
      title: t.line, line: result && !asking ? result.text.split('\n')[0] || result.said : under, when: since(t.at) === 'now' ? 'Just now' : since(t.at),
      text: t.think || t.sub, facts: t.facts, whole: t.whole, next: t.picture ? 'A picture goes with this. It shows in the phone app.' : t.next === 'Waiting for you' ? '' : t.next,
      how: t.how, came: result, menu, open,
      picks: asking ? t.picks : [], choices: asking ? t.pairs || t.choices.map(w => [w]) : [],
      own: t.own, other: asking ? '' : 'Say something else\u2026', quiet: !asking,
      toggled: is => opened.set(t.id, is),
      answer: (word, ids) => answer(t, word, ids), sent: load,
    })];
  }

  function toDecide(waits) {
    const now = asks();
    // A matter answered here is still on its mind: show it as it is now.
    for (const [id, h] of held) {
      const live = mind && mind.things.find(t => t.id === id);
      if (live) h.now = live;
      if (!now.some(t => t.id === id) && !settled(h, waits)) now.push(h.now);
    }
    // And one answered on another device that is being worked on.
    for (const t of mind ? mind.things : []) if (working(t) && !now.some(x => x.id === t.id)) now.push(t);
    // Nothing moves under their hand: what was here keeps its place.
    for (const t of now) if (!order.includes(t.id)) order.push(t.id);
    return now.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }

  // ---- the rest of the day ----

  const LINES = 4;            // of one part, before "Show n more"
  const unfolded = new Set(); // the parts shown whole

  // A report in plain words: what stands above a list is its name.
  function textParts(text) {
    const parts = [];
    let p = null;
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line) { p = null; continue; }
      if (!p) parts.push(p = { title: '', empty: '', lines: [] });
      if (line.startsWith('- ')) {
        if (p.empty && !p.title) { p.title = p.empty; p.empty = ''; }
        p.lines.push({ lead: '', title: line.slice(2), detail: '', figure: '' });
      } else if (p.empty && !p.title) { p.title = p.empty; p.empty = line; } else p.empty = p.empty ? p.empty + '\n' + line : line;
    }
    return parts;
  }

  // The box writes "?" for what it could not find out: nobody is helped by that.
  const known = text => (/(^|[\s(])\?(?=[\s,°%)])/.test(text) ? '' : text);

  function report(c, room) {
    // With parts, its text is the same once more, for older apps.
    const parts = c.parts.length ? c.parts : textParts(c.text || '');
    const out = [];
    parts.forEach((p, n) => {
      const part = el('section', 'part');
      if (p.title) part.append(el('h3', '', p.title));
      if (!p.lines.length) { part.append(el('p', p.title ? 'none' : '', p.empty)); out.push(part); return; }
      const key = c.workflow_id + ':' + n, all = unfolded.has(key) || p.lines.length <= LINES + 1;
      const led = p.lines.some(l => l.lead);
      const list = el('div', 'agenda' + (led ? '' : ' bare'));
      for (const l of all ? p.lines : p.lines.slice(0, LINES)) {
        const what = el('span', 'what', l.title);
        what.title = [l.title, l.detail].filter(Boolean).join(', ');
        if (l.detail) what.append(el('small', '', l.detail));
        if (led) list.append(el('span', 'at', l.lead));
        list.append(what, el('span', 'figure', l.figure));
      }
      part.append(list);
      if (!all) part.append(button('Show ' + (p.lines.length - LINES) + ' more', 'rest', () => { unfolded.add(key); report(c, room); }));
      out.push(part);
    });
    room.replaceChildren(...out);
  }

  // One row for each report, as its workflow made it; what it says is inside.
  function dayCard(c, first) {
    const parts = c.parts.filter(p => p.lines.length);
    const line = known(c.headline) || parts.slice(0, 2).map(p => p.title + ': ' + p.lines.length).join(', ') || (c.parts[0] && c.parts[0].empty) || (c.text || '').split('\n')[0];
    const turn = async on => { await call('enable_workflow', { id: c.workflow_id, enabled: on }); await load(); };
    const key = 'day:' + c.workflow_id + ':' + c.name;
    return card({
      title: c.name, line, when: c.at ? (since(c.at) === 'now' ? 'Just now' : since(c.at)) : '',
      menu: c.workflow_id ? [
        ['Open the workflow', () => sprite.sections.workflows.reveal(c.workflow_id)],
        ['Turn off', async () => { await turn(false); sprite.toast(c.name + ' is off', () => turn(true)); }],
      ] : [],
      inside: room => report(c, room), open: opened.has(key) ? opened.get(key) : first, toggled: is => opened.set(key, is),
    });
  }

  function task(t, start) {
    const row = el('label', 'task');
    const tick = el('input');
    tick.type = 'checkbox';
    tick.onchange = async () => {
      tick.disabled = true;
      try { await call('todo_done', { id: t.id }); }
      catch (e) { tick.checked = false; tick.disabled = false; return sprite.banner(String(e)); }
      load();
      if (sprite.loadTasks) sprite.loadTasks();
    };
    row.append(tick, el('span', 'w', t.title));
    if (t.due_at < start) row.append(el('span', 'late', 'Overdue'));
    return row;
  }

  function wasRow(w) {
    const row = el('div', 'was');
    const text = el('div', 'w');
    text.append(el('div', '', w.line), el('div', 's', w.word ? 'You: ' + w.word : ''));
    const came = w.talk.state === 'answered' ? w.talk.text : w.talk.state === 'working' ? 'Working on it' : w.said;
    if (came) text.append(words(came));
    row.append(text);
    if (w.talk.thread) row.append(button('Open the conversation', 'link', () => openOver(w.talk.thread, w.line)));
    if (w.undo) row.append(button('Undo', 'link', async () => {
      try { await call('done_undo', { id: w.id }); held.delete(w.id); await load(); } catch (e) { sprite.banner(String(e)); }
    }));
    row.append(el('span', 'when', ago(w.at)));
    return row;
  }

  function specs() {
    const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    const open = asks().filter(t => !working(t)).length;
    const lead = !d ? failed || (sprite.ready ? 'Reading\u2026' : '')
      : date + '. ' + (open ? count(open, 'thing', 'things') + ' to decide.' : 'Nothing to decide.');
    const out = [
      ['head', '', () => { const box = el('header', 'ph'); box.append(el('h1', '', 'Today')); return box; }],
      ['lead', lead, () => el('p', 'lead', lead)],
    ];
    if (!d) return out;
    const waits = new Set(asks().map(t => t.id)), decide = toDecide(waits);
    if (decide.length) out.push(...h2('To decide'), ['decide', '', () => el('div', 'needs'), decide.map((t, i) => askCard(t, i === 0 && !held.size, waits))]);

    // What asks is a card above already.
    const shown = d.cards.filter(c => !(c.run && c.choices.length));
    // The first with a day laid out in it is open.
    const main = shown.find(c => c.parts.some(p => p.lines.length));
    if (shown.length) {
      if (main) shown.sort((a, b) => (b === main) - (a === main));
      out.push(...group('Your day', 'going', shown.map((c, i) => ['d:' + (c.workflow_id || i) + ':' + c.name, JSON.stringify(c), () => dayCard(c, c === main)])));
    }

    const end = new Date(); end.setHours(24, 0, 0, 0);
    const until = end.getTime() / 1000;
    const due = d.todo.filter(t => t.due_at && t.due_at < until);
    out.push(...h2('To do'));
    if (!due.length) out.push(['nodue', '', () => el('p', 'none', 'Nothing is due today.')]);
    out.push(...due.map(t => ['k:' + t.id, JSON.stringify(t), () => task(t, until - 86400)]));
    out.push(['all', '', () => button('All tasks', 'rest', () => sprite.go('tasks'))]);

    if (d.views.length) {
      out.push(...h2('Pages'), ...d.views.map(v => ['v:' + v.id, JSON.stringify(v), () => {
        const row = button('', 'left', () => openView(v));
        row.dataset.view = v.id;
        const text = el('span', 'w');
        text.append(el('span', 't', v.title), el('span', 's', v.about || 'Updated ' + ago(v.updated_at)));
        row.append(text, chevron());
        return row;
      }]));
    }
    const was = past(waits, decide);
    if (opened.get('done')) fresh.clear();
    const news = was.filter(w => fresh.has(w.id)).length;
    if (was.length) out.push(['done', JSON.stringify([was, news]), () => {
      const box = fold('done', 'Done today (' + was.length + ')', was.map(wasRow), !!opened.get('done'), is => {
        opened.set('done', is);
        if (is && fresh.size) { fresh.clear(); draw(); }
      });
      if (news) box.firstChild.append(el('span', 'new', news + (news === 1 ? ' new answer' : ' new answers')));
      return box;
    }]);
    if (d.notices.length) {
      out.push(['told', JSON.stringify(d.notices), () => fold('told', 'What Sprite told you lately', d.notices.map(n => wasRow({ line: n.title || n.text, word: '', said: n.title ? n.text : '', at: n.at, talk: {} })), !!opened.get('told'), is => opened.set('told', is))]);
    }
    return out;
  }

  function draw() {
    if (sprite.ready && d) {
      const n = asks().filter(t => !working(t)).length;
      sprite.count('today-count', n ? String(n) : '', n + ' to decide');
    }
    if (openPage || sprite.current !== 'dashboard') return;
    const all = specs();
    fill(col, all.map(([key, sig, make, inner]) => [key, inner ? '' : sig, make]));
    for (const [key, , , inner] of all) if (inner) fill([...col.children].find(n => n._key === key), inner);
  }

  let gen = 0;
  async function load() {
    if (!sprite.ready) return draw();
    const mine = ++gen;
    const read = [call('dashboard'), call('mind'), call('done')];
    const [page, thinks, was] = await Promise.allSettled(read);
    if (mine !== gen) return;
    if (page.status === 'fulfilled') { d = page.value; failed = ''; } else { failed = String(page.reason); if (d) sprite.banner(failed); }
    if (thinks.status === 'fulfilled') mind = thinks.value;
    if (was.status === 'fulfilled') done = was.value;
    for (const t of [...(mind ? mind.things : []), ...done]) {
      const state = t.talk && t.talk.state;
      if (state === 'working') busy.add(t.id);
      else if (busy.delete(t.id) && state === 'answered') fresh.add(t.id);
    }
    draw();
  }

  function focusRow(id) {
    const row = [...root.querySelectorAll('[data-view]')].find(r => r.dataset.view === id);
    if (row) row.focus();
  }

  async function openView(v) {
    pageGen++;
    openPage = { id: v.id, title: v.title };
    clearInterval(timer);
    root.classList.remove('calm');
    root.classList.add('page');
    sprite.banner('');

    const wrap = el('div', 'view-page');
    wrap.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0;gap:16px;';

    const bar = el('div', 'row start');
    bar.style.cssText = 'margin:0;gap:12px;';
    const back = el('button', 'quiet', '← Today');
    back.type = 'button';
    back.onclick = closeView;
    const heading = el('strong', '', v.title);
    heading.style.cssText = 'font-size:14px;font-weight:600;margin-right:auto;';
    const refresh = el('button', 'quiet', 'Draw again');
    refresh.type = 'button';
    refresh.onclick = () => fetchPage(v, frame, status);
    bar.append(back, heading, refresh);

    const status = el('p', 'empty', 'Loading…');
    const frame = el('iframe', 'view-frame');
    frame.setAttribute('sandbox', '');
    frame.title = v.title;
    frame.hidden = true;
    frame.style.cssText = 'flex:1;width:100%;min-height:360px;border:0;background:transparent;';

    wrap.append(bar, status, frame);
    root.replaceChildren(wrap);
    back.focus();
    await fetchPage(v, frame, status);
  }

  async function fetchPage(v, frame, status) {
    const gen = ++pageGen;
    status.hidden = false;
    status.className = 'empty';
    status.textContent = 'Loading…';
    frame.hidden = true;
    try {
      const drawn = await call('view_page', { id: v.id });
      if (gen !== pageGen || !openPage || openPage.id !== v.id) return;
      // Its own address, so that it has its own policy and not the window's.
      frame.src = window.__TAURI__.core.convertFileSrc(drawn.page, 'sprite-page');
      status.hidden = !drawn.scripted;
      status.textContent = drawn.scripted ? 'Parts of this page are drawn by a script, which Sprite does not run on the desktop.' : '';
      frame.hidden = false;
    } catch (e) {
      if (gen !== pageGen || !openPage || openPage.id !== v.id) return;
      status.className = 'error';
      status.textContent = String(e);
    }
  }

  function closeView() {
    if (!openPage) return;
    const { id } = openPage;
    openPage = null;
    pageGen++;
    root.classList.remove('page');
    root.classList.add('calm');
    root.replaceChildren(col);
    focusRow(id);
    load();
    clearInterval(timer);
    timer = setInterval(() => { if (!openPage) load(); }, 30000);
  }

  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && openPage) {
      event.preventDefault();
      closeView();
    }
  });

  sprite.section('dashboard', {
    local: true,
    show() {
      if (openPage) return;
      draw();
      load();
      clearInterval(timer);
      timer = setInterval(() => { if (!openPage) load(); }, 30000);
    },
    hide() { clearInterval(timer); held.clear(); order = []; },
    news: load,
  });
})();
