// Headless test: a full seeded bot-vs-bot 6-round match plays to settlement, the settlement equals an independent
// recomputation from the kill log, and the same seed gives the same result twice.
// Run: npx tsx scripts/match-test.ts   (or: npm run test:match)
import { FACT_BIT, CARD_BY_ID, SCORING, type FactId } from '../src/sim/carddata';
import { DT } from '../src/sim/constants';
import { makeBattleWorld, playBattle } from '../src/sim/fight-runner';
import { LocalLedger } from '../src/sim/local-ledger';
import type { FightHint, Seat, SecretLedger } from '../src/sim/ledger';
import { Match, ROUNDS, SCHEDULE } from '../src/sim/match';
import { ROUNDS_MAPS } from '../src/sim/maps-rounds';
import { dealPools } from '../src/sim/pools';
import { buildStats } from '../src/sim/upgrades';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  ' + info : ''}`);
  if (!ok) failed++;
}
void DT;

/** Wraps a ledger and counts the owner-only reads, to prove what the match layer touches. */
class SpyLedger implements SecretLedger {
  readonly snapshots = new Map<number, ReturnType<LocalLedger['peekAllForTests']>>();
  secretReads = 0;
  hintReads = 0;
  constructor(readonly inner: LocalLedger) {}
  deal: SecretLedger['deal'] = (p) => this.inner.deal(p);
  lock: SecretLedger['lock'] = (s, k, n) => this.inner.lock(s, k, n);
  lockBot: SecretLedger['lockBot'] = (s, k) => this.inner.lockBot(s, k);
  resolve: SecretLedger['resolve'] = (k, r) => this.inner.resolve(k, r);
  secretsOf: SecretLedger['secretsOf'] = (s) => { this.secretReads++; return this.inner.secretsOf(s); };
  reportFight: SecretLedger['reportFight'] = (r, x) => { this.snapshots.set(r, this.inner.peekAllForTests()); return this.inner.reportFight(r, x); };
  hintsOf: SecretLedger['hintsOf'] = (s, r) => { this.hintReads++; return this.inner.hintsOf(s, r); };
  settle: SecretLedger['settle'] = (i) => this.inner.settle(i);
}

/** Plays a whole bot-vs-bot match through the Match API. */
async function playMatch(seed: number, view: Seat[] = []): Promise<{ m: Match; ledger: SpyLedger; local: LocalLedger }> {
  const local = new LocalLedger(seed * 7919 + 3);
  const ledger = new SpyLedger(local);
  const m = await Match.create({ seed, ledger, bots: [true, true], viewSeats: view });
  let battle = 0;
  while (m.phase !== 'settle') {
    while (m.phase === 'draft') await m.draft();
    const map = ROUNDS_MAPS[(seed + battle) % ROUNDS_MAPS.length].map;
    const stats = [m.statsOf(0), m.statsOf(1)] as const;
    const n = m.nextBattleNumber;
    const w = makeBattleWorld(map, [...stats], seed * 100 + battle, n);
    if (n !== battle + 1 || (w.players[0].x < w.players[1].x) !== (n % 2 === 1)) throw new Error(`bad spawn alternation on round ${m.round}, battle ${n}`);
    const res = playBattle(map, [...stats], seed * 100 + battle, undefined, n);
    battle++;
    await m.recordBattle(res);
  }
  await m.settle();
  return { m, ledger, local };
}

/**
 * Independent recomputation: reads only the public kill log, the public round results and the dealt cards, and scores
 * card by card with its own loops and constants taken straight from the JSON scoring block.
 */
function recompute(m: Match, snapshots: SpyLedger['snapshots'], cards: Record<Seat, { vulnerability?: string; mission?: string; intrigue?: string }>, jackpot: [boolean, boolean]): { total: [number, number]; winner: Seat } {
  const bitOf = (f: FactId) => 1 << FACT_BIT[f];
  const matches = (id: string | undefined, mask: number): boolean => !!id && (CARD_BY_ID[id].pattern?.anyOf ?? []).some((f) => (mask & bitOf(f)) !== 0);
  const hitsOn = [0, 0];
  const mKills = [0, 0];
  const lastRoundMissions = [0, 0];
  let last: Seat | undefined;
  for (const { round, record } of m.killLog) {
    if (record.selfOut) continue;
    const { killer, victim, mask } = record;
    if (matches(snapshots.get(round)![victim].vulnerability, mask)) hitsOn[victim]++;
    if (round >= 2 && matches(snapshots.get(round)![killer].mission, mask)) {
      mKills[killer]++;
      if (round === 6) lastRoundMissions[killer]++;
    }
    last = killer;
  }
  const total: [number, number] = [0, 0];
  for (const p of [0, 1] as Seat[]) {
    const q = (1 - p) as Seat;
    let t = SCORING.roundWin * m.wins[p];
    // Vulnerability line (kills p landed on q's card), with q's Insurance and p's Bounty.
    let hits = hitsOn[q];
    if (cards[q].intrigue === 'int_insurance' && hits > 0) hits -= 1;
    t += hits * (SCORING.vulnHit + (cards[p].intrigue === 'int_bounty' ? SCORING.bountyBonus : 0));
    // Mission line.
    const cap = cards[q].intrigue === 'int_sabotage' ? SCORING.missionCapSabotaged : SCORING.missionCap;
    let mis = Math.min(mKills[p], cap) * SCORING.missionKill;
    if (cards[p].intrigue === 'int_all_in' && lastRoundMissions[p]) mis *= 2;
    t += mis;
    // Intrigue bonuses.
    const mine = cards[p].intrigue;
    if (mine === 'int_comeback' && m.wins[p] < m.wins[q]) t += SCORING.comeback;
    if (mine === 'int_final_blow' && last === p) t += SCORING.finalBlow;
    if (mine === 'int_clean_sheet' && hitsOn[p] <= 1) t += SCORING.cleanSheet;
    if (mine === 'int_jackpot' && jackpot[p]) t += SCORING.jackpot;
    if (cards[q].intrigue === 'int_all_in' && lastRoundMissions[q] === 0) t += SCORING.allInFail;
    total[p] = t;
  }
  let winner: Seat;
  if (total[0] !== total[1]) winner = total[0] > total[1] ? 0 : 1;
  else if (m.wins[0] !== m.wins[1]) winner = m.wins[0] > m.wins[1] ? 0 : 1;
  else winner = m.roundWinners[ROUNDS - 1];
  return { total, winner };
}

const SEEDS = [11, 12, 13, 14];
const sig = (m: Match): string => JSON.stringify({ ev: m.events, kills: m.killLog, wins: m.wins, out: m.outcome, up: m.upgrades, cu: m.curse });

(async () => {
  // ---- schedule and pools --------------------------------------------------------------------------------
  check('schedule: private plan through round 3, then power, curse and power', SCHEDULE.join(',') === 'vulnerability,mission,vulnerability,upgrade,curse,upgrade', SCHEDULE.join(','));
  {
    const p = dealPools(5);
    const same = JSON.stringify(dealPools(5)) === JSON.stringify(p);
    const up = p.upgrade.flat();
    check('pools: from the seed, repeatable, sizes 3/4+4/4+4/3/4, 8 distinct Upgrades', same && p.vulnerability.length === 3 && new Set([...p.vulnerability, ...p.vulnerability2]).size === 6 && p.mission.shown.length === 4 && p.mission2.length === 4
      && new Set([...p.mission.shown, ...p.mission2]).size === 8 && up.length === 8 && new Set(up).size === 8 && p.curse.length === 3 && p.intrigue.length === 4 && new Set(p.intrigue).size === 4);
    check('pools: another seed deals another pool', JSON.stringify(dealPools(6)) !== JSON.stringify(p));
  }

  // ---- full matches -------------------------------------------------------------------------------------
  const results: Awaited<ReturnType<typeof playMatch>>[] = [];
  for (const seed of SEEDS) results.push(await playMatch(seed));
  for (let i = 0; i < SEEDS.length; i++) {
    const { m, ledger, local } = results[i];
    const seed = SEEDS[i];
    const cats = m.events.filter((e) => e.t === 'draft').map((e) => (e as { category: string }).category);
    check(`seed ${seed}: runs to settlement over ${ROUNDS} rounds in schedule order`, m.phase === 'done' && m.roundWinners.length === ROUNDS && cats.join() === 'vulnerability,mission,vulnerability,vulnerability,upgrade,mission,curse,intrigue,upgrade' && m.outcome !== null,
      `rounds ${m.wins[0]}-${m.wins[1]}, kills ${m.killLog.length}, winner seat ${m.outcome?.winner}`);
    const per = new Map<number, number>();
    for (const k of m.killLog) per.set(k.round, (per.get(k.round) ?? 0) + 1);
    check(`seed ${seed}: at most 4 kill records per round`, [...per.values()].every((n) => n <= 4), [...per.values()].join(','));
    const cards = local.peekAllForTests();
    const re = recompute(m, ledger.snapshots, cards, cards.jackpot);
    check(`seed ${seed}: settlement equals the independent recomputation`, re.winner === m.outcome!.winner && re.total[0] === m.outcome!.debug!.total[0] && re.total[1] === m.outcome!.debug!.total[1],
      `ledger ${m.outcome!.debug!.total} recompute ${re.total}`);
    check(`seed ${seed}: bot vs bot never reads a secret or a hint (the match layer stays blind)`, ledger.secretReads === 0 && ledger.hintReads === 0 && !m.events.some((e) => e.t === 'hint'));
    const held = [cards[0], cards[1]];
    check(`seed ${seed}: every seat keeps all three private effects`, held.every(h => !!h.vulnerability && !!h.mission && !!h.intrigue));
    check(`seed ${seed}: each seat plays with exactly its public Upgrades and Curse`, m.curse[0] !== null && m.curse[1] !== null
      && ([0, 1] as Seat[]).every((x) => JSON.stringify(m.statsOf(x)) === JSON.stringify(buildStats([...m.upgrades[x], m.curse[x]!])))
      && JSON.stringify(m.statsOf(0)) !== JSON.stringify(buildStats([])));
  }
  check('both players always keep both upgrades', results.every(r => r.m.upgrades.every(u => u.length === 2)));
  check('the four seeds give different matches', new Set(results.map((r) => sig(r.m))).size === SEEDS.length);

  // ---- determinism --------------------------------------------------------------------------------------
  {
    const again = await playMatch(SEEDS[0]);
    check('same seed twice: identical events, kill log, Stats and outcome', sig(again.m) === sig(results[0].m));
  }

  // ---- viewed seat: hints ------------------------------------------------------------------------------
  {
    const { m, ledger, local } = await playMatch(21, [0]);
    const hints = m.events.filter((e) => e.t === 'hint') as Extract<typeof m.events[number], { t: 'hint' }>[];
    const cards = local.peekAllForTests();
    const bit = (f: FactId) => 1 << FACT_BIT[f];
    const hit = (id: string | undefined, mask: number) => !!id && (CARD_BY_ID[id].pattern?.anyOf ?? []).some((f) => (mask & bit(f)) !== 0);
    let ok = hints.length === m.killLog.filter(({ record }) => !record.selfOut).length && hints.every((h) => h.seat === 0) && ledger.hintReads === ROUNDS;
    let bad = '';
    const idxByRound = new Map<number, number>();
    for (const h of hints) {
      const cards = ledger.snapshots.get(h.round)!;
      const rec = m.killLog.filter((k) => k.round === h.round)[h.hint.kill].record;
      const { killer, mask } = rec;
      if (rec.selfOut) ok = false;
      idxByRound.set(h.round, (idxByRound.get(h.round) ?? 0) + 1);
      const want = (h.hint.role === 'killer') === (killer === 0);
      const f: FightHint = h.hint;
      const vulnOk = f.role === 'killer' ? f.vulnHit === hit(cards[1].vulnerability, mask) : f.vulnWasHit === hit(cards[0].vulnerability, mask);
      const misOk = f.role !== 'killer' || f.missionPlus === (h.round >= 2 && hit(cards[0].mission, mask));
      if (!want || !vulnOk || !misOk) { ok = false; bad = `round ${h.round} kill ${h.hint.kill}`; }
    }
    check('hints: seat 0 gets one per credited kill (killer: ●/○ and Mission +1, victim: "was hit"), all consistent with the kill masks', ok, bad || `${hints.length} hints`);
    const mine = await m.mySecrets(0);
    let threw = false;
    try { await m.mySecrets(1); } catch { threw = true; }
    check('privacy: mySecrets works for the viewed seat and throws for the opponent', !!mine.vulnerability && threw);
  }

  // Both views must agree if both battles end in simultaneous points. The room supplies
  // the same record order to both browsers, even though their local seat numbers differ.
  for (const first of [0, 1] as const) {
    const m = await Match.create({ seed: 31, ledger: new LocalLedger(5), bots: [false, false] });
    await m.draft([0, 1]);
    const other = first === 0 ? 1 : 0;
    for (const tick of [1, 2]) {
      await m.recordBattle({
        points: [1, 1],
        records: [
          { tick, killer: first, victim: other, selfOut: true, mask: 0, cause: 'world' },
          { tick, killer: other, victim: first, selfOut: true, mask: 0, cause: 'world' },
        ],
      });
    }
    check(`double KO on both battles: first recorded point belongs to seat ${first}`, m.roundWinners[0] === first);
  }

  // ---- draft rules --------------------------------------------------------------------------------------
  {
    const local = new LocalLedger(5);
    const m = await Match.create({ seed: 31, ledger: local, bots: [false, false], viewSeats: [0, 1] });
    await m.draft([0, 1]); // Vulnerability: direct choices
    const s = [await m.mySecrets(0), await m.mySecrets(1)];
    const shownIds = m.events.find((e) => e.t === 'draft')!.t === 'draft' ? (m.events[0] as { shown: string[] }).shown : [];
    check('Vulnerability: each seat gets its selected card',
      shownIds.length === 3 && s[0].vulnerability === shownIds[0] && s[1].vulnerability === shownIds[1] && shownIds.includes(s[0].vulnerability!) && shownIds.includes(s[1].vulnerability!));
    // Fight round 1 quickly: seat 0 wins two battles with no records.
    await m.recordBattle({ records: [], points: [1, 0] });
    check('round ends at 2 battle points', (await m.recordBattle({ records: [], points: [1, 0] })) === 0 && m.round === 2 && m.wins[0] === 1);
    const goal = m.shown()[1];
    await m.draft([1, 1]);
    check('Mission: both seats keep the same choice', (await m.mySecrets(0)).mission === goal && (await m.mySecrets(1)).mission === goal);
    await m.recordBattle({ records: [], points: [0, 1] });
    await m.recordBattle({ records: [], points: [0, 1] });
    await m.draft([2, 2]); // Keep weakness II private until its lock opens.
    check('No powers through round three', m.upgrades.every(u => !u.length));
    await m.recordBattle({ records: [], points: [1, 0] });
    await m.recordBattle({ records: [], points: [1, 1] }); // double kill target: first scorer takes the round
    check('double battle point on both seats: the first scorer of the round wins it', m.roundWinners[2] === 0 && m.round === 4);
    await m.draft([0, 0]);
    const power = m.shown()[2];
    await m.draft([2,2]);
    check('Upgrade: both seats keep the same choice',m.upgrades.every(u=>u[0]===power));
    for (let i=0;i<2;i++) await m.recordBattle({records:[],points:[1,0]});
    await m.draft([0,1]); // Mission II
    const debuffs = m.shown();
    await m.draft([0, 1]);
    check('Debuff targets the opponent, not the picker', m.curse[0] === debuffs[1] && m.curse[1] === debuffs[0] && JSON.stringify(m.statsOf(0)) === JSON.stringify(buildStats([power, debuffs[1]])));
    await m.recordBattle({ records: [], points: [0, 1] });
    await m.recordBattle({ records: [], points: [0, 1] });
    await m.draft([0, 1]); // Intrigue
    await m.draft([0, 1]); // Upgrade II
    check('Upgrade: different picks give each seat its card', m.upgrades[0].length === 2 && m.upgrades[1].length === 2 && m.upgrades[0][1] !== m.upgrades[1][1]);
    const s6 = [await m.mySecrets(0), await m.mySecrets(1)];
    check('Intrigue: different picks give each seat its card', !!s6[0].intrigue && !!s6[1].intrigue && s6[0].intrigue !== s6[1].intrigue);
    await m.recordBattle({ records: [], points: [1, 0] });
    await m.recordBattle({ records: [], points: [1, 0] });
    const out = await m.settle();
    check('settlement with no kills: 4 points per round win decides, 4-2 for seat 0', m.wins[0] === 4 && m.wins[1] === 2 && out.winner === 0 && out.debug!.total[0] === 16 + out.debug!.bonus[0] && out.debug!.hitsOn[0] === 0);
    let again = false;
    try { await m.settle(); } catch { again = true; }
    check('settling twice is refused', again);
  }

  // ---- settlement lines, one assertion per Intrigue ------------------------------------------------------
  // Constructed ledgers: both seats hold chosen cards and a chosen kill log; the expected totals are written by hand.
  {
    const fx = (id: FactId) => 1 << FACT_BIT[id];
    const pack = (killer: Seat, mask: number) => (mask & 0x3ff) | (killer << 15);
    // Seat 0 holds Clipped Wings (dies in the air) and Skeet (kills a flying foe); seat 1 holds Glass Jaw (dies close) and Brawler.
    const setup = async (intrigue: [string | null, string | null], wins: [number, number], records: number[][]): Promise<{ w: Seat; t: [number, number] }> => {
      const l = new LocalLedger(3);
      const pools = dealPools(1);
      await l.deal(pools);
      const peek = l as unknown as { held: Record<Seat, { vulnerability?: string; mission?: string; intrigue?: string }>; jackpot: [boolean, boolean] };
      peek.held[0] = { vulnerability: 'vul_clipped_wings', mission: 'mis_skeet', intrigue: intrigue[0] ?? undefined };
      peek.held[1] = { vulnerability: 'vul_glass_jaw', mission: 'mis_brawler', intrigue: intrigue[1] ?? undefined };
      peek.jackpot = [true, false];
      records.forEach((r, i) => void l.reportFight(i + 2, r));
      const o = await l.settle({ wins, lastRoundWinner: 0 });
      return { w: o.winner, t: o.debug!.total };
    };
    // Kill list: seat 0 kills seat 1 in the air (Skeet +1 mission, no Glass Jaw hit); seat 1 kills seat 0 up close on the ground
    // (Glass Jaw is seat 1's card, so no hit on it either); seat 0 kills seat 1 up close (hit on Glass Jaw, no Skeet).
    const recs = [[pack(0, fx('VICTIM_AIR')), pack(1, fx('CLOSE'))], [pack(0, fx('CLOSE'))]];
    // hitsOn[1] = 1 (kill 3 matches Glass Jaw: CLOSE), hitsOn[0] = 0 (kill 2: seat 0 died CLOSE, not in the air), missionKills[0] = 1 (Skeet),
    // missionKills[1] = 1 (Brawler: CLOSE on kill 2 AND kill 3 is seat 0's kill, so only kill 2) -> 1.
    const base = await setup([null, null], [3, 3], recs);
    check('settlement base: 3-3 rounds, seat 0 = 12 + 2 (Vulnerability hit) + 2 (Skeet) = 16, seat 1 = 12 + 0 + 2 (Brawler) = 14', base.t[0] === 16 && base.t[1] === 14 && base.w === 0, `${base.t}`);
    const T = async (a: string | null, b: string | null, wins: [number, number] = [3, 3]) => setup([a, b], wins, recs);
    let r = await T('int_comeback', null, [2, 4]);
    check('int_comeback: +4 when behind in round wins', r.t[0] === 8 + 4 + 2 + 2 && r.t[1] === 16 + 2 + 0 - 0 + 0 + 0 - 0, `${r.t}`);
    r = await T('int_comeback', null, [3, 3]);
    check('int_comeback: nothing when level', r.t[0] === 16);
    r = await T('int_insurance', null);
    check('int_insurance: the first hit on your Vulnerability pays nothing (seat 1 hit once)', (await T(null, 'int_insurance')).t[0] === 14 && r.t[0] === 16 && r.t[1] === 14);
    r = await T('int_all_in', null);
    check('int_all_in: earlier Mission kill does not double, foe gets +2', r.t[0] === 16 && r.t[1] === 16);
    r = await setup(['int_all_in', null], [3, 3], [...recs, [], [], [pack(0, fx('VICTIM_AIR'))]]);
    check('int_all_in: round six Mission kill doubles both Mission kills', r.t[0] === 22 && r.t[1] === 14);
    r = await T('int_sabotage', null);
    check('int_sabotage: the foe Mission pays for one kill at most (1 kill: no change here)', r.t[1] === 14);
    r = await T('int_final_blow', null);
    check('int_final_blow: +3 for the last kill of the match (seat 0 killed last)', r.t[0] === 19 && (await T(null, 'int_final_blow')).t[1] === 14);
    for (const tail of [[0], [0, 0xc000]]) {
      const final = await setup(['int_final_blow', null], [3, 3], [[], [], [], [], tail]);
      check(`Final Blow: zero-fact credited kill pays +3${tail.length > 1 ? ' even before a self-out' : ''}`, final.t[0] === 15 && final.t[1] === 12);
    }
    r = await T('int_bounty', null);
    check('int_bounty: +1 per Vulnerability hit (1 hit: 2 -> 3)', r.t[0] === 17);
    r = await T(null, 'int_clean_sheet');
    check('int_clean_sheet: +5 at zero or one hits, nothing at two', r.t[1] === 19 && (await T('int_clean_sheet', null)).t[0] === 21 && (await setup([null, 'int_clean_sheet'], [3, 3], [...recs, [pack(0, fx('CLOSE'))]])).t[1] === 14);
    r = await T('int_jackpot', 'int_jackpot');
    check('int_jackpot: adds four or zero from the setup coin', r.t[0] === 20 && r.t[1] === 14);
  }

  console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`);
  process.exit(failed === 0 ? 0 : 1);
})();
