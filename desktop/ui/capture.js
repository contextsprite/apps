// The capture window. Ctrl+Enter saves on the box and closes; Escape closes
// without saving. A save that failed keeps the text and says why.
const sprite = { call: window.__TAURI__.core.invoke };   // theme.js asks through this
(() => {
  const $ = id => document.getElementById(id);
  const text = $('capture-text');
  const said = $('capture-said');
  let kind = window.__captureKind === 'task' ? 'task' : 'note';
  let kept = null;      // the id of a capture kept on this desktop that the box does not have yet
  let busy = false;

  function show() {
    $('capture-title').textContent = kind === 'task' ? 'Task' : 'Note';
    text.placeholder = kind === 'task' ? 'A task on each line' : 'Write a note';
  }
  function say(words, calm) {
    said.textContent = words;
    said.hidden = !words;
    said.classList.toggle('calm', !!calm);
  }
  const close = () => sprite.call('capture_close');

  async function save() {
    if (busy) return;
    busy = true;
    say('Saving…', true);
    try {
      const done = await sprite.call('capture_save', { kind, text: text.value, id: kept });
      if (done.sent) return close();
      // Kept here, not on the box: it is not written a second time.
      kept = done.id;
      text.readOnly = true;
      say('Kept on this desktop, but it did not reach the box: ' + done.why + ' Ctrl+Enter tries again. Esc closes; it goes with the next capture that gets through.');
    } catch (e) {
      say('Not saved: ' + e);
    } finally {
      busy = false;
    }
  }

  window.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); save(); }
    else if (event.key === 'Escape') { event.preventDefault(); close(); }
  });
  $('capture-form').addEventListener('submit', event => event.preventDefault());
  // The other command while this window is open turns it to that kind; the text stays.
  window.__TAURI__.event.listen('capture-kind', event => {
    if (!kept) { kind = event.payload === 'task' ? 'task' : 'note'; show(); }
    text.focus();
  });
  window.addEventListener('focus', () => text.focus());
  show();
  text.focus();
})();
