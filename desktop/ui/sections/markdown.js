// Small DOM-building Markdown renderer for Chat messages.
// Builds DOM nodes directly (never innerHTML) so raw HTML such as <script> or
// <img onerror> is always shown as literal text.
(function (root) {
  'use strict';

  const SAFE_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

  function safeUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    // Strip ASCII control characters before checking scheme.
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
    try {
      const parsed = new URL(trimmed);
      return SAFE_SCHEMES.has(parsed.protocol.toLowerCase()) ? parsed.href : null;
    } catch {
      return null;
    }
  }

  function isWordChar(ch) {
    return !!ch && /[A-Za-z0-9_]/.test(ch);
  }

  function appendText(parent, text, doc) {
    if (!text) return;
    const last = parent.lastChild;
    if (last && last.nodeType === 3) last.nodeValue += text;
    else parent.appendChild(doc.createTextNode(text));
  }

  function findClosingTicks(s, from, count) {
    let i = from;
    while (i < s.length) {
      if (s[i] === '`') {
        let end = i;
        while (end < s.length && s[end] === '`') end++;
        if (end - i === count) return i;
        i = end;
      } else {
        i++;
      }
    }
    return -1;
  }

  function findClosingBracket(s, from) {
    let depth = 0;
    for (let i = from; i < s.length; i++) {
      if (s[i] === '\\' && i + 1 < s.length) { i++; continue; }
      if (s[i] === '`') {
        let n = 0;
        while (i + n < s.length && s[i + n] === '`') n++;
        const close = findClosingTicks(s, i + n, n);
        if (close !== -1) { i = close + n - 1; continue; }
      }
      if (s[i] === '[') depth++;
      else if (s[i] === ']') {
        if (depth === 0) return i;
        depth--;
      }
    }
    return -1;
  }

  function findClosingParen(s, from) {
    let depth = 0;
    for (let i = from; i < s.length; i++) {
      if (s[i] === '\\' && i + 1 < s.length) { i++; continue; }
      if (s[i] === '(') depth++;
      else if (s[i] === ')') {
        if (depth === 0) return i;
        depth--;
      }
    }
    return -1;
  }

  function parseLinkDest(raw) {
    let s = raw.trim();
    if (!s) return '';
    if (s[0] === '<') {
      const end = s.indexOf('>');
      if (end > 0) return s.slice(1, end).trim();
    }
    // Strip optional title after whitespace (e.g. `https://example.com "Title"`).
    const sp = s.search(/\s/);
    if (sp !== -1) s = s.slice(0, sp);
    return s.replace(/\\([()\\])/g, '$1');
  }

  function findDelim(s, from, delim, checkWord) {
    const len = delim.length;
    for (let i = from; i <= s.length - len; i++) {
      if (s[i] === '\\' && i + 1 < s.length) { i++; continue; }
      if (s[i] === '`') {
        let n = 0;
        while (i + n < s.length && s[i + n] === '`') n++;
        const close = findClosingTicks(s, i + n, n);
        if (close !== -1) { i = close + n - 1; continue; }
      }
      if (s.startsWith(delim, i)) {
        // Closing delimiter cannot be immediately preceded by whitespace.
        if (i === from || /\s/.test(s[i - 1])) continue;
        // Avoid matching a longer run when looking for single `*` or `_`.
        if (len === 1 && s[i + 1] === delim) { i++; continue; }
        if (checkWord && isWordChar(s[i + len])) continue;
        return i;
      }
    }
    return -1;
  }

  function renderInline(parent, text, doc, inLink) {
    let i = 0;
    while (i < text.length) {
      const ch = text[i];

      // Backslash escape for ASCII punctuation.
      if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|>~]/.test(text[i + 1])) {
        appendText(parent, text[i + 1], doc);
        i += 2;
        continue;
      }

      // Inline code span.
      if (ch === '`') {
        let n = 0;
        while (i + n < text.length && text[i + n] === '`') n++;
        const close = findClosingTicks(text, i + n, n);
        if (close !== -1) {
          let code = text.slice(i + n, close);
          if (code.length >= 2 && code[0] === ' ' && code[code.length - 1] === ' ' && /[^ ]/.test(code)) {
            code = code.slice(1, -1);
          }
          const node = doc.createElement('code');
          node.textContent = code;
          parent.appendChild(node);
          i = close + n;
          continue;
        }
        appendText(parent, text.slice(i, i + n), doc);
        i += n;
        continue;
      }

      // Link: [label](url)
      if (ch === '[' && !inLink) {
        const closeBracket = findClosingBracket(text, i + 1);
        if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
          const closeParen = findClosingParen(text, closeBracket + 2);
          if (closeParen !== -1) {
            const label = text.slice(i + 1, closeBracket);
            const dest = parseLinkDest(text.slice(closeBracket + 2, closeParen));
            const href = safeUrl(dest);
            if (href) {
              const a = doc.createElement('a');
              a.href = href;
              a.rel = 'noopener noreferrer';
              renderInline(a, label, doc, true);
              parent.appendChild(a);
            } else {
              // Unsafe scheme or invalid URL: render as literal text.
              appendText(parent, text.slice(i, closeParen + 1), doc);
            }
            i = closeParen + 1;
            continue;
          }
        }
      }

      // Emphasis: ***, **, *, ___, __, _
      if (ch === '*' || ch === '_') {
        const checkWord = ch === '_';
        if (checkWord && isWordChar(text[i - 1])) {
          appendText(parent, ch, doc);
          i++;
          continue;
        }
        let matched = false;
        for (const count of [3, 2, 1]) {
          const delim = ch.repeat(count);
          if (!text.startsWith(delim, i)) continue;
          // Opening delimiter cannot be followed by whitespace or another same char.
          if (i + count >= text.length || /\s/.test(text[i + count]) || text[i + count] === ch) continue;
          const close = findDelim(text, i + count, delim, checkWord);
          if (close !== -1) {
            const inner = text.slice(i + count, close);
            if (count === 3) {
              const strong = doc.createElement('strong');
              const em = doc.createElement('em');
              renderInline(em, inner, doc, inLink);
              strong.appendChild(em);
              parent.appendChild(strong);
            } else {
              const tag = count === 2 ? 'strong' : 'em';
              const el = doc.createElement(tag);
              renderInline(el, inner, doc, inLink);
              parent.appendChild(el);
            }
            i = close + count;
            matched = true;
            break;
          }
        }
        if (matched) continue;
      }

      appendText(parent, ch, doc);
      i++;
    }
  }

  const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
  const HEADING_RE = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
  const QUOTE_RE = /^ {0,3}>\s?(.*)$/;
  // Any indent will do: indented code blocks are not a form this renderer has.
  const LIST_RE = /^(\s*)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/;
  const MAX_DEPTH = 16; // lists and quotes inside each other; deeper ones show as plain lines
  const TABLE_SEP_RE = /^ {0,3}\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;

  function splitTableRow(line) {
    let s = line.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; }
      else if (s[i] === '|') { cells.push(cur.trim()); cur = ''; }
      else cur += s[i];
    }
    cells.push(cur.trim());
    return cells;
  }

  function isTableStart(lines, i) {
    if (i + 1 >= lines.length) return false;
    if (!lines[i].includes('|')) return false;
    if (!TABLE_SEP_RE.test(lines[i + 1])) return false;
    const head = splitTableRow(lines[i]);
    const sep = splitTableRow(lines[i + 1]);
    return head.length >= 2 && sep.length === head.length;
  }

  function parseAligns(sepLine) {
    return splitTableRow(sepLine).map(cell => {
      const left = cell.startsWith(':');
      const right = cell.endsWith(':');
      if (left && right) return 'center';
      if (right) return 'right';
      return '';
    });
  }

  function isBlockBoundary(lines, i) {
    const line = lines[i];
    if (!line.trim()) return true;
    if (FENCE_RE.test(line)) return true;
    if (HEADING_RE.test(line)) return true;
    if (QUOTE_RE.test(line)) return true;
    if (LIST_RE.test(line)) return true;
    if (isTableStart(lines, i)) return true;
    return false;
  }

  // How far a line is indented; a tab counts as four spaces.
  function indentOf(line) {
    let n = 0;
    for (const ch of line) {
      if (ch === ' ') n++;
      else if (ch === '\t') n += 4;
      else break;
    }
    return n;
  }

  // Take up to `n` columns of indent off a line.
  function dedent(line, n) {
    const have = indentOf(line);
    return ' '.repeat(Math.max(0, have - n)) + line.trimStart();
  }

  // One list from lines[i] on. Returns the list and the index of the first line after it.
  // A line belongs to an item when it is indented two or more past the item's marker
  // (people and models rarely indent exactly as far as the marker is wide).
  function parseList(lines, i, doc, depth) {
    const first = LIST_RE.exec(lines[i]);
    const numbered = first[2] !== undefined;
    const list = doc.createElement(numbered ? 'ol' : 'ul');
    if (numbered && Number(first[2]) !== 1) list.start = Number(first[2]);

    while (i < lines.length) {
      const marker = LIST_RE.exec(lines[i]);
      if (!marker || (marker[2] !== undefined) !== numbered) break;
      const base = indentOf(lines[i]);
      const under = [];
      let blank = false;
      i++;
      while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) { under.push(''); blank = true; i++; continue; }
        const indent = indentOf(line);
        const next = LIST_RE.exec(line);
        const inside = indent >= base + 2
          || (next ? indent > base && (next[2] !== undefined) !== numbered : !blank && !isBlockBoundary(lines, i));
        if (!inside) break;
        under.push(line);
        blank = false;
        i++;
      }
      // Blank lines at the end only separate this item from what follows.
      while (under.length && !under[under.length - 1]) under.pop();

      const shift = indentOf(under.find(l => indentOf(l) > 0) || '');
      const rest = under.map(l => dedent(l, shift));
      const li = doc.createElement('li');
      renderInline(li, marker[3], doc, false);
      while (rest.length && !isBlockBoundary(rest, 0)) {
        li.appendChild(doc.createElement('br'));
        renderInline(li, rest.shift(), doc, false);
      }
      for (const child of parseBlocks(rest.join('\n'), doc, depth + 1)) li.appendChild(child);
      list.appendChild(li);
    }
    return [list, i];
  }

  function parseBlocks(text, doc, depth = 0) {
    const nest = depth < MAX_DEPTH;
    const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      if (!lines[i].trim()) { i++; continue; }

      // Fenced code block.
      const fence = FENCE_RE.exec(lines[i]);
      if (fence) {
        const start = i;
        const marker = fence[1];
        const closeRe = new RegExp('^ {0,3}' + marker[0] + '{' + marker.length + ',}\\s*$');
        const codeLines = [];
        i++;
        while (i < lines.length && !closeRe.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const pre = doc.createElement('pre');
        const code = doc.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.appendChild(code);
        pre._mdSrc = 'code:' + lines.slice(start, i).join('\n');
        blocks.push(pre);
        continue;
      }

      // Heading.
      const heading = HEADING_RE.exec(lines[i]);
      if (heading) {
        const level = heading[1].length;
        const h = doc.createElement('h' + level);
        renderInline(h, heading[2] || '', doc, false);
        h._mdSrc = 'h:' + lines[i];
        blocks.push(h);
        i++;
        continue;
      }

      // Block quote.
      if (nest && QUOTE_RE.test(lines[i])) {
        const start = i;
        const inner = [];
        while (i < lines.length && QUOTE_RE.test(lines[i])) {
          inner.push(QUOTE_RE.exec(lines[i])[1]);
          i++;
        }
        const bq = doc.createElement('blockquote');
        for (const child of parseBlocks(inner.join('\n'), doc, depth + 1)) bq.appendChild(child);
        bq._mdSrc = 'bq:' + lines.slice(start, i).join('\n');
        blocks.push(bq);
        continue;
      }

      // Table.
      if (isTableStart(lines, i)) {
        const start = i;
        const headers = splitTableRow(lines[i]);
        const aligns = parseAligns(lines[i + 1]);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        const table = doc.createElement('table');
        const thead = doc.createElement('thead');
        const headTr = doc.createElement('tr');
        for (let c = 0; c < headers.length; c++) {
          const th = doc.createElement('th');
          if (aligns[c]) th.className = 'align-' + aligns[c];
          renderInline(th, headers[c], doc, false);
          headTr.appendChild(th);
        }
        thead.appendChild(headTr);
        table.appendChild(thead);

        if (rows.length) {
          const tbody = doc.createElement('tbody');
          for (const row of rows) {
            const tr = doc.createElement('tr');
            for (let c = 0; c < headers.length; c++) {
              const td = doc.createElement('td');
              if (aligns[c]) td.className = 'align-' + aligns[c];
              renderInline(td, row[c] || '', doc, false);
              tr.appendChild(td);
            }
            tbody.appendChild(tr);
          }
          table.appendChild(tbody);
        }
        table._mdSrc = 'tbl:' + lines.slice(start, i).join('\n');
        blocks.push(table);
        continue;
      }

      // Bulleted or numbered list, with whatever is indented under its items.
      if (nest && LIST_RE.test(lines[i])) {
        const start = i;
        const [list, end] = parseList(lines, i, doc, depth);
        i = end;
        list._mdSrc = 'list:' + lines.slice(start, i).join('\n');
        blocks.push(list);
        continue;
      }

      // Paragraph.
      const start = i;
      const paraLines = [];
      while (i < lines.length && (i === start || !isBlockBoundary(lines, i))) {
        paraLines.push(lines[i]);
        i++;
      }
      const p = doc.createElement('p');
      for (let k = 0; k < paraLines.length; k++) {
        if (k > 0) p.appendChild(doc.createElement('br'));
        renderInline(p, paraLines[k], doc, false);
      }
      p._mdSrc = 'p:' + paraLines.join('\n');
      blocks.push(p);
    }

    return blocks;
  }

  function render(text, doc) {
    const d = doc || document;
    const frag = d.createDocumentFragment();
    for (const block of parseBlocks(text, d)) frag.appendChild(block);
    return frag;
  }

  // Update a container in place so unchanged leading blocks stay mounted while streaming.
  function patch(container, text) {
    const doc = container.ownerDocument || document;
    const next = parseBlocks(text, doc);
    const cur = container.children;
    let common = 0;
    while (common < cur.length && common < next.length && cur[common]._mdSrc === next[common]._mdSrc) {
      common++;
    }
    while (container.children.length > common) {
      container.lastElementChild.remove();
    }
    for (let i = common; i < next.length; i++) {
      container.appendChild(next[i]);
    }
  }

  root.spriteMarkdown = { render, patch, safeUrl };
})(typeof globalThis !== 'undefined' ? globalThis : window);
