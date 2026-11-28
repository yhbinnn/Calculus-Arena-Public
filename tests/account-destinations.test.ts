import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { TimeMatchHistory } from "../src/components/time-attack/recent-matches";
import { fixtureBoard, fixtureId } from "../src/dev/season-preview/fixtures";
import { sampleHistory, statsPreview } from "../src/dev/lobby-preview/fixtures";
import { getRankedStats } from "../src/features/stats/ranked-stats";
import type { Profile } from "../src/lib/supabase/database.types";

// Next supplies CSS Modules in the app. These static markup tests check content.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".module.css")) {
      return { format: "module", source: "export default {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
const dashboard = import("../src/components/dashboard/dashboard-overview");

const profile = {
  id: fixtureId,
  wins: 3,
  losses: 2,
  current_streak: 1,
  best_streak: 2,
} as Profile;

test("Stats uses authoritative monthly counters separately from retained career counters without rendering identity or progression", async () => {
  const { DashboardOverview } = await dashboard;
  const html = renderToStaticMarkup(
    createElement(DashboardOverview, {
      profile,
      season: {
        season: fixtureBoard.season,
        position: fixtureBoard.your_position,
      },
    }),
  );
  assert.match(html, /Season RP/);
  assert.match(html, /Recorded career performance/);
  assert.match(html, /Win rate \(decided\)/);
  assert.match(html, /80%/);
  assert.match(html, /60%/);
  assert.match(html, /Current win streak/);
  assert.doesNotMatch(
    html,
    /Player identity|Achievements|total XP|Level .*progress/,
  );
  const unavailable = renderToStaticMarkup(
    createElement(DashboardOverview, { profile }),
  );
  assert.match(
    unavailable,
    /Current season statistics are temporarily unavailable/,
  );
  assert.doesNotMatch(unavailable, /starting RP|Season RP/);
});

test("history renders stored RP deltas; excluded, archived and missing results do not pretend to award RP or draw", () => {
  const matches = structuredClone(sampleHistory);
  matches[1]!.result!.ranked = {
    season_id: "2026-10-01",
    counted: false,
    reason: "daily_pair_limit",
    players: { [fixtureId]: { before: 1130, after: 1130 } },
  };
  matches[2]!.result = null;
  const html = renderToStaticMarkup(
    createElement(TimeMatchHistory, { matches, userId: fixtureId }),
  );
  assert.match(html, /\+120 RP/);
  assert.match(html, /Season RP 11,180 → 11,300/);
  assert.match(html, /Not ranked · daily pair limit/);
  assert.match(html, /Result unavailable/);
  assert.match(html, /Player result not recorded/);
  assert.doesNotMatch(html, /\+0 RP|>Draw<|undefined/);
  const archived = renderToStaticMarkup(
    createElement(TimeMatchHistory, {
      matches: [sampleHistory[2]!],
      userId: fixtureId,
    }),
  );
  assert.match(archived, /Archived · RP not recorded/);
  assert.doesNotMatch(archived, /\+0 RP/);
});

test("a counted match without an RP projection reports missing data instead of inferring a change from scores", () => {
  const match = structuredClone(sampleHistory[0]!);
  if (match.result?.ranked) match.result.ranked.players = {};
  const html = renderToStaticMarkup(
    createElement(TimeMatchHistory, { matches: [match], userId: fixtureId }),
  );
  assert.match(html, /RP change not recorded/);
  assert.doesNotMatch(html, /\+\d+ RP|Season RP \d+ →/);
});

test("placement status hides seasonal RP in Stats and current-season historical results", async () => {
  const { DashboardOverview } = await dashboard;
  const season = {
    ...fixtureBoard.season,
    id: "2026-10-01",
    ranking_rules: { ...fixtureBoard.season.ranking_rules, placement_matches: 5 },
  };
  for (const placementMatches of [0, 4]) {
    const html = renderToStaticMarkup(createElement(DashboardOverview, {
      profile,
      matches: [sampleHistory[0]!],
      season: { season, position: null, placementMatches },
    }));
    assert.match(html, /Unranked/);
    assert.match(html, new RegExp(`${placementMatches}/5 placements`));
    assert.doesNotMatch(html, /Season RP|<dt>Ranked matches/);
  }
  const html = renderToStaticMarkup(createElement(TimeMatchHistory, {
    matches: [sampleHistory[0]!],
    userId: fixtureId,
    season: { season, position: null, placementMatches: 4 },
  }));
  assert.match(html, /Unranked · 4\/5 placements/);
  assert.doesNotMatch(html, /Season RP|\+120 RP/);
});

test("Stats renders recorded RP changes and dynamically adds units with scoped answer data", async () => {
  const { DashboardOverview } = await dashboard;
  const matches = structuredClone(statsPreview.matches);
  const unitFour = matches.find((match) => match.unit_scope === 4)!;
  unitFour.unit_scope = 7;
  const stats = getRankedStats(matches, fixtureId, statsPreview.season);
  assert.equal(stats.trend.length, matches.length + 1);
  assert.equal(stats.trend.at(-1)?.value, statsPreview.season.position.rp);
  assert.equal(stats.accuracy?.attempted, 100);
  assert.equal(stats.units.reduce((sum, unit) => sum + unit.attempted, 0), 90);
  assert.equal(stats.units.at(-1)?.unit, 7);

  const html = renderToStaticMarkup(createElement(DashboardOverview, {
    profile, season: statsPreview.season, matches,
  }));
  assert.match(html, /RP history/);
  assert.match(html, /Answer accuracy by unit/);
  assert.match(html, /Unit 7/);
  assert.match(html, /Victory/);
  assert.match(html, /Defeat/);
  assert.match(html, /\+130 <small>RP/);
  assert.doesNotMatch(html, /Normal|Classic/);

  matches[0]!.result = null;
  const incomplete = getRankedStats(matches, fixtureId, statsPreview.season);
  assert.equal(incomplete.trend.length, 0);
  assert.equal(incomplete.peakRp, undefined);
  assert.equal(incomplete.accuracy, undefined);
  assert.equal(incomplete.outcomes?.matches, statsPreview.season.position.matches);
});
