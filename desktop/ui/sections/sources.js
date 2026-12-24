// Sources: what brings the person's things into the box, and how each is doing.
(() => {
  const { call, item, list, ago } = sprite;
  const root = $('s-sources');
  const left = el('div'), right = el('div');
  root.append(left, right);
  let picked = '';
  let kinds = {};

  const words = { paused: 'Off', working: 'Working', starting: 'Starting', trouble: 'Not working' };

  async function load() {
    let d;
    try { d = await call('sources'); } catch (e) { return sprite.banner(String(e)); }
    kinds = Object.fromEntries(d.kinds.map(k => [k.id, k]));
    const rows = d.sources.map(s => {
      const state = el('span', s.state === 'trouble' ? 'bad' : '', words[s.state] || s.state);
      const row = item(s.name, (kinds[s.connector] || {}).name || s.connector, state);
      row.classList.add('pick');
      row.classList.toggle('on', s.id === picked);
      row.onclick = () => { picked = s.id; load(); };
      return row;
    });
    left.replaceChildren(el('h1', '', 'Sources'), el('h2', '', 'Yours'), list(rows, 'No sources yet.'));
    if (d.kinds.length) {
      left.append(el('h2', '', 'On your box'), list(d.kinds.map(k => item(k.name, k.about, 'Version ' + k.version)), ''));
    }
    if (picked && !d.sources.some(s => s.id === picked)) picked = '';
    if (!picked && d.sources.length) { picked = d.sources[0].id; return load(); }
    detail();
  }

  async function detail() {
    if (!picked) return right.replaceChildren();
    let s;
    try { s = await call('source', { id: picked }); } catch (e) { return right.replaceChildren(el('p', 'error', String(e))); }
    if (s.id !== picked) return;
    const on = el('input');
    on.type = 'checkbox';
    on.checked = !s.paused;
    on.onchange = async () => {
      on.disabled = true;
      try { await call('pause_source', { id: s.id, paused: !on.checked }); } catch (e) { sprite.banner(String(e)); }
      load();
    };
    const toggle = el('label', 'check');
    toggle.append(on, 'On');
    const look = el('button', '', 'Look for new items now');
    look.onclick = async () => {
      look.disabled = true;
      try { await call('refresh_source', { id: s.id }); } catch (e) { sprite.banner(String(e)); }
      load();
    };
    const facts = el('dl', 'facts');
    const fact = (name, value, cls) => facts.append(el('dt', '', name), el('dd', cls, value));
    fact('State', words[s.state] || s.state, s.state === 'trouble' ? 'bad' : '');
    if (s.error) fact('Problem', s.error, 'bad');
    fact('Last worked', ago(s.last_ok) || 'Never');
    fact('Items', String(s.items));
    const actions = el('div', 'row start');
    actions.append(look);
    const log = el('pre', 'log', s.log.join('\n'));
    right.replaceChildren(el('h1', '', s.name), toggle, facts, actions,
      el('h2', '', 'What it has been doing'), s.log.length ? log : el('p', 'empty', 'Nothing yet.'));
  }

  sprite.section('sources', { show: load });
})();
