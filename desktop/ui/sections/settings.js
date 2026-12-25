// Settings: what the box says about itself, and this person's devices.
// Facts are plain rows under group headings, in two columns where they fit;
// devices are rows. Everything is built inside #settings-root.
(() => {
  const { call, item, list, ago } = sprite;
  const root = $('settings-root');
  let timer = 0;

  const gb = mb => (mb / 1024).toFixed(mb < 10240 ? 1 : 0) + ' GB';

  // A group: a heading and its rows. Facts sit in a two-column grid.
  function group(title, body, count) {
    const section = el('section', 'group');
    const heading = el('h2', '', title);
    if (count != null) heading.append(el('span', '', String(count)));
    section.append(heading, body);
    return section;
  }

  // Facts as plain rows: name on the left, value on the right, hairline between.
  function facts(pairs) {
    const dl = el('dl', 'facts');
    for (const [name, value, cls] of pairs) if (value) dl.append(el('dt', '', name), el('dd', cls || '', value));
    return dl;
  }

  async function loadBox() {
    let s;
    try { s = await call('settings'); } catch (e) { return sprite.banner(String(e)); }
    const out = [];
    const u = s.update;
    out.push(group('Your box', facts([
      ['Name', s.person],
      ['Version', s.version],
      ['Updates', u && (u.available ? 'Version ' + u.available + ' is ready' : u.can_update ? 'Up to date' : 'This box doesn\'t update itself')],
      ['Last time', u && u.last_version && u.last_version + ', ' + (u.last_result || '').replace(/_/g, ' ') + ' ' + ago(u.last_at)],
    ])));
    if (s.model) {
      out.push(group('Model', facts([
        ['Key', s.model.set ? 'Set' : 'None yet'],
        ['Model', s.model.model],
        ['From', s.model.maker],
        ['Problem', s.model.trouble, 'bad'],
      ])));
    }
    if (s.machine) {
      const m = s.machine;
      out.push(group('Machine', facts([
        ['Name', m.name],
        ['Processor', m.cpu + (m.cores ? ', ' + m.cores + ' cores' : '')],
        ['Memory', gb(m.memory_free_mb) + ' free of ' + gb(m.memory_mb)],
        ['Disk', gb(m.disk_free_mb) + ' free of ' + gb(m.disk_mb)],
        ['Graphics', m.accelerators.join(', ')],
      ])));
    }
    if (s.rounds) {
      const r = s.rounds;
      out.push(group('On its own', facts([
        ['Looks by itself', r.on ? 'Every ' + r.every_hours + ' hours, ' + r.from_hour + ':00 to ' + r.to_hour + ':00' : 'Off'],
        ['Today', String(r.today) + ' of at most ' + r.most_a_day],
        ['Last time', ago(r.last_at) || 'Never'],
      ])));
    }
    out.push(group('Assistants', list(s.assistants.map(a =>
      item(a.name, [a.can_write ? 'Reads and writes notes' : 'Reads notes', a.mail !== 'none' && 'mail: ' + a.mail, ...a.plugins, ...a.records].filter(Boolean).join(' · '))),
      'No assistants connected.'), s.assistants.length));
    setBox(out);
  }

  // ---- this person's devices ----

  const how = { claim: 'set the box up', code: 'joined with a code', icloud: 'joined through iCloud' };

  // The Devices block is built once per coming into view; the 5 s poll and
  // every action only repaint the list inside it, so a toggle keeps its state,
  // an error stays until the next answer, and an armed button is not replaced.
  let armed = '';
  let disarm = 0;
  let devicesData = null;   // the last good answer, null before one arrives
  let devicesError = '';
  let deviceListEl = null;
  let devicesCountEl = null;
  let devicesErrorEl = null;
  let joinCodeEl = null;
  let unlockBox = null;
  let forgetBtn = null;

  function arm(id) {
    clearTimeout(disarm);
    armed = id;
    if (id) disarm = setTimeout(() => arm(''), 4000);
    paintDevices();
  }

  function buildDevices() {
    const body = el('div', 'devices-body');
    deviceListEl = el('div', 'device-list');
    body.append(deviceListEl);
    joinCodeEl = el('p', 'key');
    joinCodeEl.hidden = true;
    body.append(joinCodeEl);
    const unlockLabel = el('label', 'check');
    unlockBox = el('input');
    unlockBox.type = 'checkbox';
    unlockBox.id = 'unlock-alone';
    unlockBox.checked = sprite.state.unlocks !== false;
    unlockBox.onchange = onUnlock;
    unlockLabel.append(unlockBox, ' Unlock by itself after a restart');
    body.append(unlockLabel);
    devicesErrorEl = el('p', 'error');
    devicesErrorEl.hidden = true;
    body.append(devicesErrorEl);
    const actions = el('div', 'row start');
    const addBtn = el('button', '', 'Add a device');
    addBtn.onclick = onAddDevice;
    forgetBtn = el('button', 'quiet', 'Unpair this desktop');
    forgetBtn.onclick = onForget;
    actions.append(addBtn, forgetBtn);
    body.append(actions);
    const heading = el('h2', '', 'Devices');
    devicesCountEl = el('span', '');
    heading.append(devicesCountEl);
    const section = el('section', 'group');
    section.append(heading, body);
    deviceParts = [section];
    render();
    paintDevices();
  }

  // Repaint only the list and the error; the switch, the buttons and an armed
  // Remove keep their state across polls.
  function paintDevices() {
    if (!deviceListEl) return;
    devicesErrorEl.hidden = !devicesError;
    devicesErrorEl.textContent = devicesError;
    devicesCountEl.textContent = devicesData ? String(devicesData.length) : '';
    if (!devicesData) { deviceListEl.replaceChildren(); return; }
    const rows = devicesData.map(d => {
      const under = d.waiting
        ? 'Asks to join through iCloud. Allow it only if it is yours.'
        : (d.this ? 'This desktop · ' : '') + (how[d.how] || '');
      // Buttons sit beside the text, not in .end (so the count check does not
      // read their labels as a count beside the row's text).
      const row = el('li', 'two');
      const text = el('div', 'text', d.name || 'A device');
      if (under) text.append(el('small', '', under));
      row.append(text);
      const buttons = [];
      if (d.waiting) {
        for (const [word, allow] of [['Allow', true], ['Refuse', false]]) {
          const button = el('button', allow ? '' : 'quiet', word);
          button.onclick = async () => {
            for (const b of buttons) b.disabled = true;
            devicesError = '';
            try { await call('answer_device', { id: d.id, allow }); } catch (e) { devicesError = String(e); }
            loadDevices();
          };
          buttons.push(button);
        }
      } else if (!d.this) {
        const off = el('button', 'quiet', armed === d.id ? 'Remove it?' : 'Remove');
        off.onclick = async () => {
          if (armed !== d.id) return arm(d.id);
          arm('');
          try { await call('remove_device', { id: d.id }); } catch (e) { devicesError = String(e); }
          loadDevices();
        };
        buttons.push(off);
      }
      if (buttons.length) {
        const actions = el('span', 'device-actions');
        actions.append(...buttons);
        row.append(actions);
      }
      return row;
    });
    deviceListEl.replaceChildren(list(rows, 'No other devices yet.'));
  }

  async function loadDevices() {
    try { devicesData = await call('devices'); devicesError = ''; }
    catch (e) { devicesError = String(e); }
    paintDevices();
  }

  function setBox(parts) { boxParts = parts; render(); }
  let boxParts = [];
  let deviceParts = [];
  function render() {
    root.replaceChildren(...boxParts, ...deviceParts);
  }

  async function onUnlock() {
    const box = unlockBox;
    const on = box.checked;
    box.disabled = true;
    devicesError = '';
    paintDevices();
    try {
      const now = await call('set_unlock_alone', { on });
      box.checked = now.on;
      if (now.error) devicesError = (now.on ? 'It is on, but this desktop has no lease yet: ' : 'It is off, but the box was not told: ') + now.error;
    } catch (e) { box.checked = !on; devicesError = String(e); }
    box.disabled = false;
    paintDevices();
  }

  async function onAddDevice() {
    devicesError = '';
    paintDevices();
    try {
      const made = await call('add_device');
      joinCodeEl.hidden = false;
      joinCodeEl.textContent = made.code + ' — type it on the new device within ten minutes.';
    } catch (e) { devicesError = String(e); }
    paintDevices();
  }

  async function onForget() {
    const btn = forgetBtn;
    if (btn.dataset.sure !== '1') {
      btn.dataset.sure = '1';
      btn.textContent = 'Unpair it?';
      setTimeout(() => { btn.dataset.sure = ''; btn.textContent = 'Unpair this desktop'; }, 4000);
      return;
    }
    try { await call('forget'); } catch (e) { devicesError = String(e); return paintDevices(); }
    location.reload();
  }

  sprite.section('settings', {
    show() {
      armed = '';
      devicesData = null;
      devicesError = '';
      boxParts = [];
      deviceParts = [];
      render();
      loadBox();
      buildDevices();
      loadDevices();
      clearInterval(timer);
      timer = setInterval(loadDevices, 5000);
    },
    hide() { clearInterval(timer); },
  });
})();
