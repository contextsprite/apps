// Notes: the notes on the box in a list, and one of them open in the block
// editor. The note document stays on the Rust side (desktop/src/notes.rs);
// this page shows blocks, sends small edits and is told small changes, as
// editor/BINDING.md says. No Automerge and no WebAssembly are loaded.
(() => {
  const { call, ago } = sprite;
  const listen = window.__TAURI__.event.listen;
  const root = $('notes-root');

  const SEND_AFTER = 600;    // ms after the last key before the note goes to the box
  // ms between looks at the box while a note is open and the window is shown.
  // A box edit shows at most this long after it was made, plus the exchange
  // (a few ms on a box nearby): under the 3 seconds asked for, at half the
  // requests of 1 s. The box can also say that something changed
  // (GET /v1/changes waits for it); the core does not listen to it yet.
  const FETCH_EVERY = 2000;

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
  // The same rule as `shifted` in core/src/note_host.rs. Here `tie` is true:
  // what the box put exactly where the person typed goes after it. A delete
  // that `by` put text inside comes back as two, the later piece first, so
  // what was typed inside what the box deletes is kept.
  function shift(edit, by, tie) {
    // Two new blocks at one place: the person's comes first, so the other
    // writer's is put on the far side of it.
    if (tie && edit.op === 'insert_block' && by.op === 'insert_block' && typeof by.id === 'string'
        && JSON.stringify(edit.at) === JSON.stringify(by.at)) {
      return [{ ...edit, at: (edit.at === 'end' || edit.at.before !== undefined) ? { before: by.id } : { after: by.id } }];
    }
    if (typeof edit.block !== 'string' || edit.block !== by.block) return [edit];
    const at = by.offset;
    const put = (x, onTie) => {
      if (by.op === 'insert_text' && (at < x || (onTie && at === x))) return x + by.text.length;
      if (by.op === 'delete_text' && at < x) return x - Math.min(by.len, x - at);
      return x;
    };
    if (edit.op === 'insert_text') return [{ ...edit, offset: put(edit.offset, tie) }];
    if (edit.op === 'delete_text') {
      const from = edit.offset, to = edit.offset + edit.len;
      if (by.op === 'insert_text' && from < at && at < to) {
        return [{ ...edit, offset: at + by.text.length, len: to - at }, { ...edit, len: at - from }];
      }
      const start = put(from, true), end = put(to, false);
      return [{ ...edit, offset: start, len: Math.max(0, end - start) }];
    }
    return [edit];
  }

  // Two lists of edits made on the same text without seeing each other, each
  // moved past the other: [a after b, b after a]. The same as `crossed` in
  // core/src/note_host.rs. Text both put at one place: a's first, unless aAfter.
  function cross(a, b, aAfter) {
    if (!a.length || !b.length) return [a, b];
    if (a.length === 1 && b.length === 1) return [shift(a[0], b[0], aAfter), shift(b[0], a[0], !aAfter)];
    if (a.length > 1) {
      const [first, b1] = cross([a[0]], b, aAfter);
      const [rest, b2] = cross(a.slice(1), b1, aAfter);
      return [first.concat(rest), b2];
    }
    const [a1, first] = cross(a, [b[0]], aAfter);
    const [a2, rest] = cross(a1, b.slice(1), aAfter);
    return [a2, first.concat(rest)];
  }

  // "agent:claude" is the assistant called claude; anything else is the box itself.
  function byWords(by) {
    return by.startsWith('agent:') ? 'Last changed by ' + by.slice(6) + ', on the box' : 'Last changed by the box';
  }

  // ---- the host the editor is bound to ----
  // Edits go to the Rust side one call at a time, in order, each saying the
  // last batch of changes the editor had seen when it was made. A batch of
  // changes says how many calls it had seen; it is moved past the rest.
  function hostFor(id) {
    const listeners = new Set();
    let seen = 0;         // the counter of the last batch shown
    let calls = 0;        // calls sent, counted as the Rust side counts them
    // `now` is the same edits as they stand on the page after the batches
    // shown since they were made: the next batch is moved past those. The
    // edits are sent as they were made; the Rust side moves them itself.
    let flying = null;    // { n, edits, now }
    // Calls the Rust side has answered. A batch made before a call was taken
    // can still be shown after its answer came: it is moved past these too.
    let answered = [];    // { n, edits, now }, the last few
    let queue = [];       // { edits, now, seen, resolve, reject }
    let ready = false;    // open() has answered
    let early = [];       // batches that came before it did
    let closed = false;
    let drains = [];      // resolvers of drained()
    const byBox = new Map();  // block id -> the writer on the box that changed it last

    function pump() {
      if (flying || !queue.length) return;
      const first = queue[0];
      const batch = [];
      while (queue.length && queue[0].seen === first.seen) batch.push(queue.shift());
      const edits = batch.flatMap(each => each.edits);
      flying = { n: ++calls, edits, now: batch.flatMap(each => each.now) };
      call('notes_apply', { note: id, edits, seen: first.seen }).then(
        () => { for (const each of batch) each.resolve(); },
        error => {
          // The note did not take it. What waits behind it was typed on text
          // the note does not have: it is not sent. The editor reads the note again.
          for (const each of batch.concat(queue)) each.reject(new Error(String(error)));
          queue = [];
        },
      ).finally(() => {
        answered.push(flying);
        if (answered.length > 64) answered.shift();
        flying = null;
        pump();
        if (!flying && !queue.length) { for (const done of drains.splice(0)) done(); }
      });
    }

    function show(batch) {
      if (closed || batch.note !== id || batch.counter <= seen) return;
      // The person's edits the batch was made without: on the page already.
      answered = answered.filter(each => each.n > batch.applied);
      const unseen = answered.concat(flying && flying.n > batch.applied ? [flying] : [], queue);
      // Who changed which block last. A block the person has edits on their
      // way in was changed by the person after the box: no mark.
      for (const [block, by] of Object.entries(batch.marks || {})) {
        if (by && !unseen.some(mine => mine.edits.some(edit => edit.block === block))) byBox.set(block, by); else byBox.delete(block);
      }
      // The batch goes past each of them in turn, and each of them past the
      // batch, so the batch after this one is moved by where they are then.
      let changes = batch.changes;
      for (const mine of unseen) [changes, mine.now] = cross(changes, mine.now, true);
      seen = batch.counter;
      changes = changes.filter(change => !(change.op === 'delete_text' && change.len === 0));
      for (const listener of listeners) listener(changes);
      paint();
    }

    // The quiet mark on blocks the box changed last. The editor redraws
    // blocks as it likes, so the mark is put back whenever the page changes.
    function paint() {
      if (closed) return;
      for (const block of holder.querySelectorAll('[data-block-id]')) {
        const by = byBox.get(block.dataset.blockId);
        if (block.classList.contains('by-box') !== !!by) block.classList.toggle('by-box', !!by);
        if (by && block.title !== byWords(by)) block.title = byWords(by);
        if (!by && block.title) block.removeAttribute('title');
      }
    }
    const watcher = new MutationObserver(paint);
    watcher.observe(holder, { childList: true, subtree: true });

    const stop = listen('note-changed', event => { if (ready) show(event.payload); else early.push(event.payload); });

    return {
      async open() {
        ready = false;
        const answer = await call('notes_open', { id });
        // What is in the answer is not shown again; what came after it is.
        seen = answer.counter;
        calls = answer.applied;
        answered = [];
        byBox.clear();
        for (const block of answer.blocks) if (block.by) byBox.set(block.id, block.by);
        queueMicrotask(paint);
        ready = true;
        const waiting = early;
        early = [];
        queueMicrotask(() => waiting.forEach(show));
        return answer.blocks;
      },
      apply(edits) {
        return new Promise((resolve, reject) => {
          queue.push({ edits, now: edits, seen, resolve, reject });
          // The person changed the block: the box's mark goes.
          let marked = false;
          for (const edit of edits) if (edit.block && byBox.delete(edit.block)) marked = true;
          if (marked) paint();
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
      close() { closed = true; watcher.disconnect(); stop.then(off => off()); },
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
