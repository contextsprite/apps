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
    const urgent = !!c.urgent || c.kind === 'approval' || !!c.approval;
    const card = el('article', 'card' + (urgent ? ' urgent' : ''));
    const label = c.title || c.name || (c.kind === 'approval' || c.approval ? 'Needs your answer' : '');
    if (label) card.append(el('small', '', label));
    if (c.headline) card.append(el('strong', '', c.headline));
    const parts = Array.isArray(c.parts) ? c.parts : [];
    if (parts.length) {
      for (const p of parts) {
        if (p.title) card.append(el('b', '', p.title));
        const lines = Array.isArray(p.lines) ? p.lines : [];
        if (!lines.length && p.empty) card.append(el('p', 'empty', p.empty));
        for (const l of lines) {
          const line = el('div', 'line');
          line.append(
            el('span', 'lead', l.lead || ''),
            el('span', 'line-main', [l.title, l.detail].filter(Boolean).join(' · ')),
            el('span', 'figure', l.figure || ''),
          );
          card.append(line);
        }
      }
    } else if (c.text) {
      card.append(el('p', 'card-text', c.text));
    }
    const meta = [c.asked_by, c.source].filter(Boolean).join(' · ');
    if (meta) card.append(el('p', 'card-meta', meta));

    const choices = Array.isArray(c.choices) ? c.choices : [];
    const isApproval = c.kind === 'approval' || !!c.approval || c.yes != null || c.no != null;
    if (choices.length) {
      const answers = el('div', 'answers');
      for (const word of choices) {
        const button = el('button', '', word);
        button.type = 'button';
        button.onclick = async () => {
          for (const b of answers.children) b.disabled = true;
          try { await call('reply_run', { run: c.run, word }); }
          catch (e) { for (const b of answers.children) b.disabled = false; return sprite.banner(String(e)); }
          await loadChat();
          if (answers.isConnected) for (const b of answers.children) b.disabled = false;
        };
        answers.append(button);
      }
      card.append(answers);
    } else if (isApproval) {
      const answers = el('div', 'answers');
      const approvalId = c.id || (c.approval && c.approval.id) || '';
      const yesLabel = typeof c.yes === 'string' && c.yes ? c.yes : 'Yes';
      const noLabel = typeof c.no === 'string' && c.no ? c.no : 'No';
      const answer = async (allow, word) => {
        for (const b of answers.children) b.disabled = true;
        try {
          if (c.run && c.kind === 'machine') await call('machine_answer', { run: c.run, allow });
          else if (c.run) await call('reply_run', { run: c.run, word });
          else await call('answer_approval', { id: approvalId, approve: allow });
        } catch (e) {
          for (const b of answers.children) b.disabled = false;
          return sprite.banner(String(e));
        }
        await loadChat();
        if (answers.isConnected) for (const b of answers.children) b.disabled = false;
      };
      const yesBtn = el('button', 'main', yesLabel);
      yesBtn.type = 'button';
      yesBtn.onclick = () => answer(true, yesLabel);
      const noBtn = el('button', '', noLabel);
      noBtn.type = 'button';
      noBtn.onclick = () => answer(false, noLabel);
      answers.append(yesBtn, noBtn);
      card.append(answers);
    }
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

    // Cards and waits: only rebuild when their data actually changes.
    const cards = Array.isArray(m.cards) ? m.cards : [];
    const waits = m.waits;
    const cardsSig = JSON.stringify({ cards, waits });
    if (parts.cardsSig !== cardsSig) {
      parts.cardsSig = cardsSig;
      const items = cards.map(cardNode);
      if (Array.isArray(waits) && waits.length) {
        for (const w of waits) {
          items.push(cardNode({
            kind: w.kind || 'approval',
            id: w.id,
            run: w.run,
            title: w.title || 'Needs your answer',
            headline: w.headline || w.about || w.action || '',
            text: w.text || '',
            asked_by: w.asked_by,
            source: w.source,
            choices: w.choices,
            urgent: w.urgent !== false,
          }));
        }
      } else if (typeof waits === 'number' && waits > 0) {
        items.push(cardNode({
          title: 'Needs your answer',
          text: 'Waits for your yes in the phone app.',
          urgent: true,
        }));
      }
      if (items.length) {
        if (!parts.cards) parts.cards = el('div', 'cards');
        parts.cards.replaceChildren(...items);
        node.append(parts.cards);
      } else if (parts.cards) {
        parts.cards.remove();
        parts.cards = null;
      }
    }

    // Keep child order consistent: status -> body -> files -> cards.
    const ordered = [parts.status, parts.body, parts.files, parts.cards].filter(Boolean);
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
        node._parts = { status: null, body: null, files: null, cards: null, cardsSig: '' };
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
