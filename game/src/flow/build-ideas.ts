import type { StarterId } from '../sim/starters';

interface Idea {
  name: string;
  powers: readonly [string, string];
  mission: string;
}

// Examples in draft order. They only point to real cards in the library.
// A hand may offer different cards in the same family.
export const BUILD_IDEAS: Record<StarterId, readonly [Idea, Idea]> = {
  fists: [
    { name:'Rushdown', powers:['upg_sprinter','upg_haymaker'], mission:'mis_brawler' },
    { name:'Counter', powers:['upg_quick_shield','upg_shockwave'], mission:'mis_reversal' },
  ],
  sword: [
    { name:'Bruiser', powers:['upg_knockout','upg_huge'], mission:'mis_ring_out' },
    { name:'Duelist', powers:['upg_leech','upg_mirror'], mission:'mis_riposte' },
  ],
  pistol: [
    { name:'Hot Lead', powers:['upg_big_mag','upg_burn'], mission:'mis_flawless' },
    { name:'Skirmish', powers:['upg_blink','upg_quick_reload'], mission:'mis_extremes' },
  ],
  sniper: [
    { name:'Tank Sniper', powers:['upg_huge','upg_railgun'], mission:'mis_flawless' },
    { name:'Air Sniper', powers:['upg_double_jump','upg_homing'], mission:'mis_trick_shot' },
  ],
};
