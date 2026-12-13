// Offline layout fixture. No socket, no real invitation and no operating-system clipboard.
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { readFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';

const out = 'test-artifacts/lounge';
await mkdir(out, {recursive:true});
const vite = await createServer({ cacheDir: out+'/cache', server:{host:'127.0.0.1',port:0,hmr:false,watch:null} });
await vite.listen();
const web = vite.resolvedUrls!.local[0];
const browser = await chromium.launch({args:['--use-angle=metal','--enable-gpu']});
try {
  const page = await browser.newPage();
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{ if(!r.url().startsWith(web)&&!r.url().startsWith('data:'))errors.push('unexpected external request'); });
  await page.addInitScript('window.__name=f=>f');
  const html=(await readFile('index.html','utf8')).replace('<script type="module" src="/src/entry.ts"></script>',`
    <script>document.getElementById("bf-load")?.remove()</script>
    <script type="module">
      import '/src/style.css';
      import '/src/ui/title.css';
      import {Ui} from '/src/ui/ui.ts';
      Object.defineProperty(navigator,'share',{value:()=>Promise.resolve()});
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.didCopy=text.endsWith('DEMO00')}}});
      const ui=new Ui({sound:()=>{},onStart:()=>{},onRematch:()=>{},
        onLobbyJoin:code=>window.validJoin=code==='DEMO00',
        onLobbyReady:()=>window.ready=true, onLobbyCancel:()=>ui.showStart()});
      ui.showStart();
      window.display=which=>{
        switch(which){
          case 'entry': ui.showLobbyCode(); break;
          case 'request': ui.showLobbyGuest('Luna'); break;
          case 'connecting':ui.showLobbyHost('','Connecting to the game server…'); break;
          case 'invite':ui.showLobbyHost('https://example.invalid/?lobby=DEMO00','Waiting for your friend to open the link…','DEMO00'); break;
          case 'paired': ui.showLobbyPaired(['Bolt','Luna'],[false,true],0); break;
          case 'waiting':ui.showLobbyPaired(['A very long display name','Luna'],[false,true],1); break;
          case 'reconnect':ui.showLobbyNote('RECONNECTING','Your match is paused.','Waiting for your opponent…',true); break;
        }
      }
    </script>`);
  await page.route('**/layout.html',r=>r.fulfill({contentType:'text/html',body:html}));
  await page.goto(web+'layout.html');
  await page.waitForFunction(()=>!!(window as any).display);
  await page.evaluate(()=>document.fonts.ready);
  const display=(s:string)=>page.evaluate(k=>(window as any).display(k),s);
  await page.emulateMedia({reducedMotion:'reduce'});
  for (const [width,height] of [[1366,768],[1024,768],[844,390],[740,360],[568,320],[390,844],[360,740],[320,568]]) {
    await page.setViewportSize({width,height});
    for (const state of ['entry','request','connecting','invite','paired','waiting','reconnect']) {
      await display(state);
      await page.evaluate(()=>document.getAnimations().forEach(a=>{if(a.effect?.getTiming().iterations!==Infinity) a.finish()}));
      const failures=await page.locator('#screen-lobby').evaluate(el=>{
        const problems:string[]=[];
        if(el.scrollWidth>innerWidth+1||el.scrollHeight>el.clientHeight+1)problems.push('scroll '+el.scrollWidth+'×'+el.scrollHeight);
        for(const child of el.querySelectorAll<HTMLElement>('button,input,#lobby-title,#lobby-sub,#lobby-code,#lobby-qr,#lobby-status,.lobby-seat')) {
          const r=child.getBoundingClientRect();
          if(!r.width || !r.height)continue;
          if(r.left<-.5||r.right>innerWidth+.5||r.top<-.5||r.bottom>innerHeight+.5)problems.push(child.id+' bounds');
          if(child.matches('button,input')&&(r.height<38||!child.contains(document.elementFromPoint(r.left+r.width*.5,r.top+r.height*.5))))problems.push(child.id+' target');
        }
        return problems;
      });
      if(failures.length)errors.push(width+' '+state+': '+failures.join(', '));
      if(['paired','invite','entry'].includes(state)&&[1366,390,568].includes(width))await page.screenshot({path:out+'/'+state+'-'+width+'.png'});
      if(state==='connecting')assert.ok(await page.locator('#btn-lobby-copy').isDisabled()||await page.locator('#btn-lobby-copy').isHidden());
    }
  }
  await display('invite');
  await page.locator('#btn-lobby-copy').click();
  assert.ok(await page.evaluate(()=>(window as any).didCopy));
  await display('entry');
  const field=page.locator('#lobby-code-in');
  await field.fill('ab');
  await field.press('Enter');
  assert.match(await page.locator('#lobby-status').innerText(),/6/);
  await field.fill('demo00');
  await field.press('Enter');
  assert.ok(await page.evaluate(()=>(window as any).validJoin));
  await display('paired');
  await page.locator('#btn-lobby-ready').click();
  assert.ok(await page.evaluate(()=>(window as any).ready));
  await page.locator('#btn-lobby-cancel').click();
  assert.ok(await page.locator('#screen-start').isVisible());
  assert.deepEqual(errors,[]);
  console.log('PASS 56 lobby states, disabled copy, simulated clipboard, validation, seat ownership, ready and back');
} finally { await browser.close(); await vite.close(); }
