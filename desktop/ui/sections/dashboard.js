// Dashboard: what waits for the person, what the workflows show, what is
// still to do, and how the goals stand.
(() => {
  const { call, item, list, ago } = sprite;
  const root = $('s-dashboard');
  let timer = 0;

  const day = at => at ? new Date(at * 1000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  const goalWords = { met: 'Met', on_track: 'On track', behind: 'Behind', over: 'Over', unknown: '' };

  function card(c) {
    const node = el('article', 'tile' + (c.urgent ? ' urgent' : ''));
    node.append(el('small', '', c.name));
    if (c.headline) node.append(el('strong', '', c.headline));
    if (c.parts.length) {
      for (const p of c.parts) {
        if (p.title) node.append(el('b', '', p.title));
        if (!p.lines.length) node.append(el('p', 'empty', p.empty));
        for (const l of p.lines) {
          const line = el('div', 'line');
          line.append(el('span', 'lead', l.lead), el('span', '', [l.title, l.detail].filter(Boolean).join(' · ')), el('span', 'figure', l.figure));
          node.append(line);
        }
      }
    } else if (c.text) node.append(el('p', '', c.text));
    if (c.run && c.choices.length) {
      const answers = el('div', 'row start');
      for (const word of c.choices) {
        const button = el('button', '', word);
        button.onclick = async () => {
          for (const b of answers.children) b.disabled = true;
          try { await call('reply_run', { run: c.run, word }); } catch (e) { sprite.banner(String(e)); }
          load();
        };
        answers.append(button);
      }
      node.append(answers);
    }
    return node;
  }

  async function load() {
    let d;
    try { d = await call('dashboard'); } catch (e) { return sprite.banner(String(e)); }
    const out = [el('h1', '', sprite.state.person ? 'Hello, ' + sprite.state.person : 'Dashboard')];

    if (d.approvals.length) {
      out.push(el('h2', '', 'Needs attention'), list(d.approvals.map(a =>
        item(a.about || a.action, [a.asked_by, a.source].filter(Boolean).join(' · '), ago(a.at))), ''));
    }

    const tiles = el('div', 'tiles');
    tiles.append(...d.cards.map(card));
    out.push(el('h2', '', 'Today'), d.cards.length ? tiles : el('p', 'empty', 'Nothing from your workflows yet.'));

    out.push(el('h2', '', 'To do'), list(d.todo.map(t => {
      const done = el('button', '', 'Done');
      done.onclick = async () => {
        done.disabled = true;
        try { await call('todo_done', { id: t.id }); } catch (e) { sprite.banner(String(e)); }
        load();
      };
      return item(t.title, [day(t.due_at), t.every && 'every ' + t.every].filter(Boolean).join(' · '), done);
    }), 'Nothing to do.'));

    if (d.goals.length) {
      out.push(el('h2', '', 'Goals'), list(d.goals.map(g =>
        item(g.title, (g.at_most ? 'At most ' : '') + g.target + ' a ' + g.per, g.value + ' of ' + g.target, goalWords[g.state] || '')), ''));
    }
    if (d.views.length) {
      out.push(el('h2', '', 'Pages'), list(d.views.map(v => item(v.title, v.about, ago(v.updated_at))), ''));
    }
    if (d.notices.length) {
      out.push(el('h2', '', 'Latest'), list(d.notices.map(n => item(n.title || n.text, n.title ? n.text : '', ago(n.at))), ''));
    }
    root.replaceChildren(...out);
  }

  sprite.section('dashboard', {
    show() { load(); clearInterval(timer); timer = setInterval(load, 30000); },
    hide() { clearInterval(timer); },
  });
})();
