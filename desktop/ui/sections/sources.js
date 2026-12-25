// Sources: what brings the person's things into the box, and how each is doing.
(() => {
  const { call, item, list, ago } = sprite;
  const root = $('s-sources');
  const left = el('div'), right = el('div');
  left.dataset.pane = 'list';
  right.dataset.pane = 'main';
  const leftHead = el('header', 'strip side');
  const leftTitle = el('h1', '', 'Sources');
  const leftState = el('span', 'state');
  leftHead.append(leftTitle, leftState);
  const leftBody = el('div', 's-body');
  left.append(leftHead, leftBody);

  const rightHead = el('header', 'strip');
  const rightTitle = el('h1');
  const rightState = el('span', 'state');
  rightHead.append(rightTitle, rightState);
  const rightBody = el('div', 's-body');
  right.append(rightHead, rightBody);

  root.append(left, right);
  let picked = '';
  let kinds = {};

  const words = { paused: 'Off', working: 'Working', starting: 'Starting', trouble: 'Not working' };

  async function load() {
    let d;
    try { d = await call('sources'); } catch (e) { return sprite.banner(String(e)); }
    kinds = Object.fromEntries(d.kinds.map(k => [k.id, k]));
    const rows = d.sources.map(s => {
      const state = words[s.state] || s.state;
      const row = item(s.name, [(kinds[s.connector] || {}).name || s.connector, state].filter(Boolean).join(' · '));
      if (s.state === 'trouble') row.querySelector('small').classList.add('bad');
      return sprite.pick(row, s.id === picked, () => { picked = s.id; load(); });
    });
    leftState.textContent = d.sources.length ? String(d.sources.length) : '';
    leftBody.replaceChildren(el('h2', '', 'Yours'), list(rows, 'No sources yet.'));
    if (d.kinds.length) {
      leftBody.append(el('h2', '', 'On your box'), list(d.kinds.map(k => item(k.name, [k.about, 'Version ' + k.version].filter(Boolean).join(' · '))), ''));
    }
    if (picked && !d.sources.some(s => s.id === picked)) picked = '';
    if (!picked && d.sources.length) { picked = d.sources[0].id; return load(); }
    detail();
  }

  async function detail() {
    if (!picked) {
      rightTitle.textContent = '';
      rightState.textContent = '';
      rightState.className = 'state';
      rightHead.replaceChildren(rightTitle, rightState);
      return rightBody.replaceChildren();
    }
    let s;
    try { s = await call('source', { id: picked }); }
    catch (e) {
      rightTitle.textContent = '';
      rightState.textContent = '';
      rightState.className = 'state';
      rightHead.replaceChildren(rightTitle, rightState);
      return rightBody.replaceChildren(el('p', 'error', String(e)));
    }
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
    const log = el('pre', 'log', s.log.join('\n'));
    rightTitle.textContent = s.name;
    rightState.textContent = words[s.state] || s.state;
    rightState.className = 'state' + (s.state === 'trouble' ? ' bad' : '');
    rightHead.replaceChildren(rightTitle, rightState, look);
    rightBody.replaceChildren(toggle, facts,
      el('h2', '', 'What it has been doing'), s.log.length ? log : el('p', 'empty', 'Nothing yet.'));
  }

  sprite.section('sources', { show: load });
})();
