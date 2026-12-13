// This replays the CPU fixture only. The chain verifier checks the match ID, events and signatures.
import { killsHash, ROUNDS } from '../chain/sdk/blindfight';
import { arenaFights as currentFights } from './fights';

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function sameFight(value: unknown, expected: { winner: number; words: number[] }) {
  const { winner, words } = fields(value);
  return winner === expected.winner && Array.isArray(words) && words.length === expected.words.length &&
    expected.words.every((word, i) => word === words[i]);
}

export async function replayExample(input: unknown) {
  const { matchId, publicSeed, simulationSeed, fights, reports } = fields(input);
  if (typeof matchId !== 'number' || !Number.isSafeInteger(matchId) || matchId <= 0)
    throw new Error('Expected a positive match ID');
  if (typeof simulationSeed !== 'number' || typeof publicSeed !== 'number')
    throw new Error('Expected explicit simulationSeed and publicSeed');
  if (!Array.isArray(fights) || !Array.isArray(reports) || fights.length !== ROUNDS || reports.length !== ROUNDS)
    throw new Error('Expected six public fights and six reports');

  // These CPU fixtures predate the current physics and public draft order.
  const arenaFights = matchId === 8 || matchId === 10
    ? (await import('./exhibition.mjs')).arenaFights
    : currentFights;
  const replay = await arenaFights(simulationSeed);
  const rounds = replay.map((battle, i) => {
    const round = i + 1, report = fields(reports[i]);
    if (!sameFight(fights[i], battle)) throw new Error(`Round ${round} combat differs from the replay`);
    const { winner, words } = battle;
    const hash = killsHash(words);
    if (report.round !== round || report.winner !== winner || report.count !== words.length ||
        typeof report.killsHash !== 'string' || report.killsHash.toLowerCase() !== hash)
      throw new Error(`Round ${round} report differs from the replay`);
    return { round, winner, count: words.length, killsHash: hash };
  });

  const sameSeed = simulationSeed === publicSeed;
  const published = sameSeed ? replay : await arenaFights(publicSeed);
  const publicSeedMismatches = published.flatMap((battle, i) => sameFight(battle, replay[i]) ? [] : [i + 1]);
  return { matchId, simulationSeed, publicSeed, sameSeed, simulationRoundsMatched: rounds.length,
    publicSeedRoundsMatched: published.length - publicSeedMismatches.length, publicSeedMismatches, rounds };
}
