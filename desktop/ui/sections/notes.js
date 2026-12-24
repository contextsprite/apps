// Notes: the editor fills #notes-root. Until it does, Ctrl+N here tells
// whoever listens on that element that a new note was asked for.
sprite.section('notes', {
  fresh() { $('notes-root').dispatchEvent(new CustomEvent('sprite:new-note')); },
});
