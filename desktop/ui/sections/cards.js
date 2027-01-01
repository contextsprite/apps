// The card Today and Mind share: one line until it is opened, then what it is
// about, what can be answered, and the rest behind its menu. What is answered
// on a card is sent from the card, and what comes of it is shown there.
(() => {
  const { call, words } = sprite;
  const NS = 'http://www.w3.org/2000/svg';
  const icon = (d, cls) => {
    const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    path.setAttribute('d', d);
    svg.append(path);
    return svg;
  };
  const chevron = () => icon('M6 3.5L10.5 8 6 12.5', 'chev');
  const cap = word => word.charAt(0).toUpperCase() + word.slice(1);
  const button = (text, cls, run) => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = run;
    return b;
  };

  // ---- menus ----

  function shut(except) {
    for (const pop of document.querySelectorAll('.pop:not([hidden])')) {
      if (pop === except) continue;
      pop.hidden = true;
      pop.previousElementSibling.setAttribute('aria-expanded', 'false');
    }
  }
  addEventListener('click', () => shut());

  // `items`: [label, run, tone]. `run` gets the button it was chosen with.
  function menu(items, label) {
    const box = el('div', 'menu');
    const dots = button('', 'dots', event => {
      event.stopPropagation();
      shut(pop);
      pop.hidden = !pop.hidden;
      dots.setAttribute('aria-expanded', String(!pop.hidden));
      if (!pop.hidden) pop.querySelector('button').focus();
    });
    dots.append(icon('M3.5 8h.01M8 8h.01M12.5 8h.01'));
    dots.setAttribute('aria-label', label || 'More');
    dots.setAttribute('aria-haspopup', 'menu');
    dots.setAttribute('aria-expanded', 'false');
    const pop = el('div', 'pop');
    pop.setAttribute('role', 'menu');
    pop.hidden = true;
    for (const [text, run, tone] of items) {
      const b = button(text, tone || '', () => Promise.resolve(run(b)).catch(e => sprite.banner(String(e))));
      b.setAttribute('role', 'menuitem');
      pop.append(b);
    }
    box.onkeydown = event => {
      if (pop.hidden) return;
      const all = [...pop.children], at = all.indexOf(document.activeElement);
      const to = { ArrowDown: all[at + 1] || all[0], ArrowUp: all[at - 1] || all[all.length - 1] }[event.key];
      if (event.key === 'Escape') { shut(); dots.focus(); } else if (to) to.focus(); else return;
      event.preventDefault();
      event.stopPropagation();
    };
    box.append(dots, pop);
    return box;
  }

  // Buttons that are off while what they started runs, and say what went wrong
  // right under themselves.
  function buttons(all) {
    const wrap = el('div'), row = el('div', 'acts'), wrong = el('p', 'wrong');
    wrong.hidden = true;
    wrong.setAttribute('role', 'alert');
    for (const [text, run, tone] of all) {
      const b = button(text, tone || '', async () => {
        b.disabled = true;
        wrong.hidden = true;
        try { await run(b); } catch (e) { wrong.textContent = String(e); wrong.hidden = false; }
        b.disabled = false;
      });
      row.append(b);
    }
    wrap.append(row, wrong);
    return wrap;
  }

  // ---- keeping what is on the page ----

  // Put `specs` ([key, signature, make]) into a box in order. What did not
  // change stays as it is, and so does a card something is being typed in.
  function fill(box, specs) {
    const had = new Map([...box.children].map(node => [node._key, node]));
    const nodes = specs.map(([key, sig, make]) => {
      const old = had.get(key);
      const typing = old && [...old.querySelectorAll('textarea, form input')].some(t => t.value || t === document.activeElement);
      if (old && (old._sig === sig || typing || old._sending)) return old;
      const node = make();
      node._key = key;
      node._sig = sig;
      return node;
    });
    for (const child of [...box.children]) if (!nodes.includes(child)) child.remove();
    nodes.forEach((node, i) => { if (box.children[i] !== node) box.insertBefore(node, box.children[i] || null); });
  }

  // ---- the card ----

  const pairs = (rows, cls) => {
    const list = el('dl', cls);
    for (const [name, value] of rows) list.append(el('dt', '', name), el('dd', '', value));
    return list;
  };

  // `c`: key, title, line, when, text (Markdown), facts, whole (as it stands),
  // next, picks, choices ([word, label]), own (anything can be said), other
  // (the button for that), how, menu, came ({ said, text, failed, undo, retry,
  // open }), answer(word, ids), open and toggled(open). A page that is not about
  // answering gives `acts` ([label, run, tone]) and `inside(box)`, which fills
  // the card when it is first opened. `tone` colours the word at the end.
  function card(c) {
    const box = el('details', 'thing');
    box.open = !!c.open;
    const line = el('span', 'w');
    line.append(el('span', 't', c.title));
    if (c.line) line.append(el('span', 'line', c.line));
    const top = el('summary');
    top.append(line, el('span', 'when ' + (c.tone || ''), c.when || ''), chevron());
    const body = el('div', 'in');
    box.append(top);

    const how = c.how && c.how.length ? el('div', 'how') : null;
    const items = [...(c.menu || [])];
    if (how) {
      how.hidden = true;
      how.append(el('b', '', 'How I got here'), pairs(c.how.map(s => [s.step, s.text]), 'facts2'));
      items.unshift(['How I got here', b => { how.hidden = !how.hidden; b.textContent = how.hidden ? 'How I got here' : 'Hide how I got here'; }]);
    }
    if (items.length) box.append(menu(items));

    if (c.text) body.append(words(c.text));
    if (c.facts && c.facts.length) body.append(pairs(c.facts, 'facts2'));
    if (c.whole) body.append(el('div', 'whole', c.whole));
    if (c.next) body.append(el('p', 'next', c.next));
    // What is inside may be long: with `actsFirst` the buttons are not below it.
    const acts = c.acts && c.acts.length ? buttons(c.acts) : null;
    if (acts && c.actsFirst) body.append(acts);
    if (c.inside) {
      const room = el('div', 'room');
      body.append(room);
      let filled = false;
      const look = () => { if (box.open && !filled) { filled = true; c.inside(room); } };
      box.addEventListener('toggle', look);
      look();
    }
    if (acts && !c.actsFirst) body.append(acts);
    if (how) body.append(how);

    if (c.came) {
      const came = el('div', 'came');
      if (c.came.said) came.append(el('div', 'said', c.came.said));
      if (c.came.text) came.append(words(c.came.text, c.came.failed ? 'bad' : ''));
      const acts = el('div', 'acts');
      if (c.came.retry) acts.append(button('Try again', 'main', () => send(...c.came.retry)));
      if (c.came.undo) acts.append(button('Undo', '', async event => {
        event.target.disabled = true;
        try { await c.came.undo(); } catch (e) { sprite.banner(String(e)); event.target.disabled = false; }
      }));
      if (c.came.open) acts.append(button('Open the conversation', '', c.came.open));
      if (acts.childElementCount) came.append(acts);
      body.append(came);
    }

    // The answers, in place of which the card says how the sending goes.
    const place = el('div');
    place.setAttribute('role', 'status');
    let form = null;
    async function send(word, ids) {
      box._sending = true;
      place.replaceChildren(el('div', 'busy', 'Sending\u2026'));
      try {
        await c.answer(word, ids || []);
        box._sending = false;
      } catch (e) {
        box._sending = false;
        const again = el('div', 'acts');
        again.append(button('Try again', 'main', () => send(word, ids)), button('Cancel', 'else', () => { place.replaceChildren(...answers()); }));
        place.replaceChildren(el('p', 'wrong', 'Your answer did not get through: ' + e), again);
        return;
      }
      // What came of it is drawn with the page.
      if (c.sent) await c.sent();
    }

    function answers() {
      form = null;
      const out = [], ticked = new Set();
      const acts = el('div', 'acts');
      const draw = () => {
        acts.replaceChildren();
        if (ticked.size) {
          const ids = c.picks.map(p => p.id).filter(id => ticked.has(id));
          acts.append(button(ids.length === 1 ? 'Only this one' : 'These ' + ids.length, 'main', () => send('picked', ids)));
        } else {
          (c.choices || []).forEach(([word, label], i) => acts.append(button(cap(label || word), i === 0 && !(c.picks || []).length && !c.plain ? 'main' : '', () => send(word))));
        }
        if (c.own) acts.append(button(c.other || 'Something else\u2026', acts.childElementCount || c.quiet ? 'else' : 'main', write));
      };
      if (c.picks && c.picks.length) {
        const list = el('div', 'picks');
        for (const p of c.picks) {
          const row = el('label', 'pick'), tick = el('input');
          tick.type = 'checkbox';
          tick.onchange = () => { if (tick.checked) ticked.add(p.id); else ticked.delete(p.id); draw(); };
          row.append(tick, el('span', '', p.name));
          list.append(row);
        }
        out.push(list);
      }
      draw();
      if (acts.childElementCount) out.push(acts);
      return out;
    }

    function write() {
      const had = [...place.children];
      form = el('form', 'other');
      const text = el('textarea');
      text.rows = 1;
      text.placeholder = 'Tell Sprite in your own words';
      text.setAttribute('aria-label', 'In your own words');
      const acts = el('div', 'acts');
      const go = el('button', 'main', 'Send');
      go.type = 'submit';
      const back = () => { text.value = ''; place.replaceChildren(...had); const b = place.querySelector('.acts button:last-child'); if (b) b.focus(); };
      acts.append(go, button('Cancel', 'else', back));
      form.append(text, acts);
      form.onsubmit = event => { event.preventDefault(); const said = text.value.trim(); if (said) send(said); else text.focus(); };
      form.onkeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); back(); }
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
      };
      place.replaceChildren(form);
      text.focus();
    }

    place.append(...answers());
    if (place.childElementCount) body.append(place);
    box.append(body);
    box.addEventListener('toggle', () => { if (c.toggled) c.toggled(box.open); });
    return box;
  }

  // A page drawn from specs: a spec with a fourth part is a group, which stays
  // while only its cards change.
  function paint(col, specs) {
    fill(col, specs.map(([key, sig, make, inner]) => [key, inner ? '' : sig, make]));
    for (const [key, , , inner] of specs) if (inner) fill([...col.children].find(n => n._key === key), inner);
  }
  const group = (title, cls, specs) => specs.length ? [...h2(title), ['g:' + title, '', () => el('div', cls), specs]] : [];

  // The three pages of Box share a heading: its name, and a tab for each.
  function boxHead(here) {
    const head = el('header', 'ph'), tabs = el('div', 'tabs');
    tabs.setAttribute('role', 'group');
    tabs.setAttribute('aria-label', 'Box');
    for (const [name, label] of [['sources', 'Sources'], ['workflows', 'Workflows'], ['memory', 'Records']]) {
      const b = button(label, '', () => sprite.go(name));
      b.setAttribute('aria-pressed', String(name === here));
      tabs.append(b);
    }
    head.append(el('h1', '', 'Box'), tabs);
    return head;
  }
  const lead = text => ['lead', text, () => el('p', 'lead', text)];

  // Up and down go from one row to the next, as in any list.
  addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || event.ctrlKey || event.altKey || event.metaKey) return;
    const at = event.target.closest && event.target.closest('.calm summary, .calm .left');
    if (!at) return;
    const all = [...at.closest('.calm').querySelectorAll('summary, .left')].filter(n => n.offsetParent);
    const to = all[all.indexOf(at) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (to) { event.preventDefault(); to.focus(); }
  });

  // A few words that go away by themselves, with a way back.
  let gone = 0;
  sprite.toast = (text, undo) => {
    const t = $('toast');
    clearTimeout(gone);
    t.replaceChildren(el('span', '', text));
    if (undo) t.append(button('Undo', '', async () => {
      t.hidden = true;
      try { await undo(); } catch (e) { sprite.banner(String(e)); }
    }));
    t.hidden = false;
    gone = setTimeout(() => { t.hidden = true; }, 7000);
  };

  // What went on on a card, as a conversation: only ever by the person's choice.
  const toChat = async thread => {
    await call('card_to_conversation', { thread });
    sprite.sections.chat.open(thread);
    sprite.go('chat');
  };
  const openNote = id => { localStorage.setItem('note', id); sprite.go('notes'); };
  // Over the page: closed, the person is back where they were.
  const openOver = (thread, title) => sprite.sections.chat.over(thread, title, () => toChat(thread));

  // Groups: a heading and what is under it, a part that is folded away, and
  // rows past the first few.
  const h2 = text => [['h:' + text, '', () => el('h2', '', text)]];
  function fold(key, title, nodes, open, toggled) {
    const box = el('details', 'fold');
    box.open = open;
    const top = el('summary');
    top.append(chevron(), el('span', '', title));
    box.append(top, ...nodes);
    box.addEventListener('toggle', () => toggled(box.open));
    return box;
  }
  const count = (n, one, many) => {
    const word = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'][n] || String(n);
    return word + ' ' + (n === 1 ? one : many);
  };

  sprite.cards = { card, menu, buttons, pairs, paint, group, boxHead, lead, fill, icon, chevron, button, cap, count, h2, fold, toChat, openNote, openOver };
})();
