// Workflows on the box: which are on, what each does in words, and its
// latest runs. #machine-root, under "On this machine", is filled elsewhere.
(() => {
  const { call, item, list, ago } = sprite;
  const root = $('workflows-root');
  let picked = '';

  function switchFor(w) {
    const on = el('input');
    on.type = 'checkbox';
    on.checked = w.enabled;
    on.disabled = w.waiting;
    on.title = 'On';
    on.onclick = event => event.stopPropagation();
    on.onchange = async () => {
      on.disabled = true;
      try { await call('enable_workflow', { id: w.id, enabled: on.checked }); } catch (e) { sprite.banner(String(e)); }
      load();
    };
    return on;
  }

  async function load() {
    let all;
    try { all = await call('workflows'); } catch (e) { return sprite.banner(String(e)); }
    const rows = all.map(w => {
      const under = w.waiting ? 'Waiting for your yes'
        : [w.runs + (w.runs === 1 ? ' run' : ' runs'), w.active ? w.active + ' under way' : '', w.written_by && 'by ' + w.written_by].filter(Boolean).join(' · ');
      const row = item(w.name, under, switchFor(w));
      row.classList.add('pick');
      row.classList.toggle('on', w.id === picked);
      row.onclick = () => { picked = picked === w.id ? '' : w.id; load(); };
      return row;
    });
    const detail = el('div', 'flow');
    root.replaceChildren(el('h1', '', 'Workflows'), list(rows, 'No workflows yet.'), detail);
    if (picked && all.some(w => w.id === picked)) show(detail, picked);
  }

  async function show(into, id) {
    let w;
    try { w = await call('workflow', { id }); } catch (e) { return into.replaceChildren(el('p', 'error', String(e))); }
    if (id !== picked) return;
    const out = [el('h2', '', 'In words')];
    const words = el('div', 'words');
    for (const l of w.lines) {
      const line = el('div', 'k-' + l.kind, l.text);
      line.style.paddingLeft = l.depth * 18 + 'px';
      words.append(line);
    }
    out.push(words);
    if (w.needs_model.length) out.push(el('p', 'note', 'Needs a model: ' + w.needs_model.join(', ')));
    if (w.on_demand && w.enabled) {
      const run = el('button', '', 'Run now');
      run.onclick = async () => {
        run.disabled = true;
        try { await call('run_workflow', { id }); } catch (e) { sprite.banner(String(e)); }
        load();
      };
      const actions = el('div', 'row start');
      actions.append(run);
      out.push(actions);
    }
    out.push(el('h2', '', 'Runs'), list(w.recent.map(r => {
      const last = r.steps.length ? r.steps[r.steps.length - 1].text : '';
      return item(r.outcome ? r.outcome[0].toUpperCase() + r.outcome.slice(1) : (r.state || 'Under way'), r.question || last, ago(r.started_at));
    }), 'Nothing has started it yet.'));
    into.replaceChildren(...out);
  }

  sprite.section('workflows', { show: load });
})();
