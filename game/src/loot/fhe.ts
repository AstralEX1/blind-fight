import { GEAR, type Gear } from './catalog';

/** Only the cosmetic choice crosses this boundary. No raw seed, card, pick or
 * hint is persisted in the chest. The D5 contract grants bot deals to seat A. */
export interface ChestDraw { readonly legendary: number; readonly bonus: number }
export interface DrawSource {
  kind: 'chain' | 'simulated';
  readonly chestDraw?: ChestDraw;
  onPrivateHit?(listener: (draw: ChestDraw) => void): () => void;
}
export interface Seal { source: 'deal' | 'hit'; finish: string }

// Fixed order, independent of catalogue sorting and future additions. Power-of-two
// pools let independent bits of the private deal choose without modulo bias.
const LEGENDARY = ['solstice', 'aurora'];
const BONUS = ['taxi', 'surf', 'voltage', 'sakura', 'starlight', 'prism', ...LEGENDARY];

export function sealedFinish(seal?: Seal): Gear | undefined {
  if (!seal || typeof seal.finish !== 'string') return;
  const group = seal.source === 'deal' ? LEGENDARY : seal.source === 'hit' ? BONUS : [];
  if (group.includes(seal.finish)) return GEAR.get('finish:' + seal.finish);
}

export function dealSeal(ledger: DrawSource): Seal | undefined {
  const draw = ledger.kind === 'chain' ? ledger.chestDraw : undefined;
  if (draw && LEGENDARY[draw.legendary]) return { source: 'deal', finish: LEGENDARY[draw.legendary] };
}

/** D5 _scoreKill computes the match against the encrypted weakness. Only a
 * positive private hint can trigger the extra chest, once per match. A miss,
 * a missing decryption or a local reconstruction can never substitute for it.
 * Late decrypts stay with the match that started them, even on a rematch. */
export function onSecretHit(ledger: DrawSource, grant: (seal: Seal) => void): () => void {
  if (ledger.kind !== 'chain' || !ledger.onPrivateHit) return () => {};
  return ledger.onPrivateHit(draw => {
    if (BONUS[draw.bonus]) grant({ source: 'hit', finish: BONUS[draw.bonus] });
  });
}
