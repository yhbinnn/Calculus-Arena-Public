import assert from "node:assert/strict";
import { test } from "node:test";
import { rankProgress, rankTiers, rankTransition, placedTier, tierAtRp } from "../src/features/seasons/tiers";
import { formatRp, formatRpChange } from "../src/features/seasons/rules";

test("rank tier minimums use displayed RP and are inclusive", () => {
  assert.deepEqual(rankTiers.map(tier => [tier.name, tier.minimumRp]), [
    ["Bronze", 0], ["Silver", 9700], ["Gold", 10000],
    ["Platinum", 10300], ["Diamond", 10650], ["Master", 11000],
  ]);
  assert.equal(tierAtRp(0).id, "bronze");
  assert.equal(tierAtRp(50_000).id, "master");
  for (const [index, tier] of rankTiers.entries()) {
    assert.equal(tierAtRp(tier.minimumRp), tier);
    if (index > 0) assert.equal(tierAtRp(tier.minimumRp - 1), rankTiers[index - 1]);
  }
});

test("each threshold promotes and demotes directly using internal Elo", () => {
  for (const [index, tier] of rankTiers.entries()) {
    if (!index) continue;
    const elo = tier.minimumRp / 10;
    const prior = rankTiers[index - 1];
    assert.deepEqual(rankTransition(elo - 1, elo), { kind: "promotion", previous: prior, current: tier });
    assert.deepEqual(rankTransition(elo, elo - 1), { kind: "demotion", previous: tier, current: prior });
    assert.deepEqual(rankTransition(elo, elo + 1), { kind: "unchanged", current: tier });
  }
});

test("placement hides the tier until match five and reveals the earned tier without a promotion label", () => {
  for (let games = 0; games < 5; games++) assert.equal(placedTier(1160, games), undefined);
  assert.equal(placedTier(undefined, 5), undefined);
  assert.equal(placedTier(1000, 5)?.id, "gold");
  assert.equal(placedTier(1160, 5)?.id, "master");
  assert.deepEqual(rankTransition(999, 1000, true), { kind: "placement", current: rankTiers[2] });
});

test("next-tier progress and RP deltas use the ten-to-one display scale", () => {
  assert.deepEqual(rankProgress(1015), { tier: rankTiers[2], nextTier: rankTiers[3], remainingRp: 150, progress: 0.5 });
  assert.deepEqual(rankProgress(1100), { tier: rankTiers[5], nextTier: undefined, remainingRp: 0, progress: 1 });
  assert.equal(formatRp(1050), "10,500");
  assert.equal(formatRpChange(12), "+120");
  assert.equal(formatRpChange(-12), "-120");
});
