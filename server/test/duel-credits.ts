import test, { type TestContext } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { DuelEvidence, DuelVerifier } from '../src/duel-verifier';
import { DuelCredits, type Receipt } from '../src/duel-credits';
import { League, type Awards } from '../src/league';
import { LeagueRoom } from '../src/league-room';
import { Room, type Conn } from '../src/room';

const game = '0x'+'a'.repeat(40);
const record = (id = '81'): DuelEvidence => ({
  fromBlock: 123, seed: 99, id, players: ['0x'+'1'.repeat(40),'0x'+'2'.repeat(40)],
  reports: Array.from({length:6}, (_,i) => ({round:i+1,winner:0,killsHash:'0x'+'1'.repeat(64)})),
});

function setup(t: TestContext) {
  let outcome: 0|1|null|undefined = undefined, now = Date.UTC(2026,11,13,8), throws = false;
  const dir = mkdtempSync(join(tmpdir(), 'blind-duel-'));
  const file = join(dir,'league.sqlite');
  let checks = 0, stakeOps = 0;
  const receipts: Awards[] = [];
  const notify: Receipt = (_id, awards) => { receipts.push(awards); };
  const verifier: DuelVerifier = {
    async checkpoint() { return 123; },
    async verify(e) {
      ++checks;
      if (throws) throw Error('Rejected evidence');
      if (e.fromBlock !== 123) throw Error('Wrong checkpoint');
      return outcome;
    },
  };
  let league: League, credits: DuelCredits, db: DatabaseSync;
  const open = () => {
    league = new League(file, () => now, source => {
      db = source;
      credits = new DuelCredits(db, game, verifier, () => now);
      return {open() { stakeOps++; },finish(_f,_v,a) {stakeOps++;return a;}};
    }, { legacyRanking: true });
  };
  open();
  t.after(() => { league.close(); rmSync(dir,{recursive:true, force:true}); });
  const a = league!.identify('synthetic-a'), b = league!.identify('synthetic-b');
  const pair = league!.start([a,b]).pair;
  return {
    a,b,receipts,notify, get league(){return league;},get credits(){return credits;},
    get checks(){return checks;}, get stakeOps(){return stakeOps;},
    get count(){ return db.prepare('SELECT count(*) n FROM pending_duels').get()?.n; },
    restart() { league.close();open(); },
    outcome(value: typeof outcome) {outcome = value;},
    reject() {throws = true;},
    pass(ms = 15001) {now+=ms;},
    enqueue(id = '81') {return credits.enqueue(pair,record(id),notify);},
    poll() {return credits.poll(league);},
  };
}

test('a pending proof survives a server restart and credits both seats once without a stake', async t => {
  const f = setup(t);
  assert.ok(f.enqueue());
  assert.ok(!f.enqueue());
  await Promise.all([f.poll(),f.poll()]);
  assert.equal(f.checks,1);
  assert.equal(f.count,1);
  assert.equal(f.league.profile(f.a).cups,0);
  f.restart(); f.outcome(0); f.pass();
  await f.poll();
  assert.equal(f.count,0);
  assert.equal(f.league.profile(f.a).cups,10);
  assert.equal(f.league.profile(f.b).cups,0);
  assert.equal(f.stakeOps,0);
  assert.ok(!f.enqueue());
  const rival = f.league.request(f.b,{op:'view',fighterId:f.a}).fighter!;
  assert.deepEqual({...rival.sealed}, {played:1,wins:1});
  assert.ok(!JSON.stringify(rival).includes('0x'));
  assert.ok(!JSON.stringify(rival).includes('killsHash'));
  f.outcome(1); f.enqueue('82'); await f.poll();
  assert.equal(f.receipts[0][0].delta,-6);
  assert.equal(f.receipts[0][1].delta,10);
  f.outcome(null); f.enqueue('83'); await f.poll();
  assert.equal(f.receipts[1][0].result,'draw');
  f.outcome(0); f.enqueue('84'); await f.poll();
  assert.equal(f.receipts[2][0].reason,'limit');
  assert.equal(f.league.profile(f.a).cups,4);
  assert.equal(f.stakeOps,0);
});

test('expired or inconsistent confirmations never credit the ladder', async t => {
  const f=setup(t);
  f.enqueue();
  f.pass(2*3600_000);
  await f.poll();
  assert.equal(f.receipts[0][0].reason,'offline');
  assert.equal(f.count,0);
  f.reject();
  f.enqueue('83'); await f.poll();
  assert.equal(f.receipts[1][0].reason,'void');
  assert.equal(f.league.profile(f.a).cups,0);
  assert.equal(f.league.profile(f.b).cups,0);
  assert.equal(f.count,0);
});

test('ranked invitation snapshots starting clans, credits after verification and supports receipt replay', async t => {
  const f=setup(t);
  const clanId = f.league.request(f.a,{op:'create',name:'Aurora'}).me.clanId!;
  f.league.request(f.b,{op:'create',name:'Comets'});
  const awards: number[]=[];
  const room = new Room(Room.newCode(),game);
  const lobby = new LeagueRoom(f.league,room,f.credits);
  const conn: Conn = {send(msg){ if(msg.t==='cups') awards.push(msg.award.delta); },close(){}};
  lobby.add(conn,f.a,{});
  assert.equal(typeof room.duelChallenges,'undefined');
  lobby.add({...conn},f.b,{});
  assert.equal(room.duelChallenges?.length,2);
  assert.ok(room.duelChallenges![0] !== room.duelChallenges![1]);
  room.onSealedStart!();
  f.league.request(f.a,{op:'leave'});
  f.league.request(f.a,{op:'create',name:'Eclipse'});
  const { fromBlock: _checkpoint, ...facts } = record();
  room.onSealedSigned!(facts);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.count,1);
  assert.equal(awards.length,0);
  f.outcome(0);
  await f.poll();
  assert.deepEqual(awards,[10,0]);
  lobby.receipt(0);
  assert.deepEqual(awards,[10,0,10]);
  const me = f.league.request(f.a,{op:'view',fighterId:f.a});
  assert.equal(me.me.cups,10);
  assert.notEqual(me.me.clanId,clanId);
  assert.equal(me.fighter!.contribution,0);
  assert.equal(f.stakeOps,0);
});

test('practice, same-player and same-clan matches have no ranked invitation', t => {
  const f=setup(t);
  const clanId=f.league.request(f.a,{op:'create',name:'Aurora'}).me.clanId!;
  f.league.request(f.b,{op:'join',clanId});
  for (const other of [f.a,f.b,null]) {
    const room=new Room(Room.newCode(),game);
    const lobby=new LeagueRoom(f.league,room,f.credits);
    const conn:Conn={send(){},close(){}};
    lobby.add(conn,f.a,{});
    lobby.add({...conn},other,{});
    assert.ok(!room.duelChallenges && !room.onSealedSigned);
  }
  assert.equal(f.count,0);
});
