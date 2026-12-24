// A stand-in for the host of the bound editor (editor/BINDING.md), in plain
// JavaScript: it keeps one note in memory and can play a second writer.
// It is for the demo page and the tests; it does not merge anything. On the
// desktop the host is Sprite's Rust core (core/examples/note_host.rs shows it).
//
//   const host = SpriteMemoryHost.create([{ id, kind, level, checked, text, marks }]);
//   SpriteEditor.mountBound(element, host);
//   host.remote([{ op: "insert_text", block: "b1", offset: 0, text: "Hi " }]);
(function (global) {
  "use strict";

  function tidy(marks) {
    var sorted = marks
      .filter(function (m) { return m.end > m.start; })
      .sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : a.start - b.start; });
    var out = [];
    sorted.forEach(function (m) {
      var last = out[out.length - 1];
      if (last && last.name === m.name && last.value === m.value && m.start <= last.end) {
        last.end = Math.max(last.end, m.end);
      } else {
        out.push({ name: m.name, value: m.value, start: m.start, end: m.end });
      }
    });
    return out;
  }

  function clearMark(marks, name, start, end) {
    var out = [];
    marks.forEach(function (m) {
      if (m.name !== name || m.end <= start || m.start >= end) { out.push(m); return; }
      if (m.start < start) out.push({ name: m.name, value: m.value, start: m.start, end: start });
      if (m.end > end) out.push({ name: m.name, value: m.value, start: end, end: m.end });
    });
    return tidy(out);
  }

  function create(blocks, options) {
    var note = (blocks || []).map(function (b) {
      return { id: b.id, kind: b.kind || "paragraph", level: b.level || 0, checked: !!b.checked,
               text: b.text || "", marks: tidy(b.marks || []) };
    });
    var listeners = [];
    var log = [];
    var delay = (options && options.delay) || 0;

    function find(id) {
      for (var i = 0; i < note.length; i++) if (note[i].id === id) return note[i];
      return null;
    }
    function indexFor(place) {
      if (place === "start") return 0;
      if (place === "end" || !place) return note.length;
      var id = place.after !== undefined ? place.after : place.before;
      for (var i = 0; i < note.length; i++) {
        if (note[i].id === id) return place.after !== undefined ? i + 1 : i;
      }
      return note.length;
    }

    function applyOne(e) {
      var b = e.block !== undefined ? find(e.block) : null;
      switch (e.op) {
        case "insert_text":
          if (!b) return;
          b.text = b.text.slice(0, e.offset) + e.text + b.text.slice(e.offset);
          // A mark grows when text lands inside it or right after it.
          b.marks = b.marks.map(function (m) {
            var n = e.text.length;
            if (e.offset <= m.start) return { name: m.name, value: m.value, start: m.start + n, end: m.end + n };
            if (e.offset <= m.end) return { name: m.name, value: m.value, start: m.start, end: m.end + n };
            return m;
          });
          return;
        case "delete_text":
          if (!b) return;
          b.text = b.text.slice(0, e.offset) + b.text.slice(e.offset + e.len);
          b.marks = tidy(b.marks.map(function (m) {
            var cut = function (at) { return at <= e.offset ? at : Math.max(e.offset, at - e.len); };
            return { name: m.name, value: m.value, start: cut(m.start), end: cut(m.end) };
          }));
          return;
        case "set_mark":
          if (!b) return;
          b.marks = tidy(clearMark(b.marks, e.name, e.start, e.end)
            .concat([{ name: e.name, value: e.value, start: e.start, end: e.end }]));
          return;
        case "clear_mark":
          if (b) b.marks = clearMark(b.marks, e.name, e.start, e.end);
          return;
        case "insert_block":
          note.splice(indexFor(e.at), 0, { id: e.id, kind: e.kind || "paragraph", level: e.level || 0,
            checked: !!e.checked, text: e.text || "", marks: tidy(e.marks || []) });
          return;
        case "delete_block":
          note = note.filter(function (other) { return other.id !== e.block; });
          return;
        case "move_block":
          if (!b) return;
          note = note.filter(function (other) { return other.id !== e.block; });
          note.splice(indexFor(e.at), 0, b);
          return;
        case "set_kind":
          if (b) { b.kind = e.kind; b.level = e.level || 0; }
          return;
        case "set_checked":
          if (b) b.checked = !!e.checked;
          return;
      }
    }

    var nextId = 1;
    return {
      // ── The NoteHost interface ──
      open: function () { return JSON.parse(JSON.stringify(note)); },
      apply: function (edits) {
        edits.forEach(function (e) { applyOne(e); log.push(e); });
        if (delay > 0) return new Promise(function (done) { setTimeout(done, delay); });
      },
      subscribe: function (listener) {
        listeners.push(listener);
        return function () { listeners = listeners.filter(function (l) { return l !== listener; }); };
      },

      // ── For the demo and the tests ──
      /** A second writer: change the note and tell the editor. */
      remote: function (edits) {
        var copy = JSON.parse(JSON.stringify(edits));
        copy.forEach(function (e) {
          if (e.op === "insert_block" && !e.id) e.id = "remote-" + nextId++;
          applyOne(e);
        });
        listeners.slice().forEach(function (l) { l(copy); });
        return copy;
      },
      /** The note as the host holds it. */
      blocks: function () { return JSON.parse(JSON.stringify(note)); },
      /** Every edit the editor sent, oldest first. */
      sent: function () { return log.slice(); },
      clearSent: function () { log.length = 0; },
    };
  }

  global.SpriteMemoryHost = { create: create };
})(typeof globalThis !== "undefined" ? globalThis : window);
