// Run with GAME_ROOT pointing to the game directory if it is outside this checkout.
// The only test double is the local FHEVM network/relayer. Use the shipped game SDK, not a scripted client.
import { expect } from 'chai';
import { ethers, fhevm, network } from 'hardhat';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { HardhatPort } from './helpers/hardhatPort';
import type { BlindFight } from '../types';

const game = resolve(process.env.GAME_ROOT || '../game');
const manifest = resolve(game, 'package.json');

describe('Game → SDK → BlindFight v5 (FHEVM mock only)', function () {
  this.timeout(120_000);
  it('settles six reports from the game and reads back each transaction and the score', async function () {
    if (!fhevm.isMock || network.name !== 'hardhat') this.skip();
    if (!existsSync(manifest) && !process.env.GAME_ROOT) this.skip();
    const load = createRequire(manifest)('tsx/cjs/api').require;
    const { Match, PRIVATE_BUILD, pickRound } = load('./src/sim/match.ts', manifest);
    const { netScore, ownerScore } = load('./src/flow/score-note.ts', manifest);
    const { ChainLedger } = load('./src/chain/chain-ledger.ts', manifest);
    const { BlindFightClient } = load('./src/chain/sdk/sdk.ts', manifest);
    const [signer] = await ethers.getSigners();
    const contract = (await (await ethers.getContractFactory('BlindFight')).deploy()) as BlindFight;
    const address = await contract.getAddress();
    expect(Number(await contract.RULESET_VERSION())).to.equal(5);
    const port = new HardhatPort(signer, contract);
    const hashes = new Set<string>();
    const operations = new Map<string, string>();
    const send = port.send.bind(port);
    port.send = async (...args: Parameters<typeof send>) => {
      const hash = await send(...args);
      hashes.add(hash);
      operations.set(hash, args[0]);
      return hash;
    };
    const client = new BlindFightClient(port, { pollMs: 5, sleep: (ms: number) => new Promise(r => setTimeout(r, Math.min(5, ms))) });
    const ledger = new ChainLedger({ address }, { client: async () => client });
    const errors: string[] = [], picks: { round: number; card: string }[] = [];
    const txEvents: string[] = [];
    let verified = false, lines: number[] | undefined;
    let raw: { total: number[]; hitsOn: number[]; vuln: number[]; bonus: number[]; mission: number[]; roundPts: number[] } | undefined;
    let stop!: (e: Error) => void;
    const failed = new Promise<never>((_, reject) => { stop = reject; });
    ledger.on((e: { t: string; round: number; card: string; error: string; lines?: typeof raw }) => {
      if (e.t === 'chain.fail') stop(new Error(e.error));
      if (e.t.endsWith('.retry') || e.t === 'hint.unavailable') errors.push(e.t);
      if (e.t === 'card.ready') picks.push({ round: e.round, card: e.card });
      if (e.t === 'settled') verified = true;
      if (e.t === 'breakdown.ready') { raw = e.lines; lines = e.lines?.total; }
      if (e.t === 'pick.sent' || e.t === 'pick.mined') txEvents.push(`${e.t}:${e.round}`);
    });
    const play = async () => {
      const pending = Match.create({ seed: 131, ledger, bots: [false, true] });
      expect(hashes.size).to.equal(0);
      ledger.activate();
      const match = await pending;
      const wanted: typeof picks = [];
      const order: string[] = [];
      const plan = new Map<number, string>();
      for (let r = 1; r <= 6; ++r) {
        for (const [key, kind] of PRIVATE_BUILD) {
          if (pickRound(key, false) !== r) continue;
          const ids = match.privateHand(key, kind);
          plan.set(key, ids[(key + 1) % ids.length]);
        }
        while (match.phase === 'draft') {
          const category = match.category, ids = match.shown();
          const slot = category === 'upgrade' || category === 'curse' ? (r + 1) % ids.length : ids.indexOf(plan.get(match.secretSlot));
          expect(slot).to.be.at.least(0);
          order.push(category);
          if (r !== 3 && category !== 'upgrade' && category !== 'curse') wanted.push({ round: r, card: ids[slot] });
          await match.draft([slot, undefined]);
        }
        expect(match.round).to.equal(r);
        expect(match.phase).to.equal('fight');
        const killer = r % 2;
        for (let i = 0; i < 2; ++i) await match.recordBattle({ records: [{ tick: i + 1, killer, victim: 1 - killer, selfOut: false, mask: 0x03ff, cause: 'shot' }], points: [1 - killer, killer] });
      }
      expect([...plan.keys()]).to.deep.equal([2, 1, 6, 4, 5]);
      expect(order.join()).to.equal('vulnerability,mission,vulnerability,vulnerability,upgrade,mission,curse,intrigue,upgrade');
      const result = await match.settle();
      expect(verified).to.equal(true);
      await client.whenIdle();
      const v = await contract.getMatch(BigInt(client.matchId));
      expect(Number(v.phase)).to.equal(4);
      expect(Number(v.reportsDone)).to.equal(6);
      if (Number(v.outcome) !== 0) expect(result.winner).to.equal(Number(v.outcome) - 1);
      expect(lines).to.have.length(2);
      expect(raw).to.exist;
      const score = netScore(raw);
      expect(score.total[0] - score.total[1]).to.equal(raw!.total[0] - raw!.total[1]);
      for (const p of [0, 1]) {
        expect(score.vuln[p]).to.be.lessThan(0);
        expect(score.total[p]).to.equal(score.roundPts[p] + score.vuln[p] + score.mission[p] + score.bonus[p]);
      }
      const mine = ownerScore({ total:raw!.total[0], paidHitsOn:raw!.hitsOn[0], vulnPts:raw!.vuln[0],
        missionPts:raw!.mission[0], bonus:raw!.bonus[0] }, plan.get(6));
      expect(mine.total).to.equal(score.total[0]);
      expect(mine.vulnPts).to.equal(score.vuln[0]);
      expect(picks.sort((a, b) => a.round - b.round)).to.deep.equal(wanted);
      expect(txEvents).to.deep.equal([1, 2, 4, 5, 6].flatMap(r => [`pick.sent:${r}`, `pick.mined:${r}`]));
      expect(errors).to.deep.equal([]);
      expect(hashes.size).to.equal(17);
      const shown = ledger.txs.map((t: { hash: string }) => t.hash);
      const missing = [...hashes].filter(h => !shown.includes(h)).map(h => operations.get(h));
      expect(shown, `Missing receipts: ${missing.join(', ')}`).to.have.members([...hashes]);
      expect(ledger.txs.every((t: { block?: number }) => Number(t.block) > 0)).to.equal(true);
      for (const hash of hashes) {
        const receipt = await ethers.provider.getTransactionReceipt(hash);
        expect(receipt?.status).to.equal(1);
        expect(receipt?.to?.toLowerCase()).to.equal(address.toLowerCase());
        const row = ledger.txs.find((t: { hash: string }) => t.hash === hash);
        expect(row).to.include({ operation: operations.get(hash), status: 'confirmed', block: receipt!.blockNumber });
      }
      console.log(`mock receipts ${hashes.size}, all status 1; phase ${v.phase}, reports ${v.reportsDone}, outcome ${v.outcome}, totals ${lines}, retries ${errors.length}`);
    };
    try { await Promise.race([play(), failed]); } finally { ledger.dispose(); }
  });
});
