// In-process Hardhat + local FHEVM only. Use the game modules from the same checkout as the browser.
import { expect } from 'chai';
import { ethers, fhevm, network } from 'hardhat';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { killsHash } from '../client/blindfight';
import type { BlindFight } from '../types';
import { HardhatPort, watch } from './helpers/hardhatPort';

const manifest = resolve(process.env.GAME_ROOT || '../game', 'package.json');
const players = [0, 1] as const;
type Wire =
  | { t: 'bind'; id: string }
  | { t: 'dealt'; id: string; seed: number }
  | { t: 'sign'; n: number; sig: string; hash: string };

describe('Two sealed game clients → D5 (local FHEVM)', function () {
  this.timeout(240_000);
  it('joins late, privately reads a weakness, verifies both replays and settles six rounds once', async function () {
    if (!fhevm.isMock || network.name !== 'hardhat') this.skip();
    if (!existsSync(manifest) && !process.env.GAME_ROOT) this.skip();
    const load = createRequire(manifest)('tsx/cjs/api').require;
    const { BlindFightClient } = load('./src/chain/sdk/sdk.ts', manifest) as typeof import('../client/sdk');
    const { SealedDuel } = load('./src/chain/sealed-duel.ts', manifest);
    const { ChainLedger } = load('./src/chain/chain-ledger.ts', manifest);
    const { FlowModel } = load('./src/flow/model.ts', manifest);
    const { ownerScore } = load('./src/flow/score-note.ts', manifest);
    const { PRIVATE_BUILD, pickRound } = load('./src/sim/match.ts', manifest);
    const { CARD_BY_ID, patternMask } = load('./src/sim/carddata.ts', manifest);
    const [, alice, bob] = await ethers.getSigners();
    const game = (await (await ethers.getContractFactory('BlindFight')).deploy()) as BlindFight;
    const address = await game.getAddress();
    expect((await ethers.provider.getNetwork()).chainId).to.equal(31337n);
    expect(await game.RULESET_VERSION()).to.equal(5n);

    const seats = [alice.address, bob.address];
    const clients = [alice, bob].map(signer => new BlindFightClient(new HardhatPort(signer, game), {
      cooperativePvp: true, cooperativeGraceMs: 30_000, pollMs: 40,
      policies: { tx: { maxAttempts: 2, delayMs: () => 10 }, decrypt: { deadlineMs: 60_000, delayMs: () => 30 } },
    }));
    const logs = clients.map(c => watch(c));
    // Keep the relay in memory. Only an ID, deal confirmation and report signatures may leave a client.
    const wire: Wire[][] = [[], []];
    let failed: string | undefined;
    const duels = clients.map((client, seat) => new SealedDuel(client, seat, address, {
      send(msg: Wire) { wire[seat].push(msg); },
      fail(reason: string) { failed = reason; },
    }, 31337));
    const ledgers = clients.map((client, seat) =>
      new ChainLedger({ address }, { client: async () => client, duel: duels[seat] }));
    for (const ledger of ledgers) ledger.on((e: { t: string; label?: string }) => {
      if (e.t === 'chain.fail' || e.t.endsWith('.unavailable')) failed = e.label ?? e.t;
    });
    const until = async (step: string, done: () => boolean) => {
      const end = Date.now() + 90_000;
      for (;;) {
        if (failed) throw new Error(`${step} stopped at ${failed}`);
        if (done()) return;
        if (Date.now() > end) {
          const last = logs.map(l => l.log.slice(-3).map(e => e.name).join(', '));
          throw new Error(`Timeout waiting for ${step} after ${last.join(' / ')}`);
        }
        await delay(20);
      }
    };

    try {
      await Promise.all(ledgers.map(ledger => ledger.prepareDuel()));
      expect(clients.every(c => c.matchId === undefined)).to.equal(true);
      duels[0].pair(seats);
      await until('invitation', () => wire[0].length > 0);
      const bind = wire[0].shift();
      if (bind?.t !== 'bind') throw new Error('Missing creator invitation');
      expect(Object.keys(bind).sort()).to.deep.equal(['id', 't']);
      const id = BigInt(bind.id);
      // Simulate a late lobby message. B is bound before it gets the pair. The lock clock starts on join.
      for (const duel of duels) duel.bound(id);
      await network.provider.send('evm_increaseTime', [240]);
      await network.provider.send('evm_mine');
      expect(clients[1].matchId).to.equal(undefined);
      expect((await game.getMatch(id)).phase).to.equal(1n);
      duels[1].pair(seats);
      await until('both deals', () => wire.every(q => q.length > 0));
      const seeds = wire.map(q => {
        const m = q.shift();
        if (m?.t !== 'dealt' || m.id !== bind.id) throw new Error('Mismatched deal');
        expect(Object.keys(m).sort()).to.deep.equal(['id', 'seed', 't']);
        return m.seed;
      });
      expect(seeds[0]).to.equal(seeds[1]);
      expect(duels.every(d => d.accepts(seeds[0]))).to.equal(true);
      const models = ledgers.map(ledger => new FlowModel('', seeds[0], { ledger }));
      const matches = await Promise.all(models.map(m => m.matchReady));
      for (const s of players) {
        expect(models[s].ledger === ledgers[s] && models[s].setup.ready && models[s].pvp).to.equal(true);
        expect(models[s].chainMatch?.id).to.equal(bind.id);
        expect(matches[s].pools.seed).to.equal(seeds[0]);
      }
      const weakness = [0, 0];
      for (let n = 1; n <= 6; n++) {
        for (const [key, kind] of PRIVATE_BUILD) {
          if (pickRound(key, false) !== n) continue;
          for (const s of players) models[s].planned.set(key, matches[s].privateHand(key, kind)[s]);
        }
        while (matches[0].phase === 'draft') {
          const kind = matches[0].category;
          const secret = kind !== 'upgrade' && kind !== 'curse';
          const offers: string[] = matches[0].shown();
          expect(matches[1].shown()).to.deep.equal(offers);
          for (const s of players) {
            if (secret) {
              expect(models[s].planned.get(matches[s].secretSlot) === offers[s]).to.equal(true);
              if (n !== 3) models[s].lockSecret(kind, n, offers[s]);
            }
            if (kind === 'vulnerability' && n !== 3) {
              // The fixture picks slots A=0/B=1. Generate one matching public fact from the displayed offers.
              const mask: number = patternMask(CARD_BY_ID[offers[s]]);
              weakness[s] = mask & -mask;
              expect(weakness[s]).to.be.greaterThan(0);
            }
            await matches[s].draft([s, secret ? undefined : 1 - s]);
          }
          if (n === 3) {
            // This is a readiness signal. The planned card stays local until round four.
            expect(models.every(m => !m.picks.has(3) && !m.picks.has(4))).to.equal(true);
          } else if (secret) {
            await until('both private cards', () => models.every(m => m.picks.has(n)));
            for (const s of players) {
              expect(models[s].picks.get(n) === offers[s]).to.equal(true);
              expect(Object.keys(await ledgers[s].secretsOf(1))).to.have.length(0);
            }
          }
        }
        const winner = n === 3 ? 0 : 1;
        const aFact = n === 1 ? weakness[1] : 0;
        const words = [0x8000 | weakness[0], aFact, 0x4000 | (winner << 15)];
        const replay = { match: 'JUNGLE', n, winner, kills: words, ticks: 0, hash: '' };
        // A receives its verified replay first, B after recording the local fight.
        duels[0].verified(replay);
        for (const s of players) {
          for (const [index, word] of words.entries()) {
            const killer = (word >>> 15) ^ s;
            const record = { tick: index + 1, killer, victim: 1 - killer, selfOut: !!(word & 0x4000),
              mask: word & 0x03ff, cause: index === 2 ? 'world' : 'gun' };
            const ended = await models[s].recordBattle({ records: [record], points: [1 - killer, killer] }, n);
            expect(ended).to.equal(index === 2 ? winner ^ s : null);
          }
        }
        expect(wire[1].length).to.equal(0);
        duels[1].verified(replay);
        await until('signed replays', () => wire.every(q => q.length > 0));
        const signatures = wire.map(q => {
          const msg = q.shift();
          if (msg?.t !== 'sign' || msg.n !== n || msg.hash !== '') throw new Error('Unexpected relay message');
          expect(Object.keys(msg).sort()).to.deep.equal(['hash', 'n', 'sig', 't']);
          return msg.sig;
        });
        for (const duel of duels) {
          duel.signed(n, [null, signatures[1]]);
          duel.signed(n, [...signatures]);
        }
        await until('both private hints', () => models.every(m => m.hints.get(n)?.state === 'ready'));
        // A's second KO record is zero-fact after R1. B's first always hits. Self-outs consume no bit.
        expect(models[0].hints.get(n).bits).to.deep.equal([n === 1]);
        expect(models[1].hints.get(n).bits).to.deep.equal([true]);
        if (n === 1 || n === 4) {
          const read = models[1].readFor(n + 1);
          expect([read.tested, read.confirmed]).to.deep.equal([1, 1]);
          expect(read.commonMask & weakness[0]).to.equal(weakness[0]);
        }
        const reports = logs.map(l => l.of('report.mined')[n - 1]);
        expect(reports[0].hash === reports[1].hash).to.equal(true);
        const tx = await ethers.provider.getTransaction(reports[0].hash);
        if (!tx || tx.to !== address) throw new Error('Wrong report target');
        const args = game.interface.decodeFunctionData('report', tx.data);
        expect([args[0], Number(args[1]), Number(args[2])]).to.deep.equal([id, n, winner]);
        expect(killsHash(args[3].map(Number)) === killsHash(words)).to.equal(true);
        expect(args[4] === signatures[0] && args[5] === signatures[1]).to.equal(true);
      }

      const pending = Promise.all(matches.map(m => m.settle()));
      await until('personal breakdowns', () => models.every(m => m.personalScore));
      const results = await pending;
      await Promise.all(clients.map(c => c.whenIdle()));
      const state = await game.getMatch(id);
      expect([state.phase, state.reportsDone, state.winsA, state.winsB]).to.deep.equal([4n, 6n, 1n, 5n]);
      expect(state.outcome).to.equal(2n);
      for (const s of players) {
        const model = models[s], log = logs[s];
        expect(results[s].winner).to.equal(1 - s);
        expect([model.verified, model.draw, model.outcome]).to.deep.equal([true, false, 1 - s]);
        expect(model.settleLines).to.equal(null);
        const details = log.of('breakdown.ready');
        expect(details.length).to.equal(1);
        expect(details[0].bot).to.equal(null);
        expect(model.personalScore).to.deep.equal(ownerScore(details[0].mine, model.picks.get(6)));
        expect(model.personalScore.vulnPts).to.equal(-2 * details[0].mine.paidHitsOn);
        const breakdown = ledgers[s].log.filter(({ e }: { e: { t: string } }) => e.t.startsWith('breakdown.'));
        expect(breakdown.length).to.equal(1);
        expect(Object.keys(breakdown[0].e).sort()).to.deep.equal(['mine', 't']);
        expect(breakdown[0].e.t).to.equal('breakdown.private');
        expect(log.of('tx.failed').length).to.equal(0);
        expect(log.of('settled').map(e => e.verified)).to.deep.equal([true]);
        const writes = log.of('tx.progress').filter(t => t.status === 'confirmed');
        expect(writes.filter(t => t.operation === 'lockPick').map(t => t.round)).to.deep.equal([1, 2, 4, 5, 6]);
        expect(writes.length).to.equal(s === 0 ? 17 : 6);
        expect(wire[s].length).to.equal(0);
      }
      expect(failed).to.equal(undefined);
    } finally {
      for (const ledger of ledgers) ledger.dispose();
    }
  });
});
