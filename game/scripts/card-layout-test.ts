// Check every display row, including offline-only extras and the long active-power rules.
import {chromium} from 'playwright';
import {createServer} from 'vite';
import assert from 'node:assert/strict';
import {mkdir,readFile} from 'node:fs/promises';

const dir = 'test-artifacts/card-layout';
await mkdir(dir,{recursive:true});
const server = await createServer({cacheDir:dir+'/vite',server:{host:'127.0.0.1',port:0,watch:null,hmr:false}});
await server.listen();
const app = server.resolvedUrls!.local[0];
const browser=await chromium.launch({args:['--disable-background-timer-throttling']});
try {
  const page=await browser.newPage({reducedMotion:'reduce'});
  const problems:string[]=[];
  page.on('pageerror',e=>problems.push(e.message));
  const template=(await readFile('index.html','utf-8')).replace('<script type="module" src="/src/entry.ts"></script>',`
    <script>document.getElementById("bf-load")?.remove()</script>
    <script type="module">
    import {Flow} from '/src/flow/flow.ts';
    import {DISPLAY_CARDS} from '/src/sim/practice-cards.ts';
    import {DRAFT} from '/src/sim/carddata.ts';
    import {POWER,DEBUFF} from '/src/sim/builds.ts';
    import '/src/style.css';
    import '/src/ui/title.css';
    const flow=new Flow({autoplay:false,sound:()=>{}},'?practice=1&lat=0&onboard=0&seed=971');
    flow.newMatch();
    await flow.model.matchReady;
    document.fonts.load('400 19px "Titan One"');
    document.fonts.load('850 16px Nunito');
    const rounds={vulnerability:2,mission:1,upgrade:4,curse:5,intrigue:2};
    const keys={vulnerability:1,mission:2,intrigue:6};
    window.checkAll=async()=>{
      const errors=[], stickers={};
      let count=0;
      await document.fonts.ready;
      for(const [cat,round] of Object.entries(rounds)) {
        const rows=Object.values(DISPLAY_CARDS).filter(c=>c.category===cat);
        const n=DRAFT[cat].shown;
        for(let j=0;j<rows.length;j+=n) {
          const ids=Array.from({length:n},(_,i)=>rows[(j+i)%rows.length].id);
          flow.view.choose({cat,round,key:keys[cat],ids,secs:60,worldName:'Grasslands',onboard:[]});
          const foot=document.querySelector('.bf-foot').getBoundingClientRect();
          document.querySelectorAll('.bf-cards .cv').forEach((el,i)=>{
            if(j+i>=rows.length)return;
            count++;
            const name=ids[i];
            const outer=el.getBoundingClientRect();
            const find=sel=>el.querySelector(sel);
            const box=sel=>find(sel).getBoundingClientRect();
            if(outer.bottom>foot.top+1||outer.top<0||outer.left< -1||outer.right>innerWidth+1) errors.push(name+' card outside hand');
            for(const sel of ['.cv-name','.cv-text','.cv-rule']) {
              const text=find(sel);
              if(text.scrollWidth>text.clientWidth+1||text.scrollHeight>text.clientHeight+1) errors.push(name+' '+sel+' overflows '+[text.clientWidth,text.scrollWidth,text.clientHeight,text.scrollHeight]);
            }
            if(box('.cv-text').bottom>outer.bottom-2)errors.push(name+' rule outside card');
            if(!find('.cv-art')||box('.cv-art').height<22)errors.push(name+' art too small');
            if(box('.cv-key').right>box('.cv-cat').left+1)errors.push(name+' number overlaps category');
            const footer=find('.cv-award');
            if (!footer) errors.push(name+' needs a visible outcome');
            else {
              const r=box('.cv-award');
              if (r.top<box('.cv-text').bottom-2 || r.bottom>outer.bottom+1 || r.left<outer.left-1 || r.right>outer.right+1) errors.push(name+' misplaced award');
              if (footer.scrollWidth>footer.clientWidth+1 || footer.scrollHeight>footer.clientHeight+1) errors.push(name+' award overflow');
              const stat=POWER[name]??DEBUFF[name];
              const amount=find('.cv-num').textContent;
              if(stat && stat.badge!==amount) errors.push(name+' uses classic effect');
              if(cat==='vulnerability'&&!amount.startsWith('−')) errors.push(name+' needs a negative sign');
              if(cat==='mission'&&!amount.startsWith('+')) errors.push(name+' needs a plus sign');
              stickers[name]=[amount,find('.cv-rule').textContent];
            }
          });
        }
      }
      return {count,errors,stickers};
    };
    </script>`);
  await page.route('**/layout.html', r=>r.fulfill({contentType:'text/html',body:template}));
  await page.goto(app+'layout.html');
  await page.waitForFunction(()=>'checkAll' in window);
  let stickers={};
  for(const [width,height] of [[1920,1080],[1366,768],[1024,768],[768,1024],[390,844],[360,740],[320,568],[932,430],[844,390],[740,360],[667,375],[568,320]]) {
    await page.setViewportSize({width,height});
    const out=await page.evaluate('window.checkAll()') as {count:number;errors:string[];stickers:Record<string,string[]>};
    assert.ok(out.count>=60);
    stickers=out.stickers;
    if(out.errors.length)problems.push(width+'x'+height+' ('+out.errors.length+') '+out.errors.slice(0,7).join(' / '));
    else console.log(width,height,out.count,'cards fit');
  }
  const {writeFile}=await import('node:fs/promises');
  await writeFile(dir+'/stickers.json',JSON.stringify(stickers,null,2));
  assert.deepEqual(problems,[]);
} finally {await browser.close();await server.close();}
