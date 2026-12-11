// pending owner decision: seconds, unchanged from the current match flow.
export const LIVE_BATTLE_TIMEOUT_S = 45;
export const COMBAT_DRAFT_TIMEOUT_S = 12;

// pending owner decision: only advertise encrypted scoring when it is real.
export const BOT_PRACTICE_LABEL = {
  chain: 'Bot practice - fights are reported by your browser - scoring runs on the encrypted ledger',
  simulated: 'Bot practice - fights are reported by your browser - scoring runs on the local practice ledger',
} as const;

/** PvP label: until the chain ledger exists the PvP match runs on the SIMULATED ledger, and every screen says so. */
export const PVP_LABEL = {
  chain: 'PvP - both players sign every round report - scoring runs on the encrypted ledger',
  simulated: 'PvP - both players sign every round report - scoring runs on the SIMULATED ledger (practice, nothing on chain)',
} as const;

export function cardRule(text: string, kind: keyof typeof BOT_PRACTICE_LABEL): string {
  return kind === 'simulated' ? text.replace('flipped on chain', 'flipped locally') : text;
}
