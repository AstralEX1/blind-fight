// Bot-vs-bot drop smoke (standard rules, Medium bots): completion, drop mix and kill shares by held weapon.
// Run from game/: npx tsx scripts/weapon-mix-smoke.ts [battles]
import { DT, WEAPONS, baseStats, isMeleeWeapon, type WeaponId } from '../src/sim/constants';
import { Bot, BOT_PRESETS } from '../src/sim/bot';
import { makeBattleWorld, BATTLE_TIMEOUT_S } from '../src/sim/fight-runner';
import { step } from '../src/sim/world';
import { WORLDS } from '../src/sim/worlds';

const battles = Number(process.argv[2] ?? 400);
const maps = WORLDS.flatMap(w => w.maps);
const spawned = new Map<string, number>(), picked = new Map<string, number>(), killsBy = new Map<string, number>();
const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
let timeouts = 0, totalT = 0, errors = 0;
for (let i = 0; i < battles; i++) {
  const map = maps[i % maps.length];
  const w = makeBattleWorld(map, [baseStats(), baseStats()], 9000 + i, 1 + (i % 6));
  const bots = [new Bot(0, i * 2 + 1, BOT_PRESETS.normal), new Bot(1, i * 2 + 2, BOT_PRESETS.normal)];
  const seen = new Set<number>();
  try {
    let n = 0;
    for (; n < Math.round(BATTLE_TIMEOUT_S / DT); n++) {
      const ev = step(w, [bots[0].think(w, DT), bots[1].think(w, DT)]);
      for (const g of w.guns) if (!seen.has(g.id)) { seen.add(g.id); add(spawned, g.kind); }
      for (const e of ev) {
        if (e.t === 'pickup') add(picked, e.weapon);
        // Weapon in the killer's hand at the death (not always the damage source, e.g. after a turret deploy).
        if (e.t === 'death') add(killsBy, e.selfOut ? 'self-out' : String(w.players[e.by]?.weapon ?? 'none'));
      }
      if (!w.players[0].alive || !w.players[1].alive) break;
    }
    totalT += n * DT;
    if (w.players[0].alive && w.players[1].alive) timeouts++;
  } catch (err) { errors++; if (errors < 3) console.error(err); }
}
const weaponDrops = [...spawned].filter(([k]) => k in WEAPONS) as [WeaponId, number][];
const all = weaponDrops.reduce((s, [, n]) => s + n, 0);
const melee = weaponDrops.filter(([k]) => isMeleeWeapon(k)).reduce((s, [, n]) => s + n, 0);
console.log(JSON.stringify({ battles, errors, timeouts, avgBattleS: +(totalT / battles).toFixed(1), weaponDrops: all, meleeShare: +(melee / all).toFixed(3) }));
const top = (m: Map<string, number>) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]));
console.log('spawned', JSON.stringify(top(spawned)));
console.log('picked', JSON.stringify(top(picked)));
console.log('kill holder weapon', JSON.stringify(top(killsBy)));
