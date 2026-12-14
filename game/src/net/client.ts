// Browser transport for PvP: one WebSocket to the game server, wrapped around the transport-free NetSession.
// Reconnects by itself (resume token) when the socket drops mid-match.
import type { ClientMsg, ServerMsg } from './protocol';
import { NetSession, type SessionHooks } from './session';
import { addressOf, fromHex, hex, newBurner } from './sign';

import { proof } from '../league/identity';
import type { LeagueAction, Standings } from '../league/types';

const KEY_STORE = 'bf.burner';

/**
 * Server URL: ?mp=wss://host/ws > VITE_MP_URL > dev: same host, port VITE_MP_PORT (8787) > production: same origin /ws.
 * The game server can also serve the built game, so the production page and the socket share one origin.
 */
export function serverUrl(): string {
  return new URLSearchParams(location.search).get('mp') || leagueUrl();
}
// Same pattern as chain/config.ts: the server typecheck reaches this file without Vite's ImportMeta types.
const ENV: Record<string, string | boolean | undefined> = ((import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env) ?? {};
export function leagueUrl(): string {
  const env = ENV.VITE_MP_URL as string | undefined;
  if (env) return env;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (ENV.DEV) return `${proto}//${location.hostname}:${ENV.VITE_MP_PORT ?? 8787}/ws`;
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

// Only the configured game server gets a profile. An invite cannot redirect identity proofs via ?mp.
export function leagueRequest(request: LeagueAction | ((nonce: string) => Promise<LeagueAction>)): Promise<Standings> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(leagueUrl());
    let challenged = false;
    const timeout = window.setTimeout(() => fail('The league is taking too long. Try again.'), 8000);
    const close = () => { window.clearTimeout(timeout); ws.onclose = null; ws.close(); };
    const fail = (message: string) => { close(); reject(new Error(message)); };
    ws.onclose = () => fail('League offline. Check your connection and try again.');
    ws.onopen = () => ws.send(JSON.stringify({ t: 'identify' }));
    ws.onmessage = async event => {
      try {
        const reply = JSON.parse(event.data) as ServerMsg;
        if (reply.t === 'challenge') {
          if (challenged) return fail('Unexpected league challenge.');
          challenged = true;
          ws.send(JSON.stringify(proof(reply.nonce)));
          const action = typeof request === 'function' ? await request(reply.nonce) : request;
          if (ws.readyState !== WebSocket.OPEN) return;
          ws.send(JSON.stringify({ t: 'league', action }));
        } else if (reply.t === 'league') { close(); resolve(reply.board); }
        else if (reply.t === 'league-error') fail(reply.message);
      } catch { fail('Could not load the leaderboard.'); }
    };
  });
}

export class NetClient {
  session: NetSession;
  private ws: WebSocket | null = null;
  private queue: ClientMsg[] = [];
  private closed = false;
  private ready = false;
  // Keep the initial request until a lobby acknowledges it. A dropped first response has no resume token.
  private joining?: Extract<ClientMsg, { t: 'create' | 'join' | 'queue' }>;
  private retries = 0;
  onState: (s: 'connecting' | 'open' | 'lost' | 'failed') => void = () => {};

  constructor(hooks: SessionHooks, private url = serverUrl()) {
    this.session = new NetSession((m) => this.send(m), hooks, burner());
    this.connect();
  }

  private connect(): void {
    if (this.closed) return;
    this.onState('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    this.ready = false;
    const flush = () => {
      if (this.closed || ws !== this.ws || ws.readyState !== WebSocket.OPEN || this.ready) return;
      this.ready = true;
      this.opens++;
      this.onState('open');
      if (this.session.token) this.session.resume();
      else if (this.joining) ws.send(JSON.stringify(this.joining));
      const q = this.queue;
      this.queue = [];
      for (const m of q) if (m.t !== 'in') ws.send(JSON.stringify(m));
    };
    ws.onopen = () => {
      if (this.session.token || this.url !== leagueUrl()) return flush();
      ws.send(JSON.stringify({ t: 'identify' }));
      // Older room servers still support unranked invite play.
      window.setTimeout(flush, 3000);
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try { m = JSON.parse(e.data as string); } catch { return; }
      if (m.t === 'challenge' && this.url === leagueUrl() && !this.ready) {
        try { ws.send(JSON.stringify(proof(m.nonce))); } catch { /* unranked */ }
        flush();
        return;
      }
      if (m.t === 'lobby' || m.t === 'err') { this.joining = undefined; this.retries = 0; }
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
    if (m.t === 'create' || m.t === 'join' || m.t === 'queue') {
      this.joining = m;
      if (!this.ready) return;
    }
    if (this.ready && this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else if (m.t !== 'in' && m.t !== 'ping') this.queue.push(m);
  }

  close(): void {
    this.closed = true;
    this.joining = undefined;
    this.ws?.close();
  }
}

/** Invite link for a lobby code: this page with ?lobby=CODE (other params, e.g. ?mp=, are kept). */
export function inviteLink(code: string): string {
  const u = new URL(location.href);
  u.searchParams.set('lobby', code);
  u.searchParams.delete('pvp'); // test-only switches of the host page
  u.searchParams.delete('autoplay');
  u.searchParams.delete('lat');
  u.searchParams.delete('fail');
  u.searchParams.delete('invite');
  u.hash = '';
  return u.toString();
}
