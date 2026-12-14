import { practiceStats } from '../sim/builds';
import { baseStats, BLOCK, COLS, EDGE, GUN, ITEM, MECH, MOVE, PROP, PUNCH, ROWS, TILE, WEAPONS, type WeaponId } from '../sim/constants';
import { FIELD, fieldsOf, wellAt, WIND } from '../sim/fields';
import { K, type MapData, type MapRules } from '../sim/map';
import { firstDrop } from '../sim/weapons';
import { makeWorld } from '../sim/world';
import { WORLDS } from '../sim/worlds';

function escapeText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const nameOf = (value: string) => escapeText(value.toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase()));
const loss = (hp: number) => `<strong class="bf-cost">−${hp} HP</strong>`;

// A reading cue for each layout. The names, order, first drops and drawings come from the rotation itself.
const mapNotes: Record<string, string> = {
  Meadow: 'Two pits flank the central island. Short ledges sit above each gap.',
  Church: 'Climb the narrow shafts to cross the central tower.',
  Haystacks: 'Bales can slide off the shelves. The middle stack moves too.',
  'Mushroom Hill': 'The springs at the pit edges launch you to the upper ledges.',
  Canopy: 'Drop through the middle ledges to reach the island below.',
  'Trapdoor Derby': 'Both hatches lead to the same lower corridor.',
  Lianas: 'Climb the trunks or drop through the rope bridge.',
  Sinkhole: 'Each half of the pit leads to the opposite treetop.',
  Hollow: 'High walls catch a slide. Climb them for a shortcut to the top.',
  Snow: 'Both fighters start high. The lower ice floes get smaller.',
  Crystals: 'Short icy pillars split the floor. Watch the gaps between them.',
  Whiteout: 'The central pillars shelter you from gusts.',
  Drift: 'Wind pushes hardest in the air. Leave room to land on each floe.',
  Depot: 'Shove a stack to open the floor. The long crates overhead can fall.',
  Sandbridge: 'Long crates cover the pits. Moving one opens a gap.',
  Stacks: 'Big crates form steps. The small boxes on top can slide off.',
  Dynamite: 'Barrels sit on both levels. One blast can set off the next.',
  Quarry: `Fixed crates break after ${MECH.crateHp} shots. The floor has gaps on both sides.`,
  Assembly: 'The upper belts carry crates inwards. The floor pulls them out.',
  'High Five': 'Ride the lifts toward the middle, then jump to the side ledges.',
  'Laser Hall': 'Beams alternate between floors. Watch for two more overhead.',
  Press: 'The floor belts feed into the presses. The middle ledges stay clear.',
  'Twin Rotors': 'Both belts carry you under spinning bars. Jump to the wooden ledges.',
  Hailstorm: 'Falling crates pile up on the central roof and side ledges.',
  Footprints: 'The steps fall away. The floor underneath stays put.',
  Powder: 'Barrels fall with the crates. The center of the floor is open.',
  Collapse: 'The floor breaks up underfoot. Two moving lifts stay overhead.',
  Bookends: 'One hit shatters a glass wall, exposing the edge.',
  Rimfall: 'The low starting shelves end just before the central bridge.',
  Skycut: 'Climb the staggered ledges. There is no floor below the bridge.',
  Pendulum: 'The ball sweeps across the upper bridge. The floor runs underneath.',
  Sawmill: 'Two saws skim the floor and two circle above the ledges.',
  Drawbridge: 'The bridge crumbles under two swinging balls. The ends stay solid.',
  Gauntlet: 'Moving walls close in from both sides. A ball swings over the middle.',
  'Chain Sweep': 'The slabs swing in pairs. Watch their return across the flat floor.',
  Turnstile: 'When the red ledges vanish, a green wall closes the middle.',
  Pistons: 'The red floor opens beside the springs. The green platforms appear above.',
  Relay: 'The short red walls trade places with taller green ones.',
  Loopback: 'Side gates connect the ledges. The open pit leads to the sky.',
  Crossfire: 'A low gate exits high on the other side of the wall, and vice versa.',
  Pit: 'The basin fills first. Climb the side steps as the lava rises.',
  'Castle 2': 'Start below the main deck. Use the outside platforms to climb.',
  Caldera: 'Spikes guard the lower island. The high bridge stays dry.',
  Forge: 'Clear the spikes at the lip, then climb the stepping stones.',
  Balance: 'Short jumps help you land between the narrow towers.',
  Station: 'Use the side decks to reach the high central platform.',
  Singularity: 'The central well pulls you in. Its core absorbs shots.',
  Binary: 'Two wells circle the middle platform on opposite sides.',
  Wormhole: 'Fall through the bottom gate to reappear overhead. The top gate is exit only.',
};

const worldHints: Record<string, [string, (rules: MapRules) => string]> = {
  grass: ['Springs · Loose bales', () => 'Jump onto a spring for extra height. Loose bales move when you run into them.'],
  jungle: ['Drop-through ledges', () => 'Jump through wooden ledges or press down to drop. Shots travel through the wood too.'],
  frost: ['Ice · Wind', () => `Ice slows your turns. Gusts on Whiteout and Drift last ${WIND.gust}s and alternate direction. Stand within ${FIELD.windShelter} tiles of an upwind wall for shelter.`],
  canyon: ['Crates · Barrels', () => `Walk into loose crates to push them. A fast crate can deal up to ${PROP.hitMax} damage.`],
  factory: ['Belts · Lasers', () => `Conveyors carry fighters and crates. A thin line gives you ${PROP.laserWarn}s to dodge a beam (${loss(PROP.laserDamage)}).`],
  skyfall: ['Falling floors · Ring-outs', () => `Shaking tiles fall after ${PROP.crumbleShake}s. They can return after ${PROP.crumbleBack}s if the space is clear.`],
  castle: ['Swings · Saws', () => `Watch a full swing before crossing. Dodge saws (${loss(PROP.sawDamage)}) and swinging balls (${loss(PROP.ballDamage)}).`],
  switch: ['Phase blocks · Gates', rules => `Red starts solid. Red and green swap every ${rules.phasePeriod}s. Both fighters and shots can travel through gates.`],
  volcano: ['Lava · Spikes', rules => `Lava starts rising after ${rules.lava?.delay}s. Block to bounce off lava (−${EDGE.damageFraction * 100}% max HP) or spikes (${loss(MECH.spikeDamage)}) without losing health.`],
  orbit: ['Low gravity · Black holes', rules => `Gravity runs at ${rules.gravity * 100}%. Black holes bend shots and pull you in. Block before hitting the core (${loss(FIELD.wellDamage)}).`],
};

// Render a still of the initial state. Do not advance the sim or touch the active match.
const sketches = new WeakMap<MapData, string>();
function mapSketch(map: MapData): string {
  const saved = sketches.get(map);
  if (saved) return saved;
  const { props, players } = makeWorld(map, [baseStats(), baseStats()]);
  const paths = new Map<string, string>();
  const draw = (ink: string, path: string) => paths.set(ink, (paths.get(ink) ?? '') + path);
  const box = (x: number, y: number, w: number, h: number) => `M${x} ${y}h${w}v${h}h-${w}Z`;
  const dot = (x: number, y: number, r: number) => `M${x-r} ${y}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 -${2*r} 0Z`;
  const special: Record<number, string> = {
    [K.SPIKES]: 'power', [K.PHASE_R]: 'power', [K.PHASE_G]: 'gain', [K.SPRING]: 'gain',
    [K.ICE]: 'passive', [K.GLASS]: 'passive', [K.SOFT]: 'score', [K.CRATE]: 'score',
    [K.BELT_L]: 'cost', [K.BELT_R]: 'cost', [K.CRUMBLE]: 'cost',
  };
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS;) {
      const start = col;
      const kind = map.kind[row * COLS + col++];
      while (col < COLS && map.kind[row * COLS + col] === kind) col++;
      if (kind) draw(special[kind] ?? 'wall', box(start, row, col - start, kind === K.SOFT ? 0.55 : 1));
    }
  }
  for (const b of props.bodies) {
    const ink = b.kind === 'crusher' || b.kind === 'barrel' ? 'power' : 'score';
    draw(ink, box((b.x-b.hw)/TILE, (b.y-b.hh)/TILE, 2*b.hw/TILE, 2*b.hh/TILE));
  }
  let lines = '';
  const line = (x: number, y: number, endX: number, endY: number, ink = 'power') => {
    lines += `<path class="atlas-${ink}" stroke="currentColor" stroke-width=".48" d="M${x/TILE} ${y/TILE}L${endX/TILE} ${endY/TILE}"/>`;
  };
  for (const p of [...props.balls, ...props.slabs]) line(p.ax, p.ay, p.x, p.y);
  for (const p of [...props.balls, ...props.slabs, ...props.saws, ...props.lasers]) draw('power', dot(p.x/TILE, p.y/TILE, .84));
  for (const bar of props.bars) {
    const dx = Math.cos(bar.angle)*bar.hw, dy = Math.sin(bar.angle)*bar.hw;
    line(bar.x-dx, bar.y-dy, bar.x+dx, bar.y+dy);
  }
  const fields = fieldsOf(map);
  for (const pair of fields?.gates ?? []) for (const gate of [pair.a, pair.b]) {
    if (gate.vertical) line(gate.pos, gate.s0, gate.pos, gate.s1, 'passive');
    else line(gate.s0, gate.pos, gate.s1, gate.pos, 'passive');
  }
  for (const well of fields?.wells ?? []) {
    const center = wellAt(well, 0);
    draw('cost', dot(center.x/TILE, center.y/TILE, 1.2));
  }
  for (const player of players) draw('spawn', dot(player.x/TILE, player.y/TILE, .83));
  const svg = `<svg viewBox="0 0 ${COLS} ${ROWS}" aria-hidden="true" focusable="false">${lines}${[...paths].map(([ink, path]) =>
    `<path class="atlas-${ink}" fill="currentColor" d="${path}"/>`).join('')}</svg>`;
  sketches.set(map, svg);
  return svg;
}

function mapRow(map: MapData): string {
  const drop = firstDrop(map.name);
  const featured = drop === 'pistol' ? '' : ` <strong class="bf-power">${nameOf(WEAPONS[drop].name)} drops first.</strong>`;
  const edge = map.rules.fallOut ? ' <strong class="bf-cost">Ring-out</strong>' : '';
  return `<li>${mapSketch(map)}<div><b>${escapeText(map.name)}</b>${edge}<br>${escapeText(mapNotes[map.name] ?? '')}${featured}</div></li>`;
}

export function arenaDocs(): string {
  const worlds = [...WORLDS].sort((a, b) => a.tier - b.tier);
  const count = worlds.reduce((n, world) => n + world.maps.length, 0);
  return `<section><h3>${worlds.length} worlds · ${count} maps</h3>
    <p>Start in ${nameOf(worlds[0].name)}. Each round opens on the first map of a new world. You switch sides and maps between fights. White dots mark the spawns.</p>
    <p>Most arena edges bounce you back (−${EDGE.damageFraction * 100}% max HP). <strong class="bf-power">Block</strong> to bounce safely. On <strong class="bf-cost">Ring-out</strong> maps, leaving the screen costs a life even if you block.</p></section>
    ${worlds.map(world => {
      const hint = worldHints[world.id];
      const tag = hint ? ` <small>${escapeText(hint[0])}</small>` : '';
      const rule = hint ? hint[1](world.maps[0].rules) : escapeText(world.line);
      return `<details class="bf-atlas"><summary>${nameOf(world.name)}${tag}</summary>
        <p>${rule}</p><ul class="bf-atlas-maps">${world.maps.map(mapRow).join('')}</ul></details>`;
    }).join('')}`;
}

const gearNotes: Record<WeaponId, string> = {
  pistol: `Refills automatically after ${GUN.reload}s in standard fights.`,
  shotgun: 'One attack sends out a spread and pushes your fighter back.',
  sniper: 'A straight shot with a long wait between attacks.',
  uzi: 'Repeats while you hold attack.',
  minigun: 'Takes time to spin up and slows your movement.',
  rocket: 'Bursts on impact. Blocking stops the damage but leaves the push.',
  grenade: 'Bounces until its timer runs out.',
  sword: 'A swing can reflect incoming shots.',
  spear: 'Dash forward with each long thrust.',
  chainsaw: 'Hold attack for rapid cuts with very little push.',
  swordShield: 'Face incoming bullets to reduce their damage by 45%.',
  hammer: 'A slow swing launches your rival into the air.',
  club: 'A slow, armoured sweep that bats your rival sideways and cracks crates.',
  charm: 'Stand still for a moment to heal 14 HP. Any hit wastes the charge. A real weapon replaces it.',
  phalanx: 'A long jab behind a shield: frontal shots do half damage, frontal melee 70%.',
  venom: 'Throw a pouch that bursts into a poison cloud. Rivals inside keep burning.',
  axe: 'A wide armoured cleave. Part of the damage gets through a block or a shield.',
  flail: 'Whirl a spiked ball around you for a moment. You move slower while it spins.',
  storm: 'Mark the floor ahead: a lightning column follows, hurts and slows rivals and stops their shots.',
  summoner: 'Call two small imps that run at your rival. One hit of anything destroys an imp.',
  halberd: 'The longest melee reach. A slow chop whose hook pulls your rival toward you.',
  crossbow: 'One heavy bolt, then a long reload. It goes through a front guard and pins your rival briefly.',
  akimbo: 'Two pistols fire in turn, faster than one. Pick up a second pistol to get them.',
  akimboUzi: 'Two uzis spray while you hold attack. Pick up a second uzi to get them.',
  m4: 'A steady automatic rifle: fast, flat shots that stay accurate at range.',
  turret: 'Place it at your feet. It shoots at your rival while it can see them. Three hits or one melee hit break it. Cards do not change it.',
};

// Match the rules shown by the practice draft, including how multipliers stack.
function practiceSpeed(...cards: string[]): string {
  const speed = practiceStats(undefined, cards).speedMul;
  const delta = Math.round((speed - 1) * 10000) / 100;
  return `<strong class="${delta < 0 ? 'bf-cost' : 'bf-gain'}">${delta < 0 ? '−' : '+'}${Math.abs(delta)}%</strong>`;
}

export function combatDocs(): string {
  const gear = (Object.keys(WEAPONS) as WeaponId[]).map(id =>
    `<dt>${nameOf(WEAPONS[id].name)}</dt><dd>${escapeText(gearNotes[id])}</dd>`);
  return `<section><h3>Movement</h3>
    <p>Each fight starts at full health, normally <strong class="bf-passive">${MOVE.hp} HP</strong>. Jump again in the air for a double jump. Release early for a shorter hop.</p>
    <p>Hold toward a wall to slow your fall. Tap jump in rhythm to climb. Press down to duck on solid ground, drop through wood or fall faster in the air.</p></section>
    <section><h3>Block &amp; skills</h3>
    <p><strong class="bf-power">Block</strong> lasts ${BLOCK.duration}s and recharges in ${BLOCK.cooldown}s. It stops melee hits and reflects ordinary shots. Reflecting a new shot refreshes the block.</p>
    <p><strong class="bf-passive">Passives</strong> work automatically. Use <strong class="bf-power">Block</strong> to activate skills. Blink and Shockwave work even without an incoming hit. Mirror doubles the damage of shots you reflect.</p>
    <details><summary>How effects combine</summary><dl>
      <dt>Stat changes</dt><dd>Speed changes multiply. In solo practice, Sprinter (${practiceSpeed('upg_sprinter')}) and Sluggish (${practiceSpeed('cur_sluggish')}) give ${practiceSpeed('upg_sprinter', 'cur_sluggish')} movement speed together.</dd>
      <dt>Burn &amp; slow</dt><dd>A fresh hit resets the timer for that effect. Block won’t clear an existing burn.</dd>
      <dt>Healing</dt><dd>Leech restores health from damage to your rival, up to your max HP.</dd>
      <dt>Revival</dt><dd>Coming back clears burn. The fight continues and the revival awards no KO.</dd>
      <dt>Decoys</dt><dd>A decoy takes one incoming shot. Creating another replaces the first.</dd>
    </dl></details></section>
    <section><h3>Standard fights</h3>
    <p>Start with fists for ${PUNCH.damage} base damage. Touch a drop to collect it. Drops start after ${ITEM.firstDelay}s and can appear every ${ITEM.interval}s. Up to ${ITEM.cap} can be on the map at once.</p>
    <p>Hold attack to keep firing or swinging. Melee attacks aim at nearby rivals automatically.</p>
    <p>After the first drop, a green cross can take a drop slot. It heals up to <strong class="bf-gain">${ITEM.healFraction * 100}% of max HP</strong> and keeps your current gear.</p>
    <details><summary>All ${gear.length} weapons</summary><dl>${gear.join('')}</dl></details></section>
    <section><h3>Aim</h3><p>On touchscreens, hold Aim to target your rival. For mouse and trackpad, the optional assist helps with some ranged shots against bots.</p></section>`;
}
