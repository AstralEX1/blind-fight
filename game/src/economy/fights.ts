// Public combat fixture for a D5 test match. No private picks, settlement or signing.
import { publicDeals, ROUNDS } from '../chain/sdk/blindfight';
import { LIVE_BATTLE_TIMEOUT_S } from '../match-config';
import { END_S, quantize } from '../net/protocol';
import { BattleTrack, PublicLedger } from '../net/pvp';
import { killWords, MAX_KILLS } from '../net/report';
import { Bot, BOT_NORMAL } from '../sim/bot';
import { DT } from '../sim/constants';
import { battlePoints, makeBattleWorld } from '../sim/fight-runner';
import { Match } from '../sim/match';
import { seededRng } from '../sim/pools';
import { IDLE_INPUT, step } from '../sim/world';
import { practiceBotSeed } from '../sim/worlds';

type Round = { winner: 0 | 1 | 2; words: number[] };

export async function arenaFights(seed: number): Promise<Round[]> {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) throw new RangeError('Expected a uint32 public seed');
  const match = await Match.create({ seed, ledger: new PublicLedger(), bots: [false, false], remote: [0, 1] });
  // Use the contract's public shuffle in place of the offline shuffle. Catalogue IDs are deal indices.
  const deals = publicDeals(seed);
  match.pools.upgrade = [deals.upgrade3, deals.upgrade5];
  match.pools.curse = deals.curse;
  const pickA = seededRng(seed, 40), pickB = seededRng(seed, 41);
  const track = new BattleTrack(seed);
  const reports: Round[] = [];
  while (match.phase !== 'settle') {
    while (match.phase === 'draft') {
      if (match.category === 'upgrade' || match.category === 'curse') {
        const count = match.shown().length;
        await match.draft([Math.floor(pickA() * count), Math.floor(pickB() * count)]);
      } else await match.draft(); // Both seats are remote. PublicLedger advances without choosing anything.
    }
    const words: number[] = [];
    let winner: 0 | 1 | null = null;
    while (winner === null) {
      // A receipt page can paint and accept input between bouts. Timing never enters the sim.
      if (typeof window !== 'undefined') await new Promise<void>(resolve => setTimeout(resolve, 0));
      const n = match.nextBattleNumber;
      if (n > 32) throw new Error('Too many tied battles to complete the match');
      const battle = track.battle(n);
      const world = makeBattleWorld(battle.map, [match.statsOf(0), match.statsOf(1)], battle.seed, n);
      const a = new Bot(0, practiceBotSeed(seed, n, 0), BOT_NORMAL);
      const b = new Bot(1, practiceBotSeed(seed, n, 1), BOT_NORMAL);
      for (let tick = 0; tick < Math.round(LIVE_BATTLE_TIMEOUT_S / DT); tick++) {
        step(world, [quantize(a.think(world, DT)), quantize(b.think(world, DT))]);
        if (world.players.every(p => p.alive)) continue;
        // Match the room's post-KO window so an in-flight projectile can still cause a trade.
        for (let t = 0; t < Math.round(END_S / DT); t++) step(world, [IDLE_INPUT, IDLE_INPUT]);
        break;
      }
      words.push(...killWords(world));
      if (words.length > MAX_KILLS) throw new Error('Round exceeds the D5 kill limit');
      winner = await match.recordBattle({ records: world.kills, points: battlePoints(world) });
    }
    // Match handles double KOs and replays drawn battles, so a completed round always has a winner.
    reports.push({ winner, words });
    if (reports.length < ROUNDS) track.nextRound();
  }
  if (reports.length !== ROUNDS) throw new Error('Incomplete D5 match');
  return reports;
}
