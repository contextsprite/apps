// A call: talking with Sprite out loud, in one conversation. While the
// conversation is open the call fills its pane, or sits above the composer;
// away from it, it is docked beside the areas, above the conversations.
// One call at a time.
(() => {
  const { call } = sprite;
  const chat = () => sprite.sections.chat;
  // The call that is on: its conversation, how it stands, what was last said.
  let on = null;
  let why = '';       // why the last one failed

  const WORDS = { connecting: 'Connecting', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };

  function here() { return !!on && sprite.current === 'chat' && chat().thread() === on.thread; }

  function clock() {
    const s = on ? Math.floor((Date.now() - on.began) / 1000) : 0;
    return [Math.floor(s / 60), s % 60].map(n => String(n).padStart(2, '0')).join(':');
  }

  function mark() {
    const inPane = here();
    $('call-view').hidden = !(inPane && on.full);
    $('call-strip').hidden = !(inPane && !on.full);
    $('call-dock').hidden = !on || inPane;
    $('messages').hidden = inPane && on.full;
    // One call at a time: while one is on there is no starting another.
    $('call-go').hidden = !!on;
    if (!on) return;
    const state = on.muted && on.state === 'listening' ? 'Microphone off' : WORDS[on.state] + (on.muted ? ', microphone off' : '');
    for (const n of document.querySelectorAll('.call-state')) n.textContent = state;
    for (const n of document.querySelectorAll('.call-clock')) n.textContent = clock();
    for (const b of document.querySelectorAll('[data-call=mute]')) {
      b.setAttribute('aria-pressed', on.muted);
      if (b.dataset.words !== undefined) b.textContent = on.muted ? 'Unmute' : 'Mute';
      else { b.title = on.muted ? 'Unmute' : 'Mute'; b.setAttribute('aria-label', b.title); }
    }
    const cap = $('call-caption');
    cap.textContent = on.caption;
    cap.classList.toggle('mine', on.mine);
    $('call-dock-name').textContent = on.title();
  }

  async function start() {
    if (on) return;
    const before = chat().thread();
    let thread;
    try { thread = await chat().keep(); } catch (e) { return sprite.banner(String(e)); }
    on = {
      thread, made: before === null, said: false, state: 'connecting', muted: false, full: true, caption: '', mine: false, began: Date.now(),
      title: () => chat().title(thread),
    };
    why = '';
    mark();
    try {
      await call('call_start', { thread });
    } catch (e) {
      over();
      sprite.banner(String(e), ['Try again', start]);
    }
  }

  // The call is over: nothing of it stays on the page, and a conversation
  // made for it in which nothing was said is not kept.
  function over() {
    const was = on;
    on = null;
    mark();
    if (was && was.made && !was.said) chat().drop(was.thread);
    else if (was) chat().news();
  }

  function told(event) {
    if (!on) return;
    const t = event.payload || {};
    if (t.kind === 'ready') { if (on.state === 'connecting') on.state = 'listening'; on.began = Date.now(); }
    else if (t.kind === 'listening' || t.kind === 'thinking' || t.kind === 'speaking') on.state = t.kind;
    else if (t.kind === 'heard') { on.caption = t.text; on.mine = true; if (t.last) { on.said = true; chat().news(); } }
    else if (t.kind === 'said') { on.caption = t.text; on.mine = false; chat().news(); }
    else if (t.kind === 'cut') { on.state = 'listening'; on.caption = ''; }
    else if (t.kind === 'failed') why = t.why || 'The call failed.';
    else if (t.kind === 'ended') {
      over();
      if (why) sprite.banner(why, ['Call again', start]);
      return;
    }
    mark();
  }

  const does = {
    mute() { if (!on) return; on.muted = !on.muted; call('call_mute', { on: on.muted }).catch(e => sprite.banner(String(e))); mark(); },
    end() { if (!on) return; call('call_end').catch(e => sprite.banner(String(e))); over(); },
    fold() { if (!on) return; on.full = !on.full; mark(); if (!on.full) $('messages').scrollTop = $('messages').scrollHeight; },
    back() { if (!on) return; chat().go(on.thread); },
  };
  document.addEventListener('click', event => {
    const b = event.target instanceof Element ? event.target.closest('[data-call]') : null;
    if (b && does[b.dataset.call]) does[b.dataset.call]();
  });
  $('call-go').onclick = start;
  // Escape stops the voice, when nothing else is open to close.
  addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !on || on.state !== 'speaking' || document.querySelector('dialog[open], .overlay:not([hidden]), .pop:not([hidden])')) return;
    call('call_interrupt').catch(() => {});
    on.state = 'listening'; on.caption = '';
    mark();
  });

  window.__TAURI__.event.listen('call', told);
  setInterval(() => { if (on) for (const n of document.querySelectorAll('.call-clock')) n.textContent = clock(); }, 500);

  // Sprite, drawn in its own colours on any ground: it leans in to listen,
  // looks up to think, and its mouth moves while it speaks.
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  function paint() {
    if (!on) return;
    for (const c of document.querySelectorAll('canvas.call-face')) {
      if (c.closest('[hidden]')) continue;
      const g = c.getContext('2d');
      const t = still.matches ? 0 : Date.now() / 1000, wave = Math.sin(t * 3), beat = wave > 0 ? 1 : 0;
      const sit = on.state === 'connecting' || (on.muted && on.state === 'listening');
      const listen = on.state === 'listening' && !sit, think = on.state === 'thinking', talk = on.state === 'speaking';
      const ink = '#143c35', mint = '#84e1af', light = '#bcf7cd', gold = '#ffb851';
      const box = (x, y, w, h, k = ink) => { g.fillStyle = k; g.fillRect(x, y, w, h); };
      g.clearRect(0, 0, 40, 40); g.save(); g.translate(listen ? 2 : 0, sit ? 4 : think ? -2 + Math.round(wave * 2) : beat);
      box(19, 7, 2, 6); box(13, 5, 5, 3); box(15, 7, 5, 2); box(14, 6, 3, 1, mint); box(21, 4 + beat, 6, 4); box(20, 7, 5, 2); box(22, 5 + beat, 4, 2, gold);
      for (const x of [12, 23]) { box(x, sit ? 27 : 29, 6, 4); box(x + 1, sit ? 28 : 30, 4, 2, mint); }
      box(12, 11, 16, 20); box(9, 13, 22, 16); box(7, 16, 26, 10); box(13, 12, 14, 18, mint); box(10, 14, 20, 14, mint); box(8, 17, 24, 8, mint); box(13, 13, 13, 2, light); box(10, 15, 4, 2, light);
      const x = listen ? 2 : think ? -2 : 0, y = think ? -2 : 0; box(11 + x, 16 + y, 18, 9); box(10 + x, 18 + y, 20, 5);
      for (const eye of [14, 23]) { const blink = sit || t % 4 > 3.83; box(eye + x, blink ? 20 + y : 18 + y, 3, blink ? 1 : 4, light); }
      if (talk) box(18, 22, 4, 1 + Math.round(1 + Math.sin(t * 16)), gold);
      for (const side of [0, 1]) { const h = side && talk ? 15 + beat * 2 : listen ? 18 : 23; box(side ? 30 : 4, h, 6, 6); box(side ? 31 : 5, h + 1, 4, 4, mint); }
      if (think) for (let k = 0; k < 3; k++) box(29 + k * 3, 10 - (Math.floor(t * 4) % 3 === k ? 2 : 0), 2, 2, ink);
      g.restore();
    }
  }
  setInterval(paint, 83);

  sprite.voice = { mark, on: () => on && on.thread };
  mark();
})();
