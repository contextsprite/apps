// Chat: the main conversation and the threads beside it.
(() => {
  const { call } = sprite;
  let thread = '';        // '' is the main conversation
  let threads = [];       // latest thread list, for the pane header title
  let seq = 0;            // where to wait from
  let round = 0;          // which load is the latest, so an older answer is dropped
  let waiting = false;

  // The two panes say what they are, so the grid's keylines (--key-* in
  // chat.css) are worked out for each: the threads and the open conversation.
  $('thread-col').dataset.pane = 'list';
  $('chat-pane').dataset.pane = 'main';

  function updateTitle() {
    const t = threads.find(x => x.id === thread);
    $('chat-title').textContent = thread ? ((t && t.title) || 'New thread') : 'Sprite';
  }

  async function loadThreads() {
    let all;
    try { all = await call('threads'); } catch (e) { return sprite.banner(String(e)); }
    threads = all;
    const nav = $('threads');
    nav.replaceChildren();
    const add = (id, title, last, unread) => {
      // A row is a link, not a button: it takes none of the app's control sizes.
      const row = el('a', (id === thread ? 'on ' : '') + (unread ? 'unread' : ''));
      row.href = '#';
      row.append(el('span', 'title', title));
      if (last) row.append(el('span', 'last', last));
      row.onclick = event => { event.preventDefault(); open(id); };
      nav.append(row);
    };
    add('', 'Sprite', '', false);
    for (const t of all) add(t.id, t.title || 'New thread', t.last, t.unread && t.id !== thread);
    updateTitle();
  }

  function open(id) {
    thread = id;
    updateTitle();
    loadThreads();
    loadChat();
    $('text').focus();
  }

  async function loadChat() {
    const mine = ++round;
    let page;
    try { page = await call('chat', { thread, before: 0 }); } catch (e) { return sprite.banner(String(e)); }
    if (mine !== round) return;
    seq = Math.max(seq, page.seq);
    $('chat-note').hidden = page.has_model;
    $('chat-note').textContent = page.has_model ? '' : 'The box has no model key yet, so it cannot answer. Add one from the phone app.';
    show(page.messages);
  }

  function show(messages) {
    const box = $('messages');
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    box.replaceChildren(...messages.map(message));
    if (atEnd) box.scrollTop = box.scrollHeight;
    $('stop').hidden = !messages.some(m => m.thinking);
  }

  function message(m) {
    const node = el('div', 'msg' + (m.mine ? ' mine' : '') + (m.failed ? ' failed' : ''));
    if (m.thinking) node.append(el('div', 'doing live', m.doing || 'Thinking'));
    else if (m.stopped) node.append(el('div', 'doing', 'Stopped'));
    if (m.text) node.append(el('div', '', m.text));
    if (m.files.length) node.append(el('div', 'files', m.files.map(f => f.name).join(', ')));
    for (const c of m.cards) {
      const card = el('div', 'card');
      if (c.title) card.append(el('b', '', c.title));
      card.append(el('div', '', [c.headline, c.text].filter(Boolean).join('\n')));
      node.append(card);
    }
    if (m.waits) node.append(el('div', 'doing', 'Waits for your yes in the phone app'));
    return node;
  }

  async function say(to, text) {
    await call('say', { thread: to, text });
    await loadChat();
    $('messages').scrollTop = $('messages').scrollHeight;
  }

  $('composer').onsubmit = async event => {
    event.preventDefault();
    const text = $('text').value.trim();
    if (!text) return;
    $('send').disabled = true;
    try {
      await say(thread, text);
      $('text').value = '';
      grow();
    } catch (e) { sprite.banner(String(e)); }
    $('send').disabled = false;
    $('text').focus();
  };

  $('stop').onclick = () => call('stop', { thread }).catch(e => sprite.banner(String(e)));

  async function fresh() {
    try { open((await call('new_thread')).id); } catch (e) { sprite.banner(String(e)); }
  }
  $('new-thread').onclick = fresh;

  function grow() {
    const t = $('text');
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight + 2, 180) + 'px';
  }
  $('text').oninput = grow;
  $('text').onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $('composer').requestSubmit();
    }
  };

  // The answer arrives later: wait for the box to say something changed, then read again.
  async function watch() {
    if (waiting) return;
    waiting = true;
    for (;;) {
      try {
        const news = await call('wait', { since: seq });
        seq = Math.max(seq, news.seq);
        if (news.changed) await Promise.all([loadThreads(), loadChat()]);
      } catch (e) {
        sprite.banner('Not reaching the box: ' + e);
        await new Promise(done => setTimeout(done, 5000));
        const state = await call('start').catch(() => null);
        if (state && !state.error && !state.locked) { sprite.banner(''); await loadChat(); }
        else if (state && state.locked) { waiting = false; return sprite.begin(); }
      }
    }
  }

  sprite.section('chat', {
    async show() {
      await Promise.all([loadThreads(), loadChat()]);
      $('text').focus();
      watch();
    },
    fresh,
    // The quick question from the sidebar: said in the main conversation.
    async ask(text) {
      thread = '';
      updateTitle();
      loadThreads();
      try { await say('', text); } catch (e) { sprite.banner(String(e)); }
    },
  });
})();
