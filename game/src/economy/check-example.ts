// Public checks for the two recorded CPU duels. No wallet, provider from the receipt or private decryption.
// Events prove what D5 accepted. Reproducing the simulation is a separate check in scripts/arena-replay.ts.
import {
  encodePacked, isAddressEqual, keccak256, parseAbi, toHex, zeroAddress, zeroHash,
  type Address, type Hex, type PublicClient,
} from 'viem';
import { sepolia } from 'viem/chains';
import { quote } from './types';

const game = '0xaD0CC4A0b0EF11CB869F211AC33EA63Bec88C58B';
const arena = '0xD322c09EA9c95Bebf195A16EEB51e37BA26AE670';
const cup = '0x6f1A780d42b234163D1044c30f49b500867d123F';
const acl = '0xf0Ffdc93b7E186bC2f8CB3dAA75D86d1930A433D';
const fromBlock = 12326012n; // Mission Cup deployment
const events = parseAbi([
  'event MatchCreated(uint256 indexed id, uint8 mode, address indexed seatA, address indexed seatB)',
  'event MatchJoined(uint256 indexed id, address indexed seatB)',
  'event PublicDealsPublished(uint256 indexed id, uint32 seed)',
  'event ReportAccepted(uint256 indexed id, uint8 round, uint8 winner, bytes32 killsHash)',
  'event MatchFinalized(uint256 indexed id, bytes32 outcomeHandle)',
  'event MatchSettled(uint256 indexed id, uint8 outcome, address winner)',
  'event PublicDecryptionVerified(bytes32[] handles, bytes values)',
  'event Locked(uint256 indexed id, uint16 indexed stake, bytes32 handle)',
  'event Revealing(uint256 indexed id, address indexed winner, uint256 base, uint256 prize, bytes32 indexed handle)',
  'event Paid(uint256 indexed id, address indexed winner, uint16 roll, uint256 indexed bonus)',
  'event Refunded(uint256 indexed id)',
  'event Entered(uint256 indexed id, address indexed member, bytes32 indexed clan)',
  'event Closed(bytes32 handle)',
  'event Settled(bytes32 indexed champion)',
  'event SeasonPrize(address indexed member, bytes32 indexed champion, uint256 indexed points)',
]);
const access = { address: acl, abi: parseAbi([
  'function isAllowed(bytes32,address) view returns (bool)',
  'function isAllowedForDecryption(bytes32) view returns (bool)',
]) } as const;
const points = { address: arena, abi: parseAbi([
  'function threshold(uint16) view returns (uint16)',
  'function seasonBudget() view returns (uint256)',
  'function balanceOf(address) view returns (uint256)',
]) } as const;
const season = { address: cup, abi: parseAbi([
  'function clanId(uint8) view returns (bytes32)',
  'function settled() view returns (bool)',
  'function champion() view returns (bytes32)',
]) } as const;

type Example = {
  chainId: number; game: Address; arena: Address; cup: Address; acl: Address; seats: [Address,Address];
  matchId: number; publicSeed: number; simulationSeed: number; outcome: number; stake: number;
  handle: Hex; initialJackpot: number; threshold?: number; roll?: number; bonus?: number;
  champion?: Hex; finalBalances?: number[]; matchBalances: number[];
  transactions: {hash:Hex; block:number}[];
  reports: {round:number; winner:number; killsHash:Hex; count:number}[];
  fights: {winner:number; words:number[]}[];
};
type Result = {
  rounds: number; lockedBlock: number; revealBlock: number; paidBlock: number;
  roll: number | null; prize: number; championSlot: number | null; awards: number[];
};
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Unconfirmed receipt');
}
function one<T>(rows: T[]): T { check(rows.length === 1); return rows[0]; }
const call = { allowFailure:false, multicallAddress: sepolia.contracts.multicall3.address } as const;

async function verify(rpc: PublicClient, r: Example): Promise<Result> {
  check(r.chainId === sepolia.id && [8,10].includes(r.matchId) && r.stake === 100);
  check(isAddressEqual(r.game,game) && isAddressEqual(r.arena,arena) && isAddressEqual(r.cup,cup) && isAddressEqual(r.acl,acl));
  check(r.seats.length === 2 && r.reports.length === 6 && r.fights.length === 6 && r.handle !== zeroHash);
  check(r.transactions.length > 0 && r.transactions.length <= 72 && await rpc.getChainId() === sepolia.id);
  const id = BigInt(r.matchId), [a,b] = r.seats;
  const toBlock = BigInt(r.transactions.at(-1)!.block);
  check(toBlock >= fromBlock && toBlock < fromBlock + 1000n);
  const included = new Map(r.transactions.map(tx => [tx.hash, BigInt(tx.block)]));
  // One bounded event query instead of polling individual receipts. Bind evidence to the listed hashes.
  const history = await rpc.getLogs({address:[game,arena,cup],events,fromBlock,toBlock,strict:true});
  const logs = history.filter(e => included.get(e.transactionHash) === e.blockNumber);
  const here = (address: Address) => logs.filter(e => isAddressEqual(e.address,address));
  const match = (address: Address) => here(address).filter(e => 'id' in e.args && e.args.id === id);
  const d5 = match(game), duels = match(arena), entries = match(cup).filter(e => e.eventName === 'Entered');
  function proven(source: Address, hash: Hex, handle: Hex, value: number) {
    const proofs = here(source).filter(e => e.eventName === 'PublicDecryptionVerified');
    const proof = one(proofs.filter(e => e.transactionHash === hash)).args;
    check(proof.handles.length === 1 && proof.handles[0] === handle && proof.values === toHex(value,{size:32}));
  }

  const created = one(d5.filter(e => e.eventName === 'MatchCreated'));
  const joined = one(d5.filter(e => e.eventName === 'MatchJoined'));
  const lock = one(duels.filter(e => e.eventName === 'Locked'));
  const score = one(d5.filter(e => e.eventName === 'MatchFinalized'));
  const settled = one(d5.filter(e => e.eventName === 'MatchSettled'));
  check(created.args.mode === 2 && isAddressEqual(created.args.seatA,a) && isAddressEqual(created.args.seatB,b));
  check(lock.args.stake === r.stake && lock.args.handle === r.handle && lock.blockNumber < joined.blockNumber);
  check(isAddressEqual(joined.args.seatB,b) && one(d5.filter(e => e.eventName === 'PublicDealsPublished')).args.seed === r.publicSeed);
  const reports = d5.filter(e => e.eventName === 'ReportAccepted');
  check(reports.length === 6 && reports[5].blockNumber <= score.blockNumber && score.blockNumber <= settled.blockNumber);
  for (const [i, {args}] of reports.entries()) {
    const report = r.reports[i], fight = r.fights[i];
    check(args.round === i+1 && report.round === args.round && report.winner === args.winner && fight.winner === args.winner);
    check(fight.words.length === report.count && report.count <= 64 && args.killsHash === report.killsHash);
    // Solidity pads each element of abi.encodePacked(uint16[]) to a 32-byte word.
    const packed = encodePacked(fight.words.map(() => 'uint256' as const),fight.words.map(n => {
      check(Number.isInteger(n) && n >= 0 && n <= 65535);
      return BigInt(n);
    }));
    check(keccak256(packed) === args.killsHash);
  }
  const winner = r.outcome === 0 ? zeroAddress : r.seats[r.outcome-1];
  check(settled.args.outcome === r.outcome && isAddressEqual(settled.args.winner,winner));
  proven(game,settled.transactionHash,score.args.outcomeHandle,r.outcome);

  let roll: number | null = null, prize = 0;
  let revealBlock: bigint, paidBlock: bigint;
  const terms = quote(100);
  if (r.outcome) {
    const reveal = one(duels.filter(e => e.eventName === 'Revealing'));
    const paid = one(duels.filter(e => e.eventName === 'Paid'));
    revealBlock = reveal.blockNumber;
    paidBlock = paid.blockNumber;
    check(reveal.args.handle === r.handle && reveal.args.base === BigInt(terms.payout));
    check(isAddressEqual(reveal.args.winner,winner) && isAddressEqual(paid.args.winner,winner));
    roll = paid.args.roll;
    prize = Number(reveal.args.prize);
    check(prize === r.initialJackpot + terms.jackpot && r.roll === roll && r.threshold === terms.threshold);
    check(paid.args.bonus === (roll < terms.threshold ? reveal.args.prize : 0n) && r.bonus === Number(paid.args.bonus));
    proven(arena,paid.transactionHash,r.handle,roll);
  } else {
    revealBlock = paidBlock = one(duels.filter(e => e.eventName === 'Refunded')).blockNumber;
    check(r.roll == null && !r.bonus);
  }
  check(settled.blockNumber < revealBlock && revealBlock <= paidBlock);
  const sealed = async (blockNumber: bigint) => {
    const [owner,left,right,world] = await rpc.multicall({...call,blockNumber,contracts:[
      {...access,functionName:'isAllowed',args:[r.handle,arena]},
      {...access,functionName:'isAllowed',args:[r.handle,a]},
      {...access,functionName:'isAllowed',args:[r.handle,b]},
      {...access,functionName:'isAllowedForDecryption',args:[r.handle]},
    ]});
    check(owner && !left && !right && !world);
  };
  // Snapshots bound the hold at acceptance, after all six reports and after score proof, before reveal.
  await Promise.all([sealed(lock.blockNumber),sealed(score.blockNumber),sealed(settled.blockNumber)]);
  const [visible, threshold] = await rpc.multicall({...call,blockNumber:revealBlock,contracts:[
    {...access,functionName:'isAllowedForDecryption',args:[r.handle]},
    {...points,functionName:'threshold',args:[100]},
  ]});
  check(visible === !!r.outcome && threshold === terms.threshold);
  const accounts = [a,b].map(member => ({...points,functionName:'balanceOf',args:[member]} as const));
  const balances = await rpc.multicall({...call,blockNumber:paidBlock,contracts:accounts});
  check(balances.every((n,i) => Number(n) === r.matchBalances[i]));

  const [closed, champion, first, second] = await rpc.multicall({...call,blockNumber:toBlock,contracts:[
    {...season,functionName:'settled'}, {...season,functionName:'champion'},
    {...season,functionName:'clanId',args:[1]}, {...season,functionName:'clanId',args:[2]},
  ]});
  const clans = [first,second];
  check(entries.length === 2 && entries.every(e => clans.includes(e.args.clan)));
  const memberClans = [a,b].map(member => one(entries.filter(e => isAddressEqual(e.args.member,member))).args.clan);
  check(memberClans[0] !== memberClans[1]);
  const awards: number[] = [];
  let championSlot: number | null = null;
  check(closed === (r.champion !== undefined) && closed === (r.finalBalances !== undefined));
  if (closed) {
    const final = one(here(cup).filter(e => e.eventName === 'Settled'));
    const draw = one(here(cup).filter(e => e.eventName === 'Closed'));
    check(final.args.champion === champion && champion === r.champion);
    championSlot = clans.indexOf(champion)+1;
    check(championSlot > 0 || champion === zeroHash);
    proven(cup,final.transactionHash,draw.args.handle,championSlot);
    const prizes = here(arena).filter(e => e.eventName === 'SeasonPrize');
    check(prizes.length === (championSlot ? 1 : 2));
    const [budget,left,right] = await rpc.multicall({...call,blockNumber:toBlock,contracts:[
      {...points,functionName:'seasonBudget'},accounts[0],accounts[1],
    ]});
    check(Number(left) === r.finalBalances![0] && Number(right) === r.finalBalances![1] && left+right === 2000n);
    for (const [i,member] of [a,b].entries()) {
      if (championSlot && memberClans[i] !== champion) { awards.push(0); continue; }
      const credit = one(prizes.filter(e => isAddressEqual(e.args.member,member))).args;
      const tieShare = (budget+(memberClans[i] === first ? 1n : 0n))/2n;
      check(credit.champion === champion && credit.points === (championSlot ? budget : tieShare));
      awards.push(Number(credit.points));
    }
  }
  return {rounds:reports.length,lockedBlock:Number(lock.blockNumber),revealBlock:Number(revealBlock),
    paidBlock:Number(paidBlock),roll,prize,championSlot,awards};
}

export async function checkExample(rpc: PublicClient, input: unknown): Promise<Result> {
  try { return await verify(rpc,input as Example); }
  catch { throw Error('Could not verify this receipt on Sepolia.'); }
}
