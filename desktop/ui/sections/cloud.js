// Sprite on a call: a body of grains with no outline of its own, held
// together by its own gravity and carried in a slow liquid. Sound goes
// through it as ripples. Speaking gives out (warm, wide, swelling with each
// word); listening takes in (cool, gathered, drawing closer); thinking opens
// a hole in the middle that the grains go round.
//
// sprite.cloud(canvas, count) gives { frame(now, phase, aim, light) }:
// `phase` is listening, thinking, speaking or off; `aim` is how loud the
// sound is just now, from 0 to 1.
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

  let size = 0, rings = [], lastRing = 0, level = 0, energy = 0, swell = 0, was = 0, turn = 0, glow = 1, warm = 0, give = 0, last = 0;
  // The pointer pushes the grains aside.
  let poke = null;
  canvas.addEventListener('pointermove', event => {
    const box = canvas.getBoundingClientRect();
    poke = { x: (event.clientX - box.left) / box.width - .5, y: (event.clientY - box.top) / box.height - .5, at: performance.now() };
  });
  canvas.addEventListener('pointerleave', () => { poke = null; });

  function frame(now, phase, aim, light) {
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
      const held = p.home + turn * HOLE * (1 - p.home / (BODY * 1.15));
      const goal = held * (1 + .16 * (1 - turn * .6) * Math.sin(p.at * 3 + t * p.bob)) * whole * (1 + m2 * Math.cos(2 * th - p2) + m3 * Math.cos(3 * th - p3) + m4 * Math.cos(4 * th - p4));
      let ar = (goal - far) * 34;
      // Round the middle it wanders at its own pace; thinking takes them all
      // round the hole, the inner ones quickest, as round a well.
      const at = p.drift * (.5 + p.deep) * (1 - turn) + turn * .042 * Math.sqrt(HOLE / Math.max(far, .03)) * (.8 + .4 * p.deep)
        + .045 * Math.sin(3 * th + t * .5 + p.at) + .03 * Math.sin(far * 40 - t * .8 + p.at);
      // A ripple pushes it as the front passes, and lights it.
      let lit = 0;
      for (const w of waves) {
        const rad = w.rad * (1 + .05 * Math.sin(th * 3 + w.wob) + .03 * Math.sin(th * 5 - w.wob));
        const near = (far - rad) / .04, bump = Math.exp(-near * near) * w.amp;
        ar += bump * w.dir * 2.6;
        lit += bump;
      }
      let ax = ux * ar - uy * at * 6, ay = uy * ar + ux * at * 6;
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
      let a = ((.22 + .5 * p.deep) * (.25 + .75 * blink * blink * blink) + flare) * glow * (1 + swell * .7) + lit * .9;
      // It thins out toward the edge.
      a *= Math.min(1, Math.max(0, (.5 - far * zoom) / .08));
      if (a < .02) continue;
      if (p.ink !== inkNow) { inkNow = p.ink; const [R, G, B] = ink[inkNow]; g.fillStyle = g.strokeStyle = `rgb(${R},${G},${B})`; }
      // On a light page there is no glow to add up: the grains are larger and solid.
      g.globalAlpha = Math.min(1, light ? .3 + a * 1.1 : a);
      const d = size * coarse * (p.big ? .0052 : .0012 + .0022 * p.deep) * (1 + lit * 1.1 + swell * .25 + flare * 1.6) * (light ? 1.2 : 1);
      if (d < 1.1) g.fillRect(px - d, py - d, d * 2, d * 2);
      else { g.beginPath(); g.arc(px, py, d, 0, 6.283); g.fill(); }
      if (coarse < 3 && (flare > .25 || (p.big && blink > .6))) {
        // The brightest ones glint, each at its own angle, turning, with one
        // pair of arms shorter than the other.
        const arm = flare > .25 ? d * (1.5 + 2.5 * flare) : d * (2 + 3 * (blink - .6) / .4);
        const tilt = p.at + t * p.spin, cx = Math.cos(tilt) * arm, cy = Math.sin(tilt) * arm, short = .55 + .25 * Math.sin(p.at * 5);
        g.globalAlpha = Math.min(1, a * (light ? .9 : .55));
        g.lineWidth = Math.max(1, size * .0014);
        g.beginPath(); g.moveTo(px - cx, py - cy); g.lineTo(px + cx, py + cy); g.moveTo(px + cy * short, py - cx * short); g.lineTo(px - cy * short, py + cx * short); g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  return { frame };
};
