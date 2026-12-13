// D5 source: contracts/client/gas.ts. Sync changes from the contract workspace.
// Gas limit rule shared by the browser port (chain.ts) and the Hardhat port (test/helpers).
/** R2-2: gas limit = estimate x 1.25 + 50k (x multiplier after a gas-exhausted receipt), capped. */
export const GAS_HEADROOM = { num: 125n, den: 100n, add: 50_000n, cap: 10_000_000n };
export function gasWithHeadroom(estimate: bigint, multiplier = 1): bigint {
  const g = ((estimate * GAS_HEADROOM.num) / GAS_HEADROOM.den + GAS_HEADROOM.add) * BigInt(Math.round(multiplier * 100)) / 100n;
  return g > GAS_HEADROOM.cap ? GAS_HEADROOM.cap : g;
}
