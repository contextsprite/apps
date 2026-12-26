// The look is Sprite's own on every desktop: every colour comes from the
// `--sprite-` tokens in app.css, which follow the system only for light or
// dark. The app says which system it is on: a Mac's window buttons need room.
sprite.call('theme').then(t => { document.documentElement.dataset.os = t.os; }, () => {});
