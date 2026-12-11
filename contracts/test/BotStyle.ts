// S4: the public bot style is a hint, never a proof of the bot's Mission.
// Exhaustive over every Mission deal key (256), human pick (4), bot pick (4), bot reserve draw (4) and the
// style flip (contract: bits 18-19 of privateDraws both set, p = 1/4). For every observation the human can make
// (deal key, own pick, burn result, public style) at least 2 bot Missions stay possible.
import { expect } from "chai";
import { cardAt, missionStyleIndex, NONE } from "../client/blindfight";

type Obs = Map<string, Map<number, number>>; // observation -> bot Mission -> probability weight

function enumerate(flipP: number): Obs {
  const obs: Obs = new Map();
  for (let key = 0; key < 256; key++) {
    const seed = key << 8; // Mission deal key = bits 8-15 of secretSeed
    for (let human = 0; human < 4; human++)
      for (let bot = 0; bot < 4; bot++)
        for (let rep = 0; rep < 4; rep++)
          for (const flip of [0, 1]) {
            const w = (1 / 16) * (flip ? flipP : 1 - flipP);
            if (w === 0) continue;
            const burn = bot === human;
            const mission = burn ? cardAt(seed, 1, 4 + rep) : cardAt(seed, 1, bot);
            const burned = burn ? cardAt(seed, 1, human) : NONE;
            const style = missionStyleIndex(mission) ^ flip;
            const k = `${key}/${human}/${burned}/${style}`;
            const m = obs.get(k) ?? new Map<number, number>();
            m.set(mission, (m.get(mission) ?? 0) + w);
            obs.set(k, m);
          }
  }
  return obs;
}

describe("Bot style hint (S4)", function () {
  it("without the flip the style can prove the Mission (the finding)", function () {
    const single = [...enumerate(0).values()].filter((m) => m.size === 1).length;
    console.log(`      observations with exactly 1 possible Mission without the flip: ${single}`);
    expect(single).to.be.greaterThan(0);
  });

  it("with the contract's 1/4 flip at least 2 Missions stay possible for every deal, pick and burn", function () {
    const all = enumerate(0.25);
    let minSize = 99;
    let maxPost = 0;
    for (const m of all.values()) {
      minSize = Math.min(minSize, m.size);
      const tot = [...m.values()].reduce((a, b) => a + b, 0);
      for (const v of m.values()) maxPost = Math.max(maxPost, v / tot);
    }
    console.log(`      observations ${all.size}, min possible Missions ${minSize}, max posterior ${maxPost.toFixed(3)}`);
    expect(minSize).to.be.gte(2);
    expect(maxPost).to.be.lt(1);
  });
});
