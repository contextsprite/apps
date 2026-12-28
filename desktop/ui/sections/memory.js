// Records (the section is still named memory): what the box holds, by type. Types on the left, the records of
// one type in the middle, one record in full on the right.
(() => {
  const { call } = sprite;
  const root = $('s-memory');
  const navCol = el('div', 'm-nav');
  const typesCol = el('div', 'm-types'), listCol = el('div', 'm-list'), oneCol = el('div', 'm-one');
  navCol.dataset.pane = 'list';
  oneCol.dataset.pane = 'main';
  const typesHead = el('header', 'strip side');
  typesHead.append(el('h1', '', 'Records'));
  const typesBody = el('div', 'm-body');
  typesCol.append(typesHead, typesBody);

  const listHead = el('header', 'strip side');
  const listTitle = el('h1', '', 'Records');
  const listState = el('span', 'state');
  listHead.append(listTitle, listState);
  const listBody = el('div', 'm-body');
  listCol.append(listHead, listBody);

  const oneHead = el('header', 'strip');
  const oneTitle = el('h1');
  const oneState = el('span', 'state');
  oneHead.append(oneTitle, oneState);
  const oneBody = el('div', 'm-body');
  oneCol.append(oneHead, oneBody);

  navCol.append(typesCol, listCol);
  root.append(navCol, oneCol);

  let types = [];
  let kind = '';          // the type chosen
  let query = '';
  let page = 0;
  let open = '';          // the record shown
  let record = null;
  let editing = false;
  let asking = false;     // "Delete?" is showing
  let note = '';          // one line above the record: a conflict, or what went wrong
  let turn = 0;           // answers to an older question are dropped

  const search = el('input');
  search.type = 'search';
  search.placeholder = 'Search';
  search.setAttribute('aria-label', 'Search');
  let typing = 0;
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => { query = search.value; page = 0; loadList(); }, 250);
  };
  const rowsBox = el('div');
  const pager = el('div', 'row m-pager');

  // A day and a time on this machine's clock, from what the box says in UTC.
  function when(text) {
    if (!text) return '';
    let iso = String(text).replace(' ', 'T');
    if (!/Z|[+-]\d\d:?\d\d$/.test(iso)) iso += 'Z';
    const d = new Date(iso);
    return isNaN(d) ? String(text) : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }
  const label = name => { const s = String(name).replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
  const show = value => value == null ? '' : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
  // Who wrote it, without the box's own prefixes.
  const writer = name => name.startsWith('agent:') ? name.slice(6) : name.startsWith('device:') ? 'One of your devices' : name;
  const theType = () => types.find(t => t.type === kind);

  function row(title, under, end, on, act) {
    const item = sprite.item(title || 'Untitled', under, ...(end ? [end] : []));
    return sprite.pick(item, on, act);
  }

  async function loadTypes(focus) {
    let d;
    try { d = await call('memory_types'); } catch (e) { return sprite.banner(String(e)); }
    types = d.types;
    if (!theType()) { kind = types.length ? types[0].type : ''; page = 0; open = ''; record = null; }
    drawTypes();
    if (focus) { const on = typesCol.querySelector('li.on') || typesCol.querySelector('li'); if (on) on.focus(); }
    loadList();
  }

  function drawTypes() {
    const rows = types.map(t => row(label(t.type), '', String(t.count), t.type === kind, () => choose(t.type)));
    typesBody.replaceChildren(sprite.list(rows, 'Nothing here yet.'));
    const t = theType();
    listTitle.textContent = t ? label(t.type) : 'Records';
    listState.textContent = t ? String(t.count) : '';
  }

  function choose(type) {
    kind = type; page = 0; query = ''; search.value = ''; open = ''; record = null; editing = false; note = '';
    drawTypes();
    drawOne();
    loadList(true);
  }

  async function loadList(focus) {
    const t = theType();
    listTitle.textContent = t ? label(t.type) : 'Records';
    listState.textContent = t ? String(t.count) : '';
    if (!t) { listBody.replaceChildren(); return drawOne(); }
    const mine = ++turn;
    let d;
    try { d = await call('memory_list', { kind, own: t.own, query, page }); }
    catch (e) { if (mine === turn) rowsBox.replaceChildren(el('p', 'error', String(e))); return; }
    if (mine !== turn) return;
    // Redrawing the rows takes the keyboard away from the one it was on.
    const had = rowsBox.contains(document.activeElement);
    const rows = d.rows.map(r => row(r.title, [when(r.at), r.snippet].filter(Boolean).join(' · '), '', r.id === open, () => openRecord(r.id)));
    rows.forEach((li, i) => { li.dataset.id = d.rows[i].id; });
    rowsBox.replaceChildren(sprite.list(rows, query ? 'Nothing found.' : 'Nothing here yet.'));
    const back = el('button', 'quiet', 'Newer'), on = el('button', 'quiet', 'Older');
    back.disabled = page === 0;
    on.disabled = !d.more;
    back.onclick = () => { page -= 1; loadList(true); };
    on.onclick = () => { page += 1; loadList(true); };
    pager.replaceChildren(back, el('span', 'note', 'Page ' + (page + 1)), on);
    pager.hidden = page === 0 && !d.more;
    if (!search.isConnected) listBody.replaceChildren(search, rowsBox, pager);
    if (focus || had) rest();
  }

  // The keyboard goes back to the open record's row, or the first one.
  function rest() {
    const li = rowsBox.querySelector('li.on') || rowsBox.querySelector('li');
    (li || root).focus();
  }

  async function openRecord(id) {
    open = id; editing = false; asking = false; note = '';
    for (const li of rowsBox.querySelectorAll('li')) li.classList.toggle('on', li.dataset.id === id);
    try { record = await call('memory_record', { id }); }
    catch (e) { if (open === id) { record = null; note = String(e); drawOne(); } return; }
    if (open === id) drawOne();
  }

  function facts(pairs) {
    const dl = el('dl', 'facts');
    for (const [name, value] of pairs) if (value) dl.append(el('dt', '', name), el('dd', '', value));
    return dl;
  }

  // Every field with its name; with `edit`, each in a box to change it.
  function field(name, value, edit, key) {
    const wrap = el('div', 'm-field');
    wrap.append(el('div', 'm-name', name));
    if (!edit) { wrap.append(el('div', 'm-value', value)); return wrap; }
    const box = el(value.includes('\n') || value.length > 70 ? 'textarea' : 'input');
    box.value = value;
    box.dataset.key = key;
    if (box.tagName === 'TEXTAREA') box.rows = Math.min(12, value.split('\n').length + 1);
    wrap.append(box);
    return wrap;
  }

  function drawOne() {
    const r = record;
    if (!r) {
      oneTitle.textContent = '';
      oneState.textContent = '';
      oneHead.replaceChildren(oneTitle, oneState);
      return oneBody.replaceChildren(...(note ? [el('p', 'error', note)] : []));
    }
    const parts = [];
    if (note) parts.push(el('p', 'm-note', note));
    oneTitle.textContent = r.title || 'Untitled';
    const headButtons = [];
    if (r.own) {
      parts.push(facts([['Type', label(r.type)], ['Created', when(r.created_at)], ['Last changed', when(r.updated_at)],
        ['Written by', [...new Set((r.writers || []).map(writer))].join(', ')]]));
      if (editing) {
        oneState.textContent = 'Editing';
        const save = el('button', 'main', 'Save'), cancel = el('button', '', 'Cancel');
        save.title = 'Save (Ctrl S)';
        save.onclick = saveEdit;
        cancel.onclick = () => { editing = false; drawOne(); rest(); };
        headButtons.push(cancel, save);
      } else if (asking) {
        oneState.textContent = 'Delete this?';
        const yes = el('button', 'm-danger', 'Delete'), no = el('button', '', 'Keep');
        yes.onclick = remove;
        no.onclick = () => { asking = false; drawOne(); rest(); };
        headButtons.push(yes, no);
      } else {
        oneState.textContent = label(r.type);
        const edit = el('button', '', 'Edit');
        edit.title = 'Edit (E)';
        edit.onclick = startEdit;
        headButtons.push(edit);
        const del = el('button', 'quiet', 'Delete');
        del.onclick = () => { asking = true; drawOne(); oneHead.querySelector('button.m-danger').focus(); };
        const bar = el('div', 'row start');
        bar.append(del);
        parts.push(bar);
      }
      parts.push(field('Title', r.title || '', editing, 'title'));
      for (const [key, value] of Object.entries(r.fields || {})) parts.push(field(label(key), show(value), editing, 'field:' + key));
      const blocks = r.blocks || [];
      if (editing) blocks.forEach((b, i) => parts.push(field(i ? '' : 'Text', b.text || '', true, 'block:' + b.id)));
      else if (r.markdown) parts.push(field('Text', r.markdown, false));
    } else {
      oneState.textContent = r.from ? 'From ' + r.from : 'Read-only';
      parts.push(facts([['Type', label(r.type)], ['Dated', when(r.at)], ['From', r.from]]));
      parts.push(el('p', 'note m-readonly', 'This comes from ' + (r.from || 'a source') + ' and can\'t be changed here.'));
      const skip = ['id', 'type', 'title', 'at', 'source', 'from', 'own'];
      for (const [key, value] of Object.entries(r)) if (!skip.includes(key)) parts.push(field(label(key), show(value), false));
    }
    oneHead.replaceChildren(oneTitle, oneState, ...headButtons);
    oneBody.replaceChildren(...parts);
  }

  function startEdit() {
    if (!record || !record.own || editing) return;
    editing = true; asking = false; note = '';
    drawOne();
    const first = oneCol.querySelector('input, textarea');
    if (first) first.focus();
  }

  async function saveEdit() {
    if (!editing || !record) return;
    const edits = [];
    const blocks = Object.fromEntries((record.blocks || []).map(b => [b.id, b.text || '']));
    for (const box of oneCol.querySelectorAll('[data-key]')) {
      const key = box.dataset.key, value = box.value;
      if (key === 'title') { if (value !== (record.title || '')) edits.push({ op: 'set_title', title: value }); }
      else if (key.startsWith('field:')) { const k = key.slice(6); if (value !== show(record.fields[k])) edits.push({ op: 'set_field', key: k, value }); }
      else { const id = key.slice(6); if (value !== blocks[id]) edits.push({ op: 'set_text', block: id, text: value }); }
    }
    if (!edits.length) { editing = false; drawOne(); return rest(); }
    await change(edits, false);
  }

  const remove = () => change([], true);

  async function change(edits, removing) {
    const id = record.id;
    let d;
    try { d = await call('memory_change', { id, version: record.version, edits, remove: removing }); }
    catch (e) { note = String(e); return drawOne(); }
    if (open !== id) return;
    editing = false; asking = false;
    if (d.conflict) {
      record = d.record;
      note = 'This was changed on the box while you had it open. Nothing was saved. This is how it is now.';
      drawOne();
      rest();
      return loadList();
    }
    note = '';
    if (d.removed) { open = ''; record = null; drawOne(); root.focus(); return loadTypes().then(rest); }
    record = d.record;
    drawOne();
    rest();
    loadList();
  }

  // The keyboard: arrows through a list, Enter opens (the row does that
  // itself), E edits, Ctrl+S saves, Escape cancels.
  root.addEventListener('keydown', event => {
    const at = event.target, typingIn = at.tagName === 'INPUT' || at.tagName === 'TEXTAREA';
    const key = event.key;
    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopPropagation();
      return void saveEdit();
    }
    if (key === 'Escape') {
      if (editing || asking) { editing = false; asking = false; drawOne(); rest(); }
      else if (at === search && search.value) { search.value = ''; query = ''; page = 0; loadList(); }
      else if (typingIn) at.blur();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (at === search && key === 'ArrowDown') { const li = rowsBox.querySelector('li'); if (li) { li.focus(); event.preventDefault(); } return; }
    if (typingIn) return;
    if (key.toLowerCase() === 'e') { event.preventDefault(); return startEdit(); }
    if (key === '/') { event.preventDefault(); return search.focus(); }
    const li = at.closest && at.closest('li.pick');
    const inTypes = li && typesCol.contains(li), inList = li && rowsBox.contains(li);
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      if (!li) { const first = (open ? rowsBox : typesCol).querySelector('li.on, li'); return first && first.focus(); }
      const next = key === 'ArrowDown' ? li.nextElementSibling : li.previousElementSibling;
      if (next) next.focus();
      else if (inList && key === 'ArrowUp') search.focus();
    } else if (key === 'ArrowRight' && inTypes) {
      const first = rowsBox.querySelector('li.on') || rowsBox.querySelector('li');
      if (first) first.focus();
    } else if (key === 'ArrowLeft' && inList) {
      const on = typesCol.querySelector('li.on');
      if (on) on.focus();
    }
  });

  sprite.section('memory', { show: () => loadTypes(!root.contains(document.activeElement) || document.activeElement === root) });
})();
