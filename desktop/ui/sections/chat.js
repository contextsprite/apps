// The conversations: the list beside the areas, and the one that is open.
// There is no standing one: a new one is empty, and is kept from the first
// thing said in it, which is also what it is named for.
(() => {
  const { call } = sprite;
  const { menu, button } = sprite.cards;
  let thread = null;      // the open one; null: a new one, not kept yet
  let all = [];           // the conversations, archived ones too
  let whole = false;      // the list shows more than the first few
  let find = '';          // what is looked for in them
  let found = null;       // those it was found in
  let messages = [];      // what is known of the open one, oldest first
  let end = false;        // the first thing said in it is among them
  let round = 0;          // which load is the latest, so an older answer is dropped
  const FEW = 8;
  const ITS = 3;          // of those Sprite began
  const JUST_NOW = 1800;  // a conversation this fresh is opened again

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

  const open = () => all.find(t => t.id === thread) || null;

  // Over another page: what was open here before, to go back to.
  const talk = $('talk');
  let under = null;
  const inView = () => sprite.current === 'chat' || !!under;

  function write(words) {
    $('text').value = words;
    $('text').dispatchEvent(new Event('input'));
  }

  // A conversation that began on a card, over the page the card is on. It is
  // not among the others until the person says so (`keep`).
  function over(id, title, keep) {
    if (sprite.current === 'chat') return go(id);
    shut();
    under = { thread, title, words: $('text').value };
    const page = $('s-chat');
    under.next = page.nextElementSibling;
    talk.prepend(page);
    page.hidden = false;
    write('');
    turn(id);
    head();
    $('talk-keep').onclick = () => (open() ? go(id) : keep());
    talk.showModal();
    loadChat();
    $('text').focus();
  }

  function shut() {
    if (!under) return;
    const was = under, page = $('s-chat');
    under = null;
    talk.close();
    was.next.before(page);
    page.hidden = sprite.current !== 'chat';
    turn(was.thread);
    head();
    write(was.words);
    // What was said there shows on its card.
    const here = sprite.sections[sprite.current];
    if (here && here.news) here.news();
  }
  $('talk-done').onclick = shut;
  talk.addEventListener('cancel', event => { event.preventDefault(); shut(); });
  talk.addEventListener('click', event => { if (event.target === talk && !$('text').value.trim()) shut(); });

  function head() {
    if (sprite.voice) sprite.voice.mark();
    const t = open();
    $('chat-title').textContent = thread === null ? 'New conversation' : (t && t.title) || (under && under.title) || 'New conversation';
    const sig = JSON.stringify([thread, t && t.archived, !!under]);
    const box = $('chat-menu');
    if (box._sig === sig) return;
    box._sig = sig;
    box.replaceChildren();
    // What is said on a card goes with the card.
    if (thread === null || (under && !t)) return;
    box.append(menu([
      t && t.archived ? ['Bring back', () => archive(thread, false)] : ['Archive', () => archive(thread, true)],
      ['Delete\u2026', () => remove(thread), 'red'],
    ], 'Conversation menu'));
  }

  async function archive(id, away) {
    await call('conversation_archive', { id, archived: away });
    if (away && thread === id) blank();
    await loadList();
    sprite.toast(away ? 'Conversation archived' : 'Conversation brought back', away ? async () => {
      await call('conversation_archive', { id, archived: false });
      await loadList();
      go(id);
    } : null);
  }

  function remove(id) {
    const t = all.find(x => x.id === id);
    $('sure-title').textContent = 'Delete \u201C' + ((t && t.title) || 'this conversation') + '\u201D?';
    const sure = $('sure');
    sure.returnValue = '';
    sure.onclose = async () => {
      if (sure.returnValue !== 'yes') return;
      try {
        await call('conversation_delete', { id });
        if (thread === id) blank();
        await loadList();
        sprite.toast('Conversation deleted');
      } catch (e) { sprite.banner(String(e)); }
    };
    sure.showModal();
  }

  // ---- the list ----

  async function loadList() {
    try {
      const now = await call('conversations', { find: '' });
      if (find) found = await call('conversations', { find });
      all = now;
    } catch (e) { return sprite.banner(String(e)); }
    draw();
    head();
  }

  function draw() {
    if (sprite.voice) sprite.voice.mark();
    const nav = $('conversations');
    const row = t => {
      const b = button('', 'conv', () => go(t.id));
      b.dataset.id = 'c' + t.id;
      const on = t.id === thread && sprite.current === 'chat';
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page');
      b.title = t.title;
      b.append(el('span', 'name', t.title || 'New conversation'));
      if (t.unread && !on) { b.append(el('i', 'new'), el('span', 'sr', 'New answer')); }
      return b;
    };
    // Theirs come first. What Sprite began, such as by an answer on a card,
    // stands apart, so that it never pushes theirs down.
    const live = all.filter(t => !t.archived), now = live.filter(t => !t.by_sprite), its = live.filter(t => t.by_sprite), old = all.filter(t => t.archived);
    const nodes = [];
    const some = (title, rows) => { if (rows.length) nodes.push(...(title ? [el('p', 'side-note', title)] : []), ...rows.map(row)); };
    if (!whole) {
      some('', now.slice(0, FEW));
      some('Started by Sprite', its.filter((t, i) => i < ITS || t.unread).slice(0, FEW));
      if (now.length > FEW || its.length > ITS || old.length) nodes.push(button('Show more', 'conv more', () => { whole = true; draw(); nav.querySelector('input').focus({ preventScroll: true }); }));
      if (!all.length) nodes.push(el('p', 'side-note', 'None yet.'));
    } else {
      let field = nav.querySelector('input');
      if (!field) {
        field = el('input');
        field.type = 'search';
        field.placeholder = 'Find in conversations';
        field.setAttribute('aria-label', 'Find in conversations');
        let wait = 0;
        field.oninput = () => {
          clearTimeout(wait);
          wait = setTimeout(async () => {
            find = field.value.trim();
            const mine = find;
            try { const got = find ? await call('conversations', { find }) : null; if (mine === find) { found = got; draw(); } } catch (e) { sprite.banner(String(e)); }
          }, 250);
        };
      }
      nodes.push(field);
      if (found) {
        some('', found);
        if (!found.length) nodes.push(el('p', 'side-note', 'Nothing found.'));
      } else {
        some('', now);
        some('Started by Sprite', its);
        some('Archived', old);
      }
      nodes.push(button('Show fewer', 'conv more', () => { whole = false; find = ''; found = null; draw(); }));
    }
    // The keyboard stays on the row it was on, and in the field being typed in.
    const at = nav.contains(document.activeElement) ? document.activeElement : null;
    const keep = nav.querySelector('input');
    for (const child of [...nav.children]) if (child !== keep || !nodes.includes(child)) child.remove();
    if (keep && nodes.includes(keep)) keep.after(...nodes.slice(1)); else nav.append(...nodes);
    if (at && at !== keep && at.dataset.id) { const again = [...nav.children].find(n => n.dataset.id === at.dataset.id); if (again) again.focus(); }
  }

  // ---- the open conversation ----

  function turn(id) {
    if (thread === id && id !== null) return;
    thread = id;
    messages = [];
    end = id === null;
    round++;
    $('messages').replaceChildren();
    $('stop').hidden = true;
    head();
  }

  // A new one: nothing is kept until something is said.
  function blank() { turn(null); draw(); }

  function go(id) {
    turn(id);
    if (sprite.current !== 'chat') return sprite.go('chat');
    draw();
    loadChat();
    $('text').focus();
  }

  const PAGE = 60;
  async function loadChat() {
    if (thread === null) return;
    const mine = ++round;
    let page;
    try { page = await call('chat', { thread, before: 0 }); } catch (e) { return sprite.banner(String(e)); }
    await mdReady;
    if (mine !== round) return;
    $('chat-note').hidden = page.has_model;
    $('chat-note').textContent = page.has_model ? '' : 'The box has no model key yet, so it cannot answer. Add one from the phone app.';
    const from = page.messages.length ? page.messages[0].seq : 0;
    const before = messages.filter(m => m.seq < from);
    // More was said than one page while nobody looked: start from the latest.
    const joined = !before.length || messages.some(m => m.seq >= from);
    messages = (joined ? before : []).concat(page.messages);
    if (!before.length || !joined) end = page.messages.length < PAGE;
    show();
  }

  async function earlier() {
    const mine = round, id = thread;
    const page = await call('chat', { thread: id, before: messages[0].seq });
    if (id !== thread || mine !== round) return;
    end = page.messages.length < PAGE;
    messages = page.messages.concat(messages);
    const box = $('messages'), under = box.scrollHeight - box.scrollTop;
    show();
    box.scrollTop = box.scrollHeight - under;
  }

  function messageKey(m, idx) {
    return m.seq != null ? 'seq:' + m.seq : 'idx:' + idx;
  }

  function cardNode(c) {
    const card = el('article', 'tile card');
    if (c.title) card.append(el('small', '', c.title));
    if (c.headline) card.append(el('strong', '', c.headline));
    if (c.text) card.append(el('p', '', c.text));
    card.append(...sprite.cardParts(c.parts || []));
    return card;
  }

  // Something the answer left waiting: what it is, whole, and the buttons to
  // answer it, or what was answered.
  function waitNode(w) {
    const card = cardNode({ title: w.title, headline: w.question });
    if (!w.open) {
      card.append(el('p', 'answered', w.answer));
      return card;
    }
    card.classList.add('ask');
    for (const [name, value] of w.facts || []) card.append(el('p', '', name + ': ' + value));
    if (w.text) card.append(el('p', 'whole', w.text));
    if (w.note) card.append(el('p', 'aside', w.note));
    const said = el('p', 'said');
    said.setAttribute('role', 'status');
    const answers = el('div', 'answers');
    w.choices.forEach(([word, label], n) => {
      const button = el('button', n ? '' : 'main', label.charAt(0).toUpperCase() + label.slice(1));
      button.type = 'button';
      button.onclick = async () => {
        const set = (busy, text) => {
          for (const b of answers.children) b.disabled = busy;
          said.textContent = text;
          said.classList.toggle('bad', !busy);
        };
        // The keyboard stays on the card while its buttons are off.
        card.focus({ preventScroll: true });
        set(true, 'Sending your answer…');
        try { await call('answer_wait', { kind: w.kind, id: w.id, word }); }
        catch (e) {
          set(false, 'Your answer did not get through: ' + e + '. Choose again to try once more.');
          if (document.activeElement === card) button.focus({ preventScroll: true });
        }
        // Answered, here or meanwhile elsewhere: the card is drawn anew.
        loadChat();
      };
      answers.append(button);
    });
    // A held Enter presses once: it never answers what comes after.
    answers.onkeydown = event => { if (event.repeat && event.key === 'Enter') event.preventDefault(); };
    card.tabIndex = -1;
    card.append(said, answers);
    return card;
  }

  // Put nodes into a box in order, without detaching the ones already there.
  function place(box, nodes) {
    for (const child of [...box.children]) if (!nodes.includes(child)) child.remove();
    let cursor = box.firstElementChild;
    for (const node of nodes) {
      if (cursor !== node) box.insertBefore(node, cursor);
      else cursor = cursor.nextElementSibling;
    }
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

    // Cards: only rebuild when their data changes.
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

    // What waits for the person. A card stays as it is until what it shows
    // changes, so an answer on its way and the keyboard's place are kept.
    const old = parts.waits;
    parts.waits = new Map((m.waits || []).map(w => {
      const key = w.kind + ':' + w.id, sig = JSON.stringify(w);
      const had = old.get(key);
      if (had && had.sig === sig) return [key, had];
      return [key, { sig, node: waitNode(w), of: w.workflow || w.id }];
    }));
    if (parts.waits.size && !parts.wait) parts.wait = el('div', 'cards');
    if (!parts.waits.size) parts.wait = null;
    else {
      const fresh = [...parts.waits.values()];
      // An answered run gives way to its workflow's card: the keyboard goes there.
      const [key, held] = [...old].find(([, w]) => w.node.contains(document.activeElement)) || [];
      const next = held && (parts.waits.get(key) || fresh.find(w => w.of === held.of));
      place(parts.wait, fresh.map(w => w.node));
      if (next && next !== held) { next.node.tabIndex = -1; next.node.focus({ preventScroll: true }); }
    }

    // In this order: status, body, files, cards, waits.
    place(node, [parts.status, parts.body, parts.files, parts.cards, parts.wait].filter(Boolean));
  }

  function show() {
    const box = $('messages');
    const prevScrollTop = box.scrollTop;
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;

    const existing = new Map();
    for (const child of box.children) {
      if (child.dataset.msgKey) existing.set(child.dataset.msgKey, child);
    }

    const nextNodes = [];
    if (!end && messages.length) {
      const more = box.querySelector('.earlier') || sprite.act('Show what was said before', 'btn earlier', earlier);
      nextNodes.push(more);
    }
    for (let idx = 0; idx < messages.length; idx++) {
      const m = messages[idx];
      const key = messageKey(m, idx);
      const sig = JSON.stringify(m);
      let node = existing.get(key);
      if (node) {
        if (node._sig !== sig) {
          updateMessage(node, m);
          node._sig = sig;
        }
      } else {
        node = el('div', 'msg');
        node.dataset.msgKey = key;
        node._parts = { status: null, body: null, files: null, cards: null, cardsSig: '', wait: null, waits: new Map() };
        updateMessage(node, m);
        node._sig = sig;
      }
      nextNodes.push(node);
    }

    place(box, nextNodes);

    if (atEnd) box.scrollTop = box.scrollHeight;
    else box.scrollTop = prevScrollTop;
    $('stop').hidden = !messages.some(m => m.thinking);
  }

  let saying = false;
  async function say(text) {
    saying = true;
    try {
      let made = null;
      if (thread === null) {
        made = await call('new_thread');
        thread = made.id;
      }
      try {
        await call('say', { thread, text });
      } catch (e) {
        // Nothing was said, so there is no conversation to keep either.
        if (made) { thread = null; await call('conversation_delete', { id: made.id }).catch(() => {}); }
        throw e;
      }
      if (made) {
        all = [{ ...made, title: text.slice(0, 60) }, ...all];
        head();
        draw();
      }
    } finally { saying = false; }
    await loadChat();
    $('messages').scrollTop = $('messages').scrollHeight;
    loadList();
  }

  $('composer').onsubmit = async event => {
    event.preventDefault();
    const text = $('text').value.trim();
    if (!text || saying) return;
    $('send').disabled = true;
    try {
      await say(text);
      $('text').value = '';
      grow();
    } catch (e) { sprite.banner(String(e)); }
    $('send').disabled = false;
    $('text').focus();
  };

  $('stop').onclick = () => call('stop', { thread }).catch(e => sprite.banner(String(e)));

  function fresh() {
    blank();
    if (sprite.current !== 'chat') sprite.go('chat');
    draw();
    $('text').focus();
  }
  $('new-thread').onclick = fresh;

  function grow() {
    const t = $('text');
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 180) + 'px';
  }
  $('text').oninput = grow;
  $('text').onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $('composer').requestSubmit();
    }
  };

  sprite.section('chat', {
    // The window opened: the conversation they were in just now, or a new one.
    async start(first) {
      await loadList();
      const last = all.find(t => !t.archived && !t.by_sprite);
      if (first && thread === null && last && Date.now() / 1000 - last.at < JUST_NOW) turn(last.id);
    },
    async show() {
      head();
      draw();
      $('text').focus();
      await Promise.all([loadList(), loadChat()]);
    },
    hide() { draw(); },
    fresh,
    mark: draw,
    async news() {
      await loadList();
      if (inView() && !saying) await loadChat();
    },
    // From another page: the conversation something goes on in.
    open(id) { shut(); turn(id); },
    over,
    shut,
    go,
    // For a call: the open conversation, kept from now on even with nothing said yet.
    thread: () => thread,
    title: id => ((all.find(t => t.id === id) || {}).title || 'New conversation'),
    async keep() {
      if (thread === null) {
        const made = await call('new_thread');
        thread = made.id;
        all = [made, ...all];
        head();
        draw();
      }
      return thread;
    },
    // A conversation made for a call in which nothing was said.
    async drop(id) {
      await call('conversation_delete', { id }).catch(() => {});
      all = all.filter(t => t.id !== id);
      if (thread === id) blank(); else draw();
    },
    // A question asked from elsewhere: a conversation of its own.
    async ask(text) {
      blank();
      try { await say(text); } catch (e) { sprite.banner(String(e)); }
    },
  });
})();
