// pending owner decision: seconds, unchanged from the current match flow.
export const LIVE_BATTLE_TIMEOUT_S = 45;
export const COMBAT_DRAFT_TIMEOUT_S = 25;

// pending owner decision: only advertise encrypted scoring when it is real.
// Wording limits (Sol review of the contracts, P2-2): a bot match is practice and browser-attested: this browser
// reports the fights. The chain gives on-chain randomness, sealed cards and KMS-verified scoring, not a proof of combat.
export const BOT_PRACTICE_LABEL = {
  chain: 'Sepolia bot match (practice, browser-attested): your browser reports the fights; deals, sealed cards and scoring run on the encrypted contract',
  simulated: 'Practice, not on chain: your browser reports the fights; deals and scoring run on a local simulated ledger',
} as const;

/** PvP label: until the chain ledger exists the PvP match runs on the SIMULATED ledger, and every screen says so. */
export const PVP_LABEL = {
  chain: 'PvP - both players sign every round report - scoring runs on the encrypted ledger',
  simulated: 'PvP practice - both players sign every round report - scoring runs on the SIMULATED ledger (nothing on chain; PvP on Sepolia needs the gas sponsor)',
} as const;

export function cardRule(text: string, kind: keyof typeof BOT_PRACTICE_LABEL): string {
  return kind === 'simulated' ? text.replace('flipped on chain', 'flipped locally') : text;
}
