// Browser integration: observe complete unmodified practice rounds, then use the real rematch button.
// Usage: node --import tsx scripts/build-journey.ts [port for a running local build] [matches] [speed]
import {chromium} from 'playwright';
import {createServer} from 'vite';
import {mkdir,writeFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const port=Number(process.argv[2]??0), rounds=Number(process.argv[3]||2), speed=Number(process.argv[4]||6);
const out='test-artifacts/build-journey/'+(port||'vite')+'-'+speed;
await mkdir(out,{recursive:true});
const app=port ? null : await createServer({cacheDir:out+'/cache',server:{host:'127.0.0.1',port:0,hmr:false,watch:null}});
await app?.listen();
const base = port ? 'http://127.0.0.1:'+port+'/' : app!.resolvedUrls!.local[0];
const browser=await chromium.launch({args:['--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist','--disable-background-timer-throttling']});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const errors:string[]=[];
const expected=['vulnerability','mission','upgrade','vulnerability','curse','mission','upgrade','intrigue'];
const shot=(file:string)=>page.screenshot({path:out+'/'+file+'.png',timeout:30000});
try {
  page.on('pageerror', e=>errors.push(e.message.slice(0,120)));
  await page.route('**/*',r=>{
    if (/^https?:/.test(r.request().url())&&!r.request().url().startsWith(base)) {
      errors.push('Unexpected non-local request');
      return r.abort();
    }
    return r.continue();
  });
  // Observers are read-only. No artificial battle outcomes or calls into game controllers.
  await page.addInitScript('window.__name=f=>f');
  await page.addInitScript(()=>{
    const w=window as any;
    w.trace=[];
    let lastPage:Element|null=null;
    let duel=false, prevPhase='';
    const observe=()=>{
      const screen=document.querySelector('.bf-screen');
      if (screen!==lastPage) {
        lastPage=screen;
        if(screen?.classList.contains('bf-kits')) w.trace.push({hands:[], fights:[], mismatches:0});
        const run=w.trace.at(-1);
        const cat=screen?.getAttribute('data-category');
        if (run&&cat) {
          const cards=Array.from(screen!.querySelectorAll('.bf-cards .cv'));
          run.hands.push({cat,kit:screen!.querySelector<HTMLElement>('.bf-starting')?.dataset.starter,
            families:cards.map(el=>(el as HTMLElement).dataset.family).filter(Boolean),
            totals:cards.map(el=>el.querySelector('.cv-num')?.textContent),
            titles:cards.map(el=>el.querySelector('.cv-name')?.textContent)});
        }
      }
      const run=w.trace.at(-1);
      if(!run||!w.__bf)return;
      const phase=w.__bf.phase();
      if(phase==='fight' && !duel) {
        const {flow,world}=w.__bf.live();
        run.fights.push({round:w.__bf.round(),kit:world.starter,hp:world.maxHp});
        if(JSON.stringify(flow)!==JSON.stringify(world))run.mismatches++;
        duel=true;
      }
      if(phase!==prevPhase&&phase!=='fight')duel=false;
      prevPhase=phase;
    };
    new MutationObserver(observe).observe(document,{childList:true,subtree:true});
    window.setInterval(observe,30);
  });
  const started=Date.now();
  await page.goto(base+'?practice=1&nolf&lat=0&seed=63049&onboard=0&autoplay=1&speed='+speed,{waitUntil:'domcontentloaded'});
  for(let i=1;i<=rounds;i++){
    await page.waitForFunction(j=>(window as any).trace.length>=j,i,{timeout:90000});
    const runStart=Date.now();
    const done=page.locator('#bf-again:visible');
    let last=0;
    const seen=new Set<number>();
    while(!await done.count() && Date.now()-runStart<490000){
      await page.waitForTimeout(240);
      const info=await page.evaluate(()=>{
        const w=window as any, run=w.trace.at(-1);
        return {r:w.__bf?.round(),p:w.__bf?.phase(),h:run?.hands?.length,f:run?.fights?.length};
      });
      if (info.h!==last) {
        last=info.h;
        console.log('Match',i,'hand',info.h,'round',info.r,'duels',info.f,Math.round((Date.now()-runStart)/1000)+'s');
      }
      if(info.p==='fight'&&!seen.has(info.r)&&[1,3,5,6].includes(info.r)){
        seen.add(info.r);
        await shot('match-'+i+'-round-'+info.r);
      }
      if(errors.length)break;
    }
    assert.deepEqual(errors,[]);
    await done.waitFor({timeout:15000});
    await page.waitForTimeout(700);
    await shot('match-'+i+'-result');
    const run=await page.evaluate(()=>(window as any).trace.at(-1));
    await writeFile(out+'/trace-'+i+'.json',JSON.stringify(run,null,2));
    assert.deepEqual(run.hands.map((h:any)=>h.cat),expected);
    for(const h of run.hands){
      assert.ok(h.kit && h.kit===run.hands[0].kit);
      assert.ok(h.totals.length && h.totals.every(Boolean));
      if(h.cat==='vulnerability')assert.ok(h.totals.every((n:string)=>n.startsWith('−')));
      if(h.cat==='mission')assert.ok(h.totals.every((n:string)=>n.startsWith('+')));
      if(h.cat==='upgrade')assert.ok(h.families.includes('Tank')&&new Set(h.families).size===4);
    }
    assert.equal(new Set([...run.hands[2].titles,...run.hands[6].titles]).size,8);
    assert.deepEqual(Array.from(new Set(run.fights.map((f:any)=>f.round))),[1,2,3,4,5,6]);
    assert.equal(run.mismatches,0);
    assert.ok(run.fights.every((f:any)=>f.kit===run.hands[0].kit));
    assert.equal(await page.locator('.bf-settle .bf-pocket').count(),9);
    assert.equal(await page.locator('#bf-receipt:visible').count(),0);
    const verdict=await page.locator('.bf-verdict b').first().textContent();
    assert.ok(verdict);
    console.log('PASS match',i,verdict,run.hands[0].kit,run.fights.length,'sampled battles, all six rounds');
    if(i!==rounds)await done.click();
  }
  assert.deepEqual(errors,[]);
  console.log('PASS practice browser run, matches',rounds,Math.round((Date.now()-started)/1000)+'s');
} catch(err){
  await shot('failure').catch(()=>{});
  console.log('Screen',await page.locator('.bf-screen').first().getAttribute('class',{timeout:1500}).catch(()=>null),'page errors',errors.length);
  throw err;
} finally {await browser.close();await app?.close();}
