// Mind: what Sprite is thinking about. Nothing here waits for the person:
// what does is on Today. Each thing can be opened, asked about and let go.
(() => {
  const { call, since, words } = sprite;
  const { card, fill, button, count, h2, openNote, openOver } = sprite.cards;
  const root = $('s-mind');
  root.classList.add('calm');
  const col = el('div', 'col');
  root.append(col);
  const FEW = 3;

  let mind = null;      // the box's page, or null before the first answer
  let failed = '';      // why it could not be read
  let rules = false;    // "What I go by" is open instead
  let all = false;      // everything it keeps an eye on is shown
  let timer = 0;
  const opened = new Map();   // what the person opened or closed, by id
  const asked = new Map();    // what they said on a card here, by its id

  const ago = at => { const s = since(at); return s === 'now' ? 'Just now' : s; };

  function thing(t, open) {
    const said = asked.get(t.id);
    const talk = t.talk || {};
    let came = null;
    if (talk.state === 'answered') came = { said: said ? 'You: ' + said : '', text: talk.text };
    else if (talk.state === 'failed') came = { said: said ? 'You: ' + said : '', text: talk.text, failed: true, retry: said ? [said] : null };
    else if (talk.state === 'working') came = { said: said ? 'You: ' + said : 'Working on what you said\u2026', text: '' };
    const menu = [];
    if (t.note) menu.push(['Open note', () => openNote(t.note)]);
    if (talk.thread) menu.push(['Open the conversation', () => openOver(talk.thread, t.line)]);
    menu.push(['Stop thinking about this', () => leave(t)]);
    return ['t:' + t.id, JSON.stringify([t, said]), () => card({
      title: t.line, line: (t.think || '').split('\n')[0], when: ago(t.at),
      text: t.think, next: t.next, how: t.how, came, menu,
      own: t.own && talk.state !== 'working', quiet: true, other: came ? 'Say something else\u2026' : 'Tell me more about this\u2026',
      open: opened.has(t.id) ? opened.get(t.id) : open,
      toggled: is => opened.set(t.id, is),
      answer: async word => {
        asked.set(t.id, word);
        const thread = await call('mind_answer', { id: t.id, word, picked: [] });
        t.sentTo = thread;
      },
      sent: async () => {
        await load();
        // A box from before cards kept what is said on them: it is a conversation there.
        const now = mind && mind.things.find(x => x.id === t.id);
        if (t.sentTo && !(now && now.talk && now.talk.thread)) openOver(t.sentTo, t.line);
      },
    })];
  }

  async function leave(t) {
    mind = await call('mind_leave', { id: t.id, later: false });
    draw();
    sprite.toast('Sprite lets it go', async () => { await call('done_undo', { id: t.id }); await load(); });
  }

  function group(title, cls, specs) {
    if (!specs.length) return [];
    return [...h2(title), ['g:' + title, JSON.stringify(specs.map(s => s.slice(0, 2))), () => el('div', cls), specs]];
  }

  const guess = g => ['g:' + g.id, JSON.stringify(g), () => card({
    title: g.text, line: g.why, text: g.why, plain: true, choices: [['yes', 'That\u2019s right'], ['no', 'Not really']],
    open: opened.get(g.id), toggled: is => opened.set(g.id, is),
    answer: word => call('mind_answer', { id: g.id, word, picked: [] }), sent: load,
  })];

  function head(title, link, go) {
    const box = el('header', 'ph');
    box.append(el('h1', '', title), button(link, 'link', go));
    return box;
  }

  function pageSpecs() {
    const specs = [['head', '', () => head('Mind', 'What I go by', () => { rules = true; draw(); root.scrollTop = 0; })]];
    const quiet = mind ? mind.things.filter(t => !t.asks) : [];
    const big = quiet.filter(t => t.weight >= 3), small = quiet.filter(t => t.weight < 3);
    const asks = mind ? mind.things.length - quiet.length + mind.missing.length : 0;
    const lead = !mind ? (failed || (sprite.ready ? 'Reading\u2026' : ''))
      : (quiet.length ? count(quiet.length, 'thing', 'things') + ' on my mind.' : 'Nothing in particular on my mind.')
        + (asks ? ' ' + count(asks, 'question is', 'questions are') + ' waiting for you on Today.' : '');
    specs.push(['lead', lead, () => el('p', 'lead', lead)]);
    if (!mind) return specs;
    specs.push(...group('Thinking about', 'needs', big.map((t, i) => thing(t, i === 0))));
    const shown = all ? small : small.slice(0, FEW);
    specs.push(...group('Keeping an eye on', 'going', shown.map(t => thing(t, false))));
    if (small.length > FEW) {
      const text = all ? 'Show fewer' : 'Show ' + (small.length - FEW) + ' more';
      specs.push(['more', text, () => button(text, 'rest', () => { all = !all; draw(); })]);
    }
    specs.push(...group('I may have noticed', 'going', mind.guesses.map(guess)));
    if (mind.thoughts.length) {
      specs.push(...h2('Lately'), ['lately', JSON.stringify(mind.thoughts), () => {
        const log = el('div', 'log2');
        for (const th of mind.thoughts) {
          const what = el('div');
          what.append(words(th.text));
          if (th.thread) what.append(button(th.came || 'Open the conversation', 'link', () => openOver(th.thread, 'Sprite')));
          log.append(el('span', 'at', ago(th.at)), what);
        }
        return log;
      }]);
    }
    if (!mind.model) specs.push(['key', '', () => el('p', 'lead', 'The box has no model key, so Sprite does not think by itself.')]);
    return specs;
  }

  function ruleSpecs() {
    const told = mind ? mind.told : [];
    return [
      ['head2', '', () => head('What I go by', 'Back to Mind', () => { rules = false; draw(); root.scrollTop = 0; })],
      ['lead', 'r', () => el('p', 'lead', 'What you told me about how you like things.')],
      ...told.map(r => ['r:' + r.id, r.text, () => {
        const row = el('div', 'rule2');
        row.append(words(r.text), button('Forget', 'link', async () => {
          try { mind = await call('mind_leave', { id: r.id, later: false }); draw(); } catch (e) { sprite.banner(String(e)); }
        }));
        return row;
      }]),
      ...(told.length ? [] : [['none', '', () => el('p', 'none', 'Nothing yet. Say it in a conversation, like \u201CNothing after ten at night\u201D.')]]),
      ...(mind && mind.how ? [['write', '', () => button('Write it yourself', 'link flush', () => openNote(mind.how))]] : []),
    ];
  }

  function draw() {
    const specs = rules ? ruleSpecs() : pageSpecs();
    // A group stays and only its cards change.
    fill(col, specs.map(([key, sig, make, inner]) => [key, inner ? '' : sig, make]));
    for (const [key, , , inner] of specs) if (inner) fill([...col.children].find(n => n._key === key), inner);
  }

  async function load() {
    if (!sprite.ready) return draw();
    try { mind = await call('mind'); failed = ''; } catch (e) { failed = String(e); if (mind) sprite.banner(failed); }
    draw();
  }

  sprite.section('mind', {
    local: true,
    show() { draw(); load(); clearInterval(timer); timer = setInterval(load, 30000); },
    hide() { clearInterval(timer); rules = false; asked.clear(); },
    news: load,
  });
})();
