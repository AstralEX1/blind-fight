import assert from 'node:assert/strict';
import { test } from 'node:test';
import { missionNote, practiceHighlight, weakSpotNote } from '../src/flow/score-note';
import type { SettleLines } from '../src/sim/ledger';

const score: SettleLines = {
  roundPts: [8,16], hitsOn: [6,0], missionKills: [0,7], vuln: [0,12],
  mission: [0,6], bonus: [0,3], total: [8,37],
};

test('report the number counted when a cap applies, including reduced and doubled outcomes',()=>{
  assert.equal(missionNote(7,6), '3 of 7 KOs');
  assert.equal(missionNote(7,12), '3 of 7 KOs');
  assert.equal(missionNote(7,2), '1 of 7 KOs');
  assert.equal(missionNote(7,4), '1 of 7 KOs');
  assert.equal(missionNote(1,2), '1 KO');
  assert.equal(missionNote(0,0), '0 KOs');
  assert.equal(missionNote(2,4), '2 KOs', 'an ambiguous score must not identify a concealed modifier');
  assert.equal(missionNote(8,5), '8 KOs', 'unknown future scoring');
});

test('an altered weakness award must not display an incorrect multiplication',()=>{
  assert.equal(weakSpotNote(6,12), '6 hits × 2');
  assert.equal(weakSpotNote(6,10), '6 hits');
  assert.equal(weakSpotNote(1,0), '1 hit');
  assert.equal(weakSpotNote(1,3), '1 hit');
  assert.equal(weakSpotNote(0,0), '0 hits');
});

test('the recap highlights the largest secret advantage, a close match or the round lead',()=>{
  assert.equal(practiceHighlight(score,1),'The bot earned 12 points by hitting your weakness.');
  assert.equal(practiceHighlight({...score,total:[36,37]},1),'One point decided the match.');
  assert.equal(practiceHighlight({...score,mission:[0,12],vuln:[0,2]},1),'The bot earned 12 points from missions.');
  assert.equal(practiceHighlight({...score,roundPts:[24,0],total:[24,21]},0),'You earned 24 points from round wins.');
  assert.equal(practiceHighlight({...score,roundPts:[20,4],bonus:[5,0],total:[25,22]},0),'You earned 5 points from intrigue.');
});

test('offline penalties are a cost, and the exact counted events resolve ambiguous scores',()=>{
  const signed: SettleLines = {
    ...score, vuln:[-8,-2], mission:[2,2], total:[2,19],
    counted:{losses:[4,1],missions:[1,1]},
  };
  assert.equal(practiceHighlight(signed,1),'The bot lost 6 fewer points to weaknesses.');
  assert.equal(missionNote(2,4,1),'1 of 2 KOs');
  assert.equal(weakSpotNote(1,0,0),'0 of 1 hit');
  assert.equal(weakSpotNote(6,-6,2),'2 of 6 hits');
  assert.equal(weakSpotNote(3,-6,3),'3 hits × 2');
});
