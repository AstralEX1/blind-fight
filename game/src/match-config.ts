// pending owner decision: seconds, unchanged from the current match flow.
export const LIVE_BATTLE_TIMEOUT_S = 45;
export const COMBAT_DRAFT_TIMEOUT_S = 12;

// pending owner decision: only advertise encrypted scoring when it is real.
export const BOT_PRACTICE_LABEL = {
  chain: 'Bot practice - fights are reported by your browser - scoring runs on the encrypted ledger',
  simulated: 'Bot practice - fights are reported by your browser - scoring runs on the local practice ledger',
} as const;

export function cardRule(text: string, kind: keyof typeof BOT_PRACTICE_LABEL): string {
  return kind === 'simulated' ? text.replace('flipped on chain', 'flipped locally') : text;
}
