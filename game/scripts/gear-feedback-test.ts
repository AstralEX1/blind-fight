import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawWeapon, WEAPON_ART } from '../src/render/weapons';
import { WEAPONS, type WeaponId } from '../src/sim/constants';
import type { Gfx } from '../src/render/alien/gfx';

function silhouette(kind: WeaponId, flip = 1, motion = 0) {
  const points: number[][] = [];
  const mark = (...coords: number[]) => {
    assert.ok(coords.every(Number.isFinite), kind);
    points.push(coords);
  };
  // S6 art also strokes its outlines (lineStyle/strokePath reuse the same moveTo/lineTo path) and draws a few lines/triangles.
  const g = { fillStyle() {}, beginPath() {}, closePath() {}, fillPath() {}, lineStyle() {}, strokePath() {},
    lineBetween() {}, fillTriangle() {}, moveTo: mark, lineTo: mark, fillCircle: mark } as unknown as Gfx;
  drawWeapon(g, kind, 5, 9, 0, 1, flip, false, undefined, motion);
  return points;
}

test('each item has distinct vector art and mirrors about the hand', () => {
  const ids = Object.keys(WEAPONS) as WeaponId[];
  assert.deepEqual(Object.keys(WEAPON_ART).sort(), ids.slice().sort());
  const silhouettes = new Set();
  for (const id of ids) {
    const front = silhouette(id), back = silhouette(id,-1);
    assert.ok(front.length >= 4, id);
    silhouettes.add(JSON.stringify(front));
    front.forEach(([x,y],i) => {
      assert.equal(back[i][0],x);
      assert.ok(Math.abs(back[i][1] + y - 18) < 1e-7, id);
    });
  }
  assert.equal(silhouettes.size,ids.length);
});
test('chainsaw teeth move when held', () => {
  assert.notDeepEqual(silhouette('chainsaw'),silhouette('chainsaw',1,0.14));
});
