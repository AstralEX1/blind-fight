// Separate Sepolia tournament. The League DB and its room winners never cross this boundary.
import { isAddressEqual, parseAbi, zeroHash, type Abi, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';
import { sepolia } from 'viem/chains';
import gameAbi from '../chain/BlindFight.abi.json';
import { cleanStake, quote, type Stake } from './types';

export const arenaAbi = parseAbi([
  'function GAME() view returns (address)',
  'function CUP() view returns (address)',
  'function duels(uint256) view returns (uint8 phase,uint16 stake,uint16 roll,address winner,bytes32 handle,uint256 prize)',
  'function threshold(uint16 stake) pure returns (uint16)',
  'function balanceOf(address) view returns (uint256)',
  'function jackpot() view returns (uint256)',
  'function seasonPool() view returns (uint256)',
  'function pending() view returns (uint256)',
  'function hasClaimed(address) view returns (bool)',
  'function propose(uint256,uint16)',
  'function cancel(uint256)',
  'function accept(uint256,uint16)',
  'function resolve(uint256)',
  'function settle(uint256,uint16,bytes)',
  'function claimSeason(address)',
]);
const cupAbi = parseAbi([
  'function settled() view returns (bool)',
  'function champion() view returns (bytes32)',
  'function clanOf(address) view returns (uint8)',
  'function clanId(uint8) view returns (bytes32)',
  'function ENDS_AT() view returns (uint64)',
  'function FIRST_MATCH() view returns (uint256)',
]);
export interface Tournament { arena: Address; cup: Address; game: Address; rpcUrl?: string }
export interface D5Match { mode: number; phase: number; seatA: Address; seatB: Address; reportsDone: number; openedAt: bigint; outcome: number }
export type ArenaAction = 'propose' | 'accept' | 'cancel' | 'resolve' | 'settle' | 'claimSeason' | 'abort';
export type ProofReader = (handle: Hex) => Promise<{ roll: bigint; proof: Hex }>;
export const DUEL = { None:0, Offered:1, Locked:2, Revealing:3, Paid:4, Refunded:5 } as const;
const D5 = { Waiting:1, Active:2, Settled:4, Aborted:5 } as const;

export async function inspectDuel(rpc: PublicClient, cfg: Tournament, id: bigint, member?: Address, minBlock = 0n) {
  if (id <= 0n || id >= 1n << 256n || await rpc.getChainId() !== sepolia.id) throw Error('Check Sepolia and the match number.');
  const block = await rpc.getBlock({ blockTag: 'latest' });
  if (block.number < minBlock) throw Error('RPC is catching up. Check again.');
  const blockNumber = block.number;
  const at = {address:cfg.arena, abi:arenaAbi, blockNumber};
  const cup = {address:cfg.cup, abi:cupAbi, blockNumber};
  const game = {address:cfg.game, abi:gameAbi as Abi, blockNumber};
  const [source, event, version, raw, match, jackpot, pool, end, first, join, report] = await Promise.all([
    rpc.readContract({...at,functionName:'GAME'}),
    rpc.readContract({...at,functionName:'CUP'}),
    rpc.readContract({...game,functionName:'RULESET_VERSION'}),
    rpc.readContract({...at,functionName:'duels',args:[id]}),
    rpc.readContract({...game,functionName:'getMatch',args:[id]}) as Promise<D5Match>,
    rpc.readContract({...at,functionName:'jackpot'}),
    rpc.readContract({...at,functionName:'seasonPool'}),
    rpc.readContract({...cup,functionName:'ENDS_AT'}),
    rpc.readContract({...cup,functionName:'FIRST_MATCH'}),
    rpc.readContract({...game,functionName:'JOIN_WINDOW'}) as Promise<bigint>,
    rpc.readContract({...game,functionName:'REPORT_WINDOW'}) as Promise<bigint>,
  ]);
  if (!isAddressEqual(source,cfg.game) || !isAddressEqual(event,cfg.cup) || Number(version)!==5 ||
    match.mode !== 2 || id < first) throw Error('Expected a D5 PvP match in this Mission Cup.');
  const [phase, amount, roll, winner, handle, prize] = raw;
  const stake = cleanStake(amount);
  if (phase > DUEL.Refunded || (phase !== DUEL.None && !stake) ||
    (phase >= DUEL.Locked && handle === zeroHash)) throw Error('Unexpected duel state.');
  const [clanA,clanB,balance,settled,pending] = await Promise.all([
    rpc.readContract({...cup,functionName:'clanOf',args:[match.seatA]}),
    rpc.readContract({...cup,functionName:'clanOf',args:[match.seatB]}),
    member && rpc.readContract({...at,functionName:'balanceOf',args:[member]}),
    rpc.readContract({...cup,functionName:'settled'}),
    rpc.readContract({...at,functionName:'pending'}),
  ]);
  const threshold = stake ? await rpc.readContract({...at,functionName:'threshold',args:[stake]}) : 0;
  if (threshold !== quote(stake).threshold) throw Error('The published odds have changed.');
  const actions: ArenaAction[] = [];
  const cutoff = match.openedAt + (match.phase === D5.Waiting ? join : report);
  const open = match.phase === D5.Waiting && block.timestamp <= cutoff && block.timestamp < end && !!clanA && !!clanB && clanA !== clanB;
  if (member) {
    if (phase===DUEL.None && open && isAddressEqual(match.seatA,member)) actions.push('propose');
    if (phase===DUEL.Offered && isAddressEqual(match.seatA,member)) actions.push('cancel');
    if (phase===DUEL.Offered && open && isAddressEqual(match.seatB,member) && balance! >= BigInt(stake)) actions.push('accept');
    if (phase===DUEL.Locked) {
      if (match.phase === D5.Aborted || match.phase === D5.Settled) actions.push('resolve');
      else if ((match.phase === D5.Waiting || (match.phase === D5.Active && match.reportsDone < 6)) && block.timestamp > cutoff) actions.push('abort');
    }
    if (phase===DUEL.Revealing) actions.push('settle');
    if (settled && pending===0n && !await rpc.readContract({...at,functionName:'hasClaimed',args:[member]})) {
      const slot = await rpc.readContract({...cup,functionName:'clanOf',args:[member]});
      const champion = await rpc.readContract({...cup,functionName:'champion'});
      if (slot && (champion===zeroHash || champion===await rpc.readContract({...cup,functionName:'clanId',args:[slot]})))
        actions.push('claimSeason');
    }
  }
  const released = phase===DUEL.Paid || phase===DUEL.Revealing;
  if (released && (match.phase!==D5.Settled || !match.outcome ||
      !isAddressEqual(winner,match.outcome===1 ? match.seatA : match.seatB))) throw Error('Winner does not match the D5 settlement.');
  return { id, phase, stake, winner, handle, prize, jackpot, pool, balance, threshold, member, actions, blockNumber,
    roll: phase===DUEL.Paid ? roll : null, bonus: phase===DUEL.Paid && roll < threshold ? prize : 0n };
}
export type DuelView = Awaited<ReturnType<typeof inspectDuel>>;

export async function publicRoll(rpc: PublicClient, cfg: Tournament, handle: Hex) {
  // Import the worker and SDK only for an explicit decryption request, never at lobby start.
  const {initFhe,publicDecrypt} = await import('../chain/sdk/fhe');
  const fhe = initFhe({publicClient:rpc,rpcUrl:cfg.rpcUrl,offloadWorker:false});
  try {
    const result = await publicDecrypt(fhe,[handle],{timeoutMs:30000});
    return {roll:result.clearValues[handle],proof:result.decryptionProof};
  } finally { fhe.sdk.dispose(); }
}

// Exactly one transaction per explicit action. A lost response is reconciled by inspecting
// the original match again. Never retry a write on a timer or import a room verdict.
export async function submitDuel(rpc: PublicClient, wallet: WalletClient, cfg: Tournament, expected: DuelView,
  action: ArenaAction, amount: Stake, decrypt: ProofReader = h => publicRoll(rpc,cfg,h)) {
  const {account,chain} = wallet;
  if (!account || !chain || chain.id !== sepolia.id || await wallet.getChainId() !== sepolia.id ||
      !expected.member || !isAddressEqual(account.address,expected.member)) throw Error('Check the player and network.');
  const fresh = await inspectDuel(rpc,cfg,expected.id,account.address,expected.blockNumber);
  if (!expected.actions.includes(action) || !fresh.actions.includes(action) || fresh.stake !== expected.stake ||
    fresh.handle !== expected.handle || fresh.phase !== expected.phase) throw Error('Duel changed. Refresh before confirming.');
  if ((action==='propose' || action==='accept') && (!cleanStake(amount) || fresh.balance! < BigInt(amount) ||
    (action==='accept' && amount !== fresh.stake))) throw Error('Check the agreed stake.');
  const id = fresh.id;
  const request = {address:cfg.arena,abi:arenaAbi as Abi,account,chain};
  let args: readonly unknown[] = [id];
  if (action==='propose' || action==='accept') args = [id,amount];
  if (action==='claimSeason') args = [account.address];
  if (action==='abort') {
    request.address = cfg.game;
    request.abi = gameAbi as Abi;
  }
  if (action==='settle') {
    const {roll,proof} = await decrypt(fresh.handle);
    if (roll < 0n || roll >= 65536n || !proof || proof==='0x') throw Error('Roll proof unavailable.');
    args = [id,Number(roll),proof];
  }
  const simulation = await rpc.simulateContract({...request,functionName:action,args});
  const hash = await wallet.writeContract(simulation.request);
  const receipt = await rpc.waitForTransactionReceipt({hash});
  if (receipt.status !== 'success') throw Error('Transaction reverted.');
  return {hash,block:receipt.blockNumber};
}
