// From game/ run node --import tsx scripts/arena-replay.ts <public-match.json>
import { readFileSync } from 'node:fs';
import { replayExample } from '../src/economy/replay';

function readMatch(path: string): unknown {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch { throw new Error('Cannot read public match JSON'); }
}

if (process.argv.length !== 3) throw new Error('Expected one public match JSON path');
const result = await replayExample(readMatch(process.argv[2]));
if (!result.sameSeed) {
  console.error(`CPU fixture used a different seed. Published seed reproduced ${result.publicSeedRoundsMatched}/${result.rounds.length} rounds.`);
}
console.log(JSON.stringify(result));
