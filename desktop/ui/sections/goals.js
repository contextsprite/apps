// Goals: how each one stands, the one furthest behind first. A goal picked
// on the left is told on the right: why it stands so, what was counted, how
// the periods before went, and the number to hold to.
(() => {
  const { call, badge, act, heading, block, opens } = sprite;
  const root = $('s-goals');
  let goals = null;
  let picked = '';
  let page = null;      // the picked goal in full
  let stopping = '';    // the goal "Stop" was pressed on once
  let timer = 0;
  let drawn = '';

  const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const num = n => Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '';
  const WORDS = { behind: ['Behind', 'bad'], over: ['Over', 'bad'], on_track: ['On track', 'busy'], met: ['Met', ''], unknown: ['Not known', ''] };
  const mark = g => WORDS[g.state] || WORDS.unknown;
  const GROUPS = [['Behind', g => g.state === 'behind' || g.state === 'over'], ['On track', g => g.state === 'on_track'], ['Met', g => g.state === 'met'], ['Not known yet', g => !['behind', 'over', 'on_track', 'met'].includes(g.state)]];
  const holds = g => (g.at_most ? 'At most ' : '') + num(g.target) + ' a ' + g.per;
  // A day the box writes as YYYY-MM-DD, in the person's own manner.
  const date = (text, how) => {
    const d = new Date(text + 'T12:00:00');
    return isNaN(d) ? text : d.toLocaleDateString(undefined, how);
  };
  const day = text => date(text, { weekday: 'short', day: 'numeric', month: 'short' });

  const main = el('div', 'w-main');
  const inner = el('div', 'w-inner');
  main.append(inner);
  const side = el('aside', 'w-side');
  side.setAttribute('aria-label', 'Details');
  root.append(main, side);

  function progress(g) {
    const box = el('div', 'g-bar');
    const track = el('span', 'w-bar');
    const fill = el('span', g.state === 'over' ? 'warn' : '');
    fill.style.width = (g.target > 0 ? Math.max(0, Math.min(100, 100 * g.value / g.target)) : 0) + '%';
    track.append(fill);
    track.setAttribute('role', 'img');
    track.setAttribute('aria-label', num(g.value) + ' of ' + num(g.target));
    box.append(track, el('span', 'num', num(g.value) + ' of ' + num(g.target)));
    return box;
  }

  function row(g) {
    const li = el('li', 'w-row');
    const [label, tone] = mark(g);
    const first = el('span', 'w-first');
    first.append(badge(label, tone));
    const text = el('div', 'w-text');
    const name = el('div', 'w-name');
    name.append(el('strong', '', g.title));
    text.append(name, el('small', '', holds(g)), progress(g));
    li.append(first, text);
    return opens(li, picked === g.id, () => pick(picked === g.id ? '' : g.id));
  }

  function drawMain() {
    const out = [];
    for (const [title, has] of GROUPS) {
      const these = goals.filter(has);
      if (!these.length) continue;
      const box = el('section', 'w-group');
      const list = el('ul', 'w-rows');
      list.append(...these.map(row));
      box.append(heading(title), list);
      out.push(box);
    }
    if (!goals.length) out.push(el('p', 'empty', 'No goals yet. Tell Sprite in a conversation what you want to hold to, like \u201Ctrain four times a week\u201D.'));
    inner.replaceChildren(...out);
    const behind = goals.filter(GROUPS[0][1]).length;
    sprite.sub('goals', goals.length ? count(goals.length, 'goal', 'goals') + (behind ? ', ' + behind + ' behind' : '') + ', the one furthest behind first' : '');
  }

  function drawSide() {
    const g = goals && goals.find(each => each.id === picked);
    if (!g) return side.replaceChildren(el('h2', '', 'Goals'), el('p', 'w-note', goals && goals.length ? 'Pick a goal to see why it stands as it does and what was counted.' : ''));
    const [label, tone] = mark(g);
    const top = el('div', 'm-top');
    top.append(badge(label, tone), el('span', 'w-note', holds(g)));
    const out = [el('h2', '', g.title), top];
    if (!page || page.goal.id !== g.id) return side.replaceChildren(...out, el('p', 'w-note', 'Reading\u2026'));
    if (page.why) out.push(block('Why it says ' + label.toLowerCase(), el('p', '', page.why)));
    const counted = el('ul', 'g-counted');
    for (const c of page.counted) {
      const li = el('li');
      li.append(el('span', '', date(c.day, { weekday: 'short', day: 'numeric' })), el('span', '', c.title), el('span', '', c.figure));
      li.children[1].title = c.title;
      counted.append(li);
    }
    out.push(block('What was counted', page.from && page.until ? el('p', 'w-note', day(page.from) + ' to ' + day(page.until)) : null,
      page.counted.length ? counted : el('p', 'w-note', 'Nothing in this ' + g.per + ' yet.'),
      page.more ? el('p', 'w-note', 'More was counted than is listed here.') : null));
    if (page.before.length) {
      const before = el('ul', 'g-counted');
      for (const b of page.before) {
        const li = el('li');
        li.append(el('span', '', date(b.from, { day: 'numeric', month: 'short' })), el('span', '', num(b.value) + ' of ' + num(g.target)), badge(b.held ? 'Held' : 'Missed', b.held ? '' : 'bad'));
        before.append(li);
      }
      out.push(block('Before', before));
    }
    const change = el('form', 'g-change');
    const field = el('input');
    field.type = 'number';
    field.step = 'any';
    field.min = '0';
    field.value = num(g.target);
    field.setAttribute('aria-label', 'Hold to, a ' + g.per);
    const set = el('button', '', 'Change');
    set.type = 'submit';
    change.append(field, el('span', 'w-note', 'a ' + g.per), set);
    change.onsubmit = async event => {
      event.preventDefault();
      const target = Number(field.value);
      if (!(target > 0) || target === g.target) return field.focus();
      set.disabled = true;
      try { page = await call('goal_set', { id: g.id, target }); await load(); } catch (e) { sprite.banner(String(e)); }
      set.disabled = false;
      draw(true);
    };
    out.push(block('Hold to', change));
    const foot = el('div', 'w-actions m-foot');
    foot.append(act('Ask Sprite about it', '', () => { sprite.go('chat'); sprite.sections.chat.ask('How is my goal \u201C' + g.title + '\u201D going, and what would get it back on track?'); }));
    foot.append(act(stopping === g.id ? 'Really stop this goal' : 'Stop this goal', stopping === g.id ? 'bad' : '', async () => {
      if (stopping !== g.id) { stopping = g.id; return draw(true); }
      await call('goal_stop', { id: g.id });
      stopping = picked = '';
      page = null;
      await load();
      draw(true);
    }));
    out.push(foot);
    side.replaceChildren(...out);
  }

  function draw(force) {
    const text = JSON.stringify([goals, picked, page, stopping]);
    if (!force && text === drawn) return;
    drawn = text;
    // Typing a number: the pane is not redrawn under it.
    const typing = side.contains(document.activeElement) && document.activeElement.tagName === 'INPUT';
    drawMain();
    if (!typing || force) drawSide();
  }

  async function pick(id) {
    picked = id;
    stopping = '';
    localStorage.setItem('goal', id);
    draw(true);
    if (!id) return;
    try { const answer = await call('goal', { id }); if (picked === id) page = answer; } catch (e) { sprite.banner(String(e)); }
    draw();
  }

  async function load() {
    if (!sprite.ready) return;
    try { goals = (await call('goals')).goals; } catch (e) { return sprite.banner(String(e)); }
    if (picked && !goals.some(g => g.id === picked)) { picked = ''; page = null; }
    draw();
    if (!picked && goals.length) {
      // The one last looked at, or the one furthest behind.
      const last = localStorage.getItem('goal');
      pick((goals.find(g => g.id === last) || goals[0]).id);
    } else if (picked) {
      try { const answer = await call('goal', { id: picked }); if (answer.goal.id === picked) page = answer; } catch (e) { /* the list still stands */ }
      draw();
    }
  }

  sprite.section('goals', {
    show() {
      if (goals) draw(true); else inner.replaceChildren(el('p', 'empty', 'Reading\u2026'));
      load();
      clearInterval(timer);
      timer = setInterval(load, 60000);
    },
    hide() { clearInterval(timer); stopping = ''; },
  });
})();
