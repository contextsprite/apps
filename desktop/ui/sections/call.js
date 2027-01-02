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
      thread, made: before === null, said: false, state: 'connecting', muted: false, full: true, caption: '', mine: false, mind: [], began: Date.now(),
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
    else if (t.kind === 'heard') { on.caption = t.text; on.mine = true; if (t.last) { on.said = true; on.mind = []; chat().news(); } }
    // What is on Sprite's mind, for the cloud to lean toward while it thinks.
    else if (t.kind === 'shape') { on.mind.push(t); return; }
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

  // Sprite is a cloud of grains (cloud.js), one for each place the call
  // shows. What the microphone hears and what the voice says move it.
  const clouds = new Map();
  let heard = 0, spoken = 0, heardAt = 0, light = false, lookedAt = 0;
  window.__TAURI__.event.listen('call-level', event => {
    const [mic, voice] = [].concat(event.payload || 0);
    // Speech is quiet as numbers go: it is brought up to where it shows.
    heard = Math.min(1, (mic || 0) * 9); spoken = Math.min(1, (voice || 0) * 7); heardAt = performance.now();
  });
  function paint(now) {
    requestAnimationFrame(paint);
    if (!on) return;
    if (now - lookedAt > 1000) {
      // Light or dark, as the page behind it is.
      lookedAt = now;
      const [r, gr, b] = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || [0, 0, 0]).map(Number);
      light = r * .3 + gr * .6 + b * .1 > 140;
    }
    const phase = on.state === 'connecting' || (on.muted && on.state === 'listening') ? 'off' : on.state;
    const fresh = now - heardAt < 400;
    const aim = !fresh ? 0 : phase === 'speaking' ? spoken : phase === 'listening' ? heard : 0;
    for (const c of document.querySelectorAll('canvas.call-face')) {
      if (c.closest('[hidden]')) continue;
      if (!clouds.has(c)) clouds.set(c, sprite.cloud(c, c.closest('#call-view') ? 1800 : 130));
      clouds.get(c).frame(now, phase, aim, light, on.mind);
    }
  }
  requestAnimationFrame(paint);

  sprite.voice = { mark, on: () => on && on.thread };
  mark();
})();
