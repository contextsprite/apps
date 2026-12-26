// Invented content for desktop/ui, in place of the Rust side. align-check.mjs loads it with
// --init-script; the state to show is the word after # in the page's address (capture.sh has them).
// It sets window.__settled, which align-check.mjs waits for. Nothing here is anyone's.
(() => {
  if (window.top !== window) return;
  const [state, overlay] = (location.hash.slice(1) || 'dashboard').split('+');   // '+grid' draws the keylines over it
  const now = Math.floor(Date.now() / 1000), H = 3600, D = 86400;
  const empty = state.startsWith('empty-');
  const section = { join: '', claim: '', capture: '', ask: 'dashboard', page: 'dashboard', machine: 'workflows', 'chat-ask': 'chat', 'memory-edit': 'memory' }[state] ?? state.replace('empty-', '');
  localStorage.setItem('section', section || 'dashboard');
  localStorage.setItem('note', 'n1');

  const line = (lead, title, detail, figure) => ({ lead, title, detail, figure });
  const bills = [line('Fri', 'Electricity', 'Northgrid', '84.20'), line('Sun', 'Gas', 'Northgrid', '57.10')];
  const dashboard = {
    approvals: [
      { id: 'a1', about: 'Send the reply to the roofer', asked_by: 'Inbox triage', source: 'Mail', at: now - 1200 },
      { id: 'a2', about: 'Add "Dentist, 14 April 09:30" to the calendar', asked_by: 'Dates from mail', source: 'Mail', at: now - 2 * H },
    ],
    cards: [
      { name: 'Morning report', headline: 'Dry until four, then showers', choices: [], parts: [{ title: 'Today', lines: [
        line('09:30', 'Stand-up', 'Room 2', '15 min'), line('13:00', 'Lunch with Priya', 'Mill Lane', '1 h'), line('18:15', 'Choir', "St Anne's hall", '1.5 h')] }] },
      { name: 'Bill reminders', headline: '2 bills this week', urgent: true, run: 'r1', choices: ['Paid both', 'Remind me Thursday'], parts: [{ title: 'Due', lines: bills }] },
      { name: 'Parcel tracking', headline: 'Seed order arrives tomorrow', choices: [], parts: [], text: 'Out for delivery from the Leeds depot. One more parcel (bike tyres) left the sender on Monday.' },
      { name: 'Weekly review', headline: '', choices: [], parts: [{ title: 'Last week', lines: [], empty: 'Nothing was finished.' }] },
    ],
    todo: [
      { id: 't1', title: 'Renew the allotment tenancy', due_at: now + 2 * D },
      { id: 't2', title: 'Ring the roofer back', due_at: now + D },
      { id: 't3', title: 'Water the tomatoes', due_at: now, every: 'day' },
      { id: 't4', title: 'Post the birthday card', due_at: now + 4 * D },
      { id: 't5', title: 'Book the bike service', due_at: 0 },
    ],
    goals: [
      { title: 'Run', target: 3, per: 'week', value: 2, state: 'on_track' },
      { title: 'Read', target: 20, per: 'day', value: 20, state: 'met' },
      { title: 'Coffee', target: 14, per: 'week', value: 15, state: 'over', at_most: true },
    ],
    views: [{ id: 'v1', title: 'Household money', about: '', updated_at: now - 4 * H }, { id: 'v2', title: 'Lisbon trip', about: '', updated_at: now - 2 * D }],
    notices: [{ title: 'The seed order left the depot.', text: 'Parcel tracking', at: now - H }, { title: 'The box updated itself to version 0.9.4.', text: '', at: now - D }],
  };
  const threads = [
    { id: 'c1', title: 'Roofer quote', last: 'The second quote is lower by 180.', unread: true },
    { id: 'c2', title: 'Lisbon in May', last: 'Three rooms near Alfama under 90 a night.' },
    { id: 'c3', title: 'Bread hydration', last: 'Try 72% with that flour.' },
    { id: 'c4', title: 'Bike gears', last: 'An 11-32 cassette would fit.' },
  ];
  const messages = [
    { seq: 1, mine: true, text: 'What is due this week?' },
    { seq: 2, text: 'Two bills: electricity on Friday (84.20) and gas on Sunday (57.10), both to Northgrid. Nothing else is due before the end of the month.',
      cards: [{ title: 'Bill reminders', headline: '2 bills this week', parts: [{ title: '', lines: bills }] }] },
    { seq: 3, mine: true, text: 'And when does the seed order come?' },
    { seq: 4, text: 'Tomorrow. It left the Leeds depot this morning and is out for delivery. The bike tyres were sent on Monday and have no delivery day yet.' },
    { seq: 5, mine: true, text: 'Put "sow broad beans" on the list for Saturday.' },
    { seq: 6, text: 'Done. "Sow broad beans" is on your list for Saturday, and I added it to the allotment note under "To sow in March".' },
  ];
  const asking = [
    { seq: 1, mine: true, text: 'Answer the roofer: Tuesday at nine is fine.' },
    { seq: 2, text: 'Here is the reply. It goes out once you allow it.', waits: [{ kind: 'approval', id: 'a1', open: true, title: 'Mail', question: 'Send the reply to the roofer',
      facts: [['To', 'office@roofer.example'], ['Subject', 'Re: Tuesday']], text: 'Hello, Tuesday at nine is fine. The side gate will be open. Sam', note: 'Sent from Home mail.', choices: [['yes', 'allow'], ['no', 'refuse']] }] },
    { seq: 3, mine: true, text: 'Which day suits the choir?' },
    { seq: 4, text: '', waits: [{ kind: 'run', id: 'r2', open: false, title: 'Choir rota', question: 'Thursday or Friday?', answer: 'You chose Thursday.', choices: [] }] },
  ];
  const block = (id, kind, text, more) => ({ id, kind, text, level: 0, checked: false, marks: [], ...more });
  const note = [
    block('b1', 'heading', 'Allotment plan for spring', { level: 1 }),
    block('b2', 'paragraph', 'Plot 14 gets the morning sun on the east bed, so the early crops go there. The west bed stays under cover until the last frost, which the society reckons is the second week of April.'),
    block('b3', 'heading', 'To sow in March', { level: 2 }),
    block('b4', 'task', 'Broad beans, two rows along the fence', { checked: true }),
    block('b5', 'task', 'First early potatoes, chitted since February'),
    block('b6', 'task', 'Onion sets between the rhubarb and the path'),
    block('b7', 'heading', 'To buy', { level: 2 }),
    block('b8', 'paragraph', 'Fleece, twelve canes, a bag of sharp sand and slug traps. The garden centre on Mill Lane closes at four on Sundays.', { by: 'agent:Sprite' }),
    block('b9', 'paragraph', 'Ask Priya whether the water butt can be shared with plot 15 again this year.'),
  ];
  const notes = [['Allotment plan for spring', 60], ['Questions for the roofer', 5 * H], ['Book club: The Lighthouse Stevensons', D], ['Packing list, Lisbon', 2 * D], ['Bread: what worked', 3 * D], ['Bike service notes', 6 * D], ['Present ideas', 9 * D], ['Reading list', 12 * D], ['Choir rota', 20 * D]]
    .map(([title, ago], i) => ({ id: 'n' + (i + 1), title, at: now - ago }));
  const day = n => new Date((now - n * D) * 1000).toISOString();
  const records = [['Electricity, March', 'Northgrid · 84.20 due 28 March'], ['Water, quarter 1', 'Dalewater · 61.75 due 2 April'], ['Broadband', 'Fibrelane · 32.00 paid'], ['Council tax', 'Instalment 11 of 12 · 148.00'], ['Home insurance', 'Renewal quote · 212.40'], ['Mobile, Sam', 'Tello · 14.00 paid'], ['Gas, March', 'Northgrid · 57.10 due 30 March'], ['TV licence', 'Annual · 174.50 paid']]
    .map(([title, snippet], i) => ({ id: 'm' + (i + 1), title, snippet, at: day(i * 3 + 1) }));
  const steps = (...all) => all.map(([ok, text, output]) => ({ ok, text, output: output || '' }));
  const machine = {
    folder: '/home/sam/sprite/workflows', allow_file: '/home/sam/sprite/allow.json', allow_problem: '',
    workflows: [
      { id: 'x1', name: 'File scanned letters', enabled: true, trigger: 'When a PDF appears in ~/Scans',
        lines: [{ kind: 'read', text: 'Read the text of the page' }, { kind: 'ask', text: 'Ask Sprite what kind of letter it is' }, { kind: 'move', text: 'Move it to ~/Documents/Letters under that name' }],
        runs: [
          { id: 'q1', state: 'done', outcome: 'done', started_by: 'file', file: 'scan-0312.pdf', started_at: now - 3 * H, steps: steps([true, 'Read the text of the page'], [true, 'Sprite said: a water bill'], [true, 'Moved to Letters/2027-03 water bill.pdf']) },
          { id: 'q2', state: 'done', outcome: 'failed', started_by: 'file', file: 'scan-0311.pdf', started_at: now - D, steps: steps([true, 'Read the text of the page', 'Page 1 of 1: 212 words'], [false, 'Sprite did not answer']) },
        ] },
      { id: 'x2', name: 'Back up photos', enabled: true, trigger: 'Every day at 22:00', lines: [{ kind: 'run', text: 'Run rsync' }],
        runs: [{ id: 'q3', state: 'waiting', outcome: '', question: 'Run rsync to /mnt/backup?', started_by: 'time', started_at: now - 9 * H, next: 0, steps: [] }] },
      { id: 'x3', name: 'Tidy downloads', enabled: false, trigger: 'Only by hand', lines: [{ kind: 'run', text: 'Sort by type' }], runs: [] },
    ],
  };
  const workflows = [['Morning report', 41, 'Sprite', 1], ['Bill reminders', 12, 'Sprite', 1], ['Parcel tracking', 7, 'Sprite', 1, { active: 1 }], ['Leave on time', 3, 'Sam', 0], ['Weekly review', 5, 'Sprite', 1], ['Inbox triage', 0, 'Sprite', 0, { waiting: true }]]
    .map(([name, runs, written_by, on, more], i) => ({ id: 'w' + (i + 1), name, runs, written_by, enabled: !!on, active: 0, waiting: false, ...more }));
  const page = '<!doctype html><style>body{font:15px system-ui;margin:0;color:#2c3859;background:#fffbf0}@media(prefers-color-scheme:dark){body{color:#fff6dc;background:#161d30}}</style><h1>Household money</h1><p>Groceries 312.40, bills 141.30, everything else 96.15.</p>';

  const answers = {
    start: { paired: state !== 'join' && state !== 'claim', locked: false, kept: true, person: 'Sam', box_name: 'Home box', version: '0.9.4', unlocks: true },
    theme: { os: 'linux' }, zoom_get: 1.25,
    dashboard: empty ? { approvals: [], cards: [], todo: [], goals: [], views: [], notices: [] } : dashboard,
    view_page: { page: '1', scripted: false },
    threads: empty ? [] : threads,
    chat: { seq: 9, has_model: true, messages: empty ? [] : state === 'chat-ask' ? asking : messages },
    notes_list: { offline: false, notes: empty ? [] : notes },
    notes_open: { counter: 0, applied: 0, blocks: note },
    notes_sync: { offline: false, sent: true, title: 'Allotment plan for spring' }, notes_close: { sent: true }, notes_apply: {},
    memory_types: { types: empty ? [] : [['note', 9, true], ['bill', 14], ['parcel', 6], ['event', 31], ['contact', 58], ['recipe', 4, true]].map(([type, count, own]) => ({ type, count, own: !!own })) },
    memory_list: { rows: records, more: true },
    sources: empty ? { sources: [], kinds: [] } : {
      sources: [['Home mail', 'mail', 'working'], ['Family calendar', 'calendar', 'working'], ['Work calendar', 'calendar', 'trouble'], ['Phone location', 'location', 'paused']].map(([name, connector, s], i) => ({ id: 's' + (i + 1), name, connector, state: s })),
      kinds: [['mail', 'Mail', 'Reads a mailbox over IMAP', '1.4'], ['calendar', 'Calendar', 'Reads calendars over CalDAV', '1.2'], ['location', 'Location', 'Places the phone reports', '0.9']].map(([id, name, about, version]) => ({ id, name, about, version })) },
    source: { id: 's1', name: 'Home mail', state: 'working', paused: false, last_ok: now - 360, items: 1284, log: ['09:42 looked: 3 new messages', '09:27 looked: nothing new', '09:12 looked: 1 new message', '08:57 looked: nothing new', '08:42 connected to the mailbox'] },
    workflows: empty ? [] : workflows,
    workflow: { id: 'w2', name: 'Bill reminders', enabled: true, written_by: 'Sprite', on_demand: true, needs_model: [],
      lines: [['start', 'Every day at 08:00', 0], ['look', 'Look at the bills that are not paid', 0], ['if', 'If one is due within three days', 0], ['show', 'Show it on the dashboard and ask whether it is paid', 1], ['tell', 'Send a notice to your phone', 1]].map(([kind, text, depth]) => ({ kind, text, depth })),
      recent: [2, 26, 50].map((h, i) => ({ outcome: 'done', state: 'done', question: '', steps: [{ text: ['2 bills shown', 'Nothing due', 'Nothing due'][i] }], started_at: now - h * H })) },
    machine_workflows: empty ? { ...machine, workflows: [] } : machine,
    settings: { person: 'Sam', version: '0.9.4', update: { can_update: true, last_version: '0.9.4', last_result: 'installed', last_at: now - D },
      model: { set: true, model: 'claude-sonnet', maker: 'Anthropic' },
      machine: { name: 'sprite-box', cpu: 'Ryzen 5 5600G', cores: 6, memory_mb: 16384, memory_free_mb: 9318, disk_mb: 480256, disk_free_mb: 391168, accelerators: [] },
      rounds: { on: true, every_hours: 3, from_hour: 8, to_hour: 22, today: 2, most_a_day: 6, last_at: now - 2 * H },
      assistants: [{ name: 'claude', can_write: true, mail: 'none', plugins: [], records: [] }, { name: 'gpt', can_write: false, mail: 'reads', plugins: [], records: [] }] },
    devices: [{ id: 'd1', name: 'Linux desktop', this: true, how: 'claim' }, { id: 'd2', name: "Sam's phone", how: 'icloud' }, { id: 'd3', name: 'Kitchen tablet', how: 'code' }],
  };
  const record = id => {
    const r = records.find(r => r.id === id) || records[0];
    return state === 'memory-edit'
      ? { id: r.id, own: true, version: 1, type: 'recipe', title: 'Seeded loaf', created_at: day(40), updated_at: day(2), writers: ['agent:Sprite'], fields: { serves: '8', oven: '230 C' }, blocks: [{ id: 'k1', text: '500 g flour, 360 g water, 10 g salt, 80 g seeds.' }] }
      : { id: r.id, own: false, type: 'bill', title: r.title, at: r.at, from: 'Mail', payee: 'Northgrid', amount: '84.20', due: '28 March', account: 'ending 4471', status: 'Not paid' };
  };
  window.__TAURI__ = {
    core: {
      convertFileSrc: () => 'data:text/html,' + encodeURIComponent(page),
      invoke: async (cmd, args) => cmd === 'wait' ? new Promise(() => {}) : cmd === 'memory_record' ? record(args.id) : structuredClone(answers[cmd] ?? {}),
    },
    event: { listen: async () => () => {} },
  };

  const wait = ms => new Promise(r => setTimeout(r, ms));
  const until = async (what, find) => { for (let i = 0; i < 100; i++) { const got = find(); if (got) return got; await wait(30); } throw new Error(state + ': never saw ' + what); };
  const $$ = s => document.querySelector(s);
  const row = words => [...document.querySelectorAll('li.pick')].find(li => li.textContent.includes(words));
  window.__settled = new Promise(done => addEventListener('load', done)).then(async () => {
    if (state === 'capture') return wait(100);
    if (state === 'claim') (await until('the join form', () => $$('#to-claim'))).click();
    if (!section) return wait(100);
    await until('the section', () => sprite.ready && !$$('#s-' + section).hidden);
    if (state === 'ask') { await until('tiles', () => $$('.tile')); dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })); }
    if (state === 'page') (await until('the page row', () => row('Household money'))).click();
    if (state === 'workflows') (await until('its row', () => row('Bill reminders'))).click();
    if (state === 'machine') (await until('its row', () => row('File scanned letters'))).click();
    if (state === 'notes') await until('the note', () => $$('[data-block-id]'));
    if (state === 'memory') { (await until('types', () => row('Bill'))).click(); (await until('records', () => row('Electricity, March'))).click(); }
    if (state === 'memory-edit') { (await until('records', () => row('Electricity, March'))).click(); (await until('Edit', () => [...document.querySelectorAll('button')].find(b => b.textContent === 'Edit'))).click(); }
    await wait(350);
    if (overlay === 'grid') {
      const script = document.createElement('script');
      script.src = '../../docs/design/desktop-ux/after/keylines.js';
      document.head.append(script);
      await new Promise(done => { script.onload = done; });
      spriteKeylines.show(true);
    }
  });
})();
