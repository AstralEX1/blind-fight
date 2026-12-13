import { noTints, type Look } from '../render/alien/cosmetics';

export { solarCrownPreview } from '../render/stickman/solar-crown';

let equipped = false;

/** Update from the current league profile. No unlock is stored in the builder. */
export function setSolarCrown(enabled: boolean): void {
  equipped = enabled;
}

/** Apply to the base look when the arena sets up a fight. In a room, pass the
 * server's equipment flag for each seat, including after a team-colour reroll. */
export function seasonLook(look: Look, enabled = equipped): Look {
  if (!enabled) return look.solarCrown ? { ...look, solarCrown: false } : look;
  return {
    skin: look.skin, finish: look.finish, solarCrown: true, hat: 'crown', back: 'cape', hands: 'bracelet',
    face: 'none', mouth: 'none', body: 'none', tint: noTints(),
  };
}
