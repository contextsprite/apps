// Settings: what the box says about itself, and this person's devices.
(() => {
  const { call, item, list, ago } = sprite;
  let timer = 0;

  const gb = mb => (mb / 1024).toFixed(mb < 10240 ? 1 : 0) + ' GB';

  function facts(pairs) {
    const all = el('dl', 'facts');
    for (const [name, value, cls] of pairs) if (value) all.append(el('dt', '', name), el('dd', cls || '', value));
    return all;
  }

  async function loadBox() {
    let s;
    try { s = await call('settings'); } catch (e) { return sprite.banner(String(e)); }
    const out = [el('h2', '', 'Your box')];
    const u = s.update;
    out.push(facts([
      ['Name', s.person],
      ['Version', s.version],
      ['Updates', u && (u.available ? 'Version ' + u.available + ' is ready' : u.can_update ? 'Up to date' : 'This box doesn\'t update itself')],
      ['Last time', u && u.last_version && u.last_version + ', ' + (u.last_result || '').replace(/_/g, ' ') + ' ' + ago(u.last_at)],
    ]));
    if (s.model) {
      out.push(el('h2', '', 'Model'), facts([
        ['Key', s.model.set ? 'Set' : 'None yet'],
        ['Model', s.model.model],
        ['From', s.model.maker],
        ['Problem', s.model.trouble, 'bad'],
      ]));
    }
    if (s.machine) {
      const m = s.machine;
      out.push(el('h2', '', 'Machine'), facts([
        ['Name', m.name],
        ['Processor', m.cpu + (m.cores ? ', ' + m.cores + ' cores' : '')],
        ['Memory', gb(m.memory_free_mb) + ' free of ' + gb(m.memory_mb)],
        ['Disk', gb(m.disk_free_mb) + ' free of ' + gb(m.disk_mb)],
        ['Graphics', m.accelerators.join(', ')],
      ]));
    }
    if (s.rounds) {
      const r = s.rounds;
      out.push(el('h2', '', 'On its own'), facts([
        ['Looks by itself', r.on ? 'Every ' + r.every_hours + ' hours, ' + r.from_hour + ':00 to ' + r.to_hour + ':00' : 'Off'],
        ['Today', String(r.today) + ' of at most ' + r.most_a_day],
        ['Last time', ago(r.last_at) || 'Never'],
      ]));
    }
    out.push(el('h2', '', 'Assistants'), list(s.assistants.map(a =>
      item(a.name, [a.can_write ? 'Reads and writes notes' : 'Reads notes', a.mail !== 'none' && 'mail: ' + a.mail, ...a.plugins, ...a.records].filter(Boolean).join(' · '))),
      'No assistants connected.'));
    $('settings-box').replaceChildren(...out);
  }

  // ---- this person's devices ----

  const how = { claim: 'set the box up', code: 'joined with a code', icloud: 'joined through iCloud' };

  // The device whose "Remove" was pressed once. It lets go by itself after a
  // few seconds, as "Unpair this desktop" does.
  let armed = '';
  let disarm = 0;
  function arm(id) {
    clearTimeout(disarm);
    armed = id;
    if (id) disarm = setTimeout(() => arm(''), 4000);
    loadDevices();
  }

  async function loadDevices() {
    let all;
    try { all = await call('devices'); } catch (e) { return devicesError(e); }
    $('device-list').replaceChildren(...all.map(d => {
      const under = d.waiting
        ? 'Asks to join through iCloud. Allow it only if it is yours.'
        : (d.this ? 'This desktop · ' : '') + (how[d.how] || '');
      const buttons = [];
      if (d.waiting) {
        for (const [word, allow] of [['Allow', true], ['Refuse', false]]) {
          const button = el('button', allow ? '' : 'quiet', word);
          button.onclick = async () => {
            for (const b of buttons) b.disabled = true;
            devicesError('');
            try { await call('answer_device', { id: d.id, allow }); } catch (e) { devicesError(e); }
            loadDevices();
          };
          buttons.push(button);
        }
      } else if (!d.this) {
        // The first press arms it. The list is drawn again every few seconds,
        // so which one is armed is kept outside it.
        const off = el('button', 'quiet', armed === d.id ? 'Remove it?' : 'Remove');
        off.onclick = async () => {
          if (armed !== d.id) return arm(d.id);
          arm('');
          try { await call('remove_device', { id: d.id }); } catch (e) { devicesError(e); }
          loadDevices();
        };
        buttons.push(off);
      }
      return item(d.name || 'A device', under, ...buttons);
    }));
  }

  function devicesError(e) {
    $('devices-error').hidden = !e;
    $('devices-error').textContent = e ? String(e) : '';
  }

  $('unlock-alone').onchange = async () => {
    const box = $('unlock-alone');
    const on = box.checked;
    box.disabled = true;
    devicesError('');
    // The switch shows what was kept. A lease that could not be made or
    // dropped just now is said, and does not move the switch back.
    try {
      const now = await call('set_unlock_alone', { on });
      box.checked = now.on;
      if (now.error) devicesError((now.on ? 'It is on, but this desktop has no lease yet: ' : 'It is off, but the box was not told: ') + now.error);
    } catch (e) { box.checked = !on; devicesError(e); }
    box.disabled = false;
  };

  $('add-device').onclick = async () => {
    devicesError('');
    try {
      const made = await call('add_device');
      $('join-code-shown').hidden = false;
      $('join-code-shown').textContent = made.code + ' — type it on the new device within ten minutes.';
    } catch (e) { devicesError(e); }
  };

  $('forget').onclick = async () => {
    if ($('forget').dataset.sure !== '1') {
      $('forget').dataset.sure = '1';
      $('forget').textContent = 'Unpair it?';
      setTimeout(() => { $('forget').dataset.sure = ''; $('forget').textContent = 'Unpair this desktop'; }, 4000);
      return;
    }
    try { await call('forget'); } catch (e) { return devicesError(e); }
    location.reload();
  };

  sprite.section('settings', {
    show() {
      armed = '';
      devicesError('');
      $('join-code-shown').hidden = true;
      $('unlock-alone').checked = sprite.state.unlocks !== false;
      loadBox();
      loadDevices();
      // A device that asks to join shows up while this is open.
      clearInterval(timer);
      timer = setInterval(loadDevices, 5000);
    },
    hide() { clearInterval(timer); },
  });
})();
