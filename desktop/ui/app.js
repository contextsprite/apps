// The window: a claim form, then the sections. Every call goes to the Rust
// side, which asks the shared core; nothing here talks to the box.
//
// A section is a pair of files under sections/: its .js calls
// `sprite.section(name, { show, hide, fresh })`, where `show` runs when the
// section comes into view, `hide` when it leaves, and `fresh` on Ctrl+N.
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

const STRIPS = {
  dashboard: () => ['Today', new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })],
  workflows: () => ['Workflows', ''],
  work: () => ['Work', 'On this machine'],
  settings: () => ['Settings', ''],
};

const sprite = {
  call: window.__TAURI__.core.invoke,
  order: ['dashboard', 'chat', 'notes', 'memory', 'work', 'sources', 'workflows', 'settings'],
  sections: {},
  current: '',
  ready: false,    // paired, and the box is open and in reach
  state: {},       // what `start` last said
  section(name, hooks) { this.sections[name] = hooks; },

  go(name) {
    if (!this.order.includes(name)) return;
    dismissAsk(false);
    const from = this.sections[this.current];
    if (this.current !== name && from && from.hide) from.hide();
    this.current = name;
    localStorage.setItem('section', name);
    for (const each of this.order) $('s-' + each).hidden = each !== name;
    for (const button of $('sections').querySelectorAll('button')) {
      const on = button.dataset.section === name;
      button.classList.toggle('on', on);
      if (on) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    const strip = $('pane-strip');
    const info = STRIPS[name];
    strip.hidden = !info;
    if (info) {
      const [title, sub] = info();
      $('pane-title').textContent = title;
      $('pane-sub').textContent = sub;
      $('pane-sub').hidden = !sub;
      $('pane-state').textContent = '';
    }
    const to = this.sections[name];
    // The keyboard is in the section now: Tab reaches its first row, and
    // Page Down and End scroll it.
    $('s-' + name).focus();
    // What is on this machine needs no box.
    if (!this.ready) { if (to && to.local && to.show) to.show(); return; }
    // What went wrong in the section left behind is not said in the next one.
    this.banner('');
    if (to && to.show) to.show();
  },

  // A row that opens something: by a click, or Enter when it is reached with Tab.
  pick(row, on, open) {
    row.classList.add('pick');
    row.classList.toggle('on', on);
    row.tabIndex = 0;
    row.onclick = open;
    row.onkeydown = event => { if (event.key === 'Enter' && event.target === row) open(); };
    return row;
  },

  banner(text, action) {
    const b = $('banner');
    b.hidden = !text;
    b.textContent = text;
    if (text && action) {
      const button = el('button', '', action[0]);
      button.onclick = action[1];
      b.append(button);
    }
  },

  // "2 hours ago", from seconds since 1970; empty for never.
  ago(at) {
    if (!at) return '';
    const s = Math.max(0, Date.now() / 1000 - at);
    if (s < 90) return 'just now';
    for (const [size, word] of [[86400, 'day'], [3600, 'hour'], [60, 'minute']]) {
      if (s >= size) { const n = Math.round(s / size); return n + ' ' + word + (n === 1 ? '' : 's') + ' ago'; }
    }
  },

  // A list of rows, or a line saying there are none.
  list(rows, none) {
    if (!rows.length) return el('p', 'empty', none);
    const list = el('ul', 'list');
    list.append(...rows);
    return list;
  },

  // One row: a title, a smaller line under it, and what stands at the end.
  item(title, under, ...end) {
    const item = el('li', under ? 'two' : '');
    const text = el('div', 'text', title);
    if (under) text.append(el('small', '', under));
    item.append(text);
    if (end.length) { const tail = el('span', 'end'); tail.append(...end); item.append(tail); }
    return item;
  },
};
window.sprite = sprite;

let again = 0;          // the timer that looks at a locked or unreachable box again

async function begin() {
  let state;
  clearTimeout(again);
  try { state = await sprite.call('start'); } catch (e) { state = { paired: true, error: String(e) }; }
  sprite.state = state;
  sprite.ready = false;
  $('claim').hidden = state.paired;
  $('app').hidden = !state.paired;
  $('unkept').hidden = state.kept !== false;
  if (!state.paired) return $('join-addr').focus();
  if (!sprite.current) {
    const saved = localStorage.getItem('section');
    sprite.go(sprite.order.includes(saved) ? saved : 'dashboard');
  }
  if (state.needs_keys && !state.error) {
    // Joined while the box was locked: the keys come once another device opens it.
    sprite.banner('Waiting for one of your other devices to open Sprite.');
    return setTimeout(begin, 4000);
  }
  sprite.banner(state.error ? state.error : state.locked ? 'The box is locked.' : '', state.locked && !state.error ? ['Unlock', unlockBox] : null);
  // Out of reach, or locked where this desktop may not open it by itself
  // (or was told not to): look again, in case the box comes back or another
  // device opens it.
  if (state.locked || state.error) { again = setTimeout(begin, 10000); return; }
  sprite.ready = true;
  sprite.go(sprite.current);
}
sprite.begin = begin;

async function unlockBox() {
  clearTimeout(again);
  try { await sprite.call('unlock'); } catch (e) {
    // Keep looking: the box may come back, and then this desktop opens it by itself.
    sprite.banner(String(e), ['Try again', unlockBox]);
    again = setTimeout(begin, 10000);
    return;
  }
  begin();
}

// ---- the sidebar and the keyboard ----

for (const name of sprite.order) $('s-' + name).tabIndex = -1;
for (const button of $('sections').querySelectorAll('button')) button.onclick = () => sprite.go(button.dataset.section);

// Ctrl+N: a new note in Notes, a new thread anywhere else.
function fresh() {
  dismissAsk(false);
  const here = sprite.sections[sprite.current];
  if (here && here.fresh) return here.fresh();
  sprite.go('chat');
  sprite.sections.chat.fresh();
}

// ---- Interface scale (Ctrl +, Ctrl -, Ctrl 0), remembered in config ----

const SCALE_STEPS = [1.0, 1.1, 1.25, 1.4, 1.6];
const SCALE_DEFAULT = 1.25;

function snapScale(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SCALE_DEFAULT;
  return SCALE_STEPS.reduce((best, step) =>
    Math.abs(step - value) < Math.abs(best - value) ? step : best, SCALE_DEFAULT);
}

let zoomLevel = SCALE_DEFAULT;

function recordScale(level) {
  zoomLevel = snapScale(level);
  sprite.scale = zoomLevel;
  document.documentElement.dataset.scale = String(zoomLevel);
}

async function initZoom() {
  recordScale(SCALE_DEFAULT);
  try {
    const saved = await sprite.call('zoom_get');
    if (typeof saved === 'number' && saved > 0) recordScale(saved);
  } catch {}
}

async function setZoom(next) {
  const snapped = snapScale(next);
  recordScale(snapped);
  try {
    const saved = await sprite.call('zoom_set', { level: snapped });
    if (typeof saved === 'number' && saved > 0) recordScale(saved);
  } catch {}
  return zoomLevel;
}

function stepZoom(delta) {
  const idx = SCALE_STEPS.indexOf(snapScale(zoomLevel));
  const next = SCALE_STEPS[Math.min(SCALE_STEPS.length - 1, Math.max(0, idx + delta))];
  return setZoom(next);
}

sprite.scaleSteps = SCALE_STEPS;
sprite.scaleDefault = SCALE_DEFAULT;
sprite.scale = zoomLevel;
sprite.setScale = setZoom;

// ---- Ask overlay (Ctrl K) ----

let askReturnFocus = null;

function openAsk() {
  if (!$('ask-overlay').hidden) return;
  askReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  $('sidebar').inert = true;
  $('content').inert = true;
  $('ask-overlay').hidden = false;
  $('ask').focus();
  $('ask').select();
}

function dismissAsk(restore = true) {
  if ($('ask-overlay').hidden) return;
  $('ask-overlay').hidden = true;
  $('sidebar').inert = false;
  $('content').inert = false;
  const target = askReturnFocus;
  askReturnFocus = null;
  if (!restore) return;
  if (target && target.isConnected && !target.closest('[hidden]')) target.focus();
  else if (sprite.current) $('s-' + sprite.current).focus();
}

const closeAsk = () => dismissAsk(true);

document.addEventListener('focusin', event => {
  if (!$('ask-overlay').hidden && !$('ask-overlay').contains(event.target)) {
    $('ask').focus();
  }
});

addEventListener('keydown', event => {
  if (!$('ask-overlay').hidden) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      return void closeAsk();
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      $('ask').focus();
      return;
    }
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === '=' || key === '+') { event.preventDefault(); return void stepZoom(1); }
  if (key === '-' || key === '_') { event.preventDefault(); return void stepZoom(-1); }
  if (key === '0') { event.preventDefault(); return void setZoom(SCALE_DEFAULT); }
  if (event.shiftKey || $('app').hidden) return;
  if (key >= '1' && key <= String(sprite.order.length)) sprite.go(sprite.order[key - 1]);
  else if (key === 'n') fresh();
  else if (key === 'k') { if ($('ask-overlay').hidden) openAsk(); else closeAsk(); }
  else return;
  event.preventDefault();
});

// The quick question goes to the main conversation, and Chat shows the answer.
$('ask-form').onsubmit = async event => {
  event.preventDefault();
  const text = $('ask').value.trim();
  if (!text || !sprite.ready) return;
  $('ask').value = '';
  dismissAsk(false);
  sprite.go('chat');
  sprite.sections.chat.ask(text);
};
$('ask-overlay').onclick = event => { if (event.target === $('ask-overlay')) closeAsk(); };

// ---- joining a Sprite the person already has ----

const swap = claim => { $('join-form').hidden = claim; $('claim-form').hidden = !claim; $(claim ? 'person' : 'join-addr').focus(); };
$('to-claim').onclick = () => swap(true);
$('to-join').onclick = () => swap(false);

$('join-form').onsubmit = async event => {
  event.preventDefault();
  $('join-error').hidden = true;
  $('do-join').disabled = true;
  try { await sprite.call('join', { addr: $('join-addr').value, code: $('join-code').value }); }
  catch (e) { $('join-error').hidden = false; $('join-error').textContent = String(e); $('do-join').disabled = false; return; }
  $('do-join').disabled = false;
  begin();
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
    const seen = await sprite.call('look', { addr, link });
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
  try { await sprite.call('claim', claimFields()); } catch (e) { $('do-claim').disabled = false; return claimError(String(e)); }
  begin();
};

// The sections' files come after this one: start once they are all in.
addEventListener('DOMContentLoaded', () => {
  initZoom();
  begin();
});
