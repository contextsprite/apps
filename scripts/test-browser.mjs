// Run the bundled executor against rendered DOMs, without npm dependencies.
import {createServer} from 'node:http';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const root=new URL('../',import.meta.url);
const script=await readFile(new URL('ios/Sprite/BrowserExecutor.js',root),'utf8');
const expected=JSON.parse(await readFile(new URL('ios/SpriteTests/pages/expected.json',root),'utf8'));
const server=createServer(async(req,res)=>{
  try {
    const name=req.url.slice(1).split('?')[0];
    if(!/^[a-z]+\.html$/.test(name)) {res.writeHead(404).end();return;}
    let html=await readFile(new URL('ios/SpriteTests/pages/'+name,root),'utf8');
    const test=expected[name.replace('.html','')];
    if(test) html+=`<script>${script}</script><script>
      addEventListener('load',async()=>{try {
        const check=(v,m)=>{if(!v)throw Error(m)};
        if(location.pathname.includes('late')) check(spriteBrowser.read().outline==='','the late page should start empty');
        check(await spriteBrowser.settled(300,8000),'the page did not settle');
        const page=spriteBrowser.read();
        const expected=${JSON.stringify(test)};
        for(const s of expected.contains)check(page.outline.includes(s),'missing '+s+' in '+page.outline);
        for(const s of expected.excludes)check(!page.outline.includes(s),'leaked '+s);
        check(page.outline.length<=20000,'outline too long');
        const ref=label=>Number(page.outline.split('\\n').find(l=>l.includes('"'+label+'"')).match(/^\\[(\\d+)\\]/)[1]);
        const refused=c=>{let failed=false;try{spriteBrowser.act(c)}catch(_){failed=true}check(failed,'should refuse '+JSON.stringify(c))};
        if(location.pathname.includes('login')) {
          refused({op:'type',document:page.document,reference:ref('Password'),text:'no'});
          refused({op:'type',document:page.document,reference:ref('Code'),text:'no'});
        }
        if(location.pathname.includes('dynamic')) {
          const sends=label=>spriteBrowser.inspect({document:page.document,reference:ref(label)}).submits;
          check(sends('Send it')===true,'a posting form should ask first');
          check(sends('Find')===false&&sends('Original')===false,'only a posting form asks');
          const original=ref('Original');
          spriteBrowser.act({op:'tap',document:page.document,reference:original});
          check(document.getElementById('target').textContent==='Changed','tap failed');
          refused({op:'tap',document:page.document,reference:original});
          spriteBrowser.act({op:'type',document:page.document,reference:ref('Search'),text:'a "quote" and \\nline'});
          check(document.getElementById('field').value.includes('quote'),'type failed');
          check(!spriteBrowser.read().outline.includes('quote'),'value exported');
          spriteBrowser.act({op:'select',document:page.document,reference:ref('Choice'),value:'Second'});
          check(document.querySelector('select').value==='two','select failed');
          const replacement=document.createElement('button');replacement.textContent='Original';document.getElementById('target').replaceWith(replacement);
          refused({op:'tap',document:page.document,reference:original});
          spriteBrowser.invalidate();refused({op:'type',document:page.document,reference:ref('Search'),text:'no'});
        }
        if(location.pathname.includes('late')) {
          spriteBrowser.act({op:'tap',document:page.document,reference:ref('Follow')});
          check(!spriteBrowser.read().outline.includes('Arrives'),'the answer should come later');
          await spriteBrowser.settled(300,8000);
          check(spriteBrowser.read().outline==='Arrives between ten and twelve','what came later was missed');
        }
        document.body.innerHTML='<pre id="test-result">PASS</pre>';
      }catch(e){document.body.innerHTML='<pre id="test-result"></pre>';document.getElementById('test-result').textContent='FAIL '+e.message;}});
    </script>`;
    res.setHeader('content-type','text/html');res.end(html);
  }catch(e){res.writeHead(500).end(String(e));}
});
await new Promise(r=>server.listen(0,'0.0.0.0',r));
const dir=await mkdtemp(join(tmpdir(),'sprite-browser-'));
try {
  for(const name of Object.keys(expected)) {
    const output=await new Promise((resolve,reject)=>{
      const p=spawn(process.env.CHROMIUM || 'chromium',['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-proxy-server','--user-data-dir='+dir,'--dump-dom','--timeout=10000','--virtual-time-budget=20000',`http://127.0.0.1:${server.address().port}/${name}.html`]);
      let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);
      p.on('error',reject);p.on('exit',code=>code===0?resolve(out):reject(Error(err)));
    });
    if(!output.includes('id="test-result">PASS'))throw Error(name+': '+output);
    console.log('PASS '+name);
  }
}finally{server.close();await rm(dir,{recursive:true,force:true});}
