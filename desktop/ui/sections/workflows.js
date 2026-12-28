// Workflows: box and machine workflows in one list on the left, the open one
// on the right. Machine workflows come from machine.js (sprite.machine).
(() => {
  const { call, item, list, ago } = sprite;
  const root = $('workflows-root');
  let picked = '';
  let pickedKind = '';   // 'box' or 'machine'
  let boxCache = [];

  // The two panes: a list and the one that is open. The list pane keeps no
  // title of its own: the window's strip above already says "Workflows".
  const panes = el('div', 'wf-panes');
  const listPane = el('div', 'wf-list');
  listPane.dataset.pane = 'list';
  const listHead = el('header', 'strip side');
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

  // The list is two parts, so a machine poll redraws only its own part and
  // never replaces a box row under the person's click.
  const boxPart = el('div', 'wf-box');
  const machinePart = el('div', 'wf-machine');
  listScroll.append(boxPart, machinePart);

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

  // A full look: the box's workflows and the machine's, then both panes.
  async function load() {
    let box = [];
    try { box = await call('workflows'); } catch (e) { return sprite.banner(String(e)); }
    boxCache = box;
    if (sprite.machine) await sprite.machine.load();
    renderList();
    renderDetail();
  }

  // The machine poll found a change: redraw only the machine part and, when a
  // machine workflow is open, its detail. The box is not asked again.
  function machineChanged() {
    paintMachine();
    if (picked && pickedKind === 'machine') renderDetail();
  }

  function renderList() {
    boxPart.replaceChildren(...(boxCache.length
      ? [el('h2', '', 'On your box'), list(boxCache.map(boxRow), 'No workflows yet.')]
      : []));
    paintMachine();
    if (!boxCache.length && !sprite.machine) boxPart.replaceChildren(el('p', 'empty', 'No workflows yet.'));
  }

  // The machine part: its heading, then the rows or what went wrong or the
  // line saying there are none, then the note about where they live. Always
  // shown once the machine side has answered, even when the list is empty.
  function paintMachine() {
    const m = sprite.machine;
    if (!m) { machinePart.replaceChildren(); return; }
    const out = [el('h2', '', 'On this machine')];
    if (m.error) out.push(el('p', 'error', m.error));
    else if (m.data) {
      out.push(list(m.rows(m.data, picked, pickedKind, pick), 'No machine workflows yet.'));
      out.push(el('p', 'note', 'These live on this desktop only and run only while this app is running. Workflows: ' + m.data.folder + ' · What they may touch: ' + m.data.allow_file));
    }
    machinePart.replaceChildren(...out);
  }

  function renderDetail() {
    if (picked && pickedKind === 'box') {
      if (boxCache.some(w => w.id === picked)) showBox(picked);
      else clearDetail();
    } else if (picked && pickedKind === 'machine' && sprite.machine && sprite.machine.data) {
      // A workflow that has vanished since it was opened clears the pane.
      const shown = sprite.machine.show(sprite.machine.data, picked, oneHead, oneTitle, oneBadge, oneState, oneBody, load);
      if (!shown) clearDetail();
    } else clearDetail();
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
    // The picture first, as on the phone: it is what the workflow does.
    const picture = sprite.flow.figure(w.graph, w.name);
    if (picture) {
      const pictureGroup = el('section', 'group wide');
      pictureGroup.append(el('h2', '', 'Diagram'), picture);
      out.push(pictureGroup);
    }
    const wordsGroup = el('section', 'group');
    wordsGroup.append(el('h2', '', 'In words'));
    const words = el('div', 'words');
    for (const l of w.lines) {
      const line = el('div', 'k-' + l.kind, l.text);
      // Nested lines step in by their depth, one text keyline per step.
      if (l.depth) line.style.paddingLeft = 'calc(var(--key-text) * ' + l.depth + ')';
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
  sprite.workflows = { reload: load, pick, machineChanged };
})();
