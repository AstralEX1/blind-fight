// Exercise the public room/league boundary with synthetic players and a controllable UTC clock.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { RULES, type LeagueAction } from '../../game/src/league/types';
import { League, LeagueError, type Verdict } from '../src/league';

const december = Date.UTC(2026, 11, 31, 23, 59, 59, 999);
const january = december + 1;
const day = 86_400_000;
const legacy = { legacyRanking: true }; // S6: these tests pin the retired monthly Cup ladder
const settled: Verdict = { winner: 0, reason: 'settled', rounds: 6 };

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'blind-fight-league-'));
  const file = join(dir, 'test.sqlite');
  let now = december;
  let league = new League(file, () => now, undefined, legacy);
  t.after(() => { league.close(); rmSync(dir, { recursive: true, force: true }); });
  let next = 0;
  return {
    get db() { return league; },
    at(ms: number) { now = ms; },
    reopen() { league.close(); league = new League(file, () => now, undefined, legacy); },
    upgradeLegacy() {
      league.close();
      // Simulate a pre-profile database, keeping all original results, activity and season data intact.
      const legacy = new DatabaseSync(file);
      legacy.exec('DROP TABLE fighter_careers; DROP TABLE clan_contributions;');
      legacy.close();
      league = new League(file, () => now, undefined, { legacyRanking: true });
    },
    fighter: (viewer: number, fighterId: number) => league.request(viewer, { op: 'view', fighterId }).fighter!,
    player(name?: string) {
      const id = league.identify('test-player-' + ++next);
      if (name) league.request(id, { op: 'rename', name });
      return id;
    },
    board: (id: number, search?: string) => league.request(id, { op: 'view', search }),
    create: (id: number, name: string) => league.request(id, { op: 'create', name }).me.clanId!,
    join: (id: number, clanId: number) => league.request(id, { op: 'join', clanId }),
    leave: (id: number) => league.request(id, { op: 'leave' }),
    play: (a: number | null, b: number | null, verdict = settled) => league.finish(league.start([a, b]), verdict),
  };
}

test('names, search, roster, capacity and retirement of an empty clan', t => {
  const s = setup(t);
  const a = s.player('  Ｓun   龙  '), b = s.player('Moon'), c = s.player('Orbit');
  assert.equal(s.board(a).me.name, 'Sun 龙');
  assert.deepEqual(s.board(b, ' SUN ').players.map(p => p.id), [a]);
  assert.equal(s.board(a, '%').players.length, 0);
  for (const name of ['   ', 'Ab', '.Bad', '01234567890123456', 'Sun\nMoon', '<b>']) {
    for (const op of ['rename', 'create'] as const)
      assert.throws(() => s.db.request(b, { op, name }), LeagueError);
  }
  assert.throws(() => s.db.request(b, { op: 'rename', name: 'sun 龙' }), /taken/);
  assert.equal(s.board(b).me.name, 'Moon');
  assert.throws(() => s.db.request(b, { op: 'equip', enabled: true }), /top 10/);
  assert.throws(() => s.db.request(b, { op: 'grant' } as unknown as LeagueAction), /Unknown/);
  assert.throws(() => s.db.profile(999), LeagueError);
  assert.throws(() => s.leave(a), LeagueError);
  assert.throws(() => s.join(a, NaN), LeagueError);
  const clan = s.create(a, 'Звёзды');
  assert.throws(() => s.create(b, 'ЗВЁЗДЫ'), /exists/);
  assert.throws(() => s.create(a, 'Other'), /Leave/);
  assert.throws(() => s.join(a, clan), /Leave/);
  assert.equal(s.board(b, 'ЗВЁЗ').clans[0].id, clan);
  assert.deepEqual(s.join(b, clan).detail?.members.map(p => p.id), [a, b]);
  assert.equal(s.db.request(c, { op: 'view', clanId: clan }).detail?.clan.count, 2);
  assert.equal(s.leave(a).detail, null);
  assert.equal(s.board(b).detail?.clan.count, 1);
  assert.equal(s.leave(b).clans.length, 0);
  assert.throws(() => s.join(c, clan), /no longer active/);
  const replacement = s.create(c, 'Звёзды');
  assert.notEqual(replacement, clan);
  for (let i = 1; i < RULES.seats; i++) s.join(s.player(), replacement);
  assert.throws(() => s.join(a, replacement), /full/);
  assert.equal(s.board(c).detail?.members.length, 30);
  assert.equal(s.board(a).me.clanId, null);
});

test('only eligible room results count, once per fixture across restarts and seat swaps', t => {
  const s = setup(t);
  const a = s.player('Aster'), b = s.player('Birch');
  for (const [first, second] of [[null, null], [a, null], [null, b], [a, a]] as const)
    assert.equal(s.play(first, second)[0].reason, 'friendly');
  const clan = s.create(a, 'Aurora');
  s.join(b, clan);
  const friends = s.db.start([a, b]);
  assert.equal(s.db.eligibility(friends.pair), 'friendly');
  s.leave(b);
  assert.equal(s.db.finish(friends, settled)[0].reason, 'friendly', 'membership fixed at match start');
  for (const verdict of [
    { ...settled, rounds: 5 }, { ...settled, reason: 'void' },
    { winner: 1, reason: 'forfeit', rounds: 0 }, { winner: null, reason: 'forfeit', rounds: 1 },
  ] as const) {
    const voided = s.db.start([a, b]);
    assert.equal(s.db.finish(voided, verdict)[1].reason, 'void');
    assert.equal(s.db.finish(voided, settled)[0].reason, 'void', 'a retry cannot upgrade an invalid result');
  }
  assert.deepEqual(s.board(a).recent, []);
  const fixture = s.db.start([a, b]);
  const awards = s.db.finish(fixture, settled);
  assert.deepEqual(awards.map(x => [x.result, x.delta, x.cups, x.clanDelta]), [['win', 10, 10, 10], ['loss', 0, 0, 0]]);
  assert.deepEqual(s.db.finish(fixture, { ...settled, winner: 1 }), awards);
  s.reopen();
  assert.equal(s.db.identify('test-player-1'), a);
  assert.deepEqual(s.db.finish(fixture, settled), awards);
  assert.equal(s.board(b).me.losses, 1);
  const forfeit = s.play(b, a, { winner: 0, reason: 'forfeit', rounds: 1 });
  assert.deepEqual(forfeit.map(x => [x.delta, x.cups, x.clanDelta]), [[10, 10, 0], [-6, 4, -6]]);
  const tied = s.play(a, b, { ...settled, winner: null });
  assert.deepEqual(tied.map(x => [x.result, x.cups]), [['draw', 4], ['draw', 10]]);
  const blocked = s.db.start([b, a]);
  assert.equal(s.db.eligibility(blocked.pair), 'limit');
  assert.equal(s.db.finish(blocked, settled)[0].reason, 'limit');
  assert.equal(s.board(a).me.draws, 1);
  assert.equal(s.board(a).detail?.clan.draws, 1);
  assert.deepEqual(s.board(a).recent.map(r => [r.rival, r.result, r.delta, r.reason]), [
    ['Birch', 'draw', 0, 'settled'], ['Birch', 'loss', -6, 'forfeit'], ['Birch', 'win', 10, 'settled'],
  ]);
  s.at(january);
  s.reopen();
  assert.equal(s.db.finish(blocked, settled)[0].reason, 'limit', 'denied games stay denied tomorrow');
  assert.deepEqual(s.db.finish(fixture, settled), awards, 'old result must not credit the new season');
  assert.equal(s.board(a).me.cups, 0);
  assert.equal(s.play(a, b)[0].delta, 10);
  s.play(a, b);
  s.play(a, b);
  s.at(january + day - 1);
  assert.equal(s.db.eligibility(s.db.start([b, a]).pair), 'limit');
  assert.equal(s.db.eligibility(s.db.start([a, s.player()]).pair), null, 'cap only applies to this opponent');
  s.at(january + day);
  assert.equal(s.db.eligibility(s.db.start([b, a]).pair), null);
  assert.equal(s.play(b, a)[1].cups, 24, 'day rollover does not reset the ladder');
});

test('clan points stay where they were earned and use a separate zero floor', t => {
  const s = setup(t);
  const a = s.player(), b = s.player(), c = s.player(), rival = s.player();
  s.play(a, rival);
  const old = s.create(a, 'Aurora');
  s.join(b, old);
  const other = s.create(c, 'Nova');
  assert.equal(s.board(a).detail?.clan.cups, 0, 'joining cannot import past cups');
  s.play(a, rival);
  const inFlight = s.db.start([a, rival]);
  s.leave(a);
  s.join(a, other);
  const [award] = s.db.finish(inFlight, settled);
  assert.equal(award.clan, 'Aurora');
  assert.equal(s.board(b).detail?.clan.cups, 20);
  assert.equal(s.board(c).detail?.clan.cups, 0);
  assert.equal(s.board(a).me.cups, 30);
  const loss = s.play(s.player(), a)[1];
  assert.deepEqual([loss.delta, loss.clanDelta], [-6, 0]);
  const teamLoss = s.play(s.player(), b)[1];
  assert.deepEqual([teamLoss.delta, teamLoss.clanDelta], [0, -6]);
  assert.equal(s.board(b).detail?.clan.cups, 14);
  assert.equal(s.board(a).me.cups, 24);
});

test('equal cups sort by more wins, fewer losses, then stable ID on both boards', t => {
  const s = setup(t);
  const ids = Array.from({ length: 4 }, (_, i) => s.player('Fighter ' + i));
  const clans = ids.map((id, i) => s.create(id, 'Fighter ' + i));
  s.play(s.player(), ids[0]); // lose at the floor before earning ten
  for (const id of ids) s.play(id, s.player());
  for (let i = 0; i < 3; i++) s.play(ids[2], s.player());
  for (let i = 0; i < 5; i++) s.play(s.player(), ids[2]);
  const board = s.board(ids[2], 'fighter');
  assert.deepEqual(board.players.map(p => p.cups), [10, 10, 10, 10]);
  assert.deepEqual(board.players.map(p => p.id), [ids[2], ids[1], ids[3], ids[0]]);
  assert.deepEqual(board.clans.map(c => c.id), [clans[2], clans[1], clans[3], clans[0]]);
  assert.equal(s.board(ids[0], 'fighter 0').players[0].rank, s.board(ids[0]).me.rank, 'search preserves global rank');
  assert.equal(board.recent.length, 5);
  assert.ok(board.recent.every(r => r.result === 'loss'));
});

test('UTC close on restart, cutoffs, frozen history, persistent skin and clan prizes', t => {
  const s = setup(t);
  const ids = Array.from({ length: 11 }, (_, i) => s.player('Hero ' + i));
  const clans = ids.map((id, i) => s.create(id, 'Team ' + i));
  const rival = s.player('Sparring');
  for (const id of ids) s.play(id, rival);
  s.play(ids[10], rival);
  s.leave(ids[10]); // the highest-scoring clan is now inactive
  const spanning = s.db.start([ids[0], rival]);
  const before = s.board(ids[0]);
  assert.equal(before.season, '2026-12');
  assert.equal(before.ends, january);
  assert.deepEqual(before.podium, []);
  s.at(january);
  s.reopen();
  const after = s.board(ids[0]);
  assert.equal(after.season, '2027-01');
  assert.equal(after.ends, Date.UTC(2027, 1, 1));
  assert.ok([...after.players, ...after.clans].every(p => !(p.cups || p.wins || p.losses || p.draws)));
  assert.equal(after.me.clanId, clans[0]);
  assert.equal(after.detail?.clan.banners, 1);
  assert.equal(after.podium.length, 13);
  assert.deepEqual(after.podium.filter(p => p.kind === 'player').map(p => p.id), [ids[10], ...ids.slice(0, 9)]);
  assert.deepEqual(after.podium.filter(p => p.kind === 'clan').map(p => p.id), clans.slice(0, 3));
  assert.equal(s.board(ids[3]).detail?.clan.banners, 0);
  assert.equal(s.board(ids[9]).prizes.length, 0);
  assert.throws(() => s.db.request(ids[9], { op: 'equip', enabled: true }), LeagueError);
  assert.equal(s.db.request(ids[8], { op: 'equip', enabled: true }).me.equipped, 1);
  s.db.request(ids[8], { op: 'rename', name: 'Renamed' });
  s.reopen();
  const owner = s.board(ids[8]);
  assert.equal(owner.me.equipped, 1);
  assert.deepEqual(owner.podium, after.podium);
  assert.deepEqual(owner.prizes.map(p => [p.rank, p.cups, p.name, p.season]), [[10, 10, 'Hero 8', '2026-12']]);
  assert.equal(s.db.request(ids[8], { op: 'equip', enabled: false }).me.equipped, 0);
  assert.equal(s.db.finish(spanning, settled)[0].season, '2027-01');
  assert.equal(s.board(ids[0]).me.cups, 10);
  s.at(Date.UTC(2027, 2, 1));
  const march = s.board(ids[0]);
  assert.deepEqual(march.prizes.map(p => p.season), ['2027-01', '2026-12']);
  assert.equal(march.detail?.clan.banners, 2);
  assert.equal(march.podium.length, 2, 'only one scoring fighter and clan, no empty February winners');
  assert.equal(s.board(ids[8]).prizes.length, 1);
  s.at(january);
  assert.throws(() => s.board(ids[0]), /clock/);
});

test('idle and draw-only seasons do not award prizes', t => {
  const s = setup(t);
  const a = s.player(), b = s.player();
  s.create(a, 'Sunrise');
  s.play(a, b, { ...settled, winner: null });
  for (const ms of [january, Date.UTC(2027, 1, 1)]) {
    s.at(ms);
    const board = s.board(a);
    assert.deepEqual(board.podium, []);
    assert.deepEqual(board.prizes, []);
    assert.equal(board.detail?.clan.banners, 0);
    assert.equal(board.me.draws, 0);
  }
});

test('a player beyond the public top 50 can find their rank and a clan by name', t => {
  const s = setup(t);
  for (let i = 0; i < 50; i++) s.create(s.player(), 'Clan ' + i);
  const id = s.player('Outsider');
  const clan = s.create(id, 'Outsider Club');
  const board = s.board(id);
  assert.deepEqual([board.players.length, board.clans.length], [50, 50]);
  assert.deepEqual([board.me.rank, board.detail?.clan.rank], [51, 51]);
  const found = s.board(id, 'outsider');
  assert.deepEqual(found.players.map(p => p.id), [id]);
  assert.deepEqual(found.clans.map(c => c.id), [clan]);
  assert.equal(found.detail?.members[0].rank, 51);
  assert.equal(s.fighter(1, id).player.rank, 51);
});

test('a public fighter view preserves the viewer and exposes only public profile fields', t => {
  let now = december;
  const db = new League(':memory:', () => now, () => ({
    view: id => ({ owner: id, personal: 'viewer only' }),
    finish: (_fixture, _verdict, awards) => {
      for (const award of awards) award.extension = { personal: 'receipt only' };
      return awards;
    },
  }), legacy);
  t.after(() => db.close());
  const [viewer, fighterId, other] = ['Meadow', 'Harbor', 'Talon'].map(name => {
    const id = db.identify('test-identity-' + name);
    return db.request(id, { op: 'rename', name }).me.id;
  });
  db.finish(db.start([fighterId, other]), settled);
  now = january;
  db.request(fighterId, { op: 'rename', name: 'Harbor II' });
  db.request(fighterId, { op: 'equip', enabled: true });
  db.finish(db.start([viewer, fighterId]), settled);
  const regular = db.request(viewer, { op: 'view' });
  const { fighter, ...current } = db.request(viewer, { op: 'view', fighterId });
  assert.deepEqual(current, regular);
  assert.equal(current.me.id, viewer);
  assert.deepEqual(current.extension, { owner: viewer, personal: 'viewer only' });
  assert.deepEqual(current.recent.map(r => r.rival), ['Harbor II']);
  assert.ok(fighter);
  assert.deepEqual(Object.keys(fighter).sort(), ['career', 'contribution', 'player', 'prizes']);
  assert.deepEqual(Object.keys(fighter.player).sort(), ['clan','clanId','cups','draws','equipped','id','losses','name','rank','wins']);
  assert.deepEqual(Object.keys(fighter.prizes[0]).sort(), ['cups','id','kind','name','rank','season']);
  assert.deepEqual({ ...fighter.career }, { wins: 1, losses: 1, draws: 0, bestCups: 10 });
  assert.equal(fighter.player.equipped, 1);
  assert.equal(fighter.prizes[0].name, 'Harbor');
  assert.equal(fighter.contribution, 0);
  assert.ok(!/Talon|test-identity|personal|receipt only/.test(JSON.stringify(fighter)));
  assert.deepEqual(db.request(fighterId, { op: 'view', fighterId }).fighter, fighter);
  for (const bad of [null, '', '2', true, 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 999, [], {}]) {
    assert.throws(() => db.request(viewer, { op: 'view', fighterId: bad as number }), /Fighter unavailable/);
  }
});

test('peak cups and career survive retries, draws, restarts, season close and legacy migration', t => {
  const s = setup(t);
  const viewer = s.player(), id = s.player(), rival = s.player(), other = s.player();
  s.create(id, 'Sequoia');
  s.play(other, id); // loss at the floor
  const fixture = s.db.start([id, rival]);
  s.db.finish(fixture, settled);
  s.play(id, rival);
  s.play(rival, id, { winner: 0, reason: 'forfeit', rounds: 1 });
  s.play(id, other, { ...settled, winner: null });
  assert.equal(s.play(id, rival)[0].reason, 'limit');
  s.play(id, null);
  s.play(id, other, { winner: null, reason: 'void', rounds: 1 });
  const first = s.fighter(viewer, id);
  assert.deepEqual({ ...first.career }, { wins: 2, losses: 2, draws: 1, bestCups: 20 });
  assert.equal(first.contribution, 14);
  s.reopen();
  s.db.finish(fixture, { ...settled, winner: 1 });
  assert.deepEqual(s.fighter(viewer, id), first);
  s.at(january);
  s.reopen();
  assert.equal(s.fighter(viewer, id).contribution, 0);
  s.play(id, rival);
  const next = s.fighter(viewer, id);
  assert.deepEqual({ ...next.career }, { wins: 3, losses: 2, draws: 1, bestCups: 20 });
  assert.deepEqual([next.player.cups, next.contribution, next.prizes[0].cups], [10, 10, 14]);
  s.upgradeLegacy();
  s.db.finish(fixture, settled);
  assert.deepEqual(s.fighter(viewer, id), next);
  s.reopen();
  assert.deepEqual(s.fighter(viewer, id), next);
});

test('contribution follows stable clan IDs at kick-off, independent of player cups and reused clan names', t => {
  const s = setup(t);
  const id = s.player(), anchor = s.player(), rival = s.player(), member = s.player();
  const old = s.create(anchor, 'Jade');
  s.join(id, old);
  s.play(id, rival);
  const inFlight = s.db.start([id, rival]);
  s.leave(id);
  assert.equal(s.fighter(anchor, id).contribution, 0);
  const next = s.create(id, 'Amber');
  s.db.finish(inFlight, settled);
  assert.equal(s.fighter(anchor, id).contribution, 0);
  s.play(id, rival);
  s.join(member, next);
  s.play(rival, member); // the player has zero cups but the clan loses six
  assert.equal(s.fighter(anchor, member).contribution, -6);
  assert.equal(s.fighter(anchor, id).contribution, 10);
  s.leave(id);
  s.join(id, old);
  assert.equal(s.fighter(anchor, id).contribution, 20);
  s.leave(id);
  s.leave(anchor);
  assert.notEqual(s.create(id, 'Jade'), old);
  assert.equal(s.fighter(anchor, id).contribution, 0);
  s.play(id, anchor);
  s.reopen();
  assert.equal(s.fighter(anchor, id).contribution, 10);
  assert.equal(s.fighter(anchor, id).contributionPartial, undefined);
  s.upgradeLegacy();
  assert.equal(s.fighter(anchor, member).contribution, -6);
  assert.equal(s.fighter(anchor, id).contribution, 0, 'ambiguous legacy receipts must not credit the replacement');
  assert.equal(s.fighter(anchor, id).contributionPartial, true);
  s.play(id, anchor);
  s.reopen();
  assert.equal(s.fighter(anchor, id).contribution, 10);
  assert.equal(s.fighter(anchor, id).contributionPartial, true);
  s.at(january);
  assert.equal(s.fighter(anchor, id).contributionPartial, undefined);
  assert.equal(s.fighter(anchor, id).contribution, 0);
});
