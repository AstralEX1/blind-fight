import { MapData, parseMap } from './map';
import type { SkinId } from './maps-kenney';

// Arenas rebuilt from real ROUNDS (Landfall, 2021) maps and Stick Fight: The Game (Landfall, 2017) levels.
// 32x18 tiles, '#' solid, 'A'/'B' spawns. Colours were sampled from the reference images.
// Spawn positions are our choice (the originals use their own spawn logic).
// `accent` is the surface/top colour (moss, snow, tan); it equals `ground` for ROUNDS maps. Optional for the renderer.

export interface RoundsMapEntry {
  map: MapData;
  bg: number;
  ground: number;
  accent: number;
  source: string;
  /** Kenney tile skin used by the default renderer (the flat colours above stay for ?skin=flat). */
  skin: SkinId;
}

export const ROUNDS_MAPS: RoundsMapEntry[] = [
  // ROUNDS: Balance_M (Balance).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 2, image embedded in the sheet; local copy context/refs/maps/rounds/Balance_M.png)
  // Simplified: Bottle-shaped pillars drawn as 2-tile necks on 3-tile bases; sloped shoulders of the central mound stepped; shield-shaped bits reduced to 1x2 posts; rounded corners squared.
  {
    map: parseMap('Balance', [
      '................................',
      '................................',
      '................................',
      '...........##......##...........',
      '...........##..##..##...........',
      '...........##..##..##...........',
      '................................',
      '........##....####....##........',
      '..............####..............',
      '....##.....##......##.....##....',
      '....##.....##......##.....##....',
      '..A........##..##..##........B..',
      '..##...##..##.####.##..##...##..',
      '..##.#.##..##.####.##..##.#.##..',
      '..##.#.##.....####.....##.#.##..',
      '.###..###..##########..###..###.',
      '.###..###.############.###..###.',
      '.###..###.############.###..###.'
    ]),
    bg: 0x000114,
    ground: 0xff4eac,
    accent: 0xff4eac,
    source: 'ROUNDS Balance_M',
    skin: 'brown',
  },
  // ROUNDS: Castle_M (Castle).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 6)
  // Simplified: Rounded ledges squared; the two diamonds became 2x2 blocks; chamfered base corners dropped; screen-edge stubs kept as 1-tile bumps on cols 0 and 31.
  {
    map: parseMap('Castle', [
      '................................',
      '................................',
      '................................',
      '................................',
      '................................',
      '..............####..............',
      '..............####..............',
      '..............####..............',
      '..........###......###..........',
      '................................',
      '......###....##..##....###......',
      '.............##..##.............',
      '#............##..##............#',
      '#.###........##..##........###.#',
      '#......##..............##......#',
      '...A...##..............##...B...',
      '#######...############...#######',
      '#######..##############..#######'
    ]),
    bg: 0x000114,
    ground: 0x90b24f,
    accent: 0x90b24f,
    source: 'ROUNDS Castle_M',
    skin: 'green',
  },
  // ROUNDS: Open_M (Crystals).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 30)
  // Simplified: Crystal shards became 1-wide poles (cols 3/28) and a 2-wide pole (centre); hanging trapezoids reduced to 4-wide top + 2-wide tip; L-shaped bases kept. The 2-tile slots between bases are 4 tiles deep, as in the original.
  {
    map: parseMap('Crystals', [
      '................................',
      '................................',
      '...............##...............',
      '...#...........##...........#...',
      '...#...........##...........#...',
      '...#...........##...........#...',
      '...#........................#...',
      '............########............',
      '............########............',
      '......####...######...####......',
      '..##..####....####....####..##..',
      '..##...##..............##...##..',
      '..##........................##..',
      '..##.A.....###....###.....B.##..',
      '..######..############..######..',
      '..######..############..######..',
      '..######..############..######..',
      '..######..############..######..'
    ]),
    bg: 0x000114,
    ground: 0xfd0045,
    accent: 0xfd0045,
    source: 'ROUNDS Open_M',
    skin: 'blue',
  },
  // ROUNDS: Pyramid_M ((none)).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 60)
  // Simplified: Slopes became 1-tile stairs; the four tilted squares became 2x2 blocks; the two small side shards became 2x2 blocks.
  {
    map: parseMap('Pyramid', [
      '................................',
      '................................',
      '................................',
      '................................',
      '................................',
      '........##.....##.....##........',
      '........##.....##.....##........',
      '...............##...............',
      '............##....##............',
      '.........##.##....##.##.........',
      '.........##..........##.........',
      '...##.A........##........B.##...',
      '...##.##.....######.....##.##...',
      '......###..##########..###......',
      '......####################......',
      '......####################......',
      '......####################......',
      '......####################......'
    ]),
    bg: 0x000114,
    ground: 0x00b0e0,
    accent: 0x00b0e0,
    source: 'ROUNDS Pyramid_M',
    skin: 'yellow',
  },
  // ROUNDS: Steps_M (Pit).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 67)
  // Simplified: 45-degree walls became 1x1 stairs; the dashed centre column is 2 tiles wide (original about 1); the two diamonds became 2x2 blocks; the pit floor is one tile thick (row 17). The original centre column may move (catalogue says "probably"); here it is static.
  {
    map: parseMap('Pit', [
      '................................',
      '................................',
      '...............##...............',
      '...............##...............',
      '................................',
      '#..............##..............#',
      '##.............##.............##',
      '###..........................###',
      '####A......................B####',
      '#####..........##..........#####',
      '######.........##.........######',
      '#######....##......##....#######',
      '########...##..##..##...########',
      '#########......##......#########',
      '##########............##########',
      '###########..........###########',
      '############........############',
      '################################'
    ]),
    bg: 0x000114,
    ground: 0xf80044,
    accent: 0xf80044,
    source: 'ROUNDS Steps_M',
    skin: 'brown',
  },
  // ROUNDS: Rooms_M ((none)).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 63)
  // Simplified: Thin L-shapes and T-stubs thickened to whole tiles; small T-stubs on the floor slabs reduced to 2-wide bumps; floor slabs 1 tile thick.
  {
    map: parseMap('Rooms', [
      '................................',
      '................................',
      '................................',
      '................................',
      '...............##...............',
      '....####.####..##..####.####....',
      '#...##.........##.........##...#',
      '#...##.###.....##.....###.##...#',
      '#..###.####..######..####.###..#',
      '#......###............###......#',
      '#.A..........................B.#',
      '#####...#####..##..#####...#####',
      '#####...####........####...#####',
      '####..........####..........####',
      '####..###.....####.....###..####',
      '####........................####',
      '####.......##......##.......####',
      '####..#########..#########..####'
    ]),
    bg: 0x000114,
    ground: 0xd0e1e2,
    accent: 0xd0e1e2,
    source: 'ROUNDS Rooms_M',
    skin: 'blue',
  },
  // ROUNDS: TreeTop_M (Church).
  // Source image: https://docs.google.com/spreadsheets/d/1HFc2Svqcbpib71damoUTUfLsuxDcNt0c9WSFHgKYvpI/edit (row 69)
  // Simplified: Crosses: thin spines widened (centre cross 2 wide); domes squared; thin vertical shards between the domes reduced to 1x3 posts.
  {
    map: parseMap('Church', [
      '................................',
      '................................',
      '................................',
      '................................',
      '...............##...............',
      '...............##...............',
      '#####..#.......##.......#..#####',
      '###....#.......##.......#....###',
      '###....#.......##.......#....###',
      '###...####....####....####...###',
      '###....#.......##.......#....###',
      '###.........#......#.........###',
      '###.....A...#......#...B.....###',
      '###....###..#.####.#..###....###',
      '###...#####...####...#####...###',
      '###...#####...####...#####...###',
      '###...#####...####...#####...###',
      '###...#####...####...#####...###'
    ]),
    bg: 0x000114,
    ground: 0xff45ab,
    accent: 0xff45ab,
    source: 'ROUNDS TreeTop_M',
    skin: 'yellow',
  },
  // Stick Fight: Woods2 (BossSloth StickFightMaps port of Stick Fight Woods level 2) (Woods 2).
  // Source image: https://i.imgur.com/EolNysn.jpg (README of https://github.com/BossSloth/StickFightMaps; local copy context/refs/maps/sf/Woods2.jpg)
  // Simplified: Ground extended to the screen walls (original ends 2 tiles short of each edge); tan bushes and the hanging tan signs are decoration and were dropped; ledge tops snapped to the 40 px grid (up to 20 px error).
  {
    map: parseMap('Woods 2', [
      '................................',
      '................................',
      '................................',
      '................................',
      '................................',
      '................................',
      '................................',
      '..............####..............',
      '..............####..............',
      '...........##########...........',
      '.......###....####....###.......',
      '..............####..............',
      '....###..###..####..###..###....',
      '..............####..............',
      '...A..........####..........B...',
      '################################',
      '################################',
      '################################'
    ]),
    bg: 0x002640,
    ground: 0x09161c,
    accent: 0xcea554,
    source: 'Stick Fight Woods2',
    skin: 'green',
  },
  // Stick Fight: Castle2 (BossSloth StickFightMaps port of Stick Fight Castle level 2) (Castle 2).
  // Source image: https://i.imgur.com/2IqMdXL.jpg (README of https://github.com/BossSloth/StickFightMaps; local copy context/refs/maps/sf/Castle2.jpg)
  // Simplified: Brown planks (hinged bridges in the original) are treated as solid, which closes the 0.75-tile gap in the middle of both bridges; ground extended to the screen walls; red moss, trees, chains are decoration. Row 17 under the ground bridge is filled.
  {
    map: parseMap('Castle 2', [
      '................................',
      '................................',
      '................................',
      '................................',
      '................................',
      '...........##########...........',
      '...........##########...........',
      '................................',
      '.......##..............##.......',
      '................................',
      '................................',
      '........################........',
      '................................',
      '..#####..................#####..',
      '..##........................##..',
      '........A..............B........',
      '################################',
      '################################'
    ]),
    bg: 0x002343,
    ground: 0x001321,
    accent: 0xd30120,
    source: 'Stick Fight Castle2',
    skin: 'brown',
  },
  // Stick Fight: Snow level (name unknown; Steam store screenshot 1) (Snow).
  // Source image: https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/674940/ss_890d28277bc419dad54157059735513ccc1cfaa7.1920x1080.jpg (Stick Fight Steam screenshot; local copy context/refs/maps/sf/Snow_steam0.jpg)
  // Simplified: The big ice platform on the left is destroyed in the screenshot (debris); it was rebuilt by mirroring the intact right half (the surviving stump at x=210 px supports this). Platforms are 2 tiles thick (original about 1.6). The level has no ground: falling lands on the arena floor.
  {
    map: parseMap('Snow', [
      '................................',
      '................................',
      '................................',
      '................................',
      '................................',
      '................................',
      '........A..............B........',
      '.....##########..##########.....',
      '.....##########..##########.....',
      '................................',
      '....###..................###....',
      '....###..................###....',
      '........###..........###........',
      '........###..........###........',
      '.............######.............',
      '.............######.............',
      '................................',
      '................................'
    ]),
    bg: 0x00132e,
    ground: 0x2c7a7f,
    accent: 0xf5f5eb,
    source: 'Stick Fight Snow level',
    skin: 'blue',
  },
];
