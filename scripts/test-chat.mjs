#!/usr/bin/env node
// Page test for Chat Markdown rendering, XSS safety, streaming stability, and conversation cards.
// Runs desktop/ui/index.html in headless Chromium with a mock Tauri host (zero npm dependencies).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const INDEX_URL = pathToFileURL(path.join(ROOT, 'desktop/ui/index.html')).href;
const CHROME = process.env.CHROME || process.env.CHROMIUM || 'chromium';

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  close() { this.ws.close(); }
}

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprite-chat-test-'));
  const proc = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--force-device-scale-factor=1',
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-port=0',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chromium startup timed out:\n${stderr}`)), 12000);
    proc.stderr.on('data', d => {
      stderr += d.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', code => { clearTimeout(timer); reject(new Error(`Chromium exited (${code}):\n${stderr}`)); });
  });
  const cdp = new CDPClient(wsUrl);
  await cdp.ready;
  return {
    cdp,
    async close() {
      try { cdp.close(); } catch {}
      try { proc.kill('SIGTERM'); } catch {}
      await new Promise(r => setTimeout(r, 150));
      try { proc.kill('SIGKILL'); } catch {}
      fs.rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

const MOCK_HOST = `
(() => {
  const calls = [];
  let waitResolve = null;
  let seq = 10;
  // The shapes desktop/src/chat.rs gives: an approval, a yes or no, a choice, and one already answered.
  const ASKS = {
    mail: {
      kind: 'approval', id: 'ask_1', open: true, title: 'Sprite wants to send an email', question: 'Saturday',
      facts: [['From', 'Home mail'], ['To', 'sam@example.org']], text: 'Shall we say ten?\\n\\nSamira',
      note: 'This is the whole message. It goes out from your account only if you send it.',
      choices: [['yes', 'Send it'], ['no', "Don't send"]],
    },
    gate: {
      kind: 'run', id: 'run_1', workflow: 'wf_1', open: true, title: 'Office', question: 'Log the office?', asked: 1700000020, steps: 2,
      choices: [['yes', 'yes'], ['no', 'no']],
    },
    words: {
      kind: 'run', id: 'run_2', workflow: 'wf_2', open: true, title: 'Bins', question: 'Put the bins out', asked: 1700000020, steps: 1,
      choices: [['done', 'done'], ['later', 'later'], ['', '']],
    },
    answered: { kind: 'approval', id: 'ask_0', open: false, title: 'Home mail', question: 'Friday', answer: 'Sent to kim@example.org.' },
  };
  let messages = [
    {
      seq: 1, at: 1700000000, mine: true,
      text: 'Can you summarize **bold** and <script>window.__xss=99</script>?',
      thinking: false, failed: false, stopped: false, doing: '', waits: [], files: [], cards: [],
    },
    {
      seq: 2, at: 1700000010, mine: false,
      text: [
        '# Planting Notes',
        '',
        'First paragraph with **bold**, *italic*, and \`inline_code\`.',
        'Second line with [Example Docs](https://example.com/guide) and [bad](javascript:alert(1)).',
        '',
        '## Checklist',
        '',
        '- Water **seedlings**',
        '- Check *soil* moisture',
        '',
        '1. First step',
        '2. Second step',
        '',
        '> Keep the tray out of frost.',
        '',
        '\`\`\`js',
        'const x = 1 < 2 && "<script>";',
        '\`\`\`',
        '',
        '| Crop | Days |',
        '| --- | ---: |',
        '| Radish | 25 |',
        '| Pea | 60 |',
        '',
        '### Beds',
        '',
        '- North bed',
        '    - Radish',
        '      - Row *one*',
        '    - Pea',
        '- South bed',
        '  continues here',
        '  1. Dig',
        '  2. Rake',
        '',
        '- West bed',
        '',
        '1. Soak',
        '  - Overnight',
        '',
        '2. Sow',
        '\\t- Thinly',
        '',
        '| Bed | Middle | Note |',
        '| --- | :---: | --- |',
        '| North | x | Shady |',
      ].join('\\n'),
      thinking: false, failed: false, stopped: false, doing: '', waits: [], files: [], cards: [],
    },
    {
      seq: 3, at: 1700000020, mine: false,
      text: 'Literal tags: <script>window.__xss=1</script> and <img src=x onerror="window.__xss=2">',
      thinking: false, failed: false, stopped: false, doing: '', files: [],
      waits: [ASKS.mail, ASKS.gate, ASKS.words, ASKS.answered],
      cards: [
        {
          title: 'Bill reminders',
          headline: '2 bills due this week',
          text: 'Both from the joint account.',
          parts: [{ title: 'This week', empty: '', lines: [
            { lead: 'Fri', title: 'Electricity', detail: 'Northgrid', figure: '84.20' },
            { lead: 'Sun', title: 'Gas', detail: '', figure: '57.10' },
          ] }, { title: 'Later', empty: 'Nothing yet.', lines: [] }],
        },
        {
          title: 'Weather summary',
          headline: 'Dry until four',
          text: 'Light breeze from the west.',
          parts: [],
        },
      ],
    },
    {
      seq: 4, at: 1700000030, mine: false,
      text: 'First streaming paragraph.\\n\\nSecond part',
      thinking: true, failed: false, stopped: false, doing: 'Writing', waits: [], files: [], cards: [],
    },
  ];

  window.__testHost = {
    calls,
    fail: '',        // what the next answer runs into
    hold: null,      // set to a promise to keep an answer on its way
    // A wait as the box has it now, answered here or on another device.
    settle(id, now, tell) {
      messages = messages.map(m => ({ ...m, waits: m.waits.map(w => w.id === id ? now : w) }));
      if (tell && waitResolve) { const r = waitResolve; waitResolve = null; r({ seq: ++seq, changed: true }); }
    },
    pushStream(nextText, thinking = true) {
      seq++;
      messages = messages.map(m => m.seq === 4 ? { ...m, text: nextText, thinking } : m);
      if (waitResolve) {
        const r = waitResolve;
        waitResolve = null;
        r({ seq, changed: true });
      }
    },
  };

  window.__TAURI__ = {
    core: {
      invoke: async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === 'start') return { paired: true, locked: false, kept: true };
        if (cmd === 'zoom_get') return 1;
        if (cmd === 'theme') return { look: 'system' };
        if (cmd === 'threads') return [{ id: 't1', title: 'Garden', last: 'Today', unread: false }];
        if (cmd === 'chat') return { messages, has_model: true, seq };
        if (cmd === 'wait') return new Promise(resolve => { waitResolve = resolve; });
        if (cmd === 'open_link') return null;
        if (cmd === 'answer_wait') {
          const host = window.__testHost;
          if (host.hold) await host.hold;
          if (host.fail) { const why = host.fail; host.fail = ''; throw why; }
          const w = messages.flatMap(m => m.waits).find(w => w.id === args.id);
          // An answered run gives way to its workflow, under the workflow's own id.
          const now = w.kind === 'run' ? { kind: 'workflow', id: w.workflow, title: 'Workflow', question: w.title } : { kind: w.kind, id: w.id, title: w.title, question: w.question };
          host.settle(args.id, { ...now, open: false, answer: 'You said ' + args.word + '.' });
          return null;
        }
        throw new Error('unexpected command: ' + cmd);
      },
    },
    event: { listen: async () => () => {} },
  };
  localStorage.setItem('section', 'chat');
})();
`;

// The same invented conversation for docs/design/desktop-ux/align-check.mjs --init-script.
if (process.argv[2] === '--host') {
  process.stdout.write(MOCK_HOST);
  process.exit(0);
}

const chrome = await launchChrome();
try {
  const { targetId } = await chrome.cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await chrome.cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await chrome.cdp.send('Page.enable', {}, sessionId);
  await chrome.cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 800, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  await chrome.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK_HOST }, sessionId);
  await chrome.cdp.send('Page.navigate', { url: INDEX_URL }, sessionId);

  // Wait for Chat messages to finish rendering.
  await new Promise(r => setTimeout(r, 800));

  const res = await chrome.cdp.send('Runtime.evaluate', {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      const check = (cond, msg) => { if (!cond) throw new Error(msg); };
      const msgs = [...document.querySelectorAll('#messages > .msg')];
      check(msgs.length === 4, 'expected 4 messages, got ' + msgs.length);

      // 1. Person's own message stays plain text (no bold, no script tag).
      const mine = msgs[0];
      check(mine.classList.contains('mine'), 'msg 0 should be .mine');
      check(mine.querySelectorAll('strong, script, .md').length === 0, 'mine message must stay plain text');
      check(mine.textContent.includes('**bold**'), 'mine message should keep raw **bold**');
      check(mine.textContent.includes('<script>window.__xss=99</script>'), 'mine message should keep literal script tag');

      // 2. Markdown forms in reply msg[1].
      const md = msgs[1].querySelector('.md');
      check(!!md, 'reply should have .md container');
      const h1 = md.querySelector('h1');
      const h2 = md.querySelector('h2');
      check(h1 && h1.textContent === 'Planting Notes', 'h1 missing');
      check(h2 && h2.textContent === 'Checklist', 'h2 missing');
      const h1Style = getComputedStyle(h1);
      check(parseFloat(h1Style.fontSize) <= 14, 'heading should be small, got ' + h1Style.fontSize);
      check(Number(h1Style.fontWeight) >= 600, 'heading should be bold, got ' + h1Style.fontWeight);

      check(md.querySelectorAll('p').length >= 1, 'paragraphs missing');
      check([...md.querySelectorAll('strong')].some(e => e.textContent === 'bold'), 'bold missing');
      check([...md.querySelectorAll('em')].some(e => e.textContent === 'italic'), 'italic missing');
      check([...md.querySelectorAll('code')].some(e => e.textContent === 'inline_code'), 'inline code missing');

      const links = [...md.querySelectorAll('a')];
      check(links.length === 1, 'expected exactly 1 safe link, got ' + links.length);
      check(links[0].href === 'https://example.com/guide', 'link href mismatch: ' + links[0].href);
      check(!links[0].getAttribute('target'), 'link must not set target="_blank", got ' + links[0].getAttribute('target'));
      check(links[0].rel.includes('noopener') && links[0].rel.includes('noreferrer'), 'link rel must include noopener noreferrer');
      check(md.textContent.includes('[bad](javascript:alert(1))'), 'unsafe link should render as literal text');

      // Clicking a link routes through the desktop host's open_link command without navigating.
      links[0].click();
      await new Promise(r => setTimeout(r, 80));
      check(
        window.__testHost.calls.some(c => c.cmd === 'open_link' && c.args && c.args.url === 'https://example.com/guide'),
        'link click did not invoke open_link with https://example.com/guide'
      );

      check(md.querySelectorAll('ul')[0].children.length === 2, 'bulleted list should have 2 items');
      check(md.querySelectorAll('ol')[0].children.length === 2, 'numbered list should have 2 items');
      const bq = md.querySelector('blockquote');
      check(bq && bq.textContent.includes('Keep the tray out of frost.'), 'blockquote missing');
      const pre = md.querySelector('pre > code');
      check(pre && pre.textContent.includes('const x = 1 < 2 && "<script>";'), 'code block missing or mangled');
      check(getComputedStyle(md.querySelector('pre')).boxShadow === 'none', 'code block should not have a hairline box-shadow');

      const table = md.querySelector('table');
      check(!!table, 'table missing');
      check(table.querySelectorAll('thead th').length === 2, 'table should have 2 header cells');
      check(table.querySelectorAll('tbody tr').length === 2, 'table should have 2 body rows');
      const trBorder = getComputedStyle(table.querySelector('thead tr')).borderBottomWidth;
      check(parseFloat(trBorder) === 0, 'table row should group by whitespace without hairline border, got ' + trBorder);

      // Nested lists: written with 4, 2 and tab indents, and with blank lines between items.
      const outline = list => list.tagName.toLowerCase() + '(' + [...list.children].map(li =>
        [...li.childNodes].map(n => /^(UL|OL)$/.test(n.nodeName) ? outline(n) : n.nodeName === 'BR' ? '/' : n.textContent).join('')
      ).join(', ') + ')';
      const lists = [...md.children].filter(n => /^(UL|OL)$/.test(n.nodeName)).map(outline);
      const wanted = [
        'ul(Water seedlings, Check soil moisture)',
        'ol(First step, Second step)',
        'ul(North bedul(Radishul(Row one), Pea), South bed/continues hereol(Dig, Rake), West bed)',
        'ol(Soakul(Overnight), Sowul(Thinly))',
      ];
      check(JSON.stringify(lists) === JSON.stringify(wanted), 'lists mismatch: ' + JSON.stringify(lists));

      // Table columns follow the separator row only; a last column of text stays on the left.
      const alignOf = (t, n) => getComputedStyle(md.querySelectorAll('table')[t].querySelectorAll('tbody td')[n]).textAlign;
      check(alignOf(0, 1) === 'right', 'a ---: column should align right');
      check(alignOf(1, 1) === 'center', 'a :---: column should be centred');
      check(alignOf(1, 2) === 'left', 'a plain last column should align left, got ' + alignOf(1, 2));

      // Very deep nesting must not break the page.
      const deep = document.createElement('div');
      window.spriteMarkdown.patch(deep, '>'.repeat(20000) + ' deep');
      check(deep.textContent.includes('deep'), 'deep quotes lost their text');

      // 3. Injection cases in msg[2].
      check(window.__xss === undefined, 'XSS executed: ' + window.__xss);
      check(msgs[2].querySelectorAll('script, img').length === 0, 'script/img elements must never be created');
      check(msgs[2].textContent.includes('<script>window.__xss=1</script>'), 'script tag must show as literal text');
      check(msgs[2].textContent.includes('<img src=x onerror="window.__xss=2">'), 'img tag must show as literal text');

      // 4. Cards: title, headline and text, then parts as the Dashboard draws them.
      const cards = [...msgs[2].querySelector('.cards').children];
      check(cards.length === 2, 'expected 2 cards, got ' + cards.length);
      check(getComputedStyle(cards[0]).boxShadow === 'none', 'card should not have a hairline box-shadow');
      check(cards[0].querySelector('small')?.textContent === 'Bill reminders', 'card title mismatch');
      check(cards[0].querySelector('strong')?.textContent === '2 bills due this week', 'card headline mismatch');
      check(cards[0].querySelector('p')?.textContent === 'Both from the joint account.', 'card text mismatch');
      const lines = [...cards[0].querySelectorAll('.line')].map(l => [...l.children].map(c => c.textContent).join('|'));
      check(JSON.stringify(lines) === JSON.stringify(['Fri|Electricity · Northgrid|84.20', 'Sun|Gas|57.10']), 'card lines mismatch: ' + JSON.stringify(lines));
      check(cards[0].querySelector('.empty')?.textContent === 'Nothing yet.', 'an empty part says so');
      check(cards[0].querySelectorAll('button').length === 0, 'cards have no buttons');

      // 5. What waits for the person: shown whole, and answered here.
      const host = window.__testHost;
      const asks = () => [...document.querySelectorAll('#messages > .msg')[2].querySelectorAll('.cards')[1].children];
      const later = ms => new Promise(r => setTimeout(r, ms));
      const sent = () => host.calls.filter(c => c.cmd === 'answer_wait').map(c => c.args);
      const labels = card => [...card.querySelectorAll('button')].map(b => b.textContent).join('|');
      check(asks().length === 4, 'expected 4 waits, got ' + asks().length);
      check(msgs[1].querySelector('.cards') === null, 'nothing waits under the second message');
      const [mail, gate, words, done] = asks();
      check(['Home mail', 'sam@example.org', 'Saturday', 'Shall we say ten?', 'This is the whole message.'].every(t => mail.textContent.includes(t)), 'the whole message is shown: ' + mail.textContent);
      check(labels(mail) === "Send it|Don't send" && labels(gate) === 'Yes|No' && labels(words) === 'Done|Later|', 'choices mismatch');
      check(asks().slice(0, 3).every(c => c.querySelectorAll('button.main').length === 1), 'one main action each');
      check([...mail.querySelectorAll('button')].every(b => b.getBoundingClientRect().height === 27), 'buttons are 27 px high');
      check(done.textContent.includes('Sent to kim@example.org.') && !done.querySelector('button'), 'an answered wait shows its answer and no buttons');
      check(sent().length === 0 && !document.activeElement.closest('.ask'), 'nothing is answered or focused by itself');

      // On its way: the buttons are off, and a second press sends nothing.
      let release;
      host.hold = new Promise(r => { release = r; });
      host.fail = 'the box is away';
      const send = mail.querySelector('button');
      send.focus();
      send.click();
      send.click();
      check([...mail.querySelectorAll('button')].every(b => b.disabled) && mail.textContent.includes('Sending your answer'), 'buttons are off while the answer is sent');
      check(!gate.querySelector('button').disabled, 'the other waits stay open');
      host.pushStream('First streaming paragraph.\\n\\nSecond part', true);
      await later(80);
      check(asks()[0] === mail && send.disabled, 'news meanwhile leaves the answer on its way');
      release(); host.hold = null;
      await later(80);
      check(asks()[0] === mail && !send.disabled && mail.querySelector('.bad').textContent.includes('the box is away'), 'a failure is said, and the buttons work again');
      check(document.activeElement === send, 'the keyboard is back on the button');
      send.click();
      await later(80);
      check(asks()[0].textContent.includes('You said yes.') && !asks()[0].querySelector('button'), 'the answer is shown afterwards');
      check(document.activeElement === asks()[0], 'the keyboard stays on the answered card');
      check(asks()[1] === gate, 'the other cards are left as they were');
      check(JSON.stringify(sent()) === JSON.stringify([1, 2].map(() => ({ kind: 'approval', id: 'ask_1', word: 'yes' }))), 'sent: ' + JSON.stringify(sent()));

      // Answered on another device: it updates here by itself.
      const elsewhere = document.activeElement;
      host.settle('run_2', { kind: 'workflow', id: 'wf_2', open: false, title: 'Workflow', question: 'Bins', answer: 'You answered “later”.' }, true);
      await later(80);
      check(asks()[2].textContent.includes('You answered “later”.') && !asks()[2].querySelector('button'), 'an answer from elsewhere shows here');
      check(sent().length === 2 && document.activeElement === elsewhere, 'nothing more was sent, and the keyboard did not move');

      // 6. Streaming stability: node identity & scroll position preserved.
      const box = document.getElementById('messages');
      const streamNode = document.querySelectorAll('#messages > .msg')[3];
      const firstPara = streamNode.querySelector('.md > p');
      check(!!firstPara, 'streaming message should have first paragraph');
      box.scrollTop = 40; // scrolled up away from bottom
      const savedScroll = box.scrollTop;
      window.__testHost.pushStream('First streaming paragraph.\\n\\nSecond part grows with **more** text.', true);
      await new Promise(r => setTimeout(r, 150));
      const streamNodeAfter = document.querySelectorAll('#messages > .msg')[3];
      check(streamNodeAfter === streamNode, 'streaming message node should be updated in place, not replaced');
      check(streamNodeAfter.querySelector('.md > p') === firstPara, 'unchanged leading paragraph should stay mounted');
      check(streamNodeAfter.textContent.includes('grows with more text.'), 'streamed text did not update');
      check(Math.abs(box.scrollTop - savedScroll) <= 1, 'scroll position lost while streaming: was ' + savedScroll + ', now ' + box.scrollTop);

      // No auto-navigation.
      check(location.href.endsWith('desktop/ui/index.html'), 'page navigated unexpectedly: ' + location.href);

      return 'PASS';
    })()`,
  }, sessionId);

  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  }
  if (res.result?.value !== 'PASS') {
    throw new Error('Unexpected test result: ' + JSON.stringify(res.result));
  }

  // The keyboard, as real keys: Tab reaches the buttons from the card before, Enter presses the focused one, once.
  const look = async expression => (await chrome.cdp.send('Runtime.evaluate', { returnByValue: true, expression }, sessionId)).result.value;
  const key = (type, name, code, more = {}) => chrome.cdp.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code, ...more }, sessionId);
  await look("document.querySelectorAll('.ask')[0].focus()");
  await key('keyDown', 'Tab', 9); await key('keyUp', 'Tab', 9);
  await key('keyDown', 'Tab', 9); await key('keyUp', 'Tab', 9);
  const on = await look("document.activeElement.textContent");
  if (on !== 'No') throw new Error('Tab should reach the second button, got ' + on);
  if (await look("window.__testHost.calls.filter(c => c.cmd === 'answer_wait').length") !== 2) throw new Error('Tab alone answered something');
  await look("window.__testHost.fail = 'the box is away'");
  const enter = { text: '\r' };
  await key('keyDown', 'Enter', 13, enter);
  await new Promise(r => setTimeout(r, 150));
  for (let i = 0; i < 3; i++) await key('keyDown', 'Enter', 13, { ...enter, autoRepeat: true });
  await key('keyUp', 'Enter', 13);
  await new Promise(r => setTimeout(r, 150));
  const pressed = await look("JSON.stringify(window.__testHost.calls.filter(c => c.cmd === 'answer_wait').slice(2).map(c => c.args))");
  if (pressed !== JSON.stringify([{ kind: 'run', id: 'run_1', word: 'no' }])) throw new Error('Enter should answer once, sent ' + pressed);
  // Tried again and taken: the run's card gives way to its workflow's, and the keyboard goes along.
  await key('keyDown', 'Enter', 13, enter); await key('keyUp', 'Enter', 13);
  await new Promise(r => setTimeout(r, 150));
  const held = await look("document.activeElement.closest('.card')?.textContent || document.activeElement.tagName");
  if (held !== 'WorkflowOfficeYou said no.') throw new Error('the keyboard should be on the answered card, is on ' + held);

  const { targetInfos } = await chrome.cdp.send('Target.getTargets');
  const pageTargets = targetInfos.filter(t => t.type === 'page' && !t.url.startsWith('about:blank'));
  if (pageTargets.length !== 1) {
    throw new Error('Expected 1 page target (no new window opened), got ' + pageTargets.length + ': ' + JSON.stringify(pageTargets.map(t => t.url)));
  }
  console.log('PASS chat markdown, injection safety, external links, streaming, cards, and answering what waits');
} finally {
  await chrome.close();
}
