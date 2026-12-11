// Browser transport for PvP: one WebSocket to the game server, wrapped around the transport-free NetSession.
// Reconnects by itself (resume token) when the socket drops mid-match.
import type { ClientMsg, ServerMsg } from './protocol';
import { NetSession, type SessionHooks } from './session';
import { addressOf, fromHex, hex, newBurner } from './sign';

const KEY_STORE = 'bf.burner';

/**
 * Server URL: ?mp=wss://host/ws > VITE_MP_URL > dev: same host, port VITE_MP_PORT (8787) > production: same origin /ws.
 * The game server can also serve the built game, so the production page and the socket share one origin.
 */
export function serverUrl(): string {
  const q = new URLSearchParams(location.search).get('mp');
  if (q) return q;
  const env = import.meta.env.VITE_MP_URL as string | undefined;
  if (env) return env;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (import.meta.env.DEV) return `${proto}//${location.hostname}:${import.meta.env.VITE_MP_PORT ?? 8787}/ws`;
  return `${proto}//${location.host}/ws`;
}

/**
 * Session burner key for the fight-report signature (A1 seats are burner keys). PROTOTYPE: kept in
 * sessionStorage of this tab; the merge replaces it with the app's burner wallet (A4/A1 interface).
 */
function burner(): { key: Uint8Array; addr: string } {
  let h = sessionStorage.getItem(KEY_STORE);
  if (!h) { h = hex(newBurner()); sessionStorage.setItem(KEY_STORE, h); }
  const key = fromHex(h);
  return { key, addr: addressOf(key) };
}

export class NetClient {
  session: NetSession;
  private ws: WebSocket | null = null;
  private queue: ClientMsg[] = [];
  private closed = false;
  private retries = 0;
  onState: (s: 'connecting' | 'open' | 'lost' | 'failed') => void = () => {};

  constructor(hooks: SessionHooks, private url = serverUrl()) {
    this.session = new NetSession((m) => this.send(m), hooks, burner());
    this.connect();
  }

  private connect(): void {
    this.onState('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
      this.opens++;
      this.onState('open');
      // A dropped socket rejoins its seat; the first connection flushes create/join.
      if (this.session.token) this.session.resume();
      const q = this.queue;
      this.queue = [];
      for (const m of q) if (m.t !== 'in') ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try { m = JSON.parse(e.data as string); } catch { return; }
      this.session.handle(m, performance.now());
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.onState('lost');
      if (++this.retries > 12) { this.onState('failed'); return; }
      setTimeout(() => this.connect(), Math.min(2000, 250 * this.retries));
    };
  }

  /** Number of successful socket opens (1 = never reconnected). */
  opens = 0;

  send(m: ClientMsg): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else if (m.t !== 'in' && m.t !== 'ping') this.queue.push(m);
  }

  close(): void {
    this.closed = true;
    this.ws?.close();
  }
}

/** Invite link for a lobby code: this page with ?lobby=CODE (other params, e.g. ?mp=, are kept). */
export function inviteLink(code: string): string {
  const u = new URL(location.href);
  u.searchParams.set('lobby', code);
  u.searchParams.delete('pvp'); // test-only switches of the host page
  u.searchParams.delete('autoplay');
  u.hash = '';
  return u.toString();
}
