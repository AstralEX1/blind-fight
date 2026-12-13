// D5 uses independent private draws for both Vulnerability picks and three later picks.
import { expect } from "chai";

const vulnPick = (draw: number) => draw % 3;

describe("D5 private pick draws", function () {
  it("maps every 12-bit Vulnerability draw to a near-uniform three-slot choice", function () {
    const counts = [0, 0, 0];
    for (let value = 0; value < 4096; value++) counts[vulnPick(value)]++;
    expect(counts).to.deep.eq([1366, 1365, 1365]);
  });

  it("allocates five non-overlapping picks in the 32-bit private draw", function () {
    const masks = [0xfff, 0xfff << 12, 3 << 24, 3 << 26, 3 << 28];
    for (let i = 0; i < masks.length; i++) {
      for (let j = i + 1; j < masks.length; j++) expect(masks[i] & masks[j]).to.eq(0);
    }
    expect(masks.reduce((all, mask) => all | mask, 0)).to.eq(0x3fffffff);
  });
});
