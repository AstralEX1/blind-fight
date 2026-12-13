import { seededRng } from '../sim/pools';

// The two CPU streams used for public upgrades and curses in the exhibition replay.
export function fixturePicks(seed: number) {
  const a = seededRng(seed, 40),
    b = seededRng(seed, 41);
  return (count: number): [number, number] => [Math.floor(a() * count), Math.floor(b() * count)];
}
