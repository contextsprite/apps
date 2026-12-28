// This file is installed in a named WebKit content world. Only native code
// supplies commands; page text never becomes JavaScript or a native message.
(() => {
  if (globalThis.spriteBrowser) return;
  let documentId = crypto.randomUUID();
  let ids = new WeakMap();
  let targets = new Map();
  let counter = 0;
  const compact = s => String(s || '').replace(/\s+/g, ' ').trim();
  const forbidden = e => {
    const ac = (e.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/);
    return e.matches('input[type="password"],input[type="file"]') ||
      ac.some(t => t === 'one-time-code' || t.startsWith('cc-')) ||
      /password|passcode|card.?number|security.?code|\bcvv\b|\bcvc\b|\botp\b/i.test([e.name, e.id, e.getAttribute('aria-label')].join(' '));
  };
  const visible = e => {
    const s = e.ownerDocument.defaultView.getComputedStyle(e);
    return !e.closest('[hidden],[inert],[aria-hidden="true"]') && s.visibility !== 'hidden' && s.display !== 'none' && (s.display === 'contents' || e.getClientRects().length > 0);
  };
  // A label's words without those of the control it wraps, such as a select's options.
  const named = l => { const c = l.cloneNode(true); c.querySelectorAll('select,textarea,input,button').forEach(x => x.remove()); return c.textContent; };
  const label = e => compact(e.getAttribute('aria-label') ||
    (e.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => e.ownerDocument.getElementById(id)?.textContent || '').join(' ') ||
    (e.labels ? [...e.labels].map(named).join(' ') : '') ||
    e.getAttribute('placeholder') || e.getAttribute('alt') ||
    (e.matches('input,textarea,select') ? e.name : e.textContent)).slice(0, 200);
  const signature = e => JSON.stringify([e.tagName,e.getAttribute('type'),e.getAttribute('role'),label(e),e.getAttribute('href'),e.getAttribute('autocomplete')]);
  const interactive = e => e.matches('a[href],button,input:not([type="hidden"]),textarea,select,[contenteditable="true"],[role="button"],[role="link"],[role="checkbox"],[role="textbox"],[role="combobox"],[onclick],[tabindex]');
  function reference(e) {
    let id = ids.get(e);
    if (!id) { id = ++counter; ids.set(e,id); targets.set(id,{element:e,signature:signature(e)}); }
    else targets.get(id).signature=signature(e);
    return id;
  }
  function target(c) {
    if (c.document !== documentId) throw Error('the page changed; read it again');
    const entry = targets.get(c.reference);
    if (!entry || !entry.element.isConnected || !visible(entry.element) || entry.signature !== signature(entry.element)) throw Error('the element changed; read the page again');
    const e=entry.element;
    if (e.disabled || e.getAttribute('aria-disabled') === 'true') throw Error('this element is disabled');
    if (forbidden(e)) throw Error('this field is for the person to fill in');
    return e;
  }
  function read() {
    const lines=[]; let size=0, truncated=false, visited=0;
    function add(s) {
      s=compact(s); if (!s || truncated) return;
      if (size+s.length+1>19950) { truncated=true; return; }
      lines.push(s); size+=s.length+1;
    }
    function walk(node) {
      if (truncated) return;
      if (++visited>15000) {truncated=true;return;}
      if (node.nodeType===Node.TEXT_NODE) {add(node.textContent);return;}
      if (!(node instanceof node.ownerDocument.defaultView.Element) || !visible(node)) return;
      if (node.matches('script,style,noscript,template,input[type="hidden"]')) return;
      if (node.tagName==='IFRAME') {
        try {
          const doc=node.contentDocument;
          if (doc?.body && node.contentWindow.location.origin===location.origin) {walk(doc.body);return;}
        } catch (_) { /* A frame in another origin is only named. */ }
        let host='unavailable'; try {host=new URL(node.src,location.href).hostname;}catch(_){}
        add('[frame] '+host);return;
      }
      if (interactive(node)) {
        const kind=node.getAttribute('role') || node.tagName.toLowerCase();
        const state=[node.disabled?'disabled':'',node.checked?'checked':'',forbidden(node)?'person only':''].filter(Boolean).join(', ');
        const options=node.tagName==='SELECT' && !forbidden(node) ? ' options '+JSON.stringify([...node.options].filter(o=>!o.disabled).slice(0,100).map(o=>compact(o.textContent).slice(0,200))) : '';
        add(`[${reference(node)}] ${kind} ${JSON.stringify(label(node))}${state?' ('+state+')':''}${options}`);
        // Values, including textarea text and selected options, are never exported.
        return;
      }
      if (/^H[1-6]$/.test(node.tagName)) {add(node.tagName.toLowerCase()+' '+node.textContent);return;}
      const children=node.shadowRoot ? node.shadowRoot.childNodes : node.childNodes;
      for (const child of children) walk(child);
    }
    walk(document.body);
    return {document:documentId,outline:lines.join('\n')+(truncated?'\n[outline truncated]':''),truncated};
  }
  // Many pages fetch what they show after they have loaded, or after a tap,
  // without going to another page. Wait until the page stopped changing, shows
  // something, and shows no sign that it is still busy; at most `most` ms.
  const busy = () => [...document.querySelectorAll('[aria-busy="true"],[role="progressbar"],progress:not([value]),[class*="spinner" i],[class*="skeleton" i],[class*="loader" i]')]
    .slice(0,50).some(e => visible(e) && !e.hasAttribute('aria-valuenow') && getComputedStyle(e).opacity !== '0');
  function settled(least, most) {
    const began=performance.now(); let last=began;
    const watcher=new MutationObserver(() => { last=performance.now(); });
    watcher.observe(document.documentElement,{childList:true,subtree:true,characterData:true});
    return new Promise(done => {
      const look=() => {
        const now=performance.now(), quiet=now-last;
        const ready=now-began>=least && quiet>=500 && (now-began>=most/2 || !busy()) && !!read().outline;
        if (ready || now-began>=most) { watcher.disconnect(); done(ready); } else setTimeout(look,100);
      };
      look();
    });
  }
  // A control that sends a form which changes something: the person is asked first.
  const submits = e => {
    const f = e.form || e.closest('form');
    return !!f && e.matches('button:not([type]),button[type="submit"],input[type="submit"],input[type="image"]') &&
      (e.getAttribute('formmethod') || f.getAttribute('method') || 'get').toLowerCase() === 'post';
  };
  function inspect(c) {
    const e=target(c);
    return {label:label(e), signature:signature(e), kind:e.tagName.toLowerCase(), submits:submits(e)};
  }
  function act(c) {
    if(c.op==='scroll') {
      if(!['up','down'].includes(c.direction)) throw Error('invalid scroll');
      const amount=c.amount ?? Math.round(innerHeight*.75);
      if(!Number.isInteger(amount)||amount<1||amount>4096)throw Error('invalid scroll');
      scrollBy(0,(c.direction==='up'?-1:1)*amount); return;
    }
    const e=target(c);
    if(c.expected && c.expected!==signature(e))throw Error('the element changed; read the page again');
    if(c.op==='tap') {e.scrollIntoView({block:'center'});e.click();return;}
    if(c.op==='type') {
      if(typeof c.text!=='string'||c.text.length>8000)throw Error('invalid text');
      if(e.readOnly)throw Error('this field is read only');
      const w=e.ownerDocument.defaultView;
      if(e.matches('textarea,input[type="text"],input[type="search"],input[type="email"],input[type="url"],input[type="tel"],input:not([type])')) {
        const proto=e.tagName==='TEXTAREA'?w.HTMLTextAreaElement.prototype:w.HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(e,c.text);
      } else if(e.isContentEditable) e.textContent=c.text;
      else throw Error('this field is not supported');
      e.dispatchEvent(new w.Event('input',{bubbles:true}));e.dispatchEvent(new w.Event('change',{bubbles:true}));return;
    }
    if(c.op==='select') {
      if(e.tagName!=='SELECT'||e.multiple)throw Error('this selection is not supported');
      const choices=[...e.options].filter(o=>compact(o.textContent)===c.value&&!o.disabled);
      if(choices.length!==1)throw Error('this option is unavailable or ambiguous');
      e.value=choices[0].value;const w=e.ownerDocument.defaultView;
      e.dispatchEvent(new w.Event('input',{bubbles:true}));e.dispatchEvent(new w.Event('change',{bubbles:true}));return;
    }
    throw Error('unsupported browser action');
  }
  globalThis.spriteBrowser={read,settled,inspect,act,invalidate() {documentId=crypto.randomUUID();ids=new WeakMap();targets=new Map();counter=0;}};
})();
