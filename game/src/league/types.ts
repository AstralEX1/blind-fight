// The public league is independent of both the room replay and D5's encrypted Mission Cup.
export const RULES = { win: 10, loss: 6, dailyPairLimit: 3, seats: 30, playerPrizes: 10, clanPrizes: 3 } as const;
export const TIERS = [
  { name: 'Rookie', at: 0 }, { name: 'Bronze', at: 30 }, { name: 'Silver', at: 100 },
  { name: 'Gold', at: 250 }, { name: 'Diamond', at: 500 }, { name: 'Master', at: 1000 },
];
export interface Standing {
  id: number; name: string; cups: number; wins: number; losses: number; draws: number; rank: number;
}
export interface Fighter extends Standing { queued?: boolean; clanId: number | null; clan: string | null; equipped: number }
export interface Clan extends Standing { count: number; banners: number }
export interface Prize { season: string; kind: 'player' | 'clan'; rank: number; id: number; name: string; cups: number }
export interface FighterProfile {
  player: Fighter;
  prizes: Prize[];
  sealed?: { played: number; wins: number };
  career: { wins: number; losses: number; draws: number; bestCups: number };
  /** Net change to the current clan's cups this season, including losses at the clan's own floor. */
  contribution: number;
  /** Older receipts used a name that more than one clan has held. Those changes were omitted. */
  contributionPartial?: true;
}
export type LeagueAction =
  | { op: 'view'; search?: string; clanId?: number; fighterId?: number }
  | { op: 'rename'; name: string }
  | { op: 'create'; name: string }
  | { op: 'join'; clanId: number }
  | { op: 'leave' }
  | { op: 'equip'; enabled: boolean }
  // S6 Secret League: bind the burner address (EIP-191 over walletMessage(nonce)) to this profile. Permanent.
  | { op: 'wallet'; address: string; signature: string; nonce: string };
/** Text the burner signs with EIP-191 personal_sign. The nonce is this connection's identity challenge. */
export const walletMessage = (nonce: string) => `BLIND FIGHT / secret league / wallet / v1 / ${nonce}`;
/** Secret League jackpot in in-game Gems (no cash value). Faction ids 0, 1, 2. */
export interface JackpotResult {
  awards: { address: string; reason: 'faction' | 'overall'; faction: 0 | 1 | 2 | null; amount: number }[];
}
export interface Standings {
  waiting?: number;
  extension?: unknown;
  season: string; ends: number; now: number;
  me: Fighter; players: Fighter[]; clans: Clan[];
  fighter?: FighterProfile;
  detail: { clan: Clan; members: Fighter[]; banners: Prize[] } | null;
  prizes: Prize[]; podium: Prize[];
  recent: { rival: string; result: string; delta: number; reason: string }[];
  /** S6: the linked burner address (lowercase) and the in-game Gems balance. */
  wallet?: string | null;
  gems?: number;
}
export interface CupResult {
  extension?: unknown;
  season: string; delta: number; cups: number; clan: string | null; clanDelta: number;
  result: 'win' | 'loss' | 'draw' | 'unranked';
  reason: 'settled' | 'forfeit' | 'void' | 'friendly' | 'limit' | 'offline';
}
export type LeagueRequest =
  | { t: 'identify' }
  | { t: 'proof'; publicKey: string; signature: string }
  | { t: 'league'; action: LeagueAction };
export type LeagueReply =
  | { t: 'challenge'; nonce: string }
  | { t: 'league'; board: Standings }
  | { t: 'league-error'; message: string }
  | { t: 'cups'; matchId: string; award: CupResult };
