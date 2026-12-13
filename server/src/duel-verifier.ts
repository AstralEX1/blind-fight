// Optional ranking gate for a server-configured D5 deployment. Only public match facts cross this boundary.
import { keccak_256 } from '@noble/hashes/sha3.js';

export interface DuelEvidence {
  id: string;
  players: [string, string];
  seed: number;
  reports: Array<{ round: number; winner: 0 | 1; killsHash: string }>;
  fromBlock: number;
}
export interface DuelVerifier {
  checkpoint(): Promise<number>;
  /** 0/1 = winning seat, null = confirmed draw, undefined = pending. Inconsistent evidence rejects. */
  verify(ev: DuelEvidence): Promise<0 | 1 | null | undefined>;
}

const SEPOLIA = 11155111;
const MAX_BLOCKS = 900;
const DRAFTS = [1, 2, 4, 5, 6].reduce((flags, round) => flags | (1 << round), 0);
const ZERO = '0x' + '0'.repeat(64);
const hash = (signature: string) => '0x' + Buffer.from(keccak_256(new TextEncoder().encode(signature))).toString('hex');
const version = hash('RULESET_VERSION()').slice(0, 10);
const match = hash('getMatch(uint256)').slice(0, 10);
const created = hash('MatchCreated(uint256,uint8,address,address)');
const joined = hash('MatchJoined(uint256,address)');
const published = hash('PublicDealsPublished(uint256,uint32)');
const reported = hash('ReportAccepted(uint256,uint8,uint8,bytes32)');
const settled = hash('MatchSettled(uint256,uint8,address)');
const quantity = (n: number) => '0x' + n.toString(16);
const word = (n: number | bigint | string) => '0x' + BigInt(n).toString(16).padStart(64, '0');
const data = (...words: string[]) => '0x' + words.map(w => w.slice(2)).join('');

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid D5 duel evidence');
}
function object(v: unknown): asserts v is Record<string, unknown> {
  check(v !== null && typeof v === 'object' && !Array.isArray(v));
}
function number(q: unknown): number {
  check(typeof q === 'string' && /^0x(0|[1-9a-fA-F][0-9a-fA-F]{0,13})$/.test(q) && Number.isSafeInteger(Number(q)));
  return Number(q);
}
function bytes(x: unknown, size: number): string {
  check(typeof x === 'string' && x.length === 2 + 2 * size && /^0x[0-9a-fA-F]*$/.test(x));
  return x.toLowerCase();
}
function address(x: unknown): string {
  const a = bytes(x, 20);
  check(BigInt(a) !== 0n);
  return a;
}

// Make an immutable-by-construction snapshot before the first RPC, including every report word.
function expected(ev: DuelEvidence) {
  check(ev && typeof ev.id === 'string' && /^[1-9]\d{0,77}$/.test(ev.id) && BigInt(ev.id) < 1n << 256n);
  check(Number.isSafeInteger(ev.fromBlock) && ev.fromBlock > 0);
  check(Number.isInteger(ev.seed) && ev.seed >= 0 && ev.seed <= 0xffffffff);
  check(Array.isArray(ev.players) && ev.players.length === 2);
  const a = word(address(ev.players[0])), b = word(address(ev.players[1]));
  check(a !== b && Array.isArray(ev.reports) && ev.reports.length === 6);
  const reports = Array.from(ev.reports, (r, i) => {
    check(r && r.round === i + 1 && (r.winner === 0 || r.winner === 1));
    return data(word(i + 1), word(r.winner), bytes(r.killsHash, 32));
  });
  const winsB = ev.reports.filter(r => r.winner === 1).length;
  return { id: word(ev.id), a, b, seed: word(ev.seed), reports, winsB, last: ev.reports[5].winner, from: ev.fromBlock };
}
type Expected = ReturnType<typeof expected>;

// Exact D5 MatchView layout, checked against the shipped ABI in tests. No handle decryption.
function result(raw: unknown, ev: Expected): 0 | 1 | null | undefined {
  const encoded = bytes(raw, 20 * 32);
  const slot = (n: number) => '0x' + encoded.slice(2 + 64 * n, 66 + 64 * n);
  const mode = Number(slot(0)), phase = Number(slot(1));
  if (!mode && !phase) {
    check(/^0x0+$/.test(encoded));
    return undefined;
  }
  check(mode === 2 && phase >= 1 && phase <= 4 && slot(2) === ev.a && slot(3) === ev.b);
  check(Number(slot(4)) <= 6 && (slot(10) === ZERO || (slot(10) === word(1) && slot(11) === ev.seed)));
  if (phase !== 4) return undefined;
  check(slot(4) === word(6) && slot(5) === word(DRAFTS));
  check(slot(6) === word(6 - ev.winsB) && slot(7) === word(ev.winsB) && Number(slot(8)) <= 2);
  check(slot(9) === word(ev.last) && slot(10) === word(1) && slot(12) === word(1));
  check(Number(slot(13)) <= 1 && BigInt(slot(15)) < 1n << 64n);
  const outcome = Number(slot(14));
  check(outcome === 0 || outcome === 1 || outcome === 2);
  return outcome === 0 ? null : outcome === 1 ? 0 : 1;
}

type Method = 'eth_chainId' | 'eth_blockNumber' | 'eth_call' | 'eth_getLogs' | 'eth_getBlockByNumber' | 'eth_getTransactionReceipt';
type Read = (method: Method, params?: unknown[]) => Promise<unknown>;
class Unavailable extends Error {}

// One cancellation budget per operation. Never forward an RPC error, URL or response body to callers.
function reader(rpc: string): Read {
  const signal = AbortSignal.timeout(12_000);
  let seq = 0;
  return async (method, params = []) => {
    const id = ++seq;
    try {
      const res = await fetch(rpc, {
        method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error', signal,
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      });
      if (!res.ok) throw new Error();
      const reply: unknown = await res.json();
      object(reply);
      check(reply.jsonrpc === '2.0' && reply.id === id && 'result' in reply && !('error' in reply));
      return reply.result;
    } catch { throw new Unavailable('D5 read unavailable'); }
  };
}

async function height(read: Read, game: string, confirmations: 1 | 2): Promise<number> {
  const [chain, latest] = await Promise.all([read('eth_chainId'), read('eth_blockNumber')]);
  check(number(chain) === SEPOLIA);
  // Inclusion counts as the first confirmation. All subsequent reads use this exact upper bound.
  const block = number(latest) - confirmations + 1;
  check(block > 0);
  const v = await read('eth_call', [{ to: game, data: version }, quantity(block)]);
  check(bytes(v, 32) === word(5));
  return block;
}

function event(raw: unknown, game: string, id: string, first: number, last: number) {
  object(raw);
  if (raw.removed === true) throw new Unavailable();
  check(raw.removed === false && address(raw.address) === game && Array.isArray(raw.topics));
  check(raw.topics.length >= 2 && raw.topics.length <= 4 && bytes(raw.topics[1], 32) === id);
  const block = number(raw.blockNumber), index = number(raw.logIndex), txIndex = number(raw.transactionIndex);
  const blockHash = bytes(raw.blockHash, 32), tx = bytes(raw.transactionHash, 32);
  check(block >= first && block <= last && blockHash !== ZERO && tx !== ZERO);
  const [kind, , ...indexed] = raw.topics.map(t => bytes(t, 32));
  return { kind, indexed, payload: raw.data, block, index, blockHash, tx, txIndex };
}
type Event = ReturnType<typeof event>;

async function history(read: Read, game: string, ev: Expected, end: number, winner: 0 | 1 | null) {
  const events: Event[] = [];
  // Bound both the history and each filtered query for providers with 10-block log limits.
  for (let start = ev.from + 1; start <= end; start += 10) {
    const last = Math.min(start + 9, end);
    const rows = await read('eth_getLogs', [{
      address: game, topics: [[created, joined, published, reported, settled], ev.id],
      fromBlock: quantity(start), toBlock: quantity(last),
    }]);
    check(Array.isArray(rows) && rows.length + events.length <= 10);
    for (const r of rows) events.push(event(r, game, ev.id, start, last));
  }
  // getMatch may become visible before the provider has indexed every event.
  if (events.length < 10) throw new Unavailable();
  events.sort((a, b) => a.block - b.block || a.index - b.index);
  for (let i = 1; i < events.length; i++) {
    const a = events[i - 1], b = events[i];
    if (a.block === b.block) check(a.blockHash === b.blockHash && a.index < b.index && a.txIndex <= b.txIndex);
  }
  const exact = (e: Event, kind: string, indexed: string[], payload: string) => {
    check(e.kind === kind && e.indexed.length === indexed.length && e.indexed.every((t, i) => t === indexed[i]));
    check(bytes(e.payload, (payload.length - 2) / 2) === payload);
  };
  exact(events[0], created, [ev.a, ev.b], word(2));
  exact(events[1], joined, [ev.b], '0x');
  // Publication is independent of fighting. It can land even after report six.
  let deals = 0, report = 0;
  for (const e of events.slice(2, -1)) {
    if (e.kind === published) { check(++deals === 1); exact(e, published, [], ev.seed); }
    else { check(report < 6); exact(e, reported, [], ev.reports[report++]); }
  }
  check(deals === 1 && report === 6);
  const final = events[9];
  const payload = winner === null ? data(ZERO, ZERO) : data(word(1 + winner), winner === 0 ? ev.a : ev.b);
  exact(final, settled, [], payload);
  const receipt = await read('eth_getTransactionReceipt', [final.tx]);
  if (receipt === null) throw new Unavailable();
  object(receipt);
  check(number(receipt.status) === 1 && bytes(receipt.transactionHash, 32) === final.tx && Array.isArray(receipt.logs));
  if (bytes(receipt.blockHash, 32) !== final.blockHash) throw new Unavailable();
  check(number(receipt.blockNumber) === final.block && number(receipt.transactionIndex) === final.txIndex);
  const matching = receipt.logs.filter(l => l && number(l.logIndex) === final.index);
  check(matching.length === 1);
  const confirmed = event(matching[0], game, ev.id, final.block, final.block);
  check(confirmed.tx === final.tx && confirmed.txIndex === final.txIndex && confirmed.blockHash === final.blockHash);
  exact(confirmed, settled, [], payload);
  return events;
}

// Check the canonical block for each distinct log height. A reorg defers credit until a fresh read.
async function canonical(read: Read, events: Event[]) {
  const load = (height: number) => read('eth_getBlockByNumber', [quantity(height), false]);
  const heights = [...new Set(events.map(e => e.block))];
  const verifyBlock = async (height: number) => {
    const block = await load(height);
    if (block === null) throw new Unavailable();
    object(block);
    check(number(block.number) === height && Array.isArray(block.transactions));
    for (const e of events) if (e.block === height) {
      if (bytes(block.hash, 32) !== e.blockHash) throw new Unavailable();
      check(bytes(block.transactions[e.txIndex], 32) === e.tx);
    }
  };
  // Share block lookups across logs and bound the burst against a metered provider.
  for (let i = 0; i < heights.length; i += 3) await Promise.all(heights.slice(i, i + 3).map(verifyBlock));
  const final = events[events.length - 1];
  const next = await load(final.block + 1);
  if (next === null) throw new Unavailable();
  object(next);
  check(number(next.number) === final.block + 1 && bytes(next.hash, 32) !== ZERO);
  if (bytes(next.parentHash, 32) !== final.blockHash) throw new Unavailable();
}

export function duelVerifier(rpc: string, game: string): DuelVerifier {
  const target = address(game);
  check(typeof rpc === 'string' && /^https?:\/\//.test(rpc) && URL.canParse(rpc));
  return {
    checkpoint: () => height(reader(rpc), target, 1),
    async verify(evidence) {
      const ev = expected(evidence);
      const read = reader(rpc);
      try {
        const end = await height(read, target, 2);
        if (end <= ev.from) return undefined;
        check(end - ev.from <= MAX_BLOCKS);
        const state = await read('eth_call', [{ to: target, data: match + ev.id.slice(2) }, quantity(end)]);
        const winner = result(state, ev);
        if (winner === undefined) return undefined;
        await canonical(read, await history(read, target, ev, end, winner));
        return winner;
      } catch (error) {
        if (error instanceof Unavailable) return undefined;
        throw error;
      }
    },
  };
}
