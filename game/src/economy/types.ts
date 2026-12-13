// Play points only. Room balances are unrelated to the contract tournament.
export const STARTING_POINTS = 1_000;
export const STAKES = [0, 50, 100, 200] as const;
export type Stake = typeof STAKES[number];
export const DRAW_SIZE = 65_536;
const thresholds = { 0: 0, 50: 573, 100: 983, 200: 1310 } as const;
export function cleanStake(value: unknown): Stake {
  return STAKES.find(stake => stake === value) ?? 0;
}
export function quote(stake: Stake) {
  const pot = stake * 2;
  // Each allowed pot is a multiple of 100. Nothing rounds away.
  const slice = pot / 100;
  return { pot, payout: pot - 3 * slice, jackpot: slice, season: 2 * slice, threshold: thresholds[stake] };
}
export type ArenaResult = 'paid' | 'forfeit' | 'refund' | 'unmatched' | 'ineligible' | 'unavailable' | 'recovered';
export interface ArenaReceipt {
  result: ArenaResult;
  stake: Stake;
  net: number;
  balance: number;
  roll: number | null;
  bonus: number;
}
export interface ArenaBalance {
  available: number;
  reserved: number;
  jackpot: number;
  seasonPool: number;
  fighterPool: number;
  clanPool: number;
  prizes: { season: string; kind: 'player' | 'clan'; rank: number; amount: number }[];
  recent: (ArenaReceipt & { matchId: string })[];
}
