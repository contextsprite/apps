// Notes: the notes on the box in a list, and one of them open in the block
// editor. The note document stays on the Rust side (desktop/src/notes.rs);
// this page shows blocks, sends small edits and is told small changes, as
// editor/BINDING.md says. No Automerge and no WebAssembly are loaded.
(() => {
  const { call, ago } = sprite;
  const listen = window.__TAURI__.event.listen;
  const root = $('notes-root');

  const SEND_AFTER = 600;    // ms after the last key before the note goes to the box
  const FETCH_EVERY = 4000;  // ms between looks at the box while a note is open

  const side = el('div', 'notes-side');
  const head = el('header');
  const add = el('button', '', '+');
  add.title = 'New note (Ctrl N)';
  head.append(el('strong', '', 'Notes'), add);
  const rows = el('nav', 'notes-list');
  side.append(head, rows);
  const pane = el('div', 'notes-pane');
  const bar = el('header');
  const mark = el('span', 'notes-mark');
  const said = el('span', 'notes-said');
  bar.append(said, mark);
  const holder = el('div', 'notes-editor');
  const none = el('p', 'empty', 'No note is open. Ctrl N makes one.');
  pane.append(bar, holder, none);
  root.append(side, pane);

  let notes = [];
  let open = null;      // { id, editor, host }
  let shown = false;
  let why = '';       // why the note last refused a change

  // ---- moving a text edit past one made without seeing it ----
  // The same rule as `shift` in core/src/note_host.rs. Here `tie` is true:
  // what the box put exactly where the person typed goes after it.
  function shift(edit, by, tie) {
    if (typeof edit.block !== 'string' || edit.block !== by.block) return edit;
    const at = by.offset;
    const put = (x, onTie) => {
      if (by.op === 'insert_text' && (at < x || (onTie && at === x))) return x + by.text.length;
      if (by.op === 'delete_text' && at < x) return x - Math.min(by.len, x - at);
      return x;
    };
    if (edit.op === 'insert_text') return { ...edit, offset: put(edit.offset, tie) };
    if (edit.op === 'delete_text') {
      const start = put(edit.offset, true), end = put(edit.offset + edit.len, false);
      return { ...edit, offset: start, len: Math.max(0, end - start) };
    }
    return edit;
  }

  // ---- the host the editor is bound to ----
  // Edits go to the Rust side one call at a time, in order, each saying the
  // last batch of changes the editor had seen when it was made. A batch of
  // changes says how many calls it had seen; it is moved past the rest.
  function hostFor(id) {
    const listeners = new Set();
    let seen = 0;         // the counter of the last batch shown
    let calls = 0;        // calls sent, counted as the Rust side counts them
    let flying = null;    // { n, edits }
    let queue = [];       // { edits, seen, resolve, reject }
    let ready = false;    // open() has answered
    let early = [];       // batches that came before it did
    let closed = false;
    let drains = [];      // resolvers of drained()

    function pump() {
      if (flying || !queue.length) return;
      const first = queue[0];
      const batch = [];
      while (queue.length && queue[0].seen === first.seen) batch.push(queue.shift());
      const edits = batch.flatMap(each => each.edits);
      flying = { n: ++calls, edits };
      call('notes_apply', { note: id, edits, seen: first.seen }).then(
        () => { for (const each of batch) each.resolve(); },
        error => {
          // The note did not take it. What waits behind it was typed on text
          // the note does not have: it is not sent. The editor reads the note again.
          for (const each of batch.concat(queue)) each.reject(new Error(String(error)));
          queue = [];
        },
      ).finally(() => {
        flying = null;
        pump();
        if (!flying && !queue.length) { for (const done of drains.splice(0)) done(); }
      });
    }

    function show(batch) {
      if (closed || batch.note !== id || batch.counter <= seen) return;
      let unseen = queue.flatMap(each => each.edits);
      if (flying && flying.n > batch.applied) unseen = flying.edits.concat(unseen);
      let changes = batch.changes;
      for (const mine of unseen) changes = changes.map(change => shift(change, mine, true));
      seen = batch.counter;
      changes = changes.filter(change => !(change.op === 'delete_text' && change.len === 0));
      for (const listener of listeners) listener(changes);
    }

    const stop = listen('note-changed', event => { if (ready) show(event.payload); else early.push(event.payload); });

    return {
      async open() {
        ready = false;
        const answer = await call('notes_open', { id });
        // What is in the answer is not shown again; what came after it is.
        seen = answer.counter;
        calls = answer.applied;
        ready = true;
        const waiting = early;
        early = [];
        queueMicrotask(() => waiting.forEach(show));
        return answer.blocks;
      },
      apply(edits) {
        return new Promise((resolve, reject) => {
          queue.push({ edits, seen, resolve, reject });
          pump();
          typed();
        });
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      idle: () => !flying && !queue.length,
      // Every edit handed over has been answered by the Rust side (taken or refused).
      drained: () => (!flying && !queue.length) ? Promise.resolve() : new Promise(done => drains.push(done)),
      close() { closed = true; stop.then(off => off()); },
    };
  }

  // ---- the state mark, and sending ----
  const words = { saved: 'Saved', syncing: 'Syncing…', offline: 'Offline · kept on this desktop' };
  function state(name) {
    mark.dataset.state = name;
    mark.textContent = open ? words[name] : '';
  }

  let sendTimer = 0, fetchTimer = 0, syncing = false, again = false;

  function typed() {
    said.textContent = '';
    if (mark.dataset.state !== 'offline') state('syncing');
    clearTimeout(sendTimer);
    sendTimer = setTimeout(sync, SEND_AFTER);
  }

  async function sync() {
    if (!open) return;
    if (syncing) { again = true; return; }
    syncing = true;
    const id = open.id;
    try {
      const answer = await call('notes_sync');
      if (open && open.id === id) {
        // Typed while the box was answering: that goes with the next one.
        const pending = !answer.sent || !open.host.idle();
        state(answer.offline ? 'offline' : pending ? 'syncing' : 'saved');
        if (pending && !answer.offline) again = true;
        retitle(id, answer.title, !answer.sent);
      }
    } catch (e) {
      said.textContent = String(e);
      state('offline');
    }
    syncing = false;
    if (again) { again = false; clearTimeout(sendTimer); sendTimer = setTimeout(sync, SEND_AFTER); }
  }

  function watch(on) {
    clearInterval(fetchTimer);
    if (on) fetchTimer = setInterval(() => { if (!document.hidden) sync(); }, FETCH_EVERY);
  }

  // ---- the list ----
  function retitle(id, title, unsent) {
    const note = notes.find(n => n.id === id);
    if (!note || (note.title === title && note.unsent === unsent)) return;
    note.title = title;
    note.unsent = unsent;
    note.at = Math.floor(Date.now() / 1000);
    draw();
  }

  function draw() {
    rows.replaceChildren(...notes.map(note => {
      const row = el('button', open && open.id === note.id ? 'on' : '');
      row.append(el('span', 'title', note.title || 'New note'),
        el('span', 'last', (ago(note.at) || '') + (note.unsent ? ' · not on the box yet' : '')));
      row.onclick = () => pick(note.id);
      return row;
    }));
    if (!notes.length) rows.append(el('p', 'empty', 'No notes yet.'));
  }

  async function load(fetch) {
    try {
      const answer = await call('notes_list', { fetch });
      notes = answer.notes;
      draw();
      return answer;
    } catch (e) { sprite.banner(String(e)); }
  }

  // ---- opening and leaving a note ----
  async function leave() {
    if (!open) return;
    const was = open;
    open = null;
    clearTimeout(sendTimer);
    watch(false);
    was.editor.destroy();
    // Edits still on their way reach the note before it is closed: closing
    // first would refuse them ("not open") and miss them when sending.
    await was.host.drained();
    was.host.close();
    holder.replaceChildren();
    state('saved');
    let sent = false;
    try { sent = (await call('notes_close')).sent; } catch (e) { /* said below */ }
    if (!sent) sprite.banner('The last changes to that note are kept on this desktop. They go to the box when it can be reached.');
  }

  let picking = Promise.resolve();
  function pick(id) {
    // One at a time: a second click waits for the first note to be left.
    picking = picking.then(() => openNote(id)).catch(e => sprite.banner(String(e)));
    return picking;
  }

  async function openNote(id) {
    if (open && open.id === id) return open.editor.focus();
    await leave();
    said.textContent = '';
    none.hidden = true;
    const host = hostFor(id);
    const editor = SpriteEditor.mountBound(holder, host, { theme: 'system' });
    open = { id, editor, host };
    localStorage.setItem('note', id);
    draw();
    editor.onFailure(failure => {
      // Said until the person types again.
      if (failure) why = String((failure.error && failure.error.message) || failure.error || '');
      said.textContent = failure
        ? 'The note did not take that change. Reading it again…'
        : (why ? why + '. ' : '') + 'The note was read again; anything typed after the change it did not take is gone.';
    });
    try { await editor.ready; } catch (e) {
      open = null;
      none.hidden = false;
      host.close();
      throw e;
    }
    state('saved');
    editor.focus();
    watch(true);
    sync();
  }

  async function fresh() {
    try {
      const id = await call('notes_create');
      await load(false);
      await pick(id);
    } catch (e) { sprite.banner(String(e)); }
  }

  add.onclick = fresh;
  root.addEventListener('sprite:new-note', fresh);

  // The window is shown again, or gets the keyboard back: look at the box.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && shown) sync(); });
  addEventListener('focus', () => { if (shown) sync(); });
  listen('note-unsent', () => {
    sprite.go('notes');
    sprite.banner('This note has changes the box does not have yet, and the box cannot be reached. They are kept on this desktop and go up when the box is back. Close the window again to close it now.');
    state('offline');
  });

  sprite.section('notes', {
    async show() {
      shown = true;
      await load(false);
      const answer = await load(true);
      if (answer && answer.offline && !open) sprite.banner('The box cannot be reached. These are the notes on this desktop.');
      if (open) { watch(true); sync(); return open.editor.focus(); }
      const last = localStorage.getItem('note');
      const first = notes.find(n => n.id === last) || notes[0];
      if (first) pick(first.id);
    },
    hide() {
      shown = false;
      watch(false);
      // Leaving the section sends what is pending; the note stays open.
      clearTimeout(sendTimer);
      sync();
    },
    fresh() { root.dispatchEvent(new CustomEvent('sprite:new-note')); },
  });
})();
