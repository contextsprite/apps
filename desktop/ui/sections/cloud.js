// Sprite on a call: a body of grains with no outline of its own, held
// together by its own gravity and carried in a slow liquid. Sound goes
// through it as ripples. Speaking gives out (warm, wide, swelling with each
// word); listening takes in (cool, gathered, drawing closer); thinking opens
// a hole in the middle that the grains go round, and now and then they
// gather into a glimpse of a shape on its mind, and let go of it again.
//
// sprite.cloud(canvas, count) gives { frame(now, phase, aim, light, mind) }:
// `phase` is listening, thinking, speaking or off; `aim` is how loud the
// sound is just now, from 0 to 1; `mind` is the shapes the box sent for what
// the person said last, each shown in turn.
sprite.cloud = (canvas, count) => {
  const g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const inks = {
    dark: [[132, 225, 175], [157, 196, 242], [255, 204, 102], [205, 250, 222], [150, 160, 255], [255, 246, 228]],
    light: [[0, 122, 84], [28, 84, 188], [196, 104, 0], [0, 138, 128], [88, 62, 196], [44, 56, 89]],
  };
  // The same cloud every time: its numbers come from one seed.
  const rnd = (() => { let x = 11; return () => (x = (x * 16807) % 2147483647) / 2147483647; })();
  const BODY = .27, HOLE = .1;

  // Each grain has its own distance from the middle that the body's gravity
  // holds it at, and is free to wander round it: so it stays a blob.
  const grains = Array.from({ length: count }, () => {
    const home = BODY * Math.pow(rnd(), .62) * (.75 + rnd() * .4), th = rnd() * 6.283;
    return {
      x: Math.cos(th) * home, y: Math.sin(th) * home, vx: 0, vy: 0, home, deep: rnd(),
      ink: rnd() < .16 ? 5 : Math.floor(rnd() * 5), beat: .7 + rnd() * 2.2, at: rnd() * 6.28,
      big: rnd() < .035, drift: (rnd() - .5) * .1, bob: .18 + rnd() * .6,
      spin: (rnd() < .5 ? -1 : 1) * (.25 + rnd() * .9), flare: 35 + rnd() * 60,
    };
  }).sort((a, b) => a.ink - b.ink);
  // Where each rests when motion is reduced, and how readily it joins a shape.
  for (const p of grains) { p.x0 = p.x; p.y0 = p.y; p.joins = Math.random(); }

  let size = 0, rings = [], lastRing = 0, level = 0, energy = 0, swell = 0, was = 0, turn = 0, glow = 1, warm = 0, give = 0, last = 0;
  // The pointer pushes the grains aside.
  let poke = null;
  canvas.addEventListener('pointermove', event => {
    const box = canvas.getBoundingClientRect();
    poke = { x: (event.clientX - box.left) / box.width - .5, y: (event.clientY - box.top) / box.height - .5, at: performance.now() };
  });
  canvas.addEventListener('pointerleave', () => { poke = null; });

  // --- Leaning toward a shape -------------------------------------------
  // A shape is a few brush strokes with an affinity. Nothing here knows any
  // shape: the strokes come from the model. Each grain is given a place on a
  // stroke, and is drawn to it as strongly as the affinity says; some never
  // join, and the rest keep the liquid's own wander.
  const num = (v, lo, hi, or) => Number.isFinite(+v) ? Math.max(lo, Math.min(hi, +v)) : or;
  // It comes as a glimpse: the shape is there for a while, then gone again.
  const GLIMPSE = 5.2, THERE = .6, CLEAR = .7;
  let form = null, lean = 0, posed = 0, since = 0, had = null, turnOf = 0;

  function curve(pts, closed) {
    if (pts.length < 2) return [pts[0]];
    const n = pts.length, at = i => closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))], out = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      for (let k = 0; k < 14; k++) {
        const u = k / 14, q = j => .5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u * u * u);
        out.push([q(0), q(1)]);
      }
    }
    out.push(closed ? out[0] : pts[n - 1]);
    return out;
  }
  const inside = (x, y, pts) => {
    let hit = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  };

  // What the model sent, made safe and fitted to the cloud's own space.
  function read(shape, zoom) {
    const parts = (Array.isArray(shape?.parts) ? shape.parts : []).slice(0, 12).map(p => {
      const raw = (Array.isArray(p?.path) ? p.path : []).filter(q => Array.isArray(q) && q.length > 1 && Number.isFinite(+q[0]) && Number.isFinite(+q[1]))
        .slice(0, 24).map(q => [num(q[0], -2, 2, 0), -num(q[1], -2, 2, 0)]);
      if (!raw.length) return null;
      if (raw.length > 2 && p.closed && Math.hypot(raw[0][0] - raw.at(-1)[0], raw[0][1] - raw.at(-1)[1]) < .02) raw.pop();
      const about = Array.isArray(p.about) && p.about.length > 1 ? [num(p.about[0], -2, 2, 0), -num(p.about[1], -2, 2, 0)] : null;
      return { pts: curve(raw, !!p.closed && raw.length > 2), fill: !!p.fill && raw.length > 2, wide: num(p.wide, .025, .6, .08), about,
        flow: num(p.flow, -1, 1, 0), sway: num(p.sway, 0, 1, 0), pulse: num(p.pulse, 0, 1, 0), turn: num(p.turn, -1, 1, 0) };
    }).filter(Boolean);
    if (!parts.length) return null;
    let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    for (const p of parts) for (const [x, y] of p.pts) { x0 = Math.min(x0, x - p.wide); x1 = Math.max(x1, x + p.wide); y0 = Math.min(y0, y - p.wide); y1 = Math.max(y1, y + p.wide); }
    const room = .72 / zoom, k = Math.min(room / Math.max(.2, x1 - x0), room / Math.max(.2, y1 - y0)), mx = (x0 + x1) / 2, my = (y0 + y1) / 2, fit = q => [(q[0] - mx) * k, (q[1] - my) * k];
    for (const p of parts) {
      p.pts = p.pts.map(fit); p.wide *= k;
      p.about = p.about ? fit(p.about) : p.pts.reduce((s, q) => [s[0] + q[0] / p.pts.length, s[1] + q[1] / p.pts.length], [0, 0]);
      p.len = [0];
      for (let i = 1; i < p.pts.length; i++) p.len.push(p.len[i - 1] + Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]));
      const long = p.len.at(-1);
      let area = long * p.wide * 2 + Math.PI * p.wide * p.wide;
      if (p.fill) {
        const xs = p.pts.map(q => q[0]), ys = p.pts.map(q => q[1]);
        p.box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        area += Math.abs(p.pts.reduce((s, q, i) => { const n = p.pts[(i + 1) % p.pts.length]; return s + q[0] * n[1] - n[0] * q[1]; }, 0)) / 2;
      }
      p.share = Math.pow(area, .8);
    }
    return { parts, affinity: num(shape.affinity, 0, 1, .6) };
  }

  const along = (p, s) => {
    const want = s * p.len.at(-1);
    let i = 1;
    while (i < p.len.length - 1 && p.len[i] < want) i++;
    if (p.pts.length < 2) return p.pts[0];
    const u = (want - p.len[i - 1]) / ((p.len[i] - p.len[i - 1]) || 1), a = p.pts[i - 1], b = p.pts[i];
    return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  };

  function take(shape, zoom, t) {
    const next = read(shape, zoom);
    if (!next) return;
    const total = next.parts.reduce((s, p) => s + p.share, 0), spots = [];
    for (let i = 0; i < grains.length; i++) {
      let pick = Math.random() * total, part = next.parts[0];
      for (const p of next.parts) { part = p; if ((pick -= p.share) <= 0) break; }
      const r = Math.sqrt(Math.random()), th = Math.random() * 6.283, spot = { part, s: Math.random(), ox: Math.cos(th) * r * part.wide, oy: Math.sin(th) * r * part.wide, in: null };
      if (part.fill && Math.random() < .8) {
        for (let k = 0; k < 12 && !spot.in; k++) {
          const x = part.box[0] + Math.random() * (part.box[2] - part.box[0]), y = part.box[1] + Math.random() * (part.box[3] - part.box[1]);
          if (inside(x, y, part.pts)) spot.in = [x, y];
        }
      }
      const q = spot.in || along(part, spot.s);
      // How much it says about the shape: the rim of a filled body says most, its inside least.
      spot.tells = 1;
      if (spot.in) { let d = 9; for (const e of part.pts) d = Math.min(d, Math.hypot(e[0] - q[0], e[1] - q[1])); spot.tells = .3 + .7 * Math.exp(-(d * d) / .0016); }
      spot.th = Math.atan2(q[1] + spot.oy, q[0] + spot.ox); spot.far = Math.hypot(q[0], q[1]);
      spots.push(spot);
    }
    // Grains take places on their own side, so the cloud shifts into the
    // shape and does not cross itself to get there.
    const order = (list, th, far) => {
      list.sort((a, b) => th(a) - th(b));
      for (let i = 0; i < list.length; i += 40) list.splice(i, 40, ...list.slice(i, i + 40).sort((a, b) => far(a) - far(b)));
      return list;
    };
    order(spots, s => s.th, s => s.far);
    order([...grains], p => Math.atan2(p.y, p.x), p => Math.hypot(p.x, p.y)).forEach((p, i) => { p.spot = spots[i]; });
    form = next; posed = since = t;
  }

  function frame(now, phase, aim, light, mind) {
    const box = canvas.getBoundingClientRect();
    if (!box.width) return;
    const want = Math.round(box.width * Math.min(2, devicePixelRatio || 1));
    if (want !== size) size = canvas.width = canvas.height = want;
    // A small one has fewer, larger grains, so it still reads as grains.
    const coarse = Math.max(1, Math.min(4.5, 480 / size)), zoom = coarse > 3 ? 1.45 : 1;
    const fixed = still.matches;
    const t = fixed ? 12 : now / 1000, dt = fixed ? 0 : Math.min(.034, Math.max(0, t - last)); last = t;

    // The sound as one number: up at once, down more slowly.
    aim = Math.max(0, Math.min(1, aim || 0));
    level += (aim - level) * Math.min(1, dt * (aim > level ? 28 : 7));
    const loud = phase === 'thinking' || phase === 'off' ? 0 : level;
    energy += (loud - energy) * Math.min(1, dt * 3);
    swell += (loud - swell) * Math.min(1, dt * (loud > swell ? 22 : 5));
    turn += ((phase === 'thinking' ? 1 : 0) - turn) * Math.min(1, dt * 1.5);
    glow += ((phase === 'off' ? .4 : 1) - glow) * Math.min(1, dt * 2);
    const side = phase === 'speaking' ? 1 : phase === 'listening' ? -1 : 0;
    warm += (side - warm) * Math.min(1, dt * 2.5);
    give += (side - give) * Math.min(1, dt * 2);

    // How near to a shape the cloud is just now. A new thing said has its own
    // shapes; those before are let go of first.
    if (mind !== had) { had = mind; turnOf = 0; if (form) form.going = true; }
    if (form?.going && (lean < .05 || fixed)) form = null;
    const thinking = phase === 'thinking';
    if (!form && thinking && mind?.length) take(mind[turnOf % mind.length], zoom, t);
    // While it speaks in between, the glimpse waits to begin again.
    if (!thinking) since = t;
    const u = (t - since) / GLIMPSE;
    if (form && u >= 1) { turnOf++; if (mind?.length > 1) take(mind[turnOf % mind.length], zoom, t); else since = t; }
    const toward = form && !form.going && thinking ? (u < THERE || u >= 1 ? 1 : .04) : 0;
    const drawn = form ? .35 + .65 * form.affinity : 0;
    lean += (toward - lean) * (fixed ? 1 : Math.min(1, dt * (toward > lean ? 1.5 : 1.9)));
    const joined = form ? .35 + .4 * drawn : 0, loose = 1 + (1 - drawn) * 2.2;
    if (form) for (const [i, p] of form.parts.entries()) {
      const a = p.sway * .34 * Math.sin(t * 1.5 + i * .5) + p.turn * (t - posed) * .7;
      p.k = 1 + p.pulse * .2 * Math.sin(t * 2 + i * .4); p.cos = Math.cos(a) * p.k; p.sin = Math.sin(a) * p.k;
    }

    // Each beat of the sound sends a ripple through the body: outward when
    // Sprite speaks, inward when it hears the person.
    if (!fixed && loud > .3 && was <= .3 && t - lastRing > .28) {
      lastRing = t;
      rings.push({ born: t, strong: .45 + loud * .55, inward: phase === 'listening', wob: rnd() * 6.28 });
    }
    was = loud;
    rings = rings.filter(r => t - r.born < 2.6);
    const waves = rings.map(r => {
      const age = (t - r.born) / 2.6, ease = 1 - Math.pow(1 - age, 1.6);
      return { rad: r.inward ? .44 - ease * .42 : .02 + ease * .44, amp: Math.sin(Math.min(1, age * 1.15) * Math.PI) * r.strong, wob: r.wob, dir: r.inward ? -1 : 1 };
    });

    // The body wobbles like a drop in no gravity but its own: slow, low
    // swings of its outline, larger when it speaks, stiller when it listens.
    const sway = (1 + energy * 1.6 * Math.max(0, give)) * (1 - turn * .55) * (1 + Math.min(0, give) * .5);
    const m2 = .16 * Math.sin(t * .42) * sway, p2 = t * .11, m3 = .1 * Math.sin(t * .31 + 1.3) * sway, p3 = -t * .07 + 2, m4 = .06 * Math.sin(t * .53 + 4) * sway, p4 = t * .05;
    const whole = (1 + .05 * Math.sin(t * .6)) * (1 + give * .09 + swell * (give > 0 ? .34 * give : .16 * give)) * (phase === 'off' ? .85 : 1);
    const poking = poke && now - poke.at < 1500 ? poke : null;

    g.clearRect(0, 0, size, size);
    g.globalCompositeOperation = light ? 'source-over' : 'lighter';
    const to = warm > 0 ? (light ? [214, 96, 0] : [255, 190, 90]) : (light ? [0, 110, 150] : [120, 215, 235]), mix = Math.abs(warm) * .62;
    const ink = inks[light ? 'light' : 'dark'].map(k => k.map((v, i) => Math.round(v + (to[i] - v) * mix)));
    let inkNow = -1;
    for (const p of grains) {
      const far = Math.hypot(p.x, p.y) || 1e-6, ux = p.x / far, uy = p.y / far, th = Math.atan2(p.y, p.x);
      // Gravity: back to its own distance, along the outline as it is now.
      // Thinking moves every grain's distance out past the hole.
      const mine = form && p.joins < joined ? lean : 0, open = turn * (1 - mine);
      const held = p.home + open * HOLE * (1 - p.home / (BODY * 1.15));
      const goal = held * (1 + .16 * (1 - open * .6) * Math.sin(p.at * 3 + t * p.bob)) * whole * (1 + m2 * Math.cos(2 * th - p2) + m3 * Math.cos(3 * th - p3) + m4 * Math.cos(4 * th - p4));
      let ar = (goal - far) * 34 * (1 - mine);
      // Round the middle it wanders at its own pace; thinking takes them all
      // round the hole, the inner ones quickest, as round a well.
      const at = p.drift * (.5 + p.deep) * (1 - open) + open * .042 * Math.sqrt(HOLE / Math.max(far, .03)) * (.8 + .4 * p.deep)
        + .045 * Math.sin(3 * th + t * .5 + p.at) + .03 * Math.sin(far * 40 - t * .8 + p.at);
      // A ripple pushes it as the front passes, and lights it.
      let lit = 0;
      for (const w of waves) {
        const rad = w.rad * (1 + .05 * Math.sin(th * 3 + w.wob) + .03 * Math.sin(th * 5 - w.wob));
        const near = (far - rad) / .04, bump = Math.exp(-near * near) * w.amp;
        ar += bump * w.dir * 2.6;
        lit += bump;
      }
      const free = 6 * (1 - mine * .88);
      let ax = ux * ar - uy * at * free, ay = uy * ar + ux * at * free, run = 1, fade = 1, lift = 0;
      if (mine > .01) {
        const q = p.spot.part;
        let s = p.spot.s, end = 1;
        if (q.flow && !p.spot.in) {
          s = (((s + (t - posed) * q.flow * .16) % 1) + 1) % 1;
          end = Math.min(1, Math.min(s, 1 - s) * 9);
        }
        const [bx, by] = p.spot.in || along(q, s);
        const rx = bx + p.spot.ox * (p.spot.in ? .3 : 1) * loose - q.about[0], ry = by + p.spot.oy * (p.spot.in ? .3 : 1) * loose - q.about[1];
        // The liquid still carries it: the whole shape bends a little, more when the pull is weak.
        const bend = .008 + .022 * (1 - drawn);
        const tx = q.about[0] + rx * q.cos - ry * q.sin + bend * Math.sin(by * 9 + t * .8) + .006 * Math.sin(p.at + t * p.bob * 2);
        const ty = q.about[1] + rx * q.sin + ry * q.cos + bend * Math.sin(bx * 8 - t * .7 + 1) + .006 * Math.cos(p.at * 2 + t * p.bob * 2);
        ax += (tx - p.x) * 26 * mine; ay += (ty - p.y) * 26 * mine;
        run = 1 + (end - 1) * mine;
        // With motion reduced it is at its place at once, and back when the shape goes.
        if (fixed) { p.x = tx; p.y = ty; }
        // It lights up as it arrives at its place, and stays faint on the way.
        const off = Math.hypot(tx - p.x, ty - p.y), there = Math.exp(-(off * off) / .003) * p.spot.tells;
        lift = CLEAR * mine * there * end;
        fade = 1 - CLEAR * mine * .75 * (1 - there);
      } else {
        if (fixed) { p.x = p.x0; p.y = p.y0; }
        if (form) fade = 1 - lean * (.3 + .62 * CLEAR);
      }
      if (poking) {
        const qx = p.x - poking.x, qy = p.y - poking.y, q = Math.hypot(qx, qy) || 1e-6, f = Math.exp(-(q * q) / .012) * 7;
        ax += qx / q * f; ay += qy / q * f;
      }
      const drag = Math.exp(-dt * 3.6);
      p.vx = (p.vx + ax * dt) * drag; p.vy = (p.vy + ay * dt) * drag;
      p.x += p.vx * dt; p.y += p.vy * dt;

      const px = (.5 + p.x * zoom) * size, py = (.5 + p.y * zoom) * size;
      const blink = .5 + .5 * Math.sin(p.at + t * 6.28 / p.beat);
      // Now and then one flares: a quick bright flash that moves from grain to grain.
      const due = (t / p.flare + p.at) % 1, flare = Math.pow(Math.max(0, 1 - Math.abs(due - .5) * p.flare / .35), 2);
      let a = ((.22 + .5 * p.deep) * (.25 + .75 * blink * blink * blink) * (1 - lift * .5) + lift * .5 + flare) * glow * (1 + swell * .7) * run * (light ? 1 : 1 + lift * 1.1) + lit * .9;
      // It thins out toward the edge.
      a *= Math.min(1, Math.max(0, (.5 - far * zoom) / .08));
      if (a < .02) continue;
      if (p.ink !== inkNow) { inkNow = p.ink; const [R, G, B] = ink[inkNow]; g.fillStyle = g.strokeStyle = `rgb(${R},${G},${B})`; }
      // On a light page there is no glow to add up: the grains are larger and solid.
      g.globalAlpha = Math.min(1, light ? .3 + a * 1.1 : a) * fade;
      const d = size * coarse * (p.big ? .0052 : .0012 + .0022 * p.deep) * (1 + lit * 1.1 + swell * .25 + flare * 1.6) * (light ? 1.2 : 1);
      if (d < 1.1) g.fillRect(px - d, py - d, d * 2, d * 2);
      else { g.beginPath(); g.arc(px, py, d, 0, 6.283); g.fill(); }
      if (coarse < 3 && (flare > .25 || (p.big && blink > .6))) {
        // The brightest ones glint, each at its own angle, turning, with one
        // pair of arms shorter than the other.
        const arm = flare > .25 ? d * (1.5 + 2.5 * flare) : d * (2 + 3 * (blink - .6) / .4);
        const tilt = p.at + t * p.spin, cx = Math.cos(tilt) * arm, cy = Math.sin(tilt) * arm, short = .55 + .25 * Math.sin(p.at * 5);
        g.globalAlpha = Math.min(1, a * (light ? .9 : .55)) * fade;
        g.lineWidth = Math.max(1, size * .0014);
        g.beginPath(); g.moveTo(px - cx, py - cy); g.lineTo(px + cx, py + cy); g.moveTo(px + cy * short, py - cx * short); g.lineTo(px - cy * short, py + cx * short); g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  return { frame };
};
