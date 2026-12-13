// Run from game/ with node --import tsx scripts/loot-balance.ts > loot-balance.md
import { POOL, STARTERS, TIERS } from '../src/loot/catalog';
import { EXTRA, GUARANTEE, PROTECTED, ROLLS, RULES, earn, emptyInventory, openChests, tierChance, unlock } from '../src/loot/rewards';
import { seededRng } from '../src/sim/pools';

const profiles = 2500, seed = 20261213, domain = 291;
const intro = GUARANTEE;
const checkpoints = [1, 2, 5, 15, PROTECTED, 30, 60, 90, 150, 300].sort((a, b) => a - b);
const limit = checkpoints[checkpoints.length - 1];
const shop = [...POOL].sort((a, b) => RULES[a.rarity].price - RULES[b.rarity].price);
const clothes = POOL.filter(i => i.slot !== 'finish').length;
const pct = (n: number, d: number) => (100 * n / d).toFixed(2) + '%';
const mean = (n: number) => (n / profiles).toFixed(2);
const log = console.log;

// Even if the welcome chest is left unopened, all later chests must use normal rolls.
const testState = emptyInventory();
for (let n = 1; n <= limit; n++) {
  const chest = earn(testState, () => 0);
  if (chest.tier !== (n === 1 ? 'legendary' : 'common')) throw new Error('Unexpected guarantee at chest ' + n);
}

function simulate(spend: boolean) {
  const rows = new Map(checkpoints.map(n => [n, {
    drops: 0, repeats: 0, apparel: 0, skins: 0, shards: 0, wallet: 0, bought: 0,
    secondSkin: 0, full: 0, over90: 0, noNew: 0, anotherLegendary: 0,
  }]));
  const counts = TIERS.map(() => ({ chests: 0, bonuses: 0, clothing: 0 }));
  const byOpening = Array.from({ length: 2 }, () => TIERS.map(() => 0));
  const secondSkin: number[] = [], firstPurchase: number[] = [], complete: number[] = [];

  for (let p = 0; p < profiles; p++) {
    // Repeat the same seeds for both policies. Buying calls no RNG.
    const random = seededRng(seed + p, domain), state = emptyInventory();
    let drops = 0, repeats = 0, gross = 0, bought = 0, skins = 0, next = 0, noNew = 0;
    let completed = false, anotherLegendary = false;
    for (let n = 1; n <= limit; n++) {
      const chest = earn(state, random), index = TIERS.indexOf(chest.tier);
      const receipt = openChests(state, [chest.id], random);
      if (n <= byOpening.length) byOpening[n - 1][index]++;
      if (n === intro) {
        const items = receipt.drops.map(d => d.item);
        const tiers = items.filter(i => i.slot !== 'finish').map(i => i.rarity).sort().join(',');
        if (chest.tier !== 'legendary' || tiers !== 'common,common,epic,legendary,rare'
          || !items.some(i => i.slot === 'finish' && i.rarity === 'legendary')
          || new Set(items.map(i => i.slot)).size !== 6 || items.length !== 6 || receipt.shards !== 0) {
          throw new Error('Unexpected first chest for seed ' + (seed + p));
        }
      } else {
        counts[index].chests++;
        anotherLegendary ||= chest.tier === 'legendary';
      }
      drops += receipt.drops.length;
      gross += receipt.shards;
      const before = repeats;
      for (const { item, shards } of receipt.drops) {
        if (n > intro) {
          if (item.slot === 'finish') counts[index].bonuses++;
          else counts[TIERS.indexOf(item.rarity)].clothing++;
        }
        if (shards) repeats++;
        else if (item.slot === 'finish' && ++skins === 2) secondSkin.push(n);
      }
      if (repeats - before === receipt.drops.length) noNew++;
      if (spend) {
        // Process the sorted list once per player. Resolve ties in catalogue order.
        while (next < shop.length && state.shards >= RULES[shop[next].rarity].price) {
          const item = shop[next++];
          if (!unlock(state, item.key)) continue;
          if (++bought === 1) firstPurchase.push(n);
          if (item.slot === 'finish' && ++skins === 2) secondSkin.push(n);
        }
      }
      const unique = state.owned.length - STARTERS.length;
      if (unique === POOL.length && !completed) {
        completed = true;
        complete.push(n);
      }
      const row = rows.get(n);
      if (!row) continue;
      if (unique !== drops - repeats + bought) throw new Error('Inventory accounting mismatch');
      row.drops += drops;
      row.repeats += repeats;
      row.apparel += unique - skins;
      row.skins += skins;
      row.shards += gross;
      row.wallet += state.shards;
      row.bought += bought;
      row.secondSkin += Number(skins >= 2);
      row.anotherLegendary += Number(anotherLegendary);
      row.over90 += Number(unique >= 0.9 * POOL.length);
      row.full += Number(unique === POOL.length);
      row.noNew += noNew;
    }
  }
  return { rows, counts, byOpening, secondSkin, firstPurchase, complete };
}

function percentiles(values: number[]) {
  values.sort((a, b) => a - b);
  return [0.1, 0.5, 0.9].map(q => values[Math.ceil(profiles * q) - 1] ?? '>' + limit).join(' / ');
}

const saved = simulate(false);
const total = profiles * (limit - intro);
const chance = TIERS.map(tierChance);
const expectedClothes = TIERS.reduce((sum, t, i) => sum + chance[i] * RULES[t].clothes, 0);
const expectedSkins = TIERS.reduce((sum, t, i) => sum + chance[i] * RULES[t].bonus / 100, 0);
const observedClothes = saved.counts.reduce((sum, c) => sum + c.clothing, 0);
log('# BLIND FIGHT chest balance\n');
log(`${profiles} new players × ${limit} chests per policy. Each chest is earned and opened immediately.`);
log(`Paired mulberry32 seeds ${seed}–${seed + profiles - 1}, domain ${domain}. Both policies use the game reward functions.`);
log(`The collection excludes the ${STARTERS.length} starting items and contains ${clothes} clothes and ${POOL.length - clothes} weapon skins.\n`);
log('## First openings, including the one-time guarantee\n');
log('| Chest | Common | Rare | Epic | Legendary |');
log('|---:|---:|---:|---:|---:|');
saved.byOpening.forEach((tiers, i) => log(`| ${i+1} | ${tiers.map(n => pct(n, profiles)).join(' | ')} |`));
log(`\nAll ${profiles} players got five clothes for distinct slots (one legendary, one epic, one rare, two common) and one legendary weapon skin in chest 1.`);
log('A separate check forced the lowest random roll every time. Only chest 1 was legendary, even when left unopened.');
log(`For the first ${PROTECTED} openings, the game prioritizes new items within each rolled rarity and category. Exhausted groups can still repeat.`);
log(`\n## Chest roll and bonus skin after chest ${intro}\n`);
log(`| Tier | Single roll | Best of ${ROLLS} | Observed | Clothes | Skin target | Skin observed | Clothing share target | Clothing share observed |`);
log('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const [i, tier] of TIERS.entries()) {
  const rule = RULES[tier], { chests, bonuses, clothing } = saved.counts[i];
  const expected = chance[i] + (expectedClothes - 1) * EXTRA[tier] / 100;
  const cells = [tier, pct(rule.weight, 10000), pct(chance[i], 1), pct(chests, total), rule.clothes, rule.bonus + '%',
    pct(bonuses, chests), pct(expected, expectedClothes), pct(clothing, observedClothes)];
  log('| ' + cells.join(' | ') + ' |');
}
const observed = (saved.rows.get(limit)!.drops - saved.rows.get(intro)!.drops) / total;
log(`\nExpected items per chest = ${expectedClothes.toFixed(6)} clothes + ${expectedSkins.toFixed(6)} bonus skins ≈ ${(expectedClothes + expectedSkins).toFixed(6)}. Observed ${observed.toFixed(6)} across ${total} openings.`);
log('Skin chances apply within each chest tier. Clothing shares count all apparel slots, including repeats, across all tiers. These tables use the saving policy only.\n');

for (const spend of [false, true]) {
  const sample = spend ? simulate(true) : saved;
  log(spend ? '## Buy cheapest missing items immediately, breaking ties in catalogue order\n' : '## Save all shards\n');
  log('| Chests | Items | Unique clothes | Unique skins | ≥2 skins | ≥2 legendary chests | Repeats | Repeats in interval | No new loot in interval | Shards earned | Shards left | Bought | ≥90% owned | All owned |');
  log('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  let prev = { drops: 0, repeats: 0, noNew: 0 }, last = 0;
  for (const [n, r] of sample.rows) {
    const cells = [n, mean(r.drops), mean(r.apparel), mean(r.skins), pct(r.secondSkin, profiles), pct(r.anotherLegendary, profiles),
      pct(r.repeats, r.drops), pct(r.repeats - prev.repeats, r.drops - prev.drops),
      pct(r.noNew - prev.noNew, (n - last) * profiles), mean(r.shards), mean(r.wallet), mean(r.bought),
      pct(r.over90, profiles), pct(r.full, profiles)];
    log('| ' + cells.join(' | ') + ' |');
    prev = r;
    last = n;
  }
  log(`\nChests to second distinct skin (P10 / P50 / P90) = ${percentiles(sample.secondSkin)}.`);
  if (spend) log(`Chests to first purchase = ${percentiles(sample.firstPurchase)}.`);
  log(`Chests to full collection = ${percentiles(sample.complete)}.\n`);
}
log('Counts are cumulative means per player. Percentages for skin, chest and collection milestones are player shares, purchases included.');
log('Repeat rates use item slots. No new loot measures chests containing only duplicates, excluding purchases. Intervals start after the previous row.');
log('Percentiles use the full cohort. A value above the simulation limit means that percentile was never reached.');
