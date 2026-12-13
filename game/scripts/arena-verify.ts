// Read-only replay of the December two-clan Sepolia exercise. Run from game/ with
// ./node_modules/.bin/tsx scripts/arena-verify.ts <public-receipt.json> [https://public-rpc-host]
// Needs historical eth_call and eth_getCode. Signature checks authenticate reports, not combat physics.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createPublicClient, decodeFunctionData, getAddress, http, isAddressEqual, keccak256, parseAbi, parseEventLogs,
  recoverTypedDataAddress, toHex, zeroAddress, zeroHash, type Abi, type Address, type Hex, type TransactionReceipt,
} from 'viem';
import { sepolia } from 'viem/chains';
import gameAbi from '../src/chain/BlindFight.abi.json';
import { killsHash, reportDomain, reportTypes } from '../src/chain/sdk/blindfight';
import { missionClanId } from '../src/chain/sdk/mission-cup';
import { arenaAbi, DUEL, type D5Match } from '../src/economy/tournament';
import { quote, STARTING_POINTS } from '../src/economy/types';

type Tx = { hash: Hex; block: number; costWei: string; gasLimit: string; maxFeePerGas: string };
type Report = { round: number; winner: number; killsHash: Hex; count: number };
type Receipt = {
  chainId: number; game: Address; gameHash: Hex; cup: Address; cupCodeHash: Hex;
  arena: Address; arenaCodeHash: Hex; acl: Address; matchId: number; stake: 100;
  seats: [Address, Address]; handle: Hex; outcome: 0 | 1 | 2; publicSeed: number; simulationSeed: number;
  startingBalances: [number, number]; initialJackpot: number; initialSeasonPool: number;
  reports: Report[]; matchBalances: number[]; roll?: number; threshold?: number; bonus?: number;
  champion?: Hex; finalBalances?: number[]; spentWei: string; totalMaximumWei: string;
  gasBudgetWei: string; transactions: Tx[];
};

// Pin the exercise independently of the supplied receipt. No RPC URL is read from the file.
const game = '0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B';
const cup = '0x6f1A780d42b234163D1044c30f49b500867d123F';
const arena = '0xD322c09EA9c95Bebf195A16EEB51e37BA26AE670';
const acl = '0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D';
const code = [
  [game, 'gameHash', '0xd80eef73e9f0f49b08d78d08372f3f401dd8caa8e5d4abd1375e2e931f83a2c0'],
  [cup, 'cupCodeHash', '0xb91605af043a6a2e7327a6b19ece5dc1422a2ce94acd89703055a2cbe44f20ef'],
  [arena, 'arenaCodeHash', '0x56dd64f5a3352321122df5b7e438eab3c25f3e84b4520f2ee1b8d4c6a56557b4'],
] as const;
const cap = 50_000_000_000_000_000n;
const events = parseAbi([
  'event MatchCreated(uint256 indexed id, uint8 mode, address indexed seatA, address indexed seatB)',
  'event MatchJoined(uint256 indexed id, address indexed seatB)',
  'event PublicDealsPublished(uint256 indexed id, uint32 seed)',
  'event ReportAccepted(uint256 indexed id, uint8 round, uint8 winner, bytes32 killsHash)',
  'event MatchFinalized(uint256 indexed id, bytes32 outcomeHandle)',
  'event MatchSettled(uint256 indexed id, uint8 outcome, address winner)',
  'event PublicDecryptionVerified(bytes32[] handlesList, bytes abiEncodedCleartexts)',
  'event Offered(uint256 indexed id, uint16 indexed stake)',
  'event Locked(uint256 indexed id, uint16 indexed stake, bytes32 handle)',
  'event Revealing(uint256 indexed id, address indexed winner, uint256 base, uint256 prize, bytes32 indexed handle)',
  'event Paid(uint256 indexed id, address indexed winner, uint16 roll, uint256 indexed bonus)',
  'event Refunded(uint256 indexed id)',
  'event Entered(uint256 indexed id, address indexed member, bytes32 indexed clan)',
  'event Closed(bytes32 handle)',
  'event Settled(bytes32 indexed champion)',
  'event SeasonPrize(address indexed member, bytes32 indexed champion, uint256 indexed points)',
]);
const reportAbi = parseAbi(['function report(uint256,uint8,uint8,uint16[],bytes,bytes)']);
const aclAbi = parseAbi([
  'function isAllowed(bytes32,address) view returns (bool)',
  'function isAllowedForDecryption(bytes32) view returns (bool)',
]);
const cupAbi = parseAbi([
  'function GAME() view returns (address)', 'function FIRST_MATCH() view returns (uint256)',
  'function CLAN_COUNT() view returns (uint8)', 'function ROSTER_SIZE() view returns (uint8)',
  'function clanOf(address) view returns (uint8)', 'function clanId(uint8) view returns (bytes32)',
  'function contributed(uint256,address) view returns (bool)', 'function settled() view returns (bool)',
  'function champion() view returns (bytes32)', 'function winnerHandle() view returns (bytes32)',
]);

let stage = 'receipt format';
function one<T>(rows: T[]) { assert.equal(rows.length, 1); return rows[0]; }
function client(endpoint = 'https://ethereum-sepolia-rpc.publicnode.com') {
  const url = new URL(endpoint);
  assert(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash);
  return createPublicClient({ chain: sepolia, transport: http(url.href, { batch: { batchSize: 4 }, retryCount: 3 }) });
}
type Rpc = ReturnType<typeof client>;

function load(path: string) {
  const r = JSON.parse(readFileSync(path, 'utf8')) as Receipt;
  assert.equal(r.chainId, sepolia.id);
  assert(Number.isSafeInteger(r.matchId) && r.matchId > 0);
  assert.equal(r.startingBalances.length, 2);
  for (const points of [...r.startingBalances,r.initialJackpot,r.initialSeasonPool]) {
    assert(Number.isSafeInteger(points) && points >= 0);
  }
  assert.equal(r.startingBalances[0]+r.startingBalances[1]+r.initialJackpot+r.initialSeasonPool,2*STARTING_POINTS);
  assert.equal(r.stake, 100);
  assert([0, 1, 2].includes(r.outcome));
  assert.equal(BigInt(r.gasBudgetWei), cap);
  assert.deepEqual([r.game, r.cup, r.arena, r.acl].map(a => getAddress(a)), [game, cup, arena, acl]);
  for (const [, key, hash] of code) assert.equal(r[key], hash);
  assert(/^0x[0-9a-f]{64}$/.test(r.handle) && r.handle !== zeroHash);
  assert.equal(r.seats.length, 2);
  assert(!isAddressEqual(r.seats[0], r.seats[1]));
  assert.equal(r.reports.length, 6);
  for (const seed of [r.simulationSeed, r.publicSeed]) assert(Number.isInteger(seed) && seed >= 0 && seed <= 0xffff_ffff);
  assert.equal(r.champion === undefined, r.finalBalances === undefined);
  assert(r.transactions.length > 0 && r.transactions.length <= 72);
  assert.equal(new Set(r.transactions.map(t => t.hash)).size, r.transactions.length);
  for (const t of r.transactions) {
    assert(/^0x[0-9a-f]{64}$/.test(t.hash) && Number.isSafeInteger(t.block) && t.block > 0);
    for (const value of [t.costWei, t.gasLimit, t.maxFeePerGas]) assert(typeof value === 'string' && /^\d+$/.test(value));
  }
  return r;
}

async function transactions(rpc: Rpc, r: Receipt) {
  const rows: TransactionReceipt[] = [];
  const inputs = new Map<Hex, Hex>();
  let spent = 0n, maximum = 0n;
  // Limit concurrent reads even when the RPC accepts batches.
  for (let i = 0; i < r.transactions.length; i += 2) {
    stage = 'transaction receipts at index ' + i;
    const batch = await Promise.all(r.transactions.slice(i, i + 2).map(async t => {
      const [rc, tx] = await Promise.all([rpc.getTransactionReceipt({hash: t.hash}), rpc.getTransaction({hash: t.hash})]);
      assert.equal(rc.status, 'success');
      assert.equal(rc.blockNumber, BigInt(t.block));
      assert.equal(rc.blockHash, tx.blockHash);
      assert.equal(rc.transactionHash, t.hash);
      assert.equal(tx.hash, t.hash);
      assert.equal(tx.chainId, sepolia.id);
      assert.equal(tx.value, 0n);
      assert(r.seats.some(seat => isAddressEqual(seat, tx.from)));
      if (tx.to) assert(([game, cup, arena, acl] as const).some(addr => isAddressEqual(tx.to!, addr)));
      else assert(rc.contractAddress && ([cup, arena] as const).some(addr => isAddressEqual(addr, rc.contractAddress!)));
      assert.equal(tx.gas, BigInt(t.gasLimit));
      assert.equal(tx.maxFeePerGas, BigInt(t.maxFeePerGas));
      assert(rc.gasUsed <= tx.gas && rc.effectiveGasPrice <= tx.maxFeePerGas!);
      const cost = rc.gasUsed * rc.effectiveGasPrice;
      assert.equal(cost, BigInt(t.costWei));
      spent += cost;
      maximum += tx.gas * tx.maxFeePerGas!;
      inputs.set(t.hash, tx.input);
      return rc;
    }));
    for (const rc of batch) {
      const prev = rows.at(-1);
      assert(!prev || rc.blockNumber > prev.blockNumber ||
        (rc.blockNumber === prev.blockNumber && rc.transactionIndex > prev.transactionIndex));
      rows.push(rc);
    }
  }
  assert.equal(spent, BigInt(r.spentWei));
  assert.equal(maximum, BigInt(r.totalMaximumWei));
  assert(spent <= maximum && maximum <= cap);
  for (const target of [cup, arena] as const) one(rows.filter(rc => rc.contractAddress && isAddressEqual(rc.contractAddress, target)));
  const at = (address: Address) => parseEventLogs({
    abi: events, logs: rows.flatMap(rc => rc.logs).filter(log => isAddressEqual(log.address, address)),
  });
  return { at, inputs, spent, maximum, last: rows.at(-1)!.blockNumber };
}

type Ledger = Awaited<ReturnType<typeof transactions>>;
function proven(ledger: Ledger, source: Address, hash: Hex, handle: Hex, value: number) {
  // A successful pinned-contract checkSignatures call emits exactly this handle and ABI value.
  const proof = one(ledger.at(source).filter(e => e.transactionHash === hash && e.eventName === 'PublicDecryptionVerified'));
  assert(proof.eventName === 'PublicDecryptionVerified');
  assert.deepEqual(proof.args.handlesList, [handle]);
  assert.equal(proof.args.abiEncodedCleartexts, toHex(value, {size:32}));
}

async function verifyReports(ledger: Ledger, r: Receipt) {
  const id = BigInt(r.matchId);
  const receipts = ledger.at(game).filter(e => e.eventName === 'ReportAccepted').filter(e => e.args.id === id);
  assert.equal(receipts.length, 6);
  const domain = reportDomain(sepolia.id, game);
  for (const [i, event] of receipts.entries()) {
    stage = 'signed report ' + (i + 1);
    const {args: [matchId, round, winner, words, a, b]} = decodeFunctionData({
      abi: reportAbi, data: ledger.inputs.get(event.transactionHash)!,
    });
    assert.equal(matchId, id);
    assert.equal(round, i + 1);
    const hash = killsHash([...words]);
    assert.deepEqual(event.args, {id, round, winner, killsHash: hash});
    const report = r.reports[i];
    assert.deepEqual([report.round,report.winner,report.killsHash,report.count], [round,winner,hash,words.length]);
    const message = {matchId, round, winner, killsHash: hash};
    for (const [seat, signature] of [a,b].entries()) {
      const signer = await recoverTypedDataAddress({domain, types: reportTypes, primaryType: 'FightReport', message, signature});
      assert(isAddressEqual(signer, r.seats[seat]));
    }
  }
}

async function access(rpc: Rpc, r: Receipt, blockNumber: bigint, phase: number, gamePhase: number, released: boolean) {
  const id = BigInt(r.matchId);
  const policy = {address: acl, abi: aclAbi, blockNumber} as const;
  const [duel, match, publicRead, owner, left, right] = await Promise.all([
    rpc.readContract({address: arena, abi: arenaAbi, functionName: 'duels', args: [id], blockNumber}),
    rpc.readContract({address: game, abi: gameAbi as Abi, functionName: 'getMatch', args: [id], blockNumber}) as Promise<D5Match>,
    rpc.readContract({...policy, functionName: 'isAllowedForDecryption', args: [r.handle]}),
    ...([arena, ...r.seats] as const).map(who => rpc.readContract({...policy, functionName: 'isAllowed', args: [r.handle, who]})),
  ]);
  assert.equal(match.phase, gamePhase);
  assert.equal(duel[0], phase);
  assert.equal(duel[1], r.stake);
  assert.equal(duel[4], r.handle);
  assert.equal(publicRead, released);
  assert.equal(owner, true);
  if (!released) assert.deepEqual([left, right], [false,false]);
}

async function balances(rpc: Rpc, r: Receipt, blockNumber: bigint) {
  return Promise.all(r.seats.map(async member => Number(await rpc.readContract({
    address: arena, abi: arenaAbi, functionName: 'balanceOf', args: [member], blockNumber,
  }))));
}

async function verify(rpc: Rpc, r: Receipt) {
  const id = BigInt(r.matchId);
  stage = 'Sepolia chain ID';
  assert.equal(await rpc.getChainId(), sepolia.id);
  const ledger = await transactions(rpc, r);
  const blockNumber = ledger.last;
  stage = 'deployed code and season';
  const tournament = {address: cup, abi: cupAbi, blockNumber} as const;
  const points = {address: arena, abi: arenaAbi, blockNumber} as const;
  for (const [address,,hash] of code) {
    const runtime = await rpc.getCode({address, blockNumber});
    assert(runtime && keccak256(runtime) === hash);
  }
  const [gamePin, cupPin, source, first, clans, size] = await Promise.all([
    rpc.readContract({...points, functionName:'GAME'}),
    rpc.readContract({...points, functionName:'CUP'}),
    rpc.readContract({...tournament, functionName:'GAME'}),
    rpc.readContract({...tournament, functionName:'FIRST_MATCH'}),
    rpc.readContract({...tournament, functionName:'CLAN_COUNT'}),
    rpc.readContract({...tournament, functionName:'ROSTER_SIZE'}),
  ]);
  assert.deepEqual([gamePin,cupPin,source,clans,size], [game,cup,game,2,1]);
  assert(first <= id);
  const inMatch = (address: Address) => ledger.at(address).filter(e => 'id' in e.args && e.args.id === id);
  const d5 = inMatch(game), duel = inMatch(arena), season = ledger.at(cup);
  const created = one(d5.filter(e => e.eventName === 'MatchCreated'));
  const joined = one(d5.filter(e => e.eventName === 'MatchJoined'));
  const deals = one(d5.filter(e => e.eventName === 'PublicDealsPublished'));
  const scored = one(d5.filter(e => e.eventName === 'MatchFinalized'));
  const settled = one(d5.filter(e => e.eventName === 'MatchSettled'));
  const offer = one(duel.filter(e => e.eventName === 'Offered'));
  const lock = one(duel.filter(e => e.eventName === 'Locked'));
  const [seatA,seatB] = r.seats.map(a => getAddress(a));
  stage = 'D5 settlement and public seed';
  const match = await rpc.readContract({address:game, abi:gameAbi as Abi, functionName:'getMatch', args:[id], blockNumber}) as
    D5Match & {publicSeed: Hex; publicSeedClear: number; outcomeHandle: Hex};
  const winner = r.outcome === 0 ? zeroAddress : r.outcome === 1 ? seatA : seatB;
  assert.deepEqual(created.args, {id, mode:2, seatA,seatB});
  assert.deepEqual(joined.args, {id, seatB});
  assert.deepEqual([match.mode,match.phase,match.reportsDone,match.seatA,match.seatB,match.outcome],
    [2,4,6,seatA,seatB,r.outcome]);
  assert.deepEqual(deals.args, {id, seed: r.publicSeed});
  assert.equal(match.publicSeedClear, r.publicSeed);
  assert.deepEqual(scored.args, {id,outcomeHandle:match.outcomeHandle});
  assert.deepEqual(settled.args, {id,outcome:r.outcome,winner});
  proven(ledger,game,deals.transactionHash,match.publicSeed,r.publicSeed);
  proven(ledger,game,settled.transactionHash,match.outcomeHandle,r.outcome);
  await verifyReports(ledger,r);
  stage = 'agreed stakes before the deal';
  assert.deepEqual(offer.args, {id,stake:r.stake});
  assert.deepEqual(lock.args, {id,stake:r.stake,handle:r.handle});
  assert(created.blockNumber <= offer.blockNumber && offer.blockNumber <= lock.blockNumber && lock.blockNumber < joined.blockNumber);
  const before = {...points,blockNumber:lock.blockNumber-1n};
  assert.deepEqual(await balances(rpc,r,before.blockNumber),r.startingBalances);
  assert.equal(await rpc.readContract({...before,functionName:'jackpot'}),BigInt(r.initialJackpot));
  assert.equal(await rpc.readContract({...before,functionName:'seasonPool'}),BigInt(r.initialSeasonPool));
  const held = r.startingBalances.map(n => n-r.stake);
  assert.deepEqual(await balances(rpc,r,lock.blockNumber),held);
  stage = 'sealed draw at acceptance, after scoring and after D5 settlement';
  await access(rpc,r,lock.blockNumber,DUEL.Locked,1,false);
  await access(rpc,r,scored.blockNumber,DUEL.Locked,3,false);
  await access(rpc,r,settled.blockNumber,DUEL.Locked,4,false);

  stage = 'draw proof and base award';
  const {payout, threshold, jackpot, season:fund} = quote(r.stake);
  const [phase, stake, roll, beneficiary, handle, prize] = await rpc.readContract({...points,functionName:'duels',args:[id]});
  assert.equal(stake, r.stake);
  assert.equal(handle, r.handle);
  assert.equal(await rpc.readContract({...points,functionName:'threshold',args:[stake]}),threshold);
  let paidAt: bigint;
  let budget = r.initialJackpot + r.initialSeasonPool;
  if (r.outcome) {
    const reveal = one(duel.filter(e => e.eventName === 'Revealing'));
    const paid = one(duel.filter(e => e.eventName === 'Paid'));
    assert(settled.blockNumber < reveal.blockNumber && reveal.blockNumber < paid.blockNumber);
    await access(rpc,r,reveal.blockNumber,DUEL.Revealing,4,true);
    const frozen = r.initialJackpot + jackpot;
    assert.deepEqual([phase,beneficiary,prize,roll,threshold], [DUEL.Paid,winner,BigInt(frozen),r.roll,r.threshold]);
    const bonus = roll < threshold ? frozen : 0;
    assert.equal(r.bonus,bonus);
    assert.deepEqual(reveal.args, {id,winner,base:BigInt(payout),prize,handle});
    assert.deepEqual(paid.args, {id,winner,roll,bonus:BigInt(bonus)});
    proven(ledger,arena,paid.transactionHash,handle,roll);
    const expected = [...held];
    expected[r.outcome-1] += payout + bonus;
    assert.deepEqual(r.matchBalances,expected);
    budget += fund + jackpot - bonus;
    paidAt = paid.blockNumber;
  } else {
    const refund = one(duel.filter(e => e.eventName === 'Refunded'));
    assert.equal(refund.args.id,id);
    await access(rpc,r,refund.blockNumber,DUEL.Refunded,4,false);
    assert.equal(phase,DUEL.Refunded);
    assert.deepEqual(r.matchBalances,r.startingBalances);
    paidAt = refund.blockNumber;
  }
  stage = 'match balances and conservation';
  const atPayment = {...points,blockNumber:paidAt};
  const [post, pool, carry, pending] = await Promise.all([
    balances(rpc,r,paidAt), rpc.readContract({...atPayment,functionName:'seasonPool'}),
    rpc.readContract({...atPayment,functionName:'jackpot'}), rpc.readContract({...atPayment,functionName:'pending'}),
  ]);
  assert.deepEqual(post,r.matchBalances);
  assert.equal(pending,0n);
  assert.equal(pool,BigInt(r.initialSeasonPool + (r.outcome ? fund : 0)));
  assert.equal(pool + carry,BigInt(budget));
  assert.equal(post[0]+post[1]+budget,2*STARTING_POINTS);

  stage = 'mission entries';
  const entries = season.filter(e => e.eventName === 'Entered').filter(e => e.args.id === id);
  const ids = [missionClanId('2026-12',1),missionClanId('2026-12',2)];
  const slots: number[] = [];
  assert.equal(entries.length,2);
  for (const [i,member] of [seatA,seatB].entries()) {
    const entered = one(entries.filter(e => isAddressEqual(e.args.member,member)));
    const slot = await rpc.readContract({...tournament,functionName:'clanOf',args:[member]});
    assert(slot === 1 || slot === 2);
    slots[i] = slot;
    assert.deepEqual(entered.args,{id,member,clan:ids[slot-1]});
    assert.equal(await rpc.readContract({...tournament,functionName:'clanId',args:[slot]}),ids[slot-1]);
    assert(await rpc.readContract({...tournament,functionName:'contributed',args:[id,member]}));
  }
  assert.notEqual(slots[0],slots[1]);
  stage = 'Mission Cup proof and final balances';
  assert.equal(await rpc.readContract({...tournament,functionName:'settled'}), r.champion !== undefined);
  if (r.champion !== undefined) {
    const closed = one(season.filter(e => e.eventName === 'Closed'));
    const won = one(season.filter(e => e.eventName === 'Settled'));
    const champion = await rpc.readContract({...tournament,functionName:'champion'});
    assert.equal(champion,r.champion);
    assert.equal(won.args.champion,champion);
    assert.equal(closed.args.handle, await rpc.readContract({...tournament,functionName:'winnerHandle'}));
    const slot = ids.indexOf(champion)+1;
    assert(slot || champion === zeroHash);
    proven(ledger,cup,won.transactionHash,closed.args.handle,slot);
    const prizes = ledger.at(arena).filter(e => e.eventName === 'SeasonPrize');
    assert.equal(prizes.length,slot ? 1 : 2);
    // Multiple matches can settle before the Cup. Snapshot the whole season immediately before the first claim.
    const unclaimed = {...points,blockNumber:prizes[0].blockNumber-1n};
    const final = await balances(rpc,r,unclaimed.blockNumber);
    const seasonFunds = Number(await rpc.readContract({...unclaimed,functionName:'seasonPool'}))
      + Number(await rpc.readContract({...unclaimed,functionName:'jackpot'}));
    assert.equal(final[0]+final[1]+seasonFunds,2*STARTING_POINTS);
    for (const [i,member] of [seatA,seatB].entries()) {
      const eligible = !slot || slot === slots[i];
      assert.equal(await rpc.readContract({...points,functionName:'hasClaimed',args:[member]}),eligible);
      if (!eligible) continue;
      const award = slot ? seasonFunds : Math.floor((seasonFunds + 2 - slots[i])/2);
      const row = one(prizes.filter(e => isAddressEqual(e.args.member,member)));
      assert.deepEqual(row.args, {member, champion, points: BigInt(award)});
      final[i] += award;
    }
    assert.deepEqual(final,r.finalBalances);
    assert.deepEqual(await balances(rpc,r,blockNumber),final);
    assert.equal(final[0]+final[1],2*STARTING_POINTS);
    assert.equal(await rpc.readContract({...points,functionName:'seasonPool'}),0n);
    assert.equal(await rpc.readContract({...points,functionName:'jackpot'}),0n);
  }

  console.log('Verified Sepolia D5 #' + id + ', 6 round reports, 12 player signatures and historical FHE access.');
  console.log('Published seed',r.publicSeed,'· simulation seed declared by the fixture',r.simulationSeed);
  if (r.publicSeed !== r.simulationSeed) console.log('SEED MISMATCH · The signed combat reports used a different seed. This check does not validate combat physics.');
  console.log('Match balances',...r.matchBalances,'· Cup',r.champion === undefined ? 'entries only' : 'prizes verified');
  console.log('Transactions',r.transactions.length,'· paid wei',ledger.spent.toString(),'· maximum wei',ledger.maximum.toString());
}

async function main() {
  if (!process.argv[2]) throw Error();
  const r = load(process.argv[2]);
  await verify(client(process.argv[3]),r);
}
main().catch(() => {
  console.error('Verification stopped at ' + stage + '. Check the public receipt and historical Sepolia RPC availability.');
  process.exitCode = 1;
});
