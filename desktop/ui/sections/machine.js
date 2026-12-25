// "On this machine", under Workflows: the workflows that live on this
// desktop, what starts each, its steps, a waiting yes, and the run log.
// They run only while the app does; the box never sees them.
(() => {
  const { call, item, list, ago } = sprite;
  const root = $('machine-root');
  let picked = '';
  let timer = 0;
  let shown = '';

  const outcome = r => r.state === 'waiting' ? 'Waiting for your yes' : r.state === 'running' ? 'Under way'
    : r.outcome[0].toUpperCase() + r.outcome.slice(1);
  const by = r => r.started_by === 'file' ? 'a file' : r.started_by === 'time' ? 'the clock' : 'you';

  function button(text, cls, act) {
    const b = el('button', cls, text);
    b.onclick = async event => {
      event.stopPropagation();
      b.disabled = true;
      try { await act(); } catch (e) { sprite.banner(String(e)); }
      load(true);
    };
    return b;
  }

  function switchFor(w) {
    const on = el('input');
    on.type = 'checkbox';
    on.checked = w.enabled;
    on.title = 'Let its trigger start it';
    on.onclick = event => event.stopPropagation();
    on.onchange = async () => {
      on.disabled = true;
      try { await call('machine_enable', { id: w.id, enabled: on.checked }); } catch (e) { sprite.banner(String(e)); }
      load(true);
    };
    return on;
  }

  // The steps as boxes, one under the other, with what starts them on top.
  function steps(w, run) {
    const flow = el('div', 'm-steps');
    flow.append(el('div', 'm-step m-trigger', w.trigger));
    w.lines.forEach((l, n) => {
      flow.append(el('div', 'm-arrow', '↓'));
      const step = el('div', 'm-step k-' + l.kind, (n + 1) + '. ' + l.text);
      if (run && run.state !== 'done' && run.next === n) step.classList.add('m-here');
      flow.append(step);
    });
    return flow;
  }

  function log(r) {
    const box = el('li', 'm-run');
    const head = el('div', 'm-run-head');
    head.append(el('strong', '', outcome(r)), el('small', '', 'Started by ' + by(r) + (r.file ? ' · ' + r.file : '') + ' · ' + ago(r.started_at)));
    box.append(head);
    if (r.reason && r.outcome !== 'refused') box.append(el('p', 'error', r.reason));
    for (const s of r.steps) {
      box.append(el('div', s.ok ? 'm-line' : 'm-line m-bad', (s.ok ? '✓ ' : '✗ ') + s.text));
      if (s.output) box.append(el('pre', 'm-out', s.output));
    }
    if (r.state === 'waiting') box.append(el('div', 'm-line m-wait', '… ' + r.question));
    return box;
  }

  async function load(force) {
    let all;
    try { all = await call('machine_workflows'); } catch (e) { return root.replaceChildren(el('p', 'error', String(e))); }
    // Drawn again only when something changed, so a click is not lost to the timer.
    const now = JSON.stringify(all) + picked;
    if (!force && now === shown) return;
    shown = now;

    const out = [];
    if (all.allow_problem) out.push(el('p', 'error', all.allow_problem));
    const rows = all.workflows.map(w => {
      const last = w.runs[0];
      const waiting = w.runs.filter(r => r.state === 'waiting');
      const under = w.broken ? 'Broken, never run: ' + w.broken
        : w.problem ? w.problem
        : last ? 'Last run ' + ago(last.started_at) + ': ' + outcome(last).toLowerCase() : 'Not run yet';
      const end = w.broken ? [] : [button('Run now', 'quiet', () => call('machine_run', { id: w.id })), switchFor(w)];
      const row = item(w.name, under, ...end);
      if (w.broken || w.problem) row.classList.add('m-broken');
      const parts = [sprite.pick(row, w.id === picked, () => { picked = picked === w.id ? '' : w.id; load(true); })];
      // A waiting yes shows without opening anything.
      for (const r of waiting) {
        parts.push(item('Waiting for your yes', r.question,
          button('Allow', '', () => call('machine_answer', { run: r.id, allow: true })),
          button('Refuse', 'quiet', () => call('machine_answer', { run: r.id, allow: false }))));
        parts[parts.length - 1].classList.add('m-ask');
      }
      return parts;
    }).flat();
    out.push(list(rows, 'No machine workflows yet.'));

    const w = all.workflows.find(w => w.id === picked);
    if (w) {
      if (!w.broken) out.push(el('h2', '', 'Steps'), steps(w, w.runs[0]));
      const runs = el('ul', 'list m-runs');
      runs.append(...w.runs.map(log));
      out.push(el('h2', '', 'Runs'), w.runs.length ? runs : el('p', 'empty', 'Nothing has started it yet.'));
    }
    out.push(el('p', 'note', 'These live on this desktop only and run only while this app is running. Workflows: ' + all.folder + ' · What they may touch: ' + all.allow_file));
    root.replaceChildren(...out);
  }

  // The section belongs to workflows.js; this adds itself to its coming and going.
  const before = sprite.sections.workflows || {};
  sprite.section('workflows', {
    ...before,
    show() {
      if (before.show) before.show();
      clearInterval(timer);
      load(true);
      timer = setInterval(load, 2000);
    },
    hide() {
      if (before.hide) before.hide();
      clearInterval(timer);
    },
  });
})();
