// Mind: what Sprite has on its mind, the things that wait for the person
// first, with what was left behind on this machine under them. A thing
// picked on the left is told in full on the right: what Sprite thinks, how
// it got there, what comes next, and the words to answer it with.
(() => {
  const { call, badge, since, act, heading, block, opens, words } = sprite;
  const root = $('s-mind');
  const DAY = 86400;

  let mind = null;       // the box's page, or null before the first answer
  let failed = '';       // why the box's page could not be read
  let work = null;       // the repositories on this machine
  let picked = '';       // the id of the thing told on the right
  let ticked = new Set();   // what is ticked of the picked thing's picks
  let timer = 0;
  let drawn = '';

  const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const cap = word => word.charAt(0).toUpperCase() + word.slice(1);

  // The word a thing is marked with. The colour only backs it up.
  function mark(t, missing) {
    if (missing) return ['Missing', 'warn'];
    if (t.asks) return ['Asks you', 'warn'];
    if (t.weight >= 5) return ['Needs you', 'bad'];
    if (t.weight >= 3) return ['Going on', 'busy'];
    return ['Settled', ''];
  }
  const needs = t => t.asks || t.weight >= 5;

  const main = el('div', 'w-main');
  const inner = el('div', 'w-inner');
  main.append(inner);
  const side = el('aside', 'w-side');
  side.setAttribute('aria-label', 'Details');
  root.append(main, side);

  const all = () => mind ? mind.things.concat(mind.missing) : [];
  const left = () => {
    const now = Date.now() / 1000;
    return work ? work.repos.filter(r => r.left && now - r.touched <= 30 * DAY) : [];
  };

  // ---- the left: one sentence, then the groups ----

  function sentence() {
    if (!mind) return failed ? 'Sprite\u2019s page could not be read.' : '';
    const asking = mind.things.filter(needs);
    const behind = left().length;
    const tail = behind ? ' ' + cap(count(behind, 'repository has', 'repositories have')) + ' something left behind on this machine.' : '';
    if (!asking.length) return 'Nothing needs you right now.' + tail;
    return (asking.length === 1 ? 'One thing needs you.' : cap(count(asking.length, 'thing needs', 'things need')) + ' you.') + tail;
  }

  function thingRow(t, missing) {
    const row = el('li', 'w-row');
    const [label, tone] = mark(t, missing);
    const first = el('span', 'w-first');
    first.append(badge(label, tone));
    const text = el('div', 'w-text');
    const name = el('div', 'w-name');
    name.append(el('strong', '', t.line));
    text.append(name);
    const under = (t.think || t.next || '').split('\n')[0];
    if (under) text.append(el('small', 'm-clip', under));
    row.append(first, text, el('span', 'w-when', since(t.at)));
    return opens(row, picked === t.id, () => { picked = picked === t.id ? '' : t.id; ticked = new Set(); draw(true); });
  }

  function repoRow(repo) {
    const row = el('li', 'w-row');
    const [first, ...rest] = repo.badges;
    const lead = el('span', 'w-first');
    lead.append(badge(first.label, first.tone));
    const text = el('div', 'w-text');
    const name = el('div', 'w-name');
    name.append(el('strong', '', repo.name), ...rest.map(b => badge(b.label, b.tone)));
    text.append(name, el('small', '', repo.line));
    row.append(lead, text, el('span', 'w-when', since(repo.touched)));
    return opens(row, false, () => sprite.sections.work.open(repo.path));
  }

  function group(title, sub, rows) {
    const box = el('section', 'w-group');
    const list = el('ul', 'w-rows');
    list.append(...rows);
    box.append(heading(title, sub), list);
    return box;
  }

  function drawMain() {
    const out = [el('p', 'm-say', sentence())];
    if (failed) out.push(el('p', 'w-note', failed));
    if (mind) {
      const asking = mind.things.filter(needs);
      const rest = mind.things.filter(t => !needs(t));
      if (asking.length) out.push(group('Needs you', '', asking.map(t => thingRow(t, false))));
      if (rest.length) out.push(group('Going on', 'nothing to do unless you want to', rest.map(t => thingRow(t, false))));
      if (mind.missing.length) out.push(group('Waiting to be handed', 'send it in Chat', mind.missing.map(t => thingRow(t, true))));
    }
    const behind = left();
    if (behind.length) {
      const box = group('Work on this machine', 'not committed or not pushed for more than a day', behind.slice(0, 6).map(repoRow));
      const more = act(behind.length > 6 ? 'All ' + behind.length + ' in Work' : 'Open Work', 'quiet w-more', () => sprite.go('work'));
      box.append(more);
      out.push(box);
    }
    inner.replaceChildren(...out);
  }

  // ---- the right: one thing in full, or what Sprite goes by ----

  async function answer(t, word, ids) {
    const thread = await call('mind_answer', { id: t.id, word, picked: ids || [] });
    picked = '';
    if (thread) { sprite.sections.chat.open(thread); return sprite.go('chat'); }
    await load();
  }

  async function leave(id, later) {
    mind = await call('mind_leave', { id, later });
    if (picked === id) picked = '';
    draw(true);
  }

  function answers(t) {
    const box = el('div', 'm-answers');
    for (const pick of t.picks) {
      const line = el('label', 'check');
      const tick = el('input');
      tick.type = 'checkbox';
      tick.checked = ticked.has(pick.id);
      tick.onchange = () => { if (tick.checked) ticked.add(pick.id); else ticked.delete(pick.id); draw(true); };
      line.append(tick, el('span', '', pick.name));
      box.append(line);
    }
    const buttons = el('div', 'w-actions');
    if (ticked.size) {
      // In the order they stand in.
      const ids = t.picks.map(p => p.id).filter(id => ticked.has(id));
      buttons.append(act(ids.length === 1 ? 'Only this one' : 'These ' + ids.length, 'main', () => answer(t, 'picked', ids)));
    } else {
      t.choices.forEach((word, i) => buttons.append(act(cap(word), i === 0 && !t.picks.length ? 'main' : '', () => answer(t, word))));
    }
    if (buttons.childElementCount) box.append(buttons);
    return box;
  }

  // A matter of its own takes anything said about it.
  function reply(t) {
    const form = el('form', 'm-reply');
    const text = el('textarea');
    text.rows = 2;
    text.placeholder = t.asks ? 'Your answer' : 'Set me straight';
    text.setAttribute('aria-label', text.placeholder);
    const send = el('button', t.asks && !t.choices.length && !t.picks.length ? 'main' : '', 'Send');
    send.type = 'submit';
    form.append(text, send);
    form.onsubmit = async event => {
      event.preventDefault();
      const said = text.value.trim();
      if (!said) return text.focus();
      send.disabled = true;
      try { await answer(t, said); } catch (e) { sprite.banner(String(e)); send.disabled = false; }
    };
    text.onkeydown = event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) form.requestSubmit(); };
    return form;
  }

  function sideThing(t, missing) {
    const [label, tone] = mark(t, missing);
    const top = el('div', 'm-top');
    top.append(badge(label, tone), el('span', 'w-note', since(t.at) === 'now' ? 'Just now' : since(t.at) ? since(t.at) + ' ago' : ''));
    const out = [el('h2', '', t.line), top];
    if (t.think) out.push(block(missing ? 'Why I wait for it' : 'What I think', words(t.think)));
    if (t.how.length) {
      const steps = el('ol', 'm-steps');
      for (const s of t.how) {
        const li = el('li');
        li.append(el('b', '', s.step), words(s.text));
        steps.append(li);
      }
      out.push(block('How I got there', steps));
    }
    if (t.next) out.push(block('Next', words(t.next)));
    if (t.picture) out.push(el('p', 'w-note', 'A picture goes with this. It shows in the phone app.'));
    if (t.choices.length || t.picks.length) out.push(block(t.picks.length ? 'Which ones?' : 'Your answer', answers(t)));
    if (t.own) out.push(reply(t));
    if (missing) out.push(block('', act('Send it in Chat', 'main', () => sprite.go('chat'))));
    const foot = el('div', 'w-actions m-foot');
    if (t.note) foot.append(act('Open its note', '', () => { localStorage.setItem('note', t.note); sprite.go('notes'); }));
    foot.append(act('Tomorrow', '', () => leave(t.id, true)), act('Put away', '', () => leave(t.id, false)));
    out.push(foot);
    return out;
  }

  function sideRest() {
    const out = [el('h2', '', 'What I go by')];
    if (!mind) return out.concat(el('p', 'w-note', failed || 'Reading\u2026'));
    if (mind.guesses.length) {
      out.push(block('I worked this out. Is it right?', ...mind.guesses.map(g => {
        const box = el('div', 'w-tree');
        const buttons = el('div', 'w-actions');
        const say = word => async () => { await call('mind_answer', { id: g.id, word, picked: [] }); await load(); };
        buttons.append(act('That\u2019s right', 'main', say('yes')), act('No', '', say('no')));
        box.append(words(g.text), g.why ? el('small', '', g.why) : '', buttons);
        return box;
      })));
    }
    const told = mind.told.map(rule => {
      const line = el('div', 'm-rule');
      line.append(words(rule.text), act('Forget', 'quiet', () => leave(rule.id, false)));
      return line;
    });
    out.push(block('You told me', ...(told.length ? told : [el('p', 'w-note', 'Nothing yet. Say it in Chat, like \u201Cnothing after ten at night\u201D.')]),
      mind.how ? act('Write in it yourself', 'quiet m-link', () => { localStorage.setItem('note', mind.how); sprite.go('notes'); }) : null));
    if (mind.thoughts.length) {
      out.push(block('Lately', ...mind.thoughts.slice(0, 8).map(th => {
        const box = el('div', 'm-thought');
        box.append(el('small', '', since(th.at) === 'now' ? 'Just now' : since(th.at) + ' ago'), words(th.text));
        if (th.thread) box.append(act(th.came || 'Open the thread', 'quiet m-link', () => { sprite.sections.chat.open(th.thread); sprite.go('chat'); }));
        else if (th.came) box.append(el('small', '', th.came));
        return box;
      })));
    }
    if (!mind.model) out.push(el('p', 'w-note', 'The box has no model key, so Sprite does not think about these by itself.'));
    return out;
  }

  function draw(force) {
    const text = JSON.stringify([mind, failed, left().map(r => [r.path, r.badges, r.line, r.touched]), picked, [...ticked]]);
    if (!force && text === drawn) return;
    drawn = text;
    const thing = all().find(t => t.id === picked);
    if (!thing) picked = '';
    drawMain();
    side.replaceChildren(...(thing ? sideThing(thing, mind.missing.includes(thing)) : sideRest()));
    const asking = mind ? mind.things.filter(needs).length : 0;
    sprite.count('mind-count', asking ? String(asking) : '', count(asking, 'thing needs', 'things need') + ' you');
  }

  async function load() {
    // What is on this machine is read even when the box cannot be.
    call('work_repos').then(answer => { work = answer; draw(); }, () => {});
    if (!sprite.ready) return draw();
    // Typing an answer: the page is not redrawn under it.
    const typing = side.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA' && document.activeElement.value;
    try {
      const page = await call('mind');
      failed = '';
      if (typing) return;
      mind = page;
    } catch (e) { failed = String(e); }
    draw();
  }

  sprite.section('mind', {
    local: true,
    show() {
      draw(true);
      load();
      clearInterval(timer);
      timer = setInterval(load, 30000);
      addEventListener('focus', load);
    },
    hide() {
      clearInterval(timer);
      removeEventListener('focus', load);
    },
  });
})();
