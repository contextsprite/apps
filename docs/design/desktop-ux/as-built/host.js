// Invented content for desktop/ui, in place of the Rust side. align-check.mjs loads it with
// --init-script; the state to show is the word after # in the page's address (capture.sh has them).
// It sets window.__settled, which align-check.mjs waits for. Nothing here is anyone's.
(() => {
  if (window.top !== window) return;
  const [state, overlay] = (location.hash.slice(1) || 'dashboard').split('+');   // '+grid' draws the keylines over it
  const now = Math.floor(Date.now() / 1000), H = 3600, D = 86400;
  const empty = state.startsWith('empty-');
  const section = { join: '', claim: '', capture: '', ask: 'dashboard', page: 'dashboard', 'mind-thing': 'mind', machine: 'workflows', 'chat-ask': 'chat', 'memory-edit': 'memory' }[state] ?? state.replace('empty-', '');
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
      facts: [['To', 'office@example.com'], ['Subject', 'Re: Tuesday']], text: 'Hello, Tuesday at nine is fine. The side gate will be open. Sam', note: 'Sent from Home mail.', choices: [['yes', 'allow'], ['no', 'refuse']] }] },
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
    .map(([title, ago], i) => ({ id: 'n' + (i + 1), title, at: now - ago, by: 'mine' }))
    .concat([['How Sam likes things', 2 * H], ['The roof repair', 7 * H], ['Work on this machine', 40 * 60]].map(([title, ago], i) => ({ id: 'k' + (i + 1), title, at: now - ago, by: 'sprite' })))
    .sort((a, b) => b.at - a.at);
  const thing = (id, line, think, next, weight, ago, more) => ({ id, line, think, next, weight, at: now - ago, choices: [], picks: [], how: [], own: id.startsWith('mnd'), note: '', asks: false, picture: false, ...more });
  const mind = {
    things: [
      thing('w1', 'Two parcels are at the depot. Which should come on Saturday?', 'The depot holds them until Tuesday.\n- Seed order\n- Bike tyres', 'Waiting for your answer', 5, 25 * 60, { asks: true, choices: ['both', 'neither'], picks: [{ id: 'p1', name: 'Seed order' }, { id: 'p2', name: 'Bike tyres' }] }),
      thing('mnd1', 'The roofer has not answered in six days', 'He said he would send a quote by the 20th. Nothing has come by mail or message, and rain is forecast from Thursday.', 'Waiting for your answer: ring him, or look for another roofer?', 4, 3 * H, { asks: true, note: 'k2', how: [{ step: 'I noticed', text: 'His last mail said "quote by Friday the 20th".' }, { step: 'I looked', text: 'No mail, call or message from him since.' }, { step: 'I think', text: 'A reminder now still leaves time before the rain.' }] }),
      thing('w2', 'Pay the electricity bill by Friday', 'Northgrid, 84.20. It is not marked paid.', 'I ask again on Thursday.', 5, 5 * H, { asks: true, choices: ['paid', 'remind me Thursday'] }),
      thing('mnd2', 'The allotment tenancy runs out next month', 'The renewal form came on the 12th and is in your mail. It is on your tasks for Wednesday.', 'Nothing to do until Wednesday.', 3, D),
      thing('mnd3', 'Lisbon: flights are booked, the hotel is not', 'Prices for the week you chose have gone up a little since Monday.', 'I look again on Friday.', 2, 2 * D),
    ],
    missing: [thing('mis1', 'The March card statement', 'The card was debited on the 3rd. With the statement I can check the insurance payment.', '', 3, 4 * D, { choices: ['not needed'] })],
    thoughts: [
      { at: now - 50 * 60, text: 'Checked the depot page: both parcels are still held.', came: 'From the parcel workflow', thread: '' },
      { at: now - 4 * H, text: 'Looked for a reply from the roofer. None yet.', came: 'Open the thread', thread: 'th2' },
      { at: now - D, text: 'The tenancy form asks for last year\'s plot number. It is in the 2025 letter.', came: 'From your mail', thread: '' },
    ],
    guesses: [{ id: 'g1', text: 'You do not want calls before nine.', why: 'You moved three morning calls to later this month.' }],
    told: [{ id: 'r1', text: 'Nothing after ten at night.', why: '' }, { id: 'r2', text: 'Bills over 200 need a word from me first.', why: '' }],
    how: 'k1', model: true,
  };
  const goalList = [
    { id: 'go1', title: 'Run', target: 3, per: 'week', value: 1, at_most: false, state: 'behind' },
    { id: 'go2', title: 'Eating out', target: 120, per: 'month', value: 96.5, at_most: true, state: 'on_track' },
    { id: 'go3', title: 'Read', target: 20, per: 'day', value: 20, at_most: false, state: 'met' },
  ];
  const iso = n => new Date((now - n * D) * 1000).toISOString().slice(0, 10);
  const goalPage = { goal: goalList[0], why: '1 of 3 done with two days left in the week. Two more runs are still possible.', from: iso(5), until: iso(-1), more: false,
    counted: [{ title: 'Morning run, river loop', day: iso(3), figure: '5.2 km' }],
    before: [{ from: iso(12), value: 3, held: true }, { from: iso(19), value: 2, held: false }, { from: iso(26), value: 3, held: true }] };
  const day = n => new Date((now - n * D) * 1000).toISOString();
  const records = [['Electricity, March', 'Northgrid · 84.20 due 28 March'], ['Water, quarter 1', 'Dalewater · 61.75 due 2 April'], ['Broadband', 'Fibrelane · 32.00 paid'], ['Council tax', 'Instalment 11 of 12 · 148.00'], ['Home insurance', 'Renewal quote · 212.40'], ['Mobile, Sam', 'Tello · 14.00 paid'], ['Gas, March', 'Northgrid · 57.10 due 30 March'], ['TV licence', 'Annual · 174.50 paid']]
    .map(([title, snippet], i) => ({ id: 'm' + (i + 1), title, snippet, at: day(i * 3 + 1) }));
  const steps = (...all) => all.map(([ok, text, output]) => ({ ok, text, output: output || '' }));
  const machine = {
    folder: '/home/runner/sprite/workflows', allow_file: '/home/runner/sprite/allow.json', allow_problem: '',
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

  // Work on this machine: invented repositories, use and figures.
  const tree = (name, main, branch, badges, line, touched, more = {}) => ({ path: '/home/runner/' + (main ? 'src/' : 'trees/') + name, name, main, branch, upstream: main ? 'origin/' + branch : '', ahead: 0, behind: 0, changed: 0, unpushed: 0, merged: false, missing: false, touched, subject: 'Tidy the seed list', badges, line, left: false, ...more });
  const bq = label => ({ tone: 'quiet', label }), bw = label => ({ tone: 'warn', label }), bb = label => ({ tone: 'busy', label });
  const work = {
    home: '/home/runner', folders: ['/home/runner/src'], note: true, at: now,
    repos: [
      { name: 'allotment-planner', path: '/home/runner/src/allotment-planner', remote: true, touched: now - 3 * D, left: 1, badges: [bw('Not pushed'), bq('1 merged')], line: 'Branch main. 2 worktrees. Commits not pushed in 1 folder.', trees: [
        tree('allotment-planner', true, 'main', [bq('Clean')], 'Everything is committed and pushed.', now - 6 * D),
        tree('beds', false, 'raised-beds', [bw('3 not pushed')], '3 commits not pushed.', now - 3 * D, { unpushed: 3, left: true }),
        tree('old-import', false, 'import', [bq('Merged')], 'Its branch is merged, so this worktree can go.', now - 9 * D, { merged: true })] },
      { name: 'choir-site', path: '/home/runner/src/choir-site', remote: true, touched: now - 300, left: 0, badges: [bb('Changing')], line: 'Branch spring-concert. 2 files changed and not committed.', trees: [
        tree('choir-site', true, 'spring-concert', [bb('Changing')], '2 files changed and not committed.', now - 300, { changed: 2 })] },
      { name: 'recipes', path: '/home/runner/src/recipes', remote: true, touched: now - 12 * D, left: 0, badges: [bq('Clean')], line: 'Branch main. Everything is committed and pushed.', trees: [
        tree('recipes', true, 'main', [bq('Clean')], 'Everything is committed and pushed.', now - 12 * D)] },
      { name: 'bike-log', path: '/home/runner/src/bike-log', remote: false, touched: now - 80 * D, left: 1, badges: [bw('Unsaved'), bq('No remote')], line: 'Branch main. Uncommitted changes in 1 folder.', trees: [
        tree('bike-log', true, 'main', [bw('Unsaved'), bq('No remote')], '4 files changed and not committed. Nothing else has a copy of this repository.', now - 80 * D, { changed: 4, left: true })] },
    ],
  };
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const workUsage = {
    total: { new: 6_400_000, cached: 91_000_000 }, elsewhere: { new: 300_000, cached: 2_000_000 }, outside: [{ folder: '/home/runner', new: 300_000 }],
    days: [0.4, 1.1, 0.9, 1.6, 0.2, 0.7, 1.5].map((m, i) => ({ day: '', weekday: weekdays[(new Date().getDay() + 1 + i) % 7], by: { 'Claude Code': Math.round(m * 800_000), Codex: Math.round(m * 200_000) } })),
    agents: [{ agent: 'Claude Code', new: 5_100_000, cached: 80_000_000, sessions: 31, active: 1 }, { agent: 'Codex', new: 1_300_000, cached: 11_000_000, sessions: 9, active: 0 }],
    trees: { '/home/runner/src/choir-site': { new: 3_900_000, cached: 50_000_000, sessions: 18, today: 2 }, '/home/runner/trees/beds': { new: 2_200_000, cached: 39_000_000, sessions: 12, today: 0 } },
    models: [{ model: 'claude-large', new: 5_100_000 }, { model: 'codex', new: 1_300_000 }],
    active: [{ agent: 'Claude Code', tree: '/home/runner/src/choir-site', cwd: '/home/runner/src/choir-site' }],
    limits: [{ agent: 'Codex', at: now - 2 * H, plan: 'plus', windows: [{ label: '5-hour window', used: 18, resets_at: now + 2 * H, over: false }, { label: 'This week', used: 31, resets_at: now + 4 * D, over: false }] }],
  };
  const workMachine = {
    name: 'desk', cores: 12, cpu: 14.2, load: 1.8, memory: 9.4e9, memory_total: 32e9, disk_free: 410e9, disk_total: 1000e9, write_rate: 2.4e6, written: 61e9,
    gpu: null, top: [{ name: 'cargo', cpu: 9.1, memory: 1.2e9, count: 4 }, { name: 'browser', cpu: 2.3, memory: 3.8e9, count: 18 }, { name: 'editor', cpu: 0.6, memory: 0.9e9, count: 1 }],
  };
  const answers = {
    work_repos: empty ? { ...work, repos: [] } : work, work_usage: empty ? { ...workUsage, days: workUsage.days.map(d => ({ ...d, by: {} })), total: { new: 0, cached: 0 }, agents: [], trees: {}, models: [], active: [], limits: [], elsewhere: { new: 0, cached: 0 } } : workUsage, work_machine: workMachine,
    start: { paired: state !== 'join' && state !== 'claim', locked: false, kept: true, person: 'Sam', box_name: 'Home box', version: '0.9.4', unlocks: true },
    theme: { os: 'linux' }, zoom_get: 1.25,
    mind: empty ? { things: [], missing: [], thoughts: [], guesses: [], told: [], how: '', model: true } : mind, mind_leave: mind, mind_answer: '',
    tasks: { tasks: empty ? [] : [{ id: 't0', kind: 'reminder', title: 'Send the signed form back', due_at: now - 3 * D, every: '' }, ...dashboard.todo.map(t => ({ ...t, kind: t.every ? 'chore' : 'reminder', every: t.every === 'day' ? '1d' : '' }))] },
    goals: { goals: empty ? [] : goalList }, goal: goalPage, goal_set: goalPage,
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
    if (state === 'mind-thing') (await until('its row', () => [...document.querySelectorAll('.w-row')].find(r => r.textContent.includes('roofer')))).click();
    if (state === 'goals') await until('the goal', () => $$('.g-counted'));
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
