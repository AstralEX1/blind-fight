// Integration with the game's actual SDK + ledger and the local FHEVM relayer.
import { expect } from 'chai';
import { ethers, fhevm, network } from 'hardhat';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { HardhatPort } from './helpers/hardhatPort';
import type { BlindFight } from '../types';

describe('D5 private rewards through the game ledger', function () {
  this.timeout(120_000);
  it('defers the private deal until settlement and grants a bonus once on a positive encrypted hint', async function () {
    if (!fhevm.isMock || network.name !== 'hardhat') this.skip();
    const manifest = resolve(process.env.GAME_ROOT || '../game', 'package.json');
    const load = createRequire(manifest)('tsx/cjs/api').require;
    const { Match } = load('./src/sim/match.ts', manifest);
    const { KILL_WIRE } = load('./src/sim/killfacts.ts', manifest);
    const { ChainLedger } = load('./src/chain/chain-ledger.ts', manifest);
    const { BlindFightClient } = load('./src/chain/sdk/sdk.ts', manifest);
    const { BattleDrops } = load('./src/loot/battles.ts', manifest);
    const { LootStore } = load('./src/loot/store.ts', manifest);
    const { dealSeal, onSecretHit, sealedFinish } = load('./src/loot/fhe.ts', manifest);
    const [owner] = await ethers.getSigners();
    const contract = (await (await ethers.getContractFactory('BlindFight')).deploy()) as BlindFight;
    const port = new HardhatPort(owner, contract);
    const client = new BlindFightClient(port, { pollMs: 5, sleep: (ms: number) => new Promise(r => setTimeout(r, Math.min(5, ms))) });
    const ledger = new ChainLedger({ address: await contract.getAddress() }, { client: async () => client });
    const store = new LootStore(() => 0);
    const drops = new BattleDrops(store);
    const bonuses: Promise<unknown>[] = [];
    const positives: boolean[] = [];
    ledger.on((e: {t: string; hints: {vulnHit: boolean}[]}) => {
      if (e.t === 'hint.ready') positives.push(e.hints.some(h => h.vulnHit));
    });
    const run = {};
    onSecretHit(ledger, (seal: unknown) => bonuses.push(drops.privateHit(run, seal)));
    try {
      const ready = Match.create({ seed: 17, ledger, bots: [false, true] });
      expect(dealSeal(ledger)).to.equal(undefined);
      ledger.activate();
      const match = await ready;
      expect(dealSeal(ledger)?.source).to.equal('deal');
      const opening = dealSeal(ledger);
      for (let r = 1; r <= 6; r++) {
        while (match.phase === 'draft') await match.draft([0, undefined]);
        for (let i = 0; i < 2; i++) {
          const points = [1, 0];
          // Synthetic boundary masks exercise a miss then five positive rounds,
          // without knowing which private weakness was dealt to the opponent.
          const mask = r === 1 ? 0 : KILL_WIRE.facts;
          await match.recordBattle({ records: [{ tick: i + 1, killer: 0, victim: 1, selfOut: false, mask, cause: 'gun' }], points });
          expect(store.read().earned).to.equal(0);
        }
        await client.whenIdle();
        await Promise.all(bonuses);
        expect(bonuses).to.have.length(r === 1 ? 0 : 1);
      }
      expect(positives).to.deep.equal([false, true, true, true, true, true]);
      await drops.finish(run, match.wins[0], false, opening);
      const first = await store.open([1]);
      expect(first.drops).to.have.length(2);
      expect(first.drops.at(-1).item.key === sealedFinish(opening).key).to.equal(true);
      expect(first.drops.at(-1).fhe).to.equal('deal');
      const state = store.read();
      expect(state.earned).to.equal(5);
      const bonus = state.pending.find((c: {seal?: {source: string}}) => c.seal?.source === 'hit');
      expect(bonus).to.exist;
      const receipt = await store.open([bonus.id]);
      expect(receipt.drops.at(-1).item.key === sealedFinish(bonus.seal).key).to.equal(true);
      expect(receipt.drops.at(-1).fhe).to.equal('hit');
      expect((await store.open([bonus.id])).count).to.equal(0);
      expect(JSON.stringify(ledger.log)).not.to.match(/chestDraw|secretSeed|finish:/);
    } finally { ledger.dispose(); }
  });
});
