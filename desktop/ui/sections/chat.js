// Chat: the main conversation and the threads beside it.
(() => {
  const { call } = sprite;
  let thread = '';        // '' is the main conversation
  let threads = [];       // latest thread list, for the pane header title
  let seq = 0;            // where to wait from
  let round = 0;          // which load is the latest, so an older answer is dropped
  let waiting = false;

  // Load the DOM-building Markdown renderer without touching index.html.
  const mdReady = globalThis.spriteMarkdown
    ? Promise.resolve(globalThis.spriteMarkdown)
    : new Promise(resolve => {
        const script = document.createElement('script');
        script.src = 'sections/markdown.js';
        script.onload = () => resolve(globalThis.spriteMarkdown || null);
        script.onerror = () => resolve(null);
        document.head.appendChild(script);
      });

  // The two panes say what they are, so the grid's keylines (--key-* in
  // chat.css) are worked out for each: the threads and the open conversation.
  $('thread-col').dataset.pane = 'list';
  $('chat-pane').dataset.pane = 'main';

  // Route external links in replies to the desktop host's system browser opener,
  // never navigating the app window or opening a new webview window.
  function openExternalLink(event) {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!link) return;
    event.preventDefault();
    if (event.type === 'auxclick' && event.button !== 1) return;
    const raw = link.getAttribute('href');
    const url = globalThis.spriteMarkdown ? globalThis.spriteMarkdown.safeUrl(raw) : link.href;
    if (!url) return;
    call('open_link', { url }).catch(e => sprite.banner(String(e)));
  }
  $('messages').addEventListener('click', openExternalLink);
  $('messages').addEventListener('auxclick', openExternalLink);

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
    await mdReady;
    if (mine !== round) return;
    seq = Math.max(seq, page.seq);
    $('chat-note').hidden = page.has_model;
    $('chat-note').textContent = page.has_model ? '' : 'The box has no model key yet, so it cannot answer. Add one from the phone app.';
    show(page.messages);
  }

  function messageKey(m, idx) {
    return m.seq != null ? 'seq:' + m.seq : 'idx:' + idx;
  }

  function cardNode(c) {
    const card = el('article', 'card');
    if (c.title) card.append(el('small', '', c.title));
    if (c.headline) card.append(el('strong', '', c.headline));
    if (c.text) card.append(el('p', 'card-text', c.text));
    return card;
  }

  function renderBody(node, m) {
    const existing = node._parts.body;
    if (!m.text) {
      if (existing) { existing.remove(); node._parts.body = null; }
      return;
    }
    if (m.mine) {
      if (existing && existing.classList.contains('plain')) {
        if (existing.textContent !== m.text) existing.textContent = m.text;
        return;
      }
      const body = el('div', 'plain', m.text);
      if (existing) existing.replaceWith(body);
      else node.append(body);
      node._parts.body = body;
      return;
    }
    let body = existing && existing.classList.contains('md') ? existing : null;
    if (!body) {
      body = el('div', 'md');
      if (existing) existing.replaceWith(body);
      else node.append(body);
      node._parts.body = body;
    }
    if (globalThis.spriteMarkdown) globalThis.spriteMarkdown.patch(body, m.text);
    else body.textContent = m.text;
  }

  function updateMessage(node, m) {
    node.className = 'msg' + (m.mine ? ' mine' : '') + (m.failed ? ' failed' : '');
    const parts = node._parts;

    // Thinking / stopped status line.
    const statusText = m.thinking ? (m.doing || 'Thinking') : m.stopped ? 'Stopped' : '';
    const statusCls = m.thinking ? 'doing live' : 'doing';
    if (statusText) {
      if (!parts.status) {
        parts.status = el('div', statusCls, statusText);
        node.prepend(parts.status);
      } else {
        parts.status.className = statusCls;
        if (parts.status.textContent !== statusText) parts.status.textContent = statusText;
      }
    } else if (parts.status) {
      parts.status.remove();
      parts.status = null;
    }

    // Message body (plain text for the person's own messages, Markdown for replies).
    renderBody(node, m);
    if (parts.body && parts.status && parts.status.nextSibling !== parts.body) {
      parts.status.after(parts.body);
    }

    // Attached file names.
    const files = Array.isArray(m.files) ? m.files : [];
    const filesText = files.length ? files.map(f => f.name).join(', ') : '';
    if (filesText) {
      if (!parts.files) {
        parts.files = el('div', 'files', filesText);
        node.append(parts.files);
      } else if (parts.files.textContent !== filesText) {
        parts.files.textContent = filesText;
      }
    } else if (parts.files) {
      parts.files.remove();
      parts.files = null;
    }

    // Cards (title, headline, text from chat.rs): only rebuild when their data changes.
    const cards = Array.isArray(m.cards) ? m.cards : [];
    const cardsSig = JSON.stringify(cards);
    if (parts.cardsSig !== cardsSig) {
      parts.cardsSig = cardsSig;
      if (cards.length) {
        if (!parts.cards) parts.cards = el('div', 'cards');
        parts.cards.replaceChildren(...cards.map(cardNode));
        node.append(parts.cards);
      } else if (parts.cards) {
        parts.cards.remove();
        parts.cards = null;
      }
    }

    // Waits count from chat.rs: shown as a quiet prompt line to answer elsewhere.
    const hasWaits = typeof m.waits === 'number' && m.waits > 0;
    if (hasWaits) {
      if (!parts.wait) {
        parts.wait = el('div', 'wait', 'Waits for your yes in the phone app');
        node.append(parts.wait);
      }
    } else if (parts.wait) {
      parts.wait.remove();
      parts.wait = null;
    }

    // Keep child order consistent: status -> body -> files -> cards -> wait.
    const ordered = [parts.status, parts.body, parts.files, parts.cards, parts.wait].filter(Boolean);
    let cursor = node.firstElementChild;
    for (const child of ordered) {
      if (cursor !== child) node.insertBefore(child, cursor);
      else cursor = cursor.nextElementSibling;
    }
  }

  function show(messages) {
    const box = $('messages');
    const prevScrollTop = box.scrollTop;
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;

    const existing = new Map();
    for (const child of box.children) {
      if (child.dataset.msgKey) existing.set(child.dataset.msgKey, child);
    }

    const nextNodes = [];
    for (let idx = 0; idx < messages.length; idx++) {
      const m = messages[idx];
      const key = messageKey(m, idx);
      const sig = JSON.stringify(m);
      let node = existing.get(key);
      if (node) {
        existing.delete(key);
        if (node._sig !== sig) {
          updateMessage(node, m);
          node._sig = sig;
        }
      } else {
        node = el('div', 'msg');
        node.dataset.msgKey = key;
        node._parts = { status: null, body: null, files: null, cards: null, cardsSig: '', wait: null };
        updateMessage(node, m);
        node._sig = sig;
      }
      nextNodes.push(node);
    }

    // Remove messages no longer present.
    for (const stale of existing.values()) stale.remove();

    // Place nodes in order without detaching unchanged siblings.
    let cursor = box.firstElementChild;
    for (const node of nextNodes) {
      if (cursor !== node) box.insertBefore(node, cursor);
      else cursor = cursor.nextElementSibling;
    }

    if (atEnd) box.scrollTop = box.scrollHeight;
    else box.scrollTop = prevScrollTop;
    $('stop').hidden = !messages.some(m => m.thinking);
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
