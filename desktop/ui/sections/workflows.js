// Box, Workflows: what runs by itself, on the box and on this machine, as one
// page. What waits for a yes or is broken comes first.
(() => {
  const { call, ago, since } = sprite;
  const { card, paint, group, boxHead, lead, count, cap, button, fold } = sprite.cards;
  const m = sprite.machine;
  const root = $('s-workflows');
  const col = el('div', 'col');
  root.append(col);
  let box = null, failed = '', timer = 0;
  let wanted = '';            // the one to bring into view
  let off = false;            // those that are off are shown
  const opened = new Map();
  const told = new Set();     // those whose steps are shown in words too

  const short = at => { const s = since(at); return s === 'now' ? 'Just now' : s; };
  const open = (id, first) => ({ open: opened.has(id) ? opened.get(id) : !!first, toggled: is => opened.set(id, is) });
  // How it goes is the picture; the same in words is folded under it. Without
  // a picture the words are all there is.
  function goes(id, picture, ...inWords) {
    if (!picture) return inWords;
    return [picture, fold(id, 'Steps in words', inWords, told.has(id), open => { if (open) told.add(id); else told.delete(id); })];
  }
  // Its words are the person's, so it starts with theirs to finish.
  const change = w => ['Ask for a change', () => {
    sprite.sections.chat.fresh();
    $('text').value = 'Change the workflow \u201C' + w.name + '\u201D: ';
    $('text').dispatchEvent(new Event('input'));
  }];

  function runs(all) {
    const list = el('div', 'lately');
    for (const [at, what, under, out] of all) {
      const cell = el('div', '', what);
      if (under) cell.append(el('small', '', under));
      for (const text of out || []) cell.append(el('pre', '', text));
      list.append(el('span', 'at', short(at)), cell);
    }
    return list;
  }
  const words = (lines, cls) => {
    const list = el('div', 'steps');
    lines.forEach((l, n) => {
      const line = el('div', cls(l, n), l.text);
      if (l.depth) line.style.paddingLeft = l.depth * 16 + 'px';
      list.append(line);
    });
    return list;
  };

  // ---- on the box ----

  const turnBox = async (w, on) => { await call('enable_workflow', { id: w.id, enabled: on }); await load(); };

  async function inBox(w, room) {
    let full;
    try { full = await call('workflow', { id: w.id }); } catch (e) { return room.replaceChildren(el('p', 'wrong', String(e))); }
    const out = goes('b:' + w.id, sprite.flow.figure(full.graph, full.name), words(full.lines, l => 'k-' + l.kind));
    if (full.needs_model.length) out.push(el('p', 'next', 'Needs a model: ' + full.needs_model.join(', ')));
    if (!w.waiting) {
      out.push(el('h3', '', 'Lately'), full.recent.length ? runs(full.recent.slice(0, 5).map(r => {
        const last = r.steps.length ? r.steps[r.steps.length - 1].text : '';
        return [r.started_at, r.outcome ? cap(r.outcome) : r.state || 'Under way', r.question || last];
      })) : el('p', 'none', 'Nothing has started it yet.'));
    }
    room.replaceChildren(...out);
  }

  function boxCard(w, first) {
    const id = 'b:' + w.id;
    const answer = word => async () => { await call('answer_wait', { kind: 'workflow', id: w.id, word }); await load(); };
    const menu = w.waiting ? [] : [change(w)];
    if (w.enabled) menu.push(['Turn off', async () => { await turnBox(w, false); sprite.toast(w.name + ' is off', () => turnBox(w, true)); }]);
    const acts = w.waiting ? [['Turn it on', answer('yes'), 'main'], ['Decline', answer('no')]]
      : !w.enabled ? [['Turn on', () => turnBox(w, true), 'main']]
        : w.on_demand ? [['Run now', async () => { await call('run_workflow', { id: w.id }); await load(); }]] : [];
    return [id, JSON.stringify([w, first]), () => card({
      title: w.name,
      line: w.waiting ? 'Waiting for your yes' : w.active ? 'Under way' : w.runs ? 'Ran ' + (w.runs === 1 ? 'once' : w.runs.toLocaleString() + ' times') : 'Not run yet',
      when: w.written_by ? 'By ' + w.written_by : '', menu, acts, actsFirst: true, inside: room => inBox(w, room), ...open(id, first),
    })];
  }

  // ---- on this machine ----

  const turnHere = async (w, on) => { await call('machine_enable', { id: w.id, enabled: on }); await load(); };

  function inMachine(w, room) {
    const out = [], last = w.runs[0];
    if (w.broken) out.push(el('p', '', w.broken));
    else {
      if (w.problem) out.push(el('p', 'wrong', w.problem));
      if (m.data.allow_problem) out.push(el('p', 'wrong', m.data.allow_problem));
      const here = last && last.state !== 'done' ? last.next : -1;
      out.push(...goes('m:' + w.id, sprite.flow.figure(sprite.flow.steps(w.trigger, w.lines, here), w.name),
        words([{ kind: 'start', text: w.trigger }, ...w.lines.map((l, n) => ({ ...l, text: (n + 1) + '. ' + l.text }))], (l, n) => 'k-' + l.kind + (n - 1 === here ? ' here' : '')),
        sprite.cards.pairs([['File', m.data.folder + '/' + w.id + '.toml'], ['What it may touch', m.data.allow_file]], 'facts2')));
    }
    // What it waits for is said above already.
    const past = w.runs.filter(r => r.state !== 'waiting');
    if (past.length || !(w.broken || w.runs.length)) {
      out.push(el('h3', '', 'Lately'), past.length ? runs(past.slice(0, 5).map(r => {
        const under = ['Started by ' + m.by(r) + (r.file ? ', ' + r.file : ''), r.outcome !== 'refused' && r.reason].filter(Boolean).join('. ');
        return [r.started_at, m.outcome(r), under, r.steps.filter(s => !s.ok || s.output).map(s => (s.ok ? '\u2713 ' : '\u2717 ') + s.text + (s.output ? '\n' + s.output : ''))];
      })) : el('p', 'none', 'Nothing has started it yet.'));
    }
    room.replaceChildren(...out);
  }

  function machineCard(w, first) {
    const id = 'm:' + w.id, last = w.runs[0], wait = w.runs.find(r => r.state === 'waiting');
    const answer = allow => async () => { await call('machine_answer', { run: wait.id, allow }); await load(); };
    const menu = [];
    if (w.enabled && !w.broken) menu.push(['Turn off', async () => { await turnHere(w, false); sprite.toast(w.name + ' is off', () => turnHere(w, true)); }]);
    const acts = wait ? [['Allow', answer(true), 'main'], ['Refuse', answer(false)]] : w.broken ? []
      : [...(w.enabled ? [] : [['Turn on', () => turnHere(w, true), 'main']]), ['Run now', async () => { await call('machine_run', { id: w.id }); await load(); }]];
    return [id, JSON.stringify([w, first]), () => card({
      title: w.name,
      line: wait ? wait.question : w.broken ? 'It can\u2019t run' : w.problem || (last ? m.outcome(last) : 'Not run yet'),
      when: w.broken || w.problem ? 'Not working' : last ? short(last.started_at) : '', tone: w.broken || w.problem ? 'bad' : '',
      text: wait ? wait.question : '', menu, acts, actsFirst: true, inside: room => inMachine(w, room), ...open(id, first),
    })];
  }

  // ---- the page ----

  function draw() {
    const out = [['head', '', () => boxHead('workflows')]];
    if (!box) return paint(col, [...out, lead(failed || 'Reading\u2026')]);
    const here = (m.data && m.data.workflows) || [];
    const look = w => w.broken || w.problem || w.runs.some(r => r.state === 'waiting');
    const asks = [...here.filter(look).map(w => [machineCard, w]), ...box.filter(w => w.waiting).map(w => [boxCard, w])];
    const on = box.filter(w => w.enabled && !w.waiting), onHere = here.filter(w => w.enabled && !look(w));
    const idle = [...box.filter(w => !w.enabled && !w.waiting).map(w => boxCard(w)), ...here.filter(w => !w.enabled && !look(w)).map(w => machineCard(w))];
    out.push(lead((on.length + onHere.length ? count(on.length + onHere.length, 'is on.', 'are on.') : 'None is on.')
      + (asks.length ? ' ' + count(asks.length, 'needs you.', 'need you.') : '')));
    out.push(...group('Needs you', 'needs', asks.map(([make, w], i) => make(w, i === 0))));
    out.push(...group('On your box', 'going', on.map(w => boxCard(w))));
    out.push(...group('On this machine', 'going', onHere.map(w => machineCard(w))));
    if (m.error) out.push(['here', m.error, () => el('p', 'wrong', 'The workflows on this machine can\u2019t be read: ' + m.error)]);
    if (idle.length) {
      const text = off ? 'Hide those that are off' : 'Show ' + idle.length + ' that ' + (idle.length === 1 ? 'is' : 'are') + ' off';
      if (off) out.push(...group('Off', 'going', idle));
      out.push(['off', text, () => button(text, 'rest', () => { off = !off; draw(); })]);
    }
    paint(col, out);
    const node = wanted && [...col.querySelectorAll('.thing')].find(n => n._key === wanted);
    if (node) { wanted = ''; node.open = true; node.scrollIntoView({ block: 'start' }); node.querySelector('summary').focus({ preventScroll: true }); }
  }

  async function load() {
    const [all] = await Promise.allSettled([call('workflows'), m.load()]);
    if (all.status === 'fulfilled') { box = all.value; failed = ''; } else { failed = String(all.reason); if (box) sprite.banner(failed); }
    draw();
  }

  sprite.section('workflows', {
    // Open at one of them, such as the one a report on Today is from.
    reveal(id) {
      const w = box && box.find(x => x.id === id);
      if (w && !w.enabled) off = true;
      opened.set('b:' + id, true);
      wanted = 'b:' + id;
      sprite.go('workflows');
    },
    show() {
      draw();
      load();
      clearInterval(timer);
      // A waiting yes and how a run goes show by themselves. The box is not asked again.
      timer = setInterval(async () => { if (await m.load()) draw(); }, 2000);
    },
    hide() { clearInterval(timer); told.clear(); },
    news: load,
  });
})();
