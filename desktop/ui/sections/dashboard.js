// Dashboard: what waits for the person, what the workflows show, what is
// still to do, and how the goals stand.
(() => {
  const { call, list, ago } = sprite;
  const root = $('s-dashboard');
  root.dataset.pane = 'main';
  let timer = 0;

  const day = at => at ? new Date(at * 1000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  const goalWords = { met: 'Met', on_track: 'On track', behind: 'Behind', over: 'Over', unknown: '' };

  // The parts of a card, here and under an answer in Chat.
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

  function card(c) {
    const node = el('article', 'tile' + (c.urgent ? ' urgent' : ''));
    node.append(el('small', '', c.name));
    if (c.headline) node.append(el('strong', '', c.headline));
    if (c.parts.length) {
      node.append(...sprite.cardParts(c.parts));
    } else if (c.text) node.append(el('p', '', c.text));
    if (c.run && c.choices.length) {
      const answers = el('div', 'answers');
      for (const word of c.choices) {
        const button = el('button', '', word);
        button.onclick = async () => {
          for (const b of answers.children) b.disabled = true;
          try { await call('reply_run', { run: c.run, word }); }
          catch (e) { for (const b of answers.children) b.disabled = false; return sprite.banner(String(e)); }
          load();
        };
        answers.append(button);
      }
      node.append(answers);
    }
    return node;
  }

  // The secondary label follows the title on the same baseline where it fits.
  function item(title, detail, end) {
    const row = sprite.item(title, '', ...(end ? [end] : []));
    if (detail) row.firstElementChild.append(el('small', '', detail));
    return row;
  }

  function group(column, title, body, count) {
    const section = el('section', 'group');
    const heading = el('h2', '', title);
    if (count) heading.append(el('span', '', count));
    if (!body.classList.contains('empty')) section.append(heading);
    section.append(body);
    column.append(section);
  }

  async function load() {
    let d;
    try { d = await call('dashboard'); } catch (e) { return sprite.banner(String(e)); }
    const dash = el('div', 'dash');
    const main = el('div'), side = el('aside');
    dash.append(main, side);

    if (d.approvals.length) {
      const asks = list(d.approvals.map(a =>
        item(a.about || a.action, [a.asked_by, a.source].filter(Boolean).join(' · '), ago(a.at))));
      asks.classList.add('asks');
      group(main, 'Needs your answer', asks, d.approvals.length);
    }

    const tiles = el('div', 'today');
    tiles.append(...d.cards.map(card));
    group(main, 'From your workflows', d.cards.length ? tiles : el('p', 'empty', 'Nothing from your workflows yet.'));

    if (d.notices.length) {
      group(main, 'Latest', list(d.notices.map(n => item(n.title || n.text, n.title ? n.text : '', ago(n.at)))));
    }

    group(side, 'To do', list(d.todo.map(t => {
      const done = el('input');
      done.type = 'checkbox';
      done.setAttribute('aria-label', 'Mark done: ' + t.title);
      done.onchange = async () => {
        done.disabled = true;
        try { await call('todo_done', { id: t.id }); }
        catch (e) { done.checked = false; done.disabled = false; return sprite.banner(String(e)); }
        load();
      };
      const due = [day(t.due_at), t.every && 'every ' + t.every].filter(Boolean).join(' · ');
      const row = item(t.title, '', due);
      row.classList.add('check');
      row.prepend(done);
      return row;
    }), 'Nothing to do.'), d.todo.length);

    if (d.goals.length) {
      group(side, 'Goals', list(d.goals.map(g => {
        const progress = el('span', 'num', g.value + ' of ' + g.target);
        const row = item(g.title, (g.at_most ? 'At most ' : '') + g.target + ' a ' + g.per, progress);
        if (goalWords[g.state]) progress.title = goalWords[g.state];
        if (g.target > 0 && Number.isFinite(g.value)) {
          const bar = el('span', 'goal' + (g.state === 'over' ? ' over' : ''));
          const fill = el('i');
          fill.style.width = Math.max(0, Math.min(100, 100 * g.value / g.target)) + '%';
          bar.append(fill);
          progress.after(bar);
        }
        return row;
      })));
    }
    if (d.views.length) {
      group(side, 'Pages', list(d.views.map(v => item(v.title, v.about, ago(v.updated_at)))));
    }
    root.replaceChildren(dash);
  }

  sprite.section('dashboard', {
    show() { load(); clearInterval(timer); timer = setInterval(load, 30000); },
    hide() { clearInterval(timer); },
  });
})();
