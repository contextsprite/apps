// The window: a claim form, then the conversations. Every call goes to the
// Rust side, which asks the shared core; nothing here talks to the box.
const call = window.__TAURI__.core.invoke;
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

let thread = '';        // '' is the main conversation
let seq = 0;            // where to wait from
let round = 0;          // which load is the latest, so an older answer is dropped
let waiting = false;
let again = 0;          // the timer that looks at a locked or unreachable box again

async function begin() {
  let state;
  clearTimeout(again);
  try { state = await call('start'); } catch (e) { state = { paired: true, error: String(e) }; }
  $('claim').hidden = state.paired;
  $('app').hidden = !state.paired;
  $('unkept').hidden = state.kept !== false;
  if (!state.paired) return $('join-addr').focus();
  $('who').textContent = state.person || '';
  $('unlock-alone').checked = state.unlocks !== false;
  if (state.needs_keys && !state.error) {
    // Joined while the box was locked: the keys come once another device opens it.
    banner('Waiting for one of your other devices to open Sprite.');
    return setTimeout(begin, 4000);
  }
  banner(state.error ? state.error : state.locked ? 'The box is locked.' : '', state.locked && !state.error ? ['Unlock', unlockBox] : null);
  // Out of reach, or locked where this desktop may not open it by itself
  // (or was told not to): look again, in case the box comes back or another
  // device opens it.
  if (state.locked || state.error) { again = setTimeout(begin, 10000); return; }
  await Promise.all([loadThreads(), loadChat()]);
  $('text').focus();
  watch();
}

function banner(text, action) {
  const b = $('banner');
  b.hidden = !text;
  b.textContent = text;
  if (text && action) {
    const button = el('button', '', action[0]);
    button.onclick = action[1];
    b.append(button);
  }
}

async function unlockBox() {
  clearTimeout(again);
  try { await call('unlock'); } catch (e) {
    // Keep looking: the box may come back, and then this desktop opens it by itself.
    banner(String(e), ['Try again', unlockBox]);
    again = setTimeout(begin, 10000);
    return;
  }
  begin();
}

// ---- joining a Sprite the person already has ----

const swap = claim => { $('join-form').hidden = claim; $('claim-form').hidden = !claim; $(claim ? 'person' : 'join-addr').focus(); };
$('to-claim').onclick = () => swap(true);
$('to-join').onclick = () => swap(false);

$('join-form').onsubmit = async event => {
  event.preventDefault();
  $('join-error').hidden = true;
  $('do-join').disabled = true;
  try { await call('join', { addr: $('join-addr').value, code: $('join-code').value }); }
  catch (e) { $('join-error').hidden = false; $('join-error').textContent = String(e); $('do-join').disabled = false; return; }
  $('do-join').disabled = false;
  begin();
};

// ---- this person's devices ----

const how = { claim: 'set the box up', code: 'joined with a code', icloud: 'joined through iCloud' };

// The device whose "Remove" was pressed once. It lets go by itself after a
// few seconds, as "Unpair this desktop" does.
let armed = '';
let disarm = 0;
function arm(id) {
  clearTimeout(disarm);
  armed = id;
  if (id) disarm = setTimeout(() => arm(''), 4000);
  loadDevices();
}

async function loadDevices() {
  let all;
  try { all = await call('devices'); } catch (e) { return devicesError(e); }
  $('device-list').replaceChildren(...all.map(d => {
    const item = document.createElement('li');
    const text = document.createElement('div');
    text.textContent = d.name || 'A device';
    const small = document.createElement('small');
    small.textContent = d.waiting
      ? 'Asks to join through iCloud. Allow it only if it is yours.'
      : (d.this ? 'This desktop · ' : '') + (how[d.how] || '');
    text.append(small);
    item.append(text);
    if (d.waiting) {
      const answers = document.createElement('span');
      answers.className = 'answers';
      for (const [word, allow] of [['Allow', true], ['Refuse', false]]) {
        const button = document.createElement('button');
        button.className = allow ? 'main' : 'quiet';
        button.textContent = word;
        button.onclick = async () => {
          for (const b of answers.children) b.disabled = true;
          devicesError('');
          try { await call('answer_device', { id: d.id, allow }); } catch (e) { devicesError(e); }
          loadDevices();
        };
        answers.append(button);
      }
      item.append(answers);
    } else if (!d.this) {
      const off = document.createElement('button');
      off.className = 'quiet';
      // The first press arms it. The list is drawn again every few seconds,
      // so which one is armed is kept outside it.
      off.textContent = armed === d.id ? 'Remove it?' : 'Remove';
      off.onclick = async () => {
        if (armed !== d.id) return arm(d.id);
        arm('');
        try { await call('remove_device', { id: d.id }); } catch (e) { devicesError(e); }
        loadDevices();
      };
      item.append(off);
    }
    return item;
  }));
}

// A device that asks to join shows up while the dialog is open.
setInterval(() => { if ($('devices').open) loadDevices(); }, 5000);

function devicesError(e) {
  $('devices-error').hidden = !e;
  $('devices-error').textContent = e ? String(e) : '';
}

$('unlock-alone').onchange = async () => {
  const box = $('unlock-alone');
  const on = box.checked;
  box.disabled = true;
  devicesError('');
  // The switch shows what was kept. A lease that could not be made or
  // dropped just now is said, and does not move the switch back.
  try {
    const now = await call('set_unlock_alone', { on });
    box.checked = now.on;
    if (now.error) devicesError((now.on ? 'It is on, but this desktop has no lease yet: ' : 'It is off, but the box was not told: ') + now.error);
  } catch (e) { box.checked = !on; devicesError(e); }
  box.disabled = false;
};

$('show-devices').onclick = () => { armed = ''; devicesError(''); $('join-code-shown').hidden = true; $('devices').showModal(); loadDevices(); };
$('close-devices').onclick = () => $('devices').close();
$('add-device').onclick = async () => {
  devicesError('');
  try {
    const made = await call('add_device');
    $('join-code-shown').hidden = false;
    $('join-code-shown').textContent = made.code + ' — type it on the new device within ten minutes.';
  } catch (e) { devicesError(e); }
};

// ---- claiming ----

const claimFields = () => ({ addr: $('addr').value, code: $('code').value, link: $('link').value, person: $('person').value });

function claimError(text) {
  $('claim-error').hidden = !text;
  $('claim-error').textContent = text || '';
}

$('look').onclick = async () => {
  claimError('');
  $('do-claim').disabled = true;
  const { addr, link } = claimFields();
  try {
    const seen = await call('look', { addr, link });
    if (seen.addr && !addr) $('addr').value = seen.addr;
    $('box-key').hidden = false;
    $('box-key').textContent = 'Box key ' + seen.box_key + ' — compare it with the box\'s log, then claim.';
    $('do-claim').disabled = false;
  } catch (e) { claimError(String(e)); }
};

for (const id of ['addr', 'link']) $(id).oninput = () => { $('do-claim').disabled = true; $('box-key').hidden = true; };

$('claim-form').onsubmit = async event => {
  event.preventDefault();
  claimError('');
  $('do-claim').disabled = true;
  try { await call('claim', claimFields()); } catch (e) { $('do-claim').disabled = false; return claimError(String(e)); }
  begin();
};

$('forget').onclick = async () => {
  if ($('forget').dataset.sure !== '1') {
    $('forget').dataset.sure = '1';
    $('forget').textContent = 'Unpair it?';
    setTimeout(() => { $('forget').dataset.sure = ''; $('forget').textContent = 'Unpair this desktop'; }, 4000);
    return;
  }
  try { await call('forget'); } catch (e) { return devicesError(e); }
  $('devices').close();
  location.reload();
};

// ---- conversations ----

async function loadThreads() {
  let all;
  try { all = await call('threads'); } catch (e) { return banner(String(e)); }
  const nav = $('threads');
  nav.replaceChildren();
  const add = (id, title, last, unread) => {
    const button = el('button', (id === thread ? 'on ' : '') + (unread ? 'unread' : ''));
    button.append(el('span', 'title', title), el('span', 'last', last || ''));
    button.onclick = () => open(id);
    nav.append(button);
  };
  add('', 'Sprite', '', false);
  for (const t of all) add(t.id, t.title || 'New thread', t.last, t.unread && t.id !== thread);
}

function open(id) {
  thread = id;
  loadThreads();
  loadChat();
  $('text').focus();
}

async function loadChat() {
  const mine = ++round;
  let page;
  try { page = await call('chat', { thread, before: 0 }); } catch (e) { return banner(String(e)); }
  if (mine !== round) return;
  seq = Math.max(seq, page.seq);
  banner(page.has_model ? '' : 'The box has no model key yet, so it cannot answer. Add one from the phone app.');
  show(page.messages);
}

function show(messages) {
  const box = $('messages');
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.replaceChildren(...messages.map(message));
  if (atEnd) box.scrollTop = box.scrollHeight;
  const busy = messages.some(m => m.thinking);
  $('stop').hidden = !busy;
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

$('composer').onsubmit = async event => {
  event.preventDefault();
  const text = $('text').value.trim();
  if (!text) return;
  $('send').disabled = true;
  try {
    await call('say', { thread, text });
    $('text').value = '';
    grow();
    await loadChat();
    $('messages').scrollTop = $('messages').scrollHeight;
  } catch (e) { banner(String(e)); }
  $('send').disabled = false;
  $('text').focus();
};

$('stop').onclick = () => call('stop', { thread }).catch(e => banner(String(e)));

$('new-thread').onclick = async () => {
  try { open((await call('new_thread')).id); } catch (e) { banner(String(e)); }
};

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
      banner('Not reaching the box: ' + e);
      await new Promise(done => setTimeout(done, 5000));
      const state = await call('start').catch(() => null);
      if (state && !state.error && !state.locked) { banner(''); await loadChat(); }
      else if (state && state.locked) { waiting = false; return begin(); }
    }
  }
}

begin();
