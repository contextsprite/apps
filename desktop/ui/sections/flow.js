// A workflow's diagram. The box lays it out (boxes for states, arrows for
// exits, top to bottom) and this draws it as the phone and the box's own
// picture do: pictures and colour tell the kinds apart, not shapes. A machine
// workflow has no layout from the box, so its steps are laid out here as one
// column. Colours are in workflows.css: the page allows no styles from script.
(() => {
  const NS = 'http://www.w3.org/2000/svg';
  const node = (tag, attrs, text) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    return n;
  };
  const r = v => String(Math.round(v * 10) / 10);
  // Words, with the room they have: the box measured them in another typeface.
  const words = (cls, x, y, text, room) => {
    const t = node('text', { x: r(x), y: r(y) }, text);
    if (cls) t.setAttribute('class', cls);
    t.dataset.room = r(room);
    return t;
  };

  // A picture for a kind of state, exit or action: lines in a box of 16.
  // Each part is [tag, attributes].
  const circle = [['circle', { cx: 8, cy: 8, r: 6.2 }]];
  const clock = [...circle, ['path', { d: 'M8 4.6V8l2.4 1.6' }]];
  const loop = [['path', { d: 'M13.2 6.5A5.6 5.6 0 0 0 3 6.2M2.8 9.5A5.6 5.6 0 0 0 13 9.8' }], ['path', { d: 'M3 3.2v3h3M13 12.8v-3h-3' }]];
  const bolt = [['path', { d: 'M9 1.8L3.6 9h3.6L6.6 14.2 12.4 7H8.6z' }]];
  const question = [...circle, ['path', { d: 'M6.3 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.3M8 11.4v.1' }]];
  const page = [['path', { d: 'M4 2h6l2.5 2.5V14H4zM6 7h4.5M6 10h4.5' }]];
  const bell = [['path', { d: 'M4 11V7.5a4 4 0 0 1 8 0V11l1.2 1.4H2.8zM6.8 14.2h2.4' }]];
  const GLYPHS = {
    wait: clock, time: clock, timer: clock, stale: clock,
    poll: loop, stay: loop,
    gate: question, approve: question,
    think: [['path', { d: 'M8 1.8l1.5 4.7L14.2 8l-4.7 1.5L8 14.2 6.5 9.5 1.8 8l4.7-1.5z' }]],
    action: bolt, call: bolt, do: bolt, start: bolt, run: bolt,
    ssh: [['path', { d: 'M2.5 3.5h11v9h-11zM5 7l2 1.6L5 10.2M8.6 10.4h2.4' }]],
    end: [...circle, ['path', { d: 'M5.2 8.2l2 2 3.6-4' }]],
    yes: [['path', { d: 'M3 8.4l3.2 3.2L13 4.8' }]],
    no: [['path', { d: 'M4 4l8 8M12 4l-8 8' }]],
    item: [['path', { d: 'M8 2v7M5 6.4l3 3 3-3M2.5 10v3h11v-3' }]],
    reply: [['path', { d: 'M2.5 3.5h11v7H7l-3 2.6v-2.6H2.5z' }]],
    check: [['circle', { cx: 7, cy: 7, r: 4.2 }], ['path', { d: 'M10.2 10.2l3.4 3.4' }]],
    tell: bell,
    note: page, read: page,
    set: [['path', { d: 'M3.5 6h9M3.5 10h9' }]],
    always: [['path', { d: 'M8 2.5v10M4.5 9L8 12.5 11.5 9' }]],
    broken: [['path', { d: 'M8 2.2L14.2 13H1.8zM8 6.4v3.2M8 11.4v.1' }]],
  };

  // The picture with its top left corner at (x, y).
  function icon(kind, x, y) {
    const g = node('g', { class: 'ic', transform: 'translate(' + r(x) + ' ' + r(y) + ')' });
    for (const [tag, attrs] of GLYPHS[kind] || []) g.append(node(tag, attrs));
    return g;
  }

  // An arrowhead at (x, y), pointing the way the line came from `from`.
  function head(x, y, from) {
    const dx = x - from[0], dy = y - from[1];
    const len = Math.max(Math.hypot(dx, dy), 0.001);
    const ux = dx / len, uy = dy / len;
    const bx = x - ux * 9, by = y - uy * 9;
    return node('path', { class: 'head', d: 'M' + r(x) + ',' + r(y) + ' L' + r(bx - uy * 4.5) + ',' + r(by + ux * 4.5) + ' L' + r(bx + uy * 4.5) + ',' + r(by - ux * 4.5) + ' z' });
  }

  // The diagram as an SVG element, or null when there is nothing to draw.
  // `g` is as the box sends it: width, height, start, start_box [x, y, w, h],
  // nodes (lines as [kind, text]) and edges (points as [x, y]).
  function draw(g, name) {
    if (!g || !(g.width > 0) || !(g.height > 0) || !Array.isArray(g.nodes)) return null;
    const svg = node('svg', { class: 'flow', viewBox: '0 0 ' + r(g.width) + ' ' + r(g.height), role: 'img', 'aria-label': 'Diagram of the workflow' + (name ? ' ' + name : '') });
    svg.dataset.width = g.width;
    svg.dataset.height = g.height;

    // The start box: a heading, then its lines, all from the same left edge.
    const [sx, sy, sw, sh] = g.start_box || [0, 0, 0, 0];
    const start = node('g', { class: 'start' });
    const first = g.nodes[0];
    if (first && sw > 0) {
      const x1 = sx + sw / 2, y1 = sy + sh, x2 = first.x + first.w / 2, y2 = first.y, my = (y1 + y2) / 2;
      start.append(node('path', { class: 'edge', d: 'M' + r(x1) + ',' + r(y1) + ' C' + r(x1) + ',' + r(my) + ' ' + r(x2) + ',' + r(my) + ' ' + r(x2) + ',' + r(y2) }), head(x2, y2, [x2, my]));
    }
    if (sw > 0) {
      start.append(node('rect', { x: r(sx), y: r(sy), width: r(sw), height: r(sh), rx: 12 }), icon('start', sx + 16, sy + 12),
        words('h', sx + 40, sy + 24, 'STARTS', sw - 56));
      (g.start || []).forEach((line, i) => {
        const text = i === 0 && line.startsWith('Starts ') ? line.slice(7) : line;
        start.append(words('', sx + 40, sy + 44 + 16 * i, text, sw - 56));
      });
    }
    svg.append(start);

    // Arrows under the boxes.
    const edges = (g.edges || []).filter(e => Array.isArray(e.points) && e.points.length >= 4);
    for (const e of edges) {
      const p = e.points;
      let d = 'M' + r(p[0][0]) + ',' + r(p[0][1]);
      for (let i = 1; i + 2 < p.length; i += 3) {
        d += ' C' + r(p[i][0]) + ',' + r(p[i][1]) + ' ' + r(p[i + 1][0]) + ',' + r(p[i + 1][1]) + ' ' + r(p[i + 2][0]) + ',' + r(p[i + 2][1]);
      }
      const end = p[p.length - 1], before = p[p.length - 2];
      const arrow = node('g', { class: 'e-' + e.kind });
      arrow.append(node('path', { class: 'edge', d }), head(end[0], end[1], before));
      svg.append(arrow);
      if (e.stub) {
        const cx = end[0] + (end[0] >= before[0] ? 11 : -11);
        const stub = node('g', { class: 'stub' });
        stub.append(node('circle', { cx: r(cx), cy: r(end[1]), r: 10 }), icon('yes', cx - 8, end[1] - 8));
        svg.append(stub);
      }
    }

    // The states. Columns: the picture at 16, the words at 40. Rows: every 16.
    for (const n of g.nodes) {
      const ix = n.x + 16, tx = n.x + 40;
      const box = node('g', { class: 'node k-' + n.kind + (n.live > 0 ? ' live' : '') });
      box.dataset.id = n.id;
      box.append(node('rect', { class: 'ground', x: r(n.x), y: r(n.y), width: r(n.w), height: r(n.h), rx: 12 }),
        node('rect', { class: 'card', x: r(n.x), y: r(n.y), width: r(n.w), height: r(n.h), rx: 12 }),
        icon(n.icon || n.kind, ix, n.y + 16),
        words('t', tx, n.y + 29, n.title, n.w - 56),
        words('w', tx, n.y + 48, n.waits, n.w - 56));
      if (n.lines && n.lines.length) {
        box.append(node('line', { x1: r(ix), y1: r(n.y + 64), x2: r(n.x + n.w - 16), y2: r(n.y + 64) }));
        const lines = node('g', { class: 'lines' });
        n.lines.forEach(([kind, text], i) => {
          const top = n.y + 76 + 16 * i;
          if (kind) lines.append(icon(kind, ix, top - 1));
          lines.append(words('l', tx, top + 11, text, n.w - 56));
        });
        box.append(lines);
      }
      if (n.live > 0) {
        box.append(node('circle', { class: 'badge', cx: r(n.x + n.w), cy: r(n.y), r: 11 }),
          node('text', { class: 'b', x: r(n.x + n.w), y: r(n.y + 4) }, String(n.live)));
      }
      svg.append(box);
    }

    // Labels on top.
    for (const e of edges) {
      if (!e.label || !e.label.length || !(e.lw > 0)) continue;
      const left = e.lx - e.lw / 2, top = e.ly - e.lh / 2;
      const lab = node('g', { class: 'lab e-' + e.kind });
      lab.append(node('rect', { x: r(left), y: r(top), width: r(e.lw), height: r(e.lh), rx: 8 }));
      e.label.forEach((line, i) => {
        const row = top + 8 + 16 * i;
        const done = line.startsWith('⚡ ');
        if (i === 0) lab.append(icon(e.kind, left + 8, row));
        else if (done) {
          const did = node('g', { class: 'do' });
          did.append(icon('do', left + 8, row));
          lab.append(did);
        }
        lab.append(words('', left + 32, row + 12, done ? line.slice(2) : line, e.lw - 40));
      });
      svg.append(lab);
    }
    return svg;
  }

  // Words to lines of at most `width` characters; past `max` lines the last ends in an ellipsis.
  function wrap(text, width, max) {
    const lines = [];
    for (let word of String(text).split(/\s+/).filter(Boolean)) {
      // A word longer than a line (a path, a command) is cut into lines.
      while (word.length > width) {
        lines.push(word.slice(0, width));
        word = word.slice(width);
      }
      const last = lines[lines.length - 1];
      if (last != null && last.length + 1 + word.length <= width) lines[lines.length - 1] = last + ' ' + word;
      else lines.push(word);
    }
    if (lines.length > max) {
      lines.length = max;
      lines[max - 1] = lines[max - 1].slice(0, width - 2) + ' …';
    }
    return lines;
  }

  // A machine workflow as a diagram: what starts it, then its steps in one
  // column, on the box's measures. `here` is the step a run is at, or -1.
  const TITLES = { read: 'Read', run: 'Run', ssh: 'Run on another machine', approve: 'Your yes', tell: 'Tell Sprite', broken: 'Broken' };
  function steps(trigger, lines, here) {
    const START_W = 380, NODE_W = 240, PAD = 40;
    const start = wrap(trigger, 48, 4);
    const startH = 48 + 16 * Math.max(start.length, 1);
    const width = START_W + 2 * PAD;
    const x = (width - NODE_W) / 2, mid = width / 2;
    const nodes = [], edges = [];
    let y = PAD + startH + 72;
    lines.forEach((l, n) => {
      const text = wrap(l.text, 28, 4).map(t => ['', t]);
      const h = 76 + 16 * text.length + 12;
      if (n > 0) {
        const from = nodes[n - 1].y + nodes[n - 1].h;
        edges.push({ kind: 'always', label: [], stub: false, lx: 0, ly: 0, lw: 0, lh: 0,
          points: [[mid, from], [mid, from + 16], [mid, y - 16], [mid, y]] });
      }
      nodes.push({ id: String(n), kind: l.kind === 'approve' ? 'gate' : 'action', icon: GLYPHS[l.kind] ? l.kind : '', title: TITLES[l.kind] || 'Step',
        waits: 'step ' + (n + 1) + ' of ' + lines.length, lines: text, x, y, w: NODE_W, h, live: n === here ? 1 : 0 });
      y += h + 48;
    });
    const bottom = nodes.length ? y - 48 : PAD + startH;
    return { width, height: bottom + PAD, start, start_box: [PAD, PAD, START_W, startH], nodes, edges };
  }

  // Words stay inside their box: a little too long and they are set a little
  // tighter, much too long and they are cut short. Needs the picture on the page.
  function keepInside(svg) {
    for (const t of svg.querySelectorAll('text[data-room]')) {
      const room = Number(t.dataset.room);
      if (!(room > 0) || t.getComputedTextLength() <= room) continue;
      let text = t.textContent;
      while (text.length > 1 && t.getComputedTextLength() > room * 1.12) {
        text = text.slice(0, -2);
        t.textContent = text + '…';
      }
      if (t.getComputedTextLength() > room) {
        t.setAttribute('textLength', r(room));
        t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
      }
    }
  }

  // The diagram in its place on a page: as wide as the pane lets it be, never
  // larger than drawn, and never so small it cannot be read (then it scrolls
  // sideways). Null when there is nothing to draw.
  function figure(g, name) {
    const svg = draw(g, name);
    if (!svg) return null;
    const holder = el('div', 'flow-holder');
    holder.append(svg);
    let tidy = false;
    const fit = () => {
      const room = holder.clientWidth;
      if (!room) return;
      const scale = Math.max(Math.min(room / g.width, 1), 0.85);
      svg.setAttribute('width', r(g.width * scale));
      svg.setAttribute('height', r(g.height * scale));
      if (!tidy) { tidy = true; keepInside(svg); }
    };
    svg.setAttribute('width', r(g.width));
    svg.setAttribute('height', r(g.height));
    if (window.ResizeObserver) new ResizeObserver(fit).observe(holder);
    requestAnimationFrame(fit);
    return holder;
  }

  sprite.flow = { draw, steps, figure, wrap };
})();
