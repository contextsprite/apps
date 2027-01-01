// Box, Records (the section is still named memory): what the box holds, by
// kind. A kind opens as a page of its own; a record opens where it stands.
(() => {
  const { call, since, words } = sprite;
  const { card, paint, boxHead, lead, button, buttons, chevron, pairs, h2 } = sprite.cards;
  const root = $('s-memory');
  const col = el('div', 'col');
  root.append(col);
  const FEW = 8;

  let types = null, failed = '';
  let all = false;        // every kind is shown
  let kind = '';          // the kind that is open
  let query = '';
  let rows = [], page = 0, more = false, reading = false;
  let turn = 0;           // answers to an older question are dropped
  const opened = new Map(), held = new Map();

  const label = name => { const s = String(name).replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
  const show = value => value == null ? '' : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
  const writer = name => name.startsWith('agent:') ? name.slice(6) : name.startsWith('device:') ? 'One of your devices' : name;
  // A moment on this machine's clock, from what the box says in UTC.
  function day(text) {
    if (!text) return null;
    if (typeof text === 'number') return new Date(text * 1000);
    let iso = String(text).replace(' ', 'T');
    if (/^\d{4}-\d\d-\d\d$/.test(iso)) iso += 'T00:00';
    else if (!/Z|[+-]\d\d:?\d\d$/.test(iso)) iso += 'Z';
    const d = new Date(iso);
    return isNaN(d) ? null : d;
  }
  const when = text => { const d = day(text); return d ? d.toLocaleString([], { dateStyle: 'medium', ...(/^\d{4}-\d\d-\d\d$/.test(text) ? {} : { timeStyle: 'short' }) }) : String(text || ''); };
  function short(text) {
    const d = day(text);
    if (!d) return '';
    const s = d.getTime() / 1000, now = Date.now() / 1000;
    if (s <= now && now - s < 6 * 86400) return since(s) === 'now' ? 'Just now' : since(s);
    return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
  }

  // ---- one record ----

  // Names and values; what is long goes under its name.
  function values(fields) {
    const few = [], long = [];
    for (const [name, value] of fields) if (value) (value.length > 120 || value.includes('\n') ? long : few).push([name, value]);
    const out = few.length ? [pairs(few, 'facts2')] : [];
    for (const [name, value] of long) { out.push(el('h3', '', name)); const text = el('div', 'whole', value); text.style.marginTop = 0; out.push(text); }
    return out;
  }

  function full(r, room, note) {
    const out = note ? [el('p', 'wrong', note)] : [];
    if (r.own) {
      if (r.markdown) out.push(words(r.markdown));
      out.push(...values(Object.entries(r.fields || {}).map(([k, v]) => [label(k), show(v)])));
      out.push(pairs([['Last changed', when(r.updated_at)], ['Written by', [...new Set((r.writers || []).map(writer))].join(', ')]].filter(f => f[1]), 'facts2'));
      out.push(buttons([['Edit', () => edit(r, room)], ['Delete', () => sure(r, room), 'else']]));
    } else {
      const skip = ['id', 'type', 'title', 'at', 'source', 'from', 'own'];
      out.push(...values([['Dated', when(r.at)], ...Object.entries(r).filter(([k]) => !skip.includes(k)).map(([k, v]) => [label(k), show(v)])]));
      out.push(el('p', 'next', 'From ' + (r.from || 'a source') + ', so it can\u2019t be changed here.'));
    }
    room.replaceChildren(...out);
  }

  function sure(r, room) {
    const ask = el('div');
    ask.append(el('p', '', 'Delete this? You can\u2019t get it back here.'), buttons([['Delete', () => change(r, room, [], true), 'danger'], ['Keep it', () => full(r, room), 'else']]));
    room.replaceChildren(ask);
    ask.querySelector('.acts').lastElementChild.focus();
  }

  function edit(r, room) {
    const form = el('form', 'edit');
    const field = (name, key, value) => {
      const wrap = el('label', '', name), long = value.includes('\n') || value.length > 70 || key.startsWith('block:');
      const input = el(long ? 'textarea' : 'input');
      if (long) input.rows = 1;
      input.value = value;
      input.dataset.key = key;
      input._was = value;
      if (!name) input.setAttribute('aria-label', 'Text');
      wrap.append(input);
      form.append(wrap);
    };
    field('Title', 'title', r.title || '');
    for (const [k, v] of Object.entries(r.fields || {})) field(label(k), 'field:' + k, show(v));
    (r.blocks || []).forEach((b, i) => field(i ? '' : 'Text', 'block:' + b.id, b.text || ''));
    const save = () => {
      const edits = [];
      for (const input of form.querySelectorAll('[data-key]')) {
        const key = input.dataset.key, value = input.value;
        if (value === input._was) continue;
        edits.push(key === 'title' ? { op: 'set_title', title: value }
          : key.startsWith('field:') ? { op: 'set_field', key: key.slice(6), value } : { op: 'set_text', block: key.slice(6), text: value });
      }
      return edits.length ? change(r, room, edits, false) : full(r, room);
    };
    const acts = buttons([['Save', save, 'main'], ['Cancel', () => full(r, room), 'else']]);
    form.append(acts);
    form.onsubmit = event => { event.preventDefault(); acts.querySelector('.main').click(); };
    form.onkeydown = event => {
      const keep = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's';
      if (event.key !== 'Escape' && !keep) return;
      event.preventDefault();
      event.stopPropagation();
      if (keep) form.requestSubmit(); else full(r, room);
    };
    room.replaceChildren(form);
    form.querySelector('input, textarea').focus();
  }

  async function change(r, room, edits, remove) {
    const d = await call('memory_change', { id: r.id, version: r.version, edits, remove });
    if (d.conflict) {
      held.set(r.id, d.record);
      return full(d.record, room, 'This was changed on the box while you had it open. Nothing was saved. This is how it is now.');
    }
    if (d.removed) {
      rows = rows.filter(x => x.id !== r.id);
      held.delete(r.id);
      draw();
      sprite.toast('Deleted');
      return loadTypes();
    }
    held.set(r.id, d.record);
    const row = rows.find(x => x.id === r.id);
    if (row) row.title = d.record.title;
    const title = room.closest('.thing').querySelector('.t');
    title.textContent = d.record.title || 'Untitled';
    full(d.record, room);
  }

  async function inside(id, room) {
    if (held.has(id)) return full(held.get(id), room);
    room.replaceChildren(el('p', 'none', 'Reading\u2026'));
    try { const r = await call('memory_record', { id }); held.set(id, r); full(r, room); }
    catch (e) { room.replaceChildren(el('p', 'wrong', String(e))); }
  }

  const record = r => ['r:' + r.id, JSON.stringify([r.title, r.at, r.snippet]), () => card({
    title: r.title || 'Untitled', line: [!kind && r.type && label(r.type), r.snippet].filter(Boolean).join(': '), when: short(r.at),
    open: opened.get(r.id), toggled: is => opened.set(r.id, is), inside: room => inside(r.id, room),
  })];

  // ---- the page ----

  const search = (() => {
    const box = el('div', 'find'), input = el('input');
    let typing = 0;
    input.type = 'search';
    input.oninput = () => { clearTimeout(typing); typing = setTimeout(() => { query = input.value.trim(); load(); }, 250); };
    input.onkeydown = event => {
      if (event.key === 'Escape' && input.value) { event.stopPropagation(); input.value = ''; query = ''; load(); }
      if (event.key === 'ArrowDown') { const first = col.querySelector('summary, .left'); if (first) { event.preventDefault(); first.focus(); } }
    };
    box.append(input);
    return box;
  })();
  const input = search.firstChild;

  function go(type) {
    kind = type; query = ''; input.value = ''; rows = []; page = 0; more = false;
    opened.clear();
    held.clear();
    root.scrollTop = 0;
    if (kind) load(); else { turn++; draw(); loadTypes(); }
  }

  function draw() {
    const t = types && types.find(x => x.type === kind);
    input.placeholder = t ? 'Search' : 'Search everything your box knows';
    input.setAttribute('aria-label', input.placeholder);
    const out = [kind ? ['kind', kind, () => {
      const head = el('header', 'ph');
      head.append(el('h1', '', label(kind)), button('All records', 'link', () => go('')));
      return head;
    }] : ['head', '', () => boxHead('memory')]];
    if (!types) return paint(col, [...out, lead(failed || 'Reading\u2026')]);
    const sum = types.reduce((n, x) => n + x.count, 0);
    out.push(lead(t ? t.count.toLocaleString() + (t.count === 1 ? ' record' : ' records') + (t.own || !t.from ? '.' : ', from ' + (t.from === 'records' ? 'your workflows' : t.from) + '.')
      : sum ? sum.toLocaleString() + ' records, of ' + types.length + (types.length === 1 ? ' kind.' : ' kinds.') : 'Nothing here yet.'));
    out.push(['find', '', () => search]);
    if (kind || query) {
      out.push(['rows', '', () => el('div', 'going'), rows.map(record)]);
      if (!rows.length) out.push(['none', String(reading), () => el('p', 'none', reading ? 'Reading\u2026' : query ? 'Nothing found.' : 'Nothing here yet.')]);
      if (more) out.push(['older', '', () => button('Show older', 'rest', () => { page++; load(true); })]);
    } else {
      const shown = all ? types : types.slice(0, FEW);
      if (shown.length) out.push(...h2('Kinds'));
      out.push(...shown.map(x => ['k:' + x.type, JSON.stringify(x), () => {
        const row = button('', 'left', () => go(x.type)), text = el('span', 'w');
        text.append(el('span', 't', label(x.type)));
        row.append(text, el('span', 'n', x.count.toLocaleString()), chevron());
        return row;
      }]));
      if (types.length > FEW) {
        const text = all ? 'Show fewer' : 'Show ' + (types.length - FEW) + ' more';
        out.push(['more', text, () => button(text, 'rest', () => { all = !all; draw(); })]);
      }
    }
    paint(col, out);
  }

  async function loadTypes() {
    try { types = (await call('memory_types')).types.sort((a, b) => b.count - a.count); failed = ''; }
    catch (e) { failed = String(e); if (types) sprite.banner(failed); }
    draw();
  }

  async function load(older) {
    const mine = ++turn;
    if (!older) { page = 0; more = false; }
    if (!kind && !query) { rows = []; return draw(); }
    reading = true;
    if (!older) rows = [];
    draw();
    const t = types.find(x => x.type === kind);
    try {
      const d = await call('memory_list', { kind, own: !!(t && t.own), query, page });
      if (mine !== turn) return;
      rows = (older ? rows : []).concat(d.rows);
      more = d.more;
    } catch (e) { if (mine === turn) sprite.banner(String(e)); }
    if (mine !== turn) return;
    reading = false;
    draw();
  }

  root.addEventListener('keydown', event => {
    if (event.key !== '/' || event.ctrlKey || event.altKey || event.metaKey || /^(INPUT|TEXTAREA)$/.test(event.target.tagName)) return;
    event.preventDefault();
    input.focus();
  });

  sprite.section('memory', { show() { draw(); loadTypes(); }, news() { if (!kind) return loadTypes(); } });
})();
