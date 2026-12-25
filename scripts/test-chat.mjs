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
  let messages = [
    {
      seq: 1, at: 1700000000, mine: true,
      text: 'Can you summarize **bold** and <script>window.__xss=99</script>?',
      thinking: false, failed: false, stopped: false, doing: '', waits: 0, files: [], cards: [],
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
      ].join('\\n'),
      thinking: false, failed: false, stopped: false, doing: '', waits: 0, files: [], cards: [],
    },
    {
      seq: 3, at: 1700000020, mine: false,
      text: 'Literal tags: <script>window.__xss=1</script> and <img src=x onerror="window.__xss=2">',
      thinking: false, failed: false, stopped: false, doing: '', waits: 0, files: [],
      cards: [
        {
          title: 'Bill reminders',
          headline: '2 bills due this week',
          urgent: true,
          run: 'run-42',
          choices: ['Paid both', 'Remind me Thursday'],
          parts: [{
            title: '',
            empty: '',
            lines: [
              { lead: 'Fri', title: 'Electricity', detail: 'Northgrid', figure: '84.20' },
              { lead: 'Sun', title: 'Gas', detail: 'Northgrid', figure: '57.10' },
            ],
          }],
        },
        {
          kind: 'approval',
          id: 'appr-7',
          title: 'Needs your answer',
          headline: 'Send reply to the plumber',
          asked_by: 'Inbox triage',
          source: 'Mail',
        },
        {
          title: 'Weather summary',
          headline: 'Dry until four',
          text: 'Light breeze from the west.',
        },
      ],
    },
    {
      seq: 4, at: 1700000030, mine: false,
      text: 'First streaming paragraph.\\n\\nSecond part',
      thinking: true, failed: false, stopped: false, doing: 'Writing', waits: 0, files: [], cards: [],
    },
  ];

  window.__testHost = {
    calls,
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
        if (cmd === 'reply_run') return {};
        if (cmd === 'answer_approval') return {};
        return {};
      },
    },
    event: { listen: async () => () => {} },
  };
  localStorage.setItem('section', 'chat');
})();
`;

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
      check(links[0].target === '_blank', 'link target must be _blank');
      check(links[0].rel.includes('noopener') && links[0].rel.includes('noreferrer'), 'link rel must include noopener noreferrer');
      check(md.textContent.includes('[bad](javascript:alert(1))'), 'unsafe link should render as literal text');

      check(md.querySelectorAll('ul > li').length === 2, 'bulleted list should have 2 items');
      check(md.querySelectorAll('ol > li').length === 2, 'numbered list should have 2 items');
      const bq = md.querySelector('blockquote');
      check(bq && bq.textContent.includes('Keep the tray out of frost.'), 'blockquote missing');
      const pre = md.querySelector('pre > code');
      check(pre && pre.textContent.includes('const x = 1 < 2 && "<script>";'), 'code block missing or mangled');

      const table = md.querySelector('table');
      check(!!table, 'table missing');
      check(table.querySelectorAll('thead th').length === 2, 'table should have 2 header cells');
      check(table.querySelectorAll('tbody tr').length === 2, 'table should have 2 body rows');
      const trBorder = getComputedStyle(table.querySelector('thead tr')).borderBottomWidth;
      check(parseFloat(trBorder) >= 1, 'table row should have hairline border, got ' + trBorder);

      // 3. Injection cases in msg[2].
      check(window.__xss === undefined, 'XSS executed: ' + window.__xss);
      check(msgs[2].querySelectorAll('script, img').length === 0, 'script/img elements must never be created');
      check(msgs[2].textContent.includes('<script>window.__xss=1</script>'), 'script tag must show as literal text');
      check(msgs[2].textContent.includes('<img src=x onerror="window.__xss=2">'), 'img tag must show as literal text');

      // 4. Cards in conversation (urgent, choices, approval Yes/No, result).
      const cards = [...msgs[2].querySelectorAll('.card')];
      check(cards.length === 3, 'expected 3 cards, got ' + cards.length);
      check(cards[0].classList.contains('urgent'), 'first card should be urgent');
      check(getComputedStyle(cards[0]).borderRadius === '8px', 'card radius should be 8px');
      const choiceBtns = [...cards[0].querySelectorAll('button')];
      check(choiceBtns.length === 2, 'expected 2 choice buttons');
      for (const b of choiceBtns) {
        const h = Math.round(b.getBoundingClientRect().height);
        check(h === 27, 'choice button height should be 27px, got ' + h);
      }
      choiceBtns[0].click();
      await new Promise(r => setTimeout(r, 100));
      check(window.__testHost.calls.some(c => c.cmd === 'reply_run' && c.args.run === 'run-42' && c.args.word === 'Paid both'), 'choice click did not invoke reply_run');

      const approvalBtns = [...cards[1].querySelectorAll('button')];
      check(approvalBtns.length === 2, 'expected Yes and No buttons');
      for (const b of approvalBtns) {
        const h = Math.round(b.getBoundingClientRect().height);
        check(h === 27, 'approval button height should be 27px, got ' + h);
      }
      approvalBtns[0].click();
      await new Promise(r => setTimeout(r, 100));
      check(window.__testHost.calls.some(c => c.cmd === 'answer_approval' && c.args.id === 'appr-7' && c.args.approve === true), 'Yes click did not invoke answer_approval(true)');

      // Re-click No on a fresh render (loadChat re-enabled / kept cards).
      const approvalBtns2 = [...document.querySelectorAll('#messages > .msg')[2].querySelectorAll('.card')[1].querySelectorAll('button')];
      approvalBtns2[1].click();
      await new Promise(r => setTimeout(r, 100));
      check(window.__testHost.calls.some(c => c.cmd === 'answer_approval' && c.args.id === 'appr-7' && c.args.approve === false), 'No click did not invoke answer_approval(false)');

      // 5. Streaming stability: node identity & scroll position preserved.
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
  console.log('PASS chat markdown, injection safety, streaming, and cards');
} finally {
  await chrome.close();
}
