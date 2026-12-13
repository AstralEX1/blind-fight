// Regenerate the public CPU simulator for exhibition duels 8 and 10 from the original source.
// Run from game/ in a checkout containing the release commit. Ordinary builds need no Git history.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';

const ref = '707d7bd56ec34f2ef1e7f7a50138d273e638d72d';
const tmp = mkdtempSync(join(tmpdir(), 'bf-duels-'));
try {
  const source = execFileSync('git', ['archive', ref, 'src'], { maxBuffer: 32 * 1024 * 1024 });
  execFileSync('tar', ['-xf', '-', '-C', tmp], { input: source });
  await build({
    absWorkingDir: tmp,
    entryPoints: ['src/economy/fights.ts'],
    outfile: resolve('src/economy/exhibition.mjs'),
    format: 'esm',
    target: 'es2022',
    bundle: true,
    packages: 'external',
    banner: {js: '// Generated from ' + ref + ' by scripts/freeze-duel-replay.mjs. Historical duels only.'},
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
