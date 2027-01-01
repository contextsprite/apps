// Box, Sources: what brings the person's things in, and how each is doing.
(() => {
  const { call, ago, since } = sprite;
  const { card, paint, group, boxHead, lead, count, fold, pairs } = sprite.cards;
  const root = $('s-sources');
  const col = el('div', 'col');
  root.append(col);
  let d = null;
  let failed = '';
  const opened = new Map();
  const trails = new Set();   // those whose trail is shown

  function source(s, open) {
    const kind = d.kinds.find(k => k.id === s.connector) || {};
    const bad = s.state === 'trouble';
    const turn = async on => {
      await call('pause_source', { id: s.id, paused: !on });
      await load();
      sprite.toast((kind.name || s.name) + (on ? ' is on' : ' is off'), async () => { await call('pause_source', { id: s.id, paused: on }); await load(); });
    };
    const look = async () => { await call('refresh_source', { id: s.id }); await load(); };
    const menu = [[trails.has(s.id) ? 'Hide what it has been doing' : 'What it has been doing', () => {
      if (!trails.delete(s.id)) trails.add(s.id);
      draw();
    }]];
    if (!s.paused) menu.push(['Turn off', () => turn(false)]);
    return ['s:' + s.id, JSON.stringify([s, kind, trails.has(s.id)]), () => card({
      // Several may carry the person's own name: what it is comes first.
      title: kind.name || s.name,
      line: bad ? s.error || 'It is not working' : s.state === 'starting' ? 'Starting' : kind.name && kind.name !== s.name ? s.name : '',
      when: bad ? 'Not working' : since(s.last_ok) === 'now' ? 'Just now' : since(s.last_ok), tone: bad ? 'bad' : '',
      text: bad ? s.error : kind.about,
      facts: [...(kind.name && kind.name !== s.name ? [['Name', s.name]] : []), ['Last worked', ago(s.last_ok) || 'Never'], ['Items', s.items.toLocaleString()], ...(kind.version ? [['Version', kind.version]] : [])],
      acts: s.paused ? [['Turn on', () => turn(true), 'main']] : [[bad ? 'Try again' : 'Look for new items now', look, bad ? 'main' : '']],
      menu, open: opened.has(s.id) ? opened.get(s.id) : open, toggled: is => opened.set(s.id, is),
      inside: trails.has(s.id) ? room => trail(s.id, room) : null,
    })];
  }

  async function trail(id, room) {
    let log = [];
    try { log = (await call('source', { id })).log; } catch (e) { return room.replaceChildren(el('p', 'wrong', String(e))); }
    const list = el('ul', 'trail');
    for (const line of log) list.append(el('li', '', line));
    room.replaceChildren(el('h3', '', 'What it has been doing'), log.length ? list : el('p', 'none', 'Nothing yet.'));
  }

  function draw() {
    const out = [['head', '', () => boxHead('sources')]];
    if (!d) return paint(col, [...out, lead(failed || 'Reading\u2026')]);
    const bad = d.sources.filter(s => s.state === 'trouble'), off = d.sources.filter(s => s.paused && s.state !== 'trouble');
    const on = d.sources.filter(s => !bad.includes(s) && !off.includes(s));
    out.push(lead(!d.sources.length ? 'Nothing is connected yet. Connect something from the phone app.'
      : bad.length ? count(bad.length, 'source isn\u2019t working.', 'sources aren\u2019t working.')
        : on.length ? 'Everything that is on is working.' : 'Everything is off.'));
    out.push(...group('Needs a look', 'needs', bad.map((s, i) => source(s, i === 0))));
    out.push(...group('Working', 'going', on.map(s => source(s, false))));
    out.push(...group('Off', 'going', off.map(s => source(s, false))));
    const more = d.kinds.filter(k => !d.sources.some(s => s.connector === k.id));
    if (more.length) {
      out.push(['more', JSON.stringify(more), () => fold('more', 'You can also connect (' + more.length + ')', more.map(k => {
        const row = el('div', 'also', k.name);
        if (k.about) row.append(el('span', 's', k.about));
        return row;
      }), !!opened.get('more'), is => opened.set('more', is))]);
    }
    paint(col, out);
  }

  async function load() {
    try { d = await call('sources'); failed = ''; } catch (e) { failed = String(e); if (d) sprite.banner(failed); }
    draw();
  }

  sprite.section('sources', { show() { draw(); load(); }, hide() { trails.clear(); }, news: load });
})();
