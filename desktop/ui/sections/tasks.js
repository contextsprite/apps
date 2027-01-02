// Tasks: what is still to do, the most pressing first, in groups by when.
(() => {
  const { call, badge, heading } = sprite;
  const root = $('s-tasks');
  root.dataset.pane = 'main';
  const DAY = 86400;
  let tasks = null;
  let timer = 0;
  let drawn = '';

  const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const midnight = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() / 1000; };
  const every = e => {
    const m = /^(\d+)([dwmy])$/.exec(e || '');
    if (!m) return e ? 'Comes back every ' + e : '';
    const unit = { d: ['day', 'days'], w: ['week', 'weeks'], m: ['month', 'months'], y: ['year', 'years'] }[m[2]];
    return 'Comes back every ' + (m[1] === '1' ? unit[0] : m[1] + ' ' + unit[1]);
  };

  // Which group a task is in, and the word for its day.
  function when(t) {
    const start = midnight();
    if (!t.due_at) return ['none', 'No date', ''];
    const days = Math.floor((t.due_at - start) / DAY);
    if (days < 0) return ['late', -days === 1 ? '1 day late' : -days + ' days late', 'bad'];
    if (days === 0) return ['today', 'Today', 'warn'];
    const date = new Date(t.due_at * 1000);
    if (days === 1) return ['week', 'Tomorrow', ''];
    if (days < 7) return ['week', date.toLocaleDateString(undefined, { weekday: 'long' }), ''];
    return ['later', date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), ''];
  }

  function row(t) {
    const [, word, tone] = when(t);
    const li = el('li', 't-row');
    const done = el('input');
    done.type = 'checkbox';
    done.setAttribute('aria-label', 'Done: ' + t.title);
    done.onchange = async () => {
      done.disabled = true;
      li.classList.add('done');
      try { await call('todo_done', { id: t.id }); }
      catch (e) { done.checked = false; done.disabled = false; li.classList.remove('done'); return sprite.banner(String(e)); }
      load();
    };
    const text = el('div', 'w-text');
    text.append(el('strong', '', t.title));
    const under = [t.kind === 'chore' ? 'Chore' : t.kind === 'task' ? 'Task' : 'Reminder', every(t.every)].filter(Boolean).join(' · ');
    text.append(el('small', '', under));
    li.append(done, text, badge(word, tone));
    return li;
  }

  function draw() {
    const groups = { late: [], today: [], week: [], later: [], none: [] };
    // The soonest first within a group, whatever order they came in.
    for (const t of [...tasks].sort((a, b) => (a.due_at || Infinity) - (b.due_at || Infinity))) groups[when(t)[0]].push(t);
    const inner = el('div', 't-inner');
    for (const [key, title] of [['late', 'Overdue'], ['today', 'Today'], ['week', 'This week'], ['later', 'Later'], ['none', 'No date']]) {
      if (!groups[key].length) continue;
      const box = el('section');
      const list = el('ul', 't-rows');
      list.append(...groups[key].map(row));
      box.append(heading(title, String(groups[key].length)), list);
      inner.append(box);
    }
    if (!tasks.length) inner.append(el('p', 'empty', 'Nothing to do. Tell Sprite in a conversation what to remind you of.'));
    root.replaceChildren(inner);
    sprite.sub('tasks', tasks.length ? count(tasks.length, 'open', 'open') + ', most pressing first' : '');
    marks();
  }

  // The number beside Tasks in the sidebar: what is due today or late.
  function marks() {
    const due = tasks.filter(t => ['late', 'today'].includes(when(t)[0])).length;
    sprite.count('tasks-count', due ? String(due) : '', count(due, 'task', 'tasks') + ' due today or late');
  }

  async function load() {
    if (!sprite.ready) return;
    let answer;
    try { answer = await call('tasks'); } catch (e) { return sprite.current === 'tasks' && sprite.banner(String(e)); }
    const text = JSON.stringify([answer.tasks, midnight()]);
    tasks = answer.tasks;
    if (text === drawn) return;
    drawn = text;
    if (sprite.current === 'tasks') draw(); else { drawn = ''; marks(); }
  }
  sprite.loadTasks = load;

  sprite.section('tasks', {
    show() {
      if (tasks) { drawn = ''; draw(); }
      load();
      clearInterval(timer);
      timer = setInterval(load, 30000);
    },
    hide() { clearInterval(timer); },
  });
})();
