// Workflows: box and machine workflows in one list on the left, the open one
// on the right. Machine workflows come from machine.js (sprite.machine).
(() => {
  const { call, item, list, ago } = sprite;
  const root = $('workflows-root');
  let picked = '';
  let pickedKind = '';   // 'box' or 'machine'

  // The two panes: a list and the one that is open.
  const panes = el('div', 'wf-panes');
  const listPane = el('div', 'wf-list');
  listPane.dataset.pane = 'list';
  const listHead = el('header', 'strip side');
  listHead.append(el('h1', '', 'Workflows'));
  const listScroll = el('div', 'wf-scroll');
  listPane.append(listHead, listScroll);
  const onePane = el('div', 'wf-one');
  onePane.dataset.pane = 'main';
  const oneHead = el('header', 'strip');
  const oneTitle = el('h1');
  const oneBadge = el('span', 'badge');
  const oneState = el('span', 'state');
  const oneBody = el('div', 'wf-flow');
  onePane.append(oneHead, oneBody);
  panes.append(listPane, onePane);
  root.append(panes);

  function switchFor(w, kind) {
    const on = el('input');
    on.type = 'checkbox';
    on.checked = w.enabled;
    on.disabled = w.waiting;
    on.title = 'On';
    on.onclick = event => event.stopPropagation();
    on.onchange = async () => {
      on.disabled = true;
      try {
        if (kind === 'machine') await call('machine_enable', { id: w.id, enabled: on.checked });
        else await call('enable_workflow', { id: w.id, enabled: on.checked });
      } catch (e) { sprite.banner(String(e)); }
      load();
    };
    return on;
  }

  function boxRow(w) {
    const under = w.waiting ? 'Waiting for your yes'
      : [w.runs + (w.runs === 1 ? ' run' : ' runs'), w.active ? w.active + ' under way' : '', w.written_by && 'by ' + w.written_by].filter(Boolean).join(' · ');
    const row = item(w.name, under, switchFor(w, 'box'));
    return sprite.pick(row, w.id === picked && pickedKind === 'box', () => { pick(w.id, 'box'); });
  }

  function pick(id, kind) {
    if (picked === id && pickedKind === kind) { picked = ''; pickedKind = ''; }
    else { picked = id; pickedKind = kind; }
    load();
  }

  async function load() {
    let box = [], machine = null;
    try { box = await call('workflows'); } catch (e) { return sprite.banner(String(e)); }
    if (sprite.machine) { try { machine = await sprite.machine.load(); } catch (e) { machine = null; } }

    // The list: box workflows, then machine workflows, under group headings.
    const sections = [];
    if (box.length) {
      sections.push(el('h2', '', 'On your box'));
      sections.push(list(box.map(boxRow), 'No workflows yet.'));
    }
    if (machine && sprite.machine) {
      const mRows = sprite.machine.rows(machine, picked, pickedKind, pick);
      if (mRows.length) {
        sections.push(el('h2', '', 'On this machine'));
        sections.push(list(mRows, 'No machine workflows yet.'));
      }
    }
    if (!sections.length) sections.push(el('p', 'empty', 'No workflows yet.'));
    listScroll.replaceChildren(...sections);

    // The open one on the right.
    if (picked && pickedKind === 'box' && box.some(w => w.id === picked)) showBox(picked);
    else if (picked && pickedKind === 'machine' && machine && sprite.machine) sprite.machine.show(machine, picked, oneHead, oneTitle, oneBadge, oneState, oneBody, load);
    else clearDetail();
  }

  function clearDetail() {
    oneTitle.textContent = '';
    oneBadge.textContent = '';
    oneBadge.hidden = true;
    oneState.textContent = '';
    oneHead.replaceChildren(oneTitle, oneBadge, oneState);
    oneBody.replaceChildren(el('p', 'empty', 'Choose a workflow to see what it does.'));
  }

  async function showBox(id) {
    let w;
    try { w = await call('workflow', { id }); } catch (e) { return oneBody.replaceChildren(el('p', 'error', String(e))); }
    if (id !== picked || pickedKind !== 'box') return;
    oneTitle.textContent = w.name;
    oneBadge.hidden = false;
    oneBadge.textContent = (w.enabled ? 'On' : 'Off') + (w.written_by ? ' · by ' + w.written_by : '');
    oneState.textContent = '';
    const headButtons = [];
    if (w.on_demand && w.enabled) {
      const run = el('button', '', 'Run now');
      run.onclick = async () => {
        run.disabled = true;
        try { await call('run_workflow', { id }); } catch (e) { sprite.banner(String(e)); }
        load();
      };
      headButtons.push(run);
    }
    oneHead.replaceChildren(oneTitle, oneBadge, oneState, ...headButtons);

    const out = [];
    const wordsGroup = el('section', 'group');
    wordsGroup.append(el('h2', '', 'In words'));
    const words = el('div', 'words');
    for (const l of w.lines) {
      const line = el('div', 'k-' + l.kind, l.text);
      if (l.depth) line.style.paddingLeft = 'var(--key-text)';
      words.append(line);
    }
    wordsGroup.append(words);
    out.push(wordsGroup);
    if (w.needs_model.length) out.push(el('p', 'note', 'Needs a model: ' + w.needs_model.join(', ')));
    const runsGroup = el('section', 'group');
    const runsHead = el('h2', '', 'Runs');
    if (w.recent.length) runsHead.append(el('span', '', String(w.recent.length)));
    runsGroup.append(runsHead);
    runsGroup.append(list(w.recent.map(r => {
      const last = r.steps.length ? r.steps[r.steps.length - 1].text : '';
      return item(r.outcome ? r.outcome[0].toUpperCase() + r.outcome.slice(1) : (r.state || 'Under way'), r.question || last, ago(r.started_at));
    }), 'Nothing has started it yet.'));
    out.push(runsGroup);
    oneBody.replaceChildren(...out);
  }

  sprite.section('workflows', { show: load });
  sprite.workflows = { reload: load, pick };
})();
