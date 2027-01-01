// Settings, over the page that is open: this desktop, the box, the person's
// devices and the assistants.
(() => {
  const { call, ago } = sprite;
  const { button } = sprite.cards;
  const dialog = $('settings'), root = $('settings-root');
  let timer = 0, armed = '', disarm = 0;
  let about = null, aboutWrong = '', devices = null, devicesWrong = '';

  const gb = mb => (mb / 1024).toFixed(mb < 10240 ? 1 : 0) + ' GB';

  // One line: a name, a smaller line under it, and what stands at the end.
  function row(name, under, end, tag) {
    const box = el(tag || 'div', 'set'), text = el('span', 'w', name);
    if (under) text.append(el('span', 's', under));
    const value = el('span', 'v');
    value.append(...[end].flat().filter(Boolean));
    box.append(text, value);
    return box;
  }
  function part(title) {
    const box = el('section'), body = el('div'), wrong = el('p', 'wrong');
    wrong.hidden = true;
    wrong.setAttribute('role', 'alert');
    box.append(el('h3', '', title), body, wrong);
    root.append(box);
    return { box, body, say(text) { wrong.hidden = !text; wrong.textContent = text || ''; } };
  }
  // A button that asks once more before it does what can't be taken back.
  function twice(id, text, again, cls, run) {
    const redraw = () => { drawDevices(); drawLeave(); };
    return button(armed === id ? again : text, cls, () => {
      clearTimeout(disarm);
      if (armed === id) { armed = ''; return run(); }
      armed = id;
      disarm = setTimeout(() => { armed = ''; redraw(); }, 4000);
      redraw();
    });
  }

  // The parts are built once; what changes is drawn inside them, so a switch
  // keeps its state and the keyboard its place.
  const desk = part('This desktop'), box = part('Your box'), ours = part('Devices'), helpers = part('Assistants'), leave = part('Leave');

  const unlock = el('input', 'sw');
  unlock.type = 'checkbox';
  unlock.id = 'unlock-alone';
  unlock.setAttribute('role', 'switch');
  unlock.onchange = async () => {
    const on = unlock.checked;
    unlock.disabled = true;
    desk.say('');
    try {
      const now = await call('set_unlock_alone', { on });
      unlock.checked = now.on;
      sprite.state.unlocks = now.on;
      if (now.error) desk.say((now.on ? 'It is on, but this desktop can\u2019t do it yet: ' : 'It is off, but the box was not told: ') + now.error);
    } catch (e) { unlock.checked = !on; desk.say(String(e)); }
    unlock.disabled = false;
  };
  const size = el('span');
  const smaller = button('\u2212', 'btn', () => sprite.stepScale(-1).then(drawSize)), larger = button('+', 'btn', () => sprite.stepScale(1).then(drawSize));
  smaller.setAttribute('aria-label', 'Smaller');
  larger.setAttribute('aria-label', 'Larger');
  function drawSize() {
    size.textContent = Math.round(sprite.scale / sprite.scaleDefault * 100) + '%';
    smaller.disabled = sprite.scale <= sprite.scaleSteps[0];
    larger.disabled = sprite.scale >= sprite.scaleSteps[sprite.scaleSteps.length - 1];
  }
  const sizes = row('Interface size', '', [smaller, size, larger]);
  sizes.lastChild.classList.add('size');
  desk.body.append(row('Open my box by itself after a restart', '', unlock, 'label'), sizes);

  // Which voice answers a call: Mistral's, or OpenAI's with the person's own key.
  // What is typed and asked stays while the rows are drawn again.
  let keyOpen = false, keyTyped = '', keyArmed = false, keyDisarm = 0, voiceBusy = false;
  function voiceRows(v) {
    const set = async (args) => {
      voiceBusy = true;
      aboutWrong = '';
      drawAbout();
      try { about.voice = await call('set_voice', args); keyOpen = false; keyTyped = ''; } catch (e) { aboutWrong = String(e); }
      voiceBusy = false;
      drawAbout();
    };
    const pick = el('select');
    pick.id = 'voice-pick';
    pick.setAttribute('aria-label', 'Voice on calls');
    for (const [value, name] of [['mistral', 'Mistral'], ['openai', 'OpenAI']]) {
      const o = el('option', '', name);
      o.value = value;
      pick.append(o);
    }
    pick.value = keyOpen ? 'openai' : v.provider;
    pick.disabled = voiceBusy;
    pick.onchange = () => {
      if (pick.value === 'openai' && !v.openai) { keyOpen = true; aboutWrong = ''; return drawAbout(); }
      keyOpen = false;
      keyTyped = '';
      if (pick.value === v.provider) return drawAbout();
      set({ provider: pick.value });
    };
    const rows = [row('Voice on calls', v.provider === 'openai' ? 'Says Sprite\u2019s answers in its own words' : '', pick)];
    if (keyOpen) {
      const key = el('input');
      key.type = 'password';
      key.id = 'voice-key';
      key.placeholder = 'sk-\u2026';
      key.autocomplete = 'off';
      key.spellcheck = false;
      key.value = keyTyped;
      key.disabled = voiceBusy;
      key.setAttribute('aria-label', 'OpenAI key');
      key.oninput = () => { keyTyped = key.value; };
      const save = button(voiceBusy ? 'Trying it\u2026' : 'Save', 'btn', () => { if (keyTyped.trim()) set({ provider: 'openai', openaiKey: keyTyped.trim() }); });
      save.disabled = voiceBusy;
      key.onkeydown = event => { if (event.key === 'Enter') save.click(); };
      const end = [key, save];
      if (v.openai) end.push(button('Cancel', 'btn', () => { keyOpen = false; keyTyped = ''; aboutWrong = ''; drawAbout(); }));
      rows.push(row('OpenAI key', 'From platform.openai.com, under API keys. Calls are billed to it.', end));
      rows[1].classList.add('keyed');
      if (!voiceBusy) setTimeout(() => key.focus());
    } else if (v.openai) {
      // Taking the key away puts calls back on Mistral's voice: asked once more.
      const remove = button(keyArmed ? 'Remove it?' : 'Remove', 'btn', () => {
        clearTimeout(keyDisarm);
        if (keyArmed) { keyArmed = false; return set({ openaiKey: '' }); }
        keyArmed = true;
        keyDisarm = setTimeout(() => { keyArmed = false; drawAbout(); }, 4000);
        drawAbout();
        setTimeout(() => { const again = document.getElementById('voice-key-remove'); if (again) again.focus(); });
      });
      remove.id = 'voice-key-remove';
      remove.disabled = voiceBusy;
      rows.push(row('OpenAI key', 'The box has it', [button('Change', 'btn', () => { keyOpen = true; drawAbout(); }), remove]));
    }
    return rows;
  }

  function drawAbout() {
    box.say(aboutWrong);
    if (!about) { box.body.replaceChildren(...(aboutWrong ? [] : [el('p', 'none', 'Reading\u2026')])); helpers.box.hidden = true; return; }
    const s = about, u = s.update, m = s.machine, r = s.rounds, out = [];
    const fact = (name, value, under) => { if (value) out.push(row(name, under, value)); };
    fact('Belongs to', s.person);
    fact('Version', s.version + (u && !u.available && u.can_update ? ', up to date' : ''),
      u && u.available ? 'Version ' + u.available + ' is ready' : u && !u.can_update ? 'This box doesn\u2019t update itself' : '');
    if (s.model) {
      fact('Model', s.model.set ? s.model.model || 'Your key is set' : 'No key yet', s.model.set ? s.model.trouble : 'Add one from the phone app');
      if (s.model.trouble) out[out.length - 1].querySelector('.s').classList.add('bad');
    }
    if (s.voice) out.push(...voiceRows(s.voice));
    if (r) {
      fact('Looks for things to do on its own', r.on ? (r.every_hours === 1 ? 'Every hour, ' : 'Every ' + r.every_hours + ' hours, ') + r.from_hour + ':00 to ' + r.to_hour + ':00' : 'Off',
        r.on ? r.today + ' today, of at most ' + r.most_a_day + (r.last_at ? '. Last ' + ago(r.last_at) : '') : '');
    }
    if (m) {
      fact('Storage', gb(m.disk_free_mb) + ' free of ' + gb(m.disk_mb));
      fact('Memory', gb(m.memory_free_mb) + ' free of ' + gb(m.memory_mb));
      fact('Machine', m.name, [m.cpu, ...m.accelerators].filter(x => x && x !== m.name).join(', '));
    }
    box.body.replaceChildren(...out);
    helpers.box.hidden = !s.assistants.length;
    helpers.body.replaceChildren(...s.assistants.map(a => row(a.name,
      [a.mail !== 'none' && 'Mail: ' + a.mail, ...a.plugins, ...a.records].filter(Boolean).join(', '), a.can_write ? 'Reads and writes notes' : 'Reads notes')));
  }

  const how = { claim: 'Set the box up', code: 'Joined with a code', icloud: 'Joined through iCloud' };
  const list = el('div'), code = el('div'), adds = el('div', 'acts');
  code.hidden = true;
  adds.append(button('Add a device', '', async () => {
    ours.say('');
    try {
      const made = await call('add_device');
      code.hidden = false;
      code.replaceChildren(el('span', 'code', made.code), el('p', 'none', 'Type it on the new device within ten minutes.'));
    } catch (e) { ours.say(String(e)); }
  }));
  adds.style.marginTop = '9.6px';
  ours.body.append(list, code, adds);

  let drawnDevices = '';
  function drawDevices() {
    ours.say(devicesWrong);
    const sig = JSON.stringify([devices, armed]);
    if (sig === drawnDevices) return;
    drawnDevices = sig;
    const does = (run) => async () => {
      devicesWrong = '';
      try { await run(); } catch (e) { devicesWrong = String(e); return drawDevices(); }
      await loadDevices();
    };
    const had = list.contains(document.activeElement) && document.activeElement.dataset.id;
    list.replaceChildren(...(devices || []).map(d => {
      if (d.waiting) {
        return row(d.name || 'A device', 'Asks to join through iCloud. Allow it only if it is yours.', [
          button('Allow', 'btn', does(() => call('answer_device', { id: d.id, allow: true }))), button('Refuse', 'btn', does(() => call('answer_device', { id: d.id, allow: false })))]);
      }
      const off = d.this ? 'This desktop' : twice(d.id, 'Remove', 'Remove it?', 'btn', does(() => call('remove_device', { id: d.id })));
      if (!d.this) off.dataset.id = d.id;
      return row(d.name || 'A device', d.this ? '' : [how[d.how], d.last_used && 'used ' + ago(d.last_used)].filter(Boolean).join(', '), off);
    }));
    if (had) { const again = list.querySelector('[data-id="' + CSS.escape(had) + '"]'); if (again) again.focus(); }
  }
  async function loadDevices() {
    try { devices = await call('devices'); devicesWrong = ''; } catch (e) { devicesWrong = String(e); }
    drawDevices();
  }

  function drawLeave() {
    const had = leave.body.contains(document.activeElement);
    leave.body.replaceChildren(twice('leave', 'Unpair this desktop', 'Unpair it?', 'btn red', async () => {
      try { await call('forget'); location.reload(); } catch (e) { leave.say(String(e)); drawLeave(); }
    }));
    if (had) leave.body.firstChild.focus();
  }

  sprite.settings = {
    open() {
      if (dialog.open) return;
      armed = '';
      keyOpen = false; keyTyped = ''; keyArmed = false;
      code.hidden = true;
      unlock.checked = sprite.state.unlocks !== false;
      for (const p of [desk, box, ours, leave]) p.say('');
      drawSize();
      drawAbout();
      drawDevices();
      drawLeave();
      dialog.showModal();
      root.scrollTop = 0;
      root.focus();
      call('settings').then(s => { about = s; aboutWrong = ''; }, e => { aboutWrong = String(e); }).then(drawAbout);
      loadDevices();
      clearInterval(timer);
      timer = setInterval(loadDevices, 5000);
    },
    close() { if (dialog.open) dialog.close(); },
  };
  dialog.onclose = () => { clearInterval(timer); clearTimeout(disarm); clearTimeout(keyDisarm); armed = ''; keyTyped = ''; };
  $('settings-close').onclick = () => dialog.close();
  // A press beside it closes it; one that began inside, such as choosing text, does not.
  let outside = false;
  dialog.onpointerdown = event => { outside = event.target === dialog; };
  dialog.onclick = event => { if (outside && event.target === dialog) dialog.close(); };
  // The size also follows its keys.
  addEventListener('keydown', () => { if (dialog.open) setTimeout(drawSize, 50); });
})();
