// Wallet-free public example verification against a local web build and read-only Sepolia RPC.
import { strict as assert } from 'node:assert';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
const base = new URL(process.argv[2] ?? 'http://127.0.0.1:19848');
assert(['localhost','127.0.0.1'].includes(base.hostname));
const out = 'test-artifacts/arena-proof';
mkdirSync(out, {recursive:true});
const browser = await chromium.launch();
try {
  for (const id of [10,8]) {
    const width = id === 10 ? 1280 : 390;
    const page = await browser.newPage({viewport:{width,height:id === 10 ? 940 : 844}});
    const issues: string[] = [];
    page.on('pageerror',e => issues.push(e.name));
    page.on('request', req => {
      const url = new URL(req.url());
      if (url.origin !== base.origin && url.hostname !== 'ethereum-sepolia-rpc.publicnode.com') issues.push('Unexpected network target');
      if (req.method() === 'POST') {
        const data = req.postDataJSON();
        for (const x of Array.isArray(data) ? data : [data]) {
          if (!['eth_chainId','eth_getLogs','eth_getBlockByNumber','eth_call','eth_getTransactionReceipt','eth_getCode','eth_blockNumber'].includes(x.method)) issues.push('Unexpected method');
        }
      }
    });
    await page.goto(base.origin + '/?duel=' + id);
    async function verify() {
      await page.locator('#chain:is([data-state=verified],[data-state=unverified])').waitFor({timeout:85000});
      await page.locator('#combat').filter({hasText:id===10?/^6\/6/:/^0\/6/}).waitFor({timeout:30000});
      const state = await page.locator('#chain').getAttribute('data-state');
      const cup = await page.locator('#cup').isVisible();
      const layout = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      await page.screenshot({path:out+'/match-'+id+'.png',fullPage:true});
      console.log('D5',id,state,'Cup',cup,'fits',layout);
      assert.equal(state,'verified');
      assert(layout);
      if (id===10 && process.argv.includes('--closed')) assert(cup);
      assert.deepEqual(issues,[]);
    }
    await verify();
    if (id===10) {
      await page.reload();
      await verify();
    }
    await page.close();
  }
} finally { await browser.close(); }
