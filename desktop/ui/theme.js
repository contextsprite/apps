// The look follows the system. Every colour on screen comes from the
// `--sprite-` variables in app.css. Without anything from here they follow
// the system's light or dark setting and its accent colour. On Omarchy the
// app sends the colours of the theme in use, and again when it changes.
(() => {
  const root = document.documentElement;

  // Whether a `#rrggbb` colour is a dark one.
  const dark = hex => {
    const n = parseInt((hex || '').slice(1, 7), 16);
    if (Number.isNaN(n)) return true;
    return 0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255) < 128;
  };

  function apply(t) {
    const c = t.omarchy;
    const set = (name, value) => value ? root.style.setProperty(name, value) : root.style.removeProperty(name);
    root.dataset.os = t.os;
    root.dataset.look = c ? 'omarchy' : 'system';
    set('--sprite-background', c && c.background);
    set('--sprite-surface', c && c.lighter_background);
    set('--sprite-text', c && c.foreground);
    set('--sprite-accent', c && c.accent);
    set('--sprite-danger', c && c.red);
    set('--sprite-radius', c && t.rounding != null ? Math.min(t.rounding, 14) + 'px' : '');
    set('color-scheme', c ? ((c.mode ? c.mode === 'dark' : dark(c.background)) ? 'dark' : 'light') : '');
  }

  sprite.call('theme').then(apply, () => {});
  window.__TAURI__.event.listen('theme', event => apply(event.payload));
})();
