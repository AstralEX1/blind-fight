import assert from 'node:assert/strict';
import {
  encodeAbiParameters,
  encodeEventTopics,
  getAbiItem,
  toHex,
  zeroAddress,
  zeroHash,
  type Abi,
  type Hex,
  type Log,
} from 'viem';
import abiJson from '../src/chain/BlindFight.abi.json';
import { indexMatches } from '../src/scanner/history';
import { rememberBuild, savedBuild } from '../src/scanner/builds';
import duel from '../src/economy/duel-10.json';
import { BONUS_POWERS } from '../src/sim/carddata';
import { seededRng, shuffled } from '../src/sim/pools';
import type { MatchEvent } from '../src/sim/match';

const game = duel.game as Hex;
const abi = abiJson as Abi;
const [a, b] = duel.seats;
let counter = 0;
function event(name: string, id: bigint, fields: Record<string, unknown>): Log {
  const descriptor = getAbiItem({ abi, name });
  if (descriptor?.type !== 'event') throw Error('Missing event');
  const args: Record<string, unknown> = { id, ...fields };
  const inputs = descriptor.inputs.filter((x) => !x.indexed);
  return {
    address: game,
    blockHash: zeroHash,
    blockNumber: BigInt(++counter),
    transactionHash: toHex(counter, { size: 32 }),
    logIndex: 0,
    transactionIndex: 0,
    removed: false,
    topics: encodeEventTopics({ abi, eventName: name, args }) as Log['topics'],
    data: encodeAbiParameters(
      inputs,
      inputs.map((p) => args[p.name!]),
    ),
  };
}
const play = (id: bigint, pvp: boolean) => [
  event('MatchCreated', id, { mode: pvp ? 2 : 1, seatA: a, seatB: pvp ? b : zeroAddress }),
  event('PublicDealsPublished', id, { seed: duel.publicSeed }),
  ...duel.reports.map((r) => event('ReportAccepted', id, { ...r, winner: pvp ? r.winner : r.round % 2 })),
  event('MatchSettled', id, { outcome: pvp ? 1 : 2, winner: pvp ? a : zeroAddress }),
];
const ten = play(10n, true),
  eleven = play(11n, false);
const [bot, match] = indexMatches(
  game,
  [...ten, ...eleven, ten[2], { ...ten[2], address: zeroAddress }].reverse(),
);
assert.equal(bot.rounds.filter((r) => r.winner === 0).length, 3);
assert.equal(bot.result?.outcome, 2);
assert.equal(bot.deal?.builds, undefined);
assert.equal(match.transactions.length, 9);
assert.deepEqual(match.deal?.builds, [
  ['upg_railgun', 'cur_slow_hands', 'upg_mirror'],
  ['upg_railgun', 'cur_featherweight', 'upg_mirror'],
]);
assert.equal(indexMatches(game, ten.slice(0, -1))[0].result, undefined);
assert.equal(
  indexMatches(game, [...ten.slice(0, -1), event('MatchSettled', 10n, { outcome: 1, winner: b })])[0].result,
  undefined,
);
assert.equal(
  indexMatches(game, [...ten.slice(0, -1), event('MatchSettled', 10n, { outcome: 0, winner: zeroAddress })])[0]
    .result?.outcome,
  0,
);
assert.equal(
  indexMatches(
    game,
    ten.filter((_, i) => i !== 3),
  )[0].result,
  undefined,
);
assert.equal(indexMatches(game, [ten[0], event('MatchAborted', 10n, {})])[0].closed?.label, 'Match closed');

let storage = '';
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: () => storage || null,
    setItem: (_: string, value: string) => {
      storage = value;
    },
  },
});
const builds = match.deal!.builds!;
const events: MatchEvent[] = [{ t: 'draft', round: 1, category: 'vulnerability', shown: ['vul_clipped_wings'] }];
for (const seat of [0, 1] as const) {
  builds[1 - seat].forEach((id, i) =>
    events.push({ t: i === 1 ? 'curse' : 'upgrade', round: i + 4, seat, card: id! }),
  );
}
rememberBuild({ contract: game, id: '12', burner: b }, events);
assert.ok(!storage.includes('vul_clipped_wings'));
assert.deepEqual(savedBuild(game, '12', [a, b], match.deal!.pools), builds);
assert.equal(savedBuild(game, '12', [a, b], [[], [], []]), undefined);
assert.equal(savedBuild(game, '12', [a, zeroAddress], match.deal!.pools), undefined);
// The current client adds a public fifth power outside the contract offer.
const order = shuffled(BONUS_POWERS.length, seededRng(duel.publicSeed, 91));
const extra = BONUS_POWERS[order[1]];
rememberBuild({ contract: game, id: '11', burner: a }, [
  ...events,
  { t: 'upgrade', round: 6, seat: 0, card: extra },
]);
const local = indexMatches(game, eleven)[0].deal!;
assert.equal(local.source, 'This device');
assert.equal(local.builds?.[0][2], extra);
assert.equal(local.pools[2].length, 4, 'The client-only power is not a contract offer');
assert.equal(local.builds?.[0][0], builds[1][0]);
assert.equal(local.builds?.[0][1], builds[1][1]);
storage = 'malformed';
assert.equal(savedBuild(game, '12', [a, b], match.deal!.pools), undefined);
console.log('PASS scanner · Sepolia results, replay, ordered public builds and storage boundaries');

// Historical results must remain independently replayable after live physics changes.
const { replayExample } = await import('../src/economy/replay');
const { default: earlier } = await import('../src/economy/duel-8.json', { with: { type: 'json' } });
const verified = await replayExample(duel);
assert.equal(verified.simulationRoundsMatched, 6);
assert.equal(verified.publicSeedRoundsMatched, 6);
const differentMap = await replayExample(earlier);
assert.equal(differentMap.simulationRoundsMatched, 6);
assert.equal(differentMap.publicSeedRoundsMatched, 0);
const altered = structuredClone(duel);
altered.fights[0].winner = 1 - altered.fights[0].winner;
await assert.rejects(replayExample(altered), /Round 1 combat differs/);
console.log('PASS historical simulations · duel 10 matches, duel 8 retains the map discrepancy, edited report rejected');
