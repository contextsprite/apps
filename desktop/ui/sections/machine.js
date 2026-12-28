// Machine workflows: the ones that live on this desktop. They appear in the
// Workflows list under "On this machine"; workflows.js calls into here for
// their rows and their detail. Steps and runs are lines, not boxes.
(() => {
  const { call, item, list, ago } = sprite;
  let timer = 0;
  let loading = false;

  // The last answer and the last error, and the guard that redraws only when
  // one of them changed, so a click is not lost to the timer.
  let data = null;
  let error = '';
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
      if (sprite.workflows) sprite.workflows.reload();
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
      if (sprite.workflows) sprite.workflows.reload();
    };
    return on;
  }

  // One look at the machine workflows. Returns true when the answer or the
  // error changed since the last look; never overlaps another look.
  async function load() {
    if (loading) return false;
    loading = true;
    try {
      let all = null, err = '';
      try { all = await call('machine_workflows'); } catch (e) { err = String(e); }
      const now = JSON.stringify(all) + '\n' + err;
      if (now === shown) return false;
      shown = now;
      data = all;
      error = err;
      return true;
    } finally { loading = false; }
  }

  // Rows for the Workflows list. Waiting yeses show as their own rows.
  function rows(all, picked, pickedKind, pick) {
    if (!all) return [];
    const out = [];
    for (const w of all.workflows) {
      const last = w.runs[0];
      const waiting = w.runs.filter(r => r.state === 'waiting');
      const under = w.broken ? 'Broken, never run: ' + w.broken
        : w.problem ? w.problem
        : last ? 'Last run ' + ago(last.started_at) + ': ' + outcome(last).toLowerCase() : 'Not run yet';
      const row = w.broken ? item(w.name, under) : item(w.name, under, switchFor(w));
      if (w.broken || w.problem) row.classList.add('m-broken');
      out.push(sprite.pick(row, w.id === picked && pickedKind === 'machine', () => pick(w.id, 'machine')));
      for (const r of waiting) {
        // A waiting yes: the question as its own row, the buttons beside the text
        // (not in .end, so the count check does not read the button labels as a count).
        const ask = el('li', 'two m-ask');
        const text = el('div', 'text', 'Waiting for your yes');
        text.append(el('small', '', r.question));
        ask.append(text);
        const actions = el('span', 'm-ask-actions');
        actions.append(
          button('Allow', '', () => call('machine_answer', { run: r.id, allow: true })),
          button('Refuse', 'quiet', () => call('machine_answer', { run: r.id, allow: false })));
        ask.append(actions);
        out.push(ask);
      }
    }
    return out;
  }

  // The detail pane for a machine workflow: steps as lines, runs as lines.
  // Returns false when the workflow is no longer there, so the caller can
  // clear the pane instead of leaving a stale one.
  function show(all, id, head, title, badge, state, body, reload) {
    const w = all && all.workflows.find(w => w.id === id);
    if (!w) return false;
    title.textContent = w.name;
    badge.hidden = false;
    badge.textContent = w.enabled ? 'On' : 'Off';
    state.textContent = '';
    const headButtons = [];
    if (!w.broken) {
      const run = el('button', '', 'Run now');
      run.onclick = async () => {
        run.disabled = true;
        try { await call('machine_run', { id }); } catch (e) { sprite.banner(String(e)); }
        reload();
      };
      headButtons.push(run);
    }
    head.replaceChildren(title, badge, state, ...headButtons);

    const out = [];
    if (all.allow_problem) out.push(el('p', 'error', all.allow_problem));
    if (w.broken) out.push(el('p', 'error', 'Broken, never run: ' + w.broken));
    else if (w.problem) out.push(el('p', 'error', w.problem));

    if (!w.broken) {
      // The picture first: what starts it, then its steps, the one a run is at marked.
      const run = w.runs[0];
      const here = run && run.state !== 'done' ? run.next : -1;
      const picture = sprite.flow.figure(sprite.flow.steps(w.trigger, w.lines, here), w.name);
      if (picture) {
        const pictureGroup = el('section', 'group wide');
        pictureGroup.append(el('h2', '', 'Diagram'), picture);
        out.push(pictureGroup);
      }
      const stepsGroup = el('section', 'group');
      stepsGroup.append(el('h2', '', 'Steps'));
      const steps = el('div', 'm-steps');
      steps.append(el('div', 'm-step m-trigger', w.trigger));
      w.lines.forEach((l, n) => {
        const step = el('div', 'm-step k-' + l.kind, (n + 1) + '. ' + l.text);
        const run = w.runs[0];
        if (run && run.state !== 'done' && run.next === n) step.classList.add('m-here');
        steps.append(step);
      });
      stepsGroup.append(steps);
      out.push(stepsGroup);
    }

    const runsGroup = el('section', 'group');
    const runsHead = el('h2', '', 'Runs');
    if (w.runs.length) runsHead.append(el('span', '', String(w.runs.length)));
    runsGroup.append(runsHead);
    if (w.runs.length) {
      const runs = el('ul', 'list m-runs');
      for (const r of w.runs) runs.append(logLine(r));
      runsGroup.append(runs);
    } else {
      runsGroup.append(el('p', 'empty', 'Nothing has started it yet.'));
    }
    out.push(runsGroup);
    body.replaceChildren(...out);
    return true;
  }

  // One run as lines: the outcome and when, then each step and its output.
  function logLine(r) {
    const li = el('li', 'm-run');
    const head = el('div', 'm-run-head');
    head.append(el('strong', '', outcome(r)),
      el('small', '', 'Started by ' + by(r) + (r.file ? ' · ' + r.file : '') + ' · ' + ago(r.started_at)));
    li.append(head);
    if (r.reason && r.outcome !== 'refused') li.append(el('p', 'error', r.reason));
    for (const s of r.steps) {
      li.append(el('div', s.ok ? 'm-line' : 'm-line m-bad', (s.ok ? '✓ ' : '✗ ') + s.text));
      if (s.output) li.append(el('pre', 'm-out', s.output));
    }
    if (r.state === 'waiting') li.append(el('div', 'm-line m-wait', '… ' + r.question));
    return li;
  }

  sprite.machine = {
    load, rows, show,
    get data() { return data; },
    get error() { return error; },
  };

  // Poll while the section is open, so a waiting yes and a run's progress show.
  // Only machine_workflows is asked, only a changed answer redraws, and looks
  // never overlap; workflows.js redraws the machine rows and detail from here.
  const before = sprite.sections.workflows || {};
  sprite.section('workflows', {
    ...before,
    show() {
      if (before.show) before.show();
      clearInterval(timer);
      timer = setInterval(async () => {
        if (await load() && sprite.workflows) sprite.workflows.machineChanged();
      }, 2000);
    },
    hide() {
      if (before.hide) before.hide();
      clearInterval(timer);
    },
  });
})();
