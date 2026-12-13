// Read-only smoke test. A challenge alone does not register a fighter or change the rankings.
const assert = require('node:assert/strict');

async function main() {
  const base = new URL(process.argv[2] || 'http://127.0.0.1:21878');
  assert(!base.username && !base.password && !base.search && !base.hash);
  const local = base.hostname === '127.0.0.1' && base.protocol === 'http:';
  assert(local || base.protocol === 'https:');
  const r = await fetch(new URL('/health', base), { signal: AbortSignal.timeout(8000), redirect: 'error' });
  assert(r.ok && (await r.text()).trim() === 'ok', 'rooms health check failed');
  const target = new URL(local ? '/ws' : '/v5/ws', base);
  target.protocol = local ? 'ws:' : 'wss:';
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(target);
    let pong = false;
    const deadline = setTimeout(() => finish(false), 10000);
    let finished = false;
    function finish(ok) {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      ws.close();
      if (ok) resolve();
      else reject(new Error('room handshake failed'));
    }
    ws.onopen = () => ws.send(JSON.stringify({ t: 'ping', c: 123 }));
    ws.onmessage = ({ data }) => {
      try {
        const msg = JSON.parse(data);
        if (msg.t === 'pong' && msg.c === 123 && !pong) {
          pong = true;
          ws.send(JSON.stringify({ t: 'identify' }));
        } else if (msg.t === 'challenge') {
          finish(pong && typeof msg.nonce === 'string' && /^[0-9a-f]{64}$/i.test(msg.nonce));
        } else if (msg.t === 'league-error' || msg.t === 'err' || msg.t === 'error') finish(false);
      } catch { finish(false); }
    };
    ws.onerror = ws.onclose = () => finish(false);
  });
  console.log('Rooms healthy. League challenge received without creating a profile.');
}
main().catch(() => {
  console.error('Could not verify room health and league handshake.');
  process.exitCode = 1;
});
