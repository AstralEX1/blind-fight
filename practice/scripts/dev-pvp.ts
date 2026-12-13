// One command for PvP on the local network: the room server (0.0.0.0:8787) and the Vite client (0.0.0.0:5180).
//   cd game && npm run dev:pvp
// Prints the LAN URL: open it on this computer, press PLAY VS FRIEND, then scan the QR code with a phone on the same Wi-Fi.
// Ctrl+C stops both processes.
import { spawn, type ChildProcess } from 'node:child_process';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MP_PORT = Number(process.env.MP_PORT ?? 8787);
const WEB_PORT = Number(process.env.WEB_PORT ?? 5180);

const kids: ChildProcess[] = [];
function run(name: string, args: string[], cwd: string, env: Record<string, string>): void {
  const p = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = (d: Buffer) => String(d).split('\n').filter(Boolean).forEach((l) => console.log(`[${name}] ${l}`));
  p.stdout?.on('data', tag);
  p.stderr?.on('data', tag);
  p.on('exit', (code) => { console.log(`[${name}] exited (${code})`); stop(); });
  kids.push(p);
}
function stop(): void {
  for (const k of kids) if (k.exitCode === null) k.kill();
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

run('server', ['--import', 'tsx', join(ROOT, '../server/src/server.ts')], join(ROOT, '../server'), { HOST: '0.0.0.0', PORT: String(MP_PORT) });
run('vite', [join(ROOT, 'node_modules/vite/bin/vite.js'), '--host', '0.0.0.0', '--port', String(WEB_PORT), '--strictPort'], ROOT, { VITE_MP_PORT: String(MP_PORT) });

const lan = Object.values(os.networkInterfaces()).flat().filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
setTimeout(() => {
  console.log('\nBLIND FIGHT PvP dev run');
  for (const ip of lan) console.log(`  open on this computer and on the phone (same Wi-Fi):  http://${ip}:${WEB_PORT}/`);
  console.log(`  this computer only:  http://localhost:${WEB_PORT}/`);
  console.log('  Play vs friend creates a room; the QR code and link carry the LAN address of this page.\n');
}, 1500);
