// Every card in the active practice and standard deal catalogues, with no live match.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import { ALL_CARDS, SCORING } from '../src/sim/carddata';
import { STARTERS, FOCUS, POWER, DEBUFF } from '../src/sim/builds';
import { STARTER_PROFILES } from '../src/sim/starters';
import { PRACTICE_CARDS } from '../src/sim/practice-cards';

const out = 'test-artifacts/library';
await mkdir(out, {recursive:true});
const app = await createServer({envDir:false,cacheDir:out+'/cache',server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});
await app.listen();
const origin=app.resolvedUrls!.local[0];
const browser=await chromium.launch({args:['--disable-gpu']});
try {
  const page=await browser.newPage({hasTouch:true});
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{ if (!r.url().startsWith(origin)&&!r.url().startsWith('data:'))errors.push('Unexpected external request'); });
  await page.addInitScript('window.__name=f=>f');
  await page.emulateMedia({reducedMotion:'reduce'});
  const html=(await readFile('index.html','utf8')).replace('<script type="module" src="/src/entry.ts"></script>',`
    <script>document.getElementById("bf-load")?.remove()</script>
    <script type="module">
      import '/src/style.css';
      import '/src/ui/title.css';
      import '/src/flow/draft.css';
      import {initLibrary} from '/src/ui/library.ts';
      import {initHome} from '/src/ui/home.ts';
      initHome(()=>{});
      window.offline=true;
      document.getElementById('screen-start').hidden=false;
      initLibrary(()=>({offline:window.offline,kind:'simulated'}),()=>{});
    </script>`);
  await page.route('**/library.html',route=>route.fulfill({body:html,contentType:'text/html'}));
  await page.goto(origin+'library.html');
  await page.waitForSelector('#open-library svg',{state:'attached'});
  await page.evaluate(()=>document.fonts.ready);
  const base=ALL_CARDS.filter(c=>c.dealIndex!==null).length;
  const expected = [
    ...STARTERS, ...Object.keys(POWER), ...Object.keys(DEBUFF),
    ...ALL_CARDS.filter(c=>c.dealIndex!==null && c.visibility==='secret').map(c=>c.id),
    ...PRACTICE_CARDS.map(c=>c.id),
  ].sort();
  const total=expected.length;
  const open=async()=>{await page.click('#open-collection'); await page.click('#open-library');};
  const modal=page.locator('#card-library');
  const capture=async(name:string)=>page.screenshot({path:out+'/'+name+'.png'});
  for(const [width,height] of [[1366,768],[390,844],[844,390],[320,568],[568,320],[740,360],[640,480],[824,640],[1024,768],[768,1024],[1920,1080]]) {
    await page.setViewportSize({width,height});
    const toolbar=await page.locator('#open-options, #open-collection, #choose-mode, #btn-play').evaluateAll(items=>items.every(b=>{
      const r=b.getBoundingClientRect();
      return r.right<=innerWidth+.5 && r.left>=-.5 && b.scrollWidth<=b.clientWidth+1;
    }));
    if(!toolbar)errors.push(width+' clipped settings');
    await open();
    await modal.waitFor();
    assert.equal(await modal.locator('.library-count').textContent(),total+' cards');
    if(width===1366){
      assert.equal(await modal.getAttribute('data-category'),'starter');
      assert.equal(await modal.locator('.library-idea [data-id]').count(),3);
      await capture('starters');
      await modal.locator('.library-mini').first().focus();
      await page.keyboard.press('ArrowDown');
      assert.equal(await modal.locator('.library-view').getAttribute('data-id'),STARTERS[2]);
      await modal.locator('.cat-vulnerability').click();
      assert.match(await modal.locator('.library-note').innerText(),/costs you/i);
      await capture('weakness');
    }
    const layout=await modal.evaluate(dialog=>{
      const issues = new Set<string>();
      const faces: Record<string,{family?:string; badge:string; type:string; description:string}> = {};
      const rect=(s:string)=>dialog.querySelector(s)!.getBoundingClientRect();
      const within=(r:DOMRect)=>r.width>=1&&r.height>=1&&r.top>=-1&&r.left>=-1&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1;
      for(const tab of dialog.querySelectorAll<HTMLButtonElement>('.library-tabs button')){
        tab.click();
        if(dialog.scrollWidth>dialog.clientWidth+1 || dialog.scrollHeight>dialog.clientHeight+1)issues.add('dialog scroll '+[dialog.clientWidth,dialog.clientHeight,dialog.scrollWidth,dialog.scrollHeight].join('/'));
        if(tab.scrollWidth>tab.clientWidth+1)issues.add('tab '+tab.textContent);
        for (const b of dialog.querySelectorAll<HTMLButtonElement>('.library-mini')) {
          b.click();
          const face=dialog.querySelector<HTMLElement>('.library-view')!;
          const id=face.dataset.id!;
          if(faces[id]) issues.add('duplicate '+id);
          faces[id]={ family:face.dataset.family, badge:face.querySelector('.cv-num')!.textContent!,
            type:face.querySelector('.cv-cat')!.textContent!, description:face.getAttribute('aria-label')! };
          if (dialog.getAttribute('data-category')==='starter') {
            const cycle=dialog.querySelector<HTMLButtonElement>('.library-idea button')!;
            for(let r=0;r<2;r++) {
              for (const entry of dialog.querySelectorAll<HTMLElement>('.library-idea button')) {
                if(!within(entry.getBoundingClientRect())||entry.offsetHeight<24)issues.add('idea bounds '+id);
                for(const el of [entry,...entry.querySelectorAll('span,small')]) {
                  if (el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1)issues.add('idea overflow '+id+' '+el.tagName+' '+[el.clientWidth,el.scrollWidth,el.clientHeight,el.scrollHeight].join('/'));
                }
              }
              cycle.click();
            }
          }
          const name=dialog.querySelector('.library-front .cv-name')!;
          if(name.textContent!==b.innerText)issues.add('mismatched name '+name.textContent);
          const label=name.textContent;
          if(!within(rect('.library-front'))||!within(rect('.library-close'))||!within(rect('.library-next'))) issues.add('control bounds');
          const art=rect('.library-front .cv-win'), text=rect('.library-front .cv-text');
          if(art.height<21) issues.add('art '+label);
          if(text.bottom>rect('.library-front').bottom+1 || text.top<art.bottom-1)issues.add('text bounds '+label);
          if(rect('.cv-award').bottom>rect('.library-front').bottom+1) issues.add('badge bounds '+label);
          for (const el of dialog.querySelectorAll<HTMLElement>('.library-front .cv-text,.library-front .cv-rule,.library-front .cv-name,.library-front .cv-award')) {
            if (el.scrollWidth>el.clientWidth+1||el.scrollHeight>el.clientHeight+1) issues.add('clipped '+label);
          }
          const next=rect('.library-next'), prev=rect('.library-prev'), front=rect('.library-front');
          if(next.left<front.right||prev.right>front.left)issues.add('arrow conflict');
          if(!within(b.getBoundingClientRect())||!b.querySelector('svg')||b.querySelector('svg')!.getBoundingClientRect().height<10)issues.add('thumb '+label+' '+[b.getBoundingClientRect().x,b.getBoundingClientRect().width,b.querySelector('svg')?.getBoundingClientRect().height].map(Number).map(Math.round));
        }
      }
      return {issues:[...issues],faces};
    });
    assert.deepEqual(Object.keys(layout.faces).sort(), expected);
    for(const [id, face] of Object.entries(layout.faces)){
      if(id.startsWith('vul_')) assert.equal(face.badge, '−'+SCORING.vulnHit);
      if(id.startsWith('mis_')) assert.equal(face.badge, '+'+SCORING.missionKill);
      const starter=STARTERS.find(s=>s===id);
      const family=starter ? FOCUS[starter] : POWER[id]?.family;
      if(family){
        assert.equal(face.family, family);
        assert.equal(face.type, family);
        assert.ok(face.description.includes(family));
      }
      const effect=POWER[id] ?? DEBUFF[id];
      if(effect)assert.equal(face.badge,effect.badge);
      if(starter)assert.equal(face.badge,STARTER_PROFILES[starter].map(p=>p.damage).join(' → '));
    }
    if(layout.issues.length)errors.push(width+' '+JSON.stringify(layout.issues.slice(0,6)));
    await modal.locator('.library-tabs .cat-starter').click();
    await modal.locator('.library-mini').last().click();
    const idea=modal.locator('.library-idea');
    const cycle=idea.locator('button').first();
    const name=await cycle.innerText();
    await cycle.click();
    assert.notEqual(await cycle.innerText(),name);
    await cycle.click();
    assert.equal(await cycle.innerText(),name);
    if([1366,390,320,568,824].includes(width))await capture('sniper-'+width);
    for (let j=0;j<3;j++) {
      const pick=idea.locator('[data-id]').nth(j);
      const expectedId=await pick.getAttribute('data-id');
      await pick.click();
      assert.equal(await modal.locator('.library-view').getAttribute('data-id'),expectedId);
      assert.equal(await idea.isVisible(),false);
      await modal.locator('.library-tabs .cat-starter').click();
      assert.equal(await modal.locator('.library-view').getAttribute('data-id'),'sniper');
    }
    await modal.locator('.library-tabs .cat-upgrade').click();
    await modal.locator('.library-mini').nth(1).click();
    await capture('album-'+width);
    await page.keyboard.press('ArrowRight');
    assert.equal(await modal.locator('.library-mini').nth(2).getAttribute('aria-pressed'),'true');
    await modal.locator('.library-prev').click();
    assert.equal(await modal.locator('.library-mini').nth(1).getAttribute('aria-pressed'),'true');
    const b=(await modal.locator('.library-front').boundingBox())!;
    await page.mouse.move(b.x+b.width*.85,b.y+b.height*.5);
    await page.mouse.down();
    await page.mouse.move(b.x+b.width*.2,b.y+b.height*.5);
    await page.mouse.up();
    assert.equal(await modal.locator('.library-mini').nth(2).getAttribute('aria-pressed'),'true');
    await page.keyboard.press('Escape');
    assert.equal(await modal.isVisible(),false);
    console.log(width,total,'cards inspected');
  }
  await page.evaluate(()=>{(window as any).offline=false;});
  await open();
  assert.equal(await modal.locator('.library-count').textContent(),base+' cards');
  assert.equal(await modal.locator('.cat-starter').count(),0);
  assert.equal(await modal.locator('.library-idea:visible').count(),0);
  assert.equal(await modal.locator('.cv-num').textContent(),'+'+SCORING.vulnHit);
  assert.match(await modal.locator('.cv-award').innerText(),/rival pts/i);
  assert.doesNotMatch(await modal.locator('.library-note').innerText(),/costs you/i);
  const classic = await modal.evaluate(dialog=>{
    const ids:string[]=[];
    for(const tab of dialog.querySelectorAll<HTMLButtonElement>('.library-tabs button')) {
      tab.click();
      for(const b of dialog.querySelectorAll<HTMLButtonElement>('.library-mini')) {
        b.click();
        ids.push(dialog.querySelector<HTMLElement>('.library-view')!.dataset.id!);
      }
    }
    return ids.sort();
  });
  assert.deepEqual(classic,ALL_CARDS.filter(c=>c.dealIndex!==null).map(c=>c.id).sort());
  await modal.locator('.library-close').click();
  assert.deepEqual(errors,[]);
  console.log('PASS local and standard catalogue, active cards only, keyboard, swipe and dismissal');
} finally { await browser.close(); await app.close(); }
