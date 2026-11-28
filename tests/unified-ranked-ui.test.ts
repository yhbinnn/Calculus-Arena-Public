import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { ReactNode } from "react";
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
// Node SSR assertions do not evaluate stylesheet contents; the production build does.
const cssRequire = createRequire(import.meta.url);
cssRequire.extensions[".css"] = () => {};
let TimeAttackArena: typeof import("../src/components/time-attack/arena").TimeAttackArena;
let TimeResults: typeof import("../src/components/time-attack/results").TimeResults;
let TimeBattleScreen: typeof import("../src/components/time-attack/battle-screen").TimeBattleScreen;
before(async () => {
  ({ TimeAttackArena } = await import("../src/components/time-attack/arena"));
  ({ TimeBattleScreen } = await import("../src/components/time-attack/battle-screen"));
  // Radix portals have no server markup; assert their real result children
  // through a plain wrapper, with portal behavior verified in the browser.
  const exports: { TimeResults?: typeof TimeResults } = {};
  runInNewContext(
    ts.transpileModule(
      readFileSync("src/components/time-attack/results.tsx", "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    ).outputText,
    {
      exports,
      require: (name: string) =>
        name === "./arena-viewport"
          ? {
              ArenaViewport: ({ children }: { children: ReactNode }) =>
                createElement("div", null, children),
            }
          : cssRequire(name),
    },
  );
  TimeResults = exports.TimeResults!;
});
import {
  reviewSnapshot,
  reviewPlayer,
} from "../src/dev/time-attack-preview/fixtures";

test("Play renders fixed Item Battle with only the question pool selector on one ladder", () => {
  const html = renderToStaticMarkup(
    createElement(TimeAttackArena, {
      player: {
        id: reviewPlayer,
        nickname: "Review player",
        hasPhoto: false,
        rating: 1000,
        kind: "student",
      },
      totalXp: 750,
    }),
  );
  assert.equal((html.match(/aria-pressed=/g) || []).length, 0);
  assert.doesNotMatch(html, /NORMAL BATTLE|Battle mode|Match length/);
  assert.match(html, /Item Battle/);
  assert.match(html, /3 min 30 sec/);
  assert.equal((html.match(/<select/g) || []).length, 1);
  assert.match(html, />All Units \(Units 1–4\)</);
  assert.match(html, /<option value="all" selected=""/);
  for (const unit of [1, 2, 3, 4]) assert.match(html, new RegExp(`Unit ${unit} only`));
  for (const unit of [5, 6, 7, 8, 9, 10]) {
    assert.match(html, new RegExp(`<option[^>]*value="${unit}"[^>]*>Unit ${unit} — Coming Soon</option>`));
    assert.match(html, new RegExp(`<option(?=[^>]*value="${unit}")[^>]*disabled=""`));
  }
  assert.match(html, /RANKED/);
  assert.doesNotMatch(
    html,
    /RANKED CLASSIC|SEASON STANDINGS|mode=ranked|Casual play/,
  );
});
test("new result renders authoritative Season RP separately from XP and historical results never pretend to award RP", () => {
  const s = reviewSnapshot("Victory");
  const user = s.match!.result!.players[0]!.user_id;
  s.match!.result!.ranked = {
    season_id: "2026-10-01",
    counted: true,
    reason: "ranked",
    players: { [user]: { before: 0, after: 12 } },
  };
  const props = {
    snapshot: s,
    playerId: user,
    busy: false,
    onAgain: () => {},
    onBack: () => {},
  };
  let html = renderToStaticMarkup(createElement(TimeResults, props));
  assert.match(html, /SEASON RP/);
  assert.match(html, /COUNTED RANKED/);
  assert.match(html, /\+120 RP/);
  assert.doesNotMatch(html, /CASUAL/);
  s.match!.result!.ranked = false;
  html = renderToStaticMarkup(createElement(TimeResults, props));
  assert.match(html, /HISTORICAL RESULT/);
  assert.match(html, /no retroactive Season RP/);
});

test("returning to the lobby uses server-refreshed RP/rank and earned XP instead of stale initial props", async () => {
  const { fixtureBoard } = await import("../src/dev/season-preview/fixtures");
  const snapshot = reviewSnapshot("Victory");
  const season = {
    ...fixtureBoard.season,
    ranking_rules: { ...fixtureBoard.season.ranking_rules, initial_rp: 0 },
  };
  snapshot.season = {
    season,
    position: {
      ...fixtureBoard.entries[0]!,
      user_id: reviewPlayer,
      rp: 12,
      rank: 2,
    },
  };
  snapshot.match!.result!.players.find(
    (p) => p.user_id === reviewPlayer,
  )!.total_xp = 1075;
  const exports: { TimeAttackArena?: typeof TimeAttackArena } = {};
  const arenaRequire = createRequire(
    new URL("../src/components/time-attack/arena.tsx", import.meta.url),
  );
  runInNewContext(
    ts.transpileModule(
      readFileSync("src/components/time-attack/arena.tsx", "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    ).outputText,
    {
      exports,
      require: (name: string) =>
        name === "@/features/time-attack/use-time-session"
          ? {
              useTimeSession: () => ({
                snapshot,
                completedId: null,
                loading: false,
                busy: false,
              }),
            }
          : arenaRequire(name),
    },
  );
  const html = renderToStaticMarkup(
    createElement(exports.TimeAttackArena!, {
      player: {
        id: reviewPlayer,
        nickname: "Review player",
        hasPhoto: false,
        rating: 1000,
        kind: "student",
      },
      totalXp: 0,
      season: { season, position: null },
    }),
  );
  const text = html.replace(/<[^>]+>/g, " ");
  assert.match(text, /120\s+RP/);
  assert.match(text, /#2/);
  assert.match(text, /LEVEL\s+4/);
  assert.doesNotMatch(text, /LEVEL\s+1/);
});

test("both result modes display authoritative weighted totals and the actual last award", () => {
  for (const mode of ["normal", "items"] as const) {
    const s = reviewSnapshot("Victory");
    s.match!.mode = mode;
    s.match!.unit_scope = 3;
    s.scoring_version = 2;
    s.match!.result!.players[0]!.score = 1250;
    s.match!.result!.players[0]!.correct = 5;
    s.feedback = {
      id: "weighted-last-answer",
      correct: true,
      awarded_points: 300,
      explanation: "Synthetic explanation",
      at: s.server_now,
    };
    const html = renderToStaticMarkup(createElement(TimeResults, {
      snapshot: s, playerId: reviewPlayer, busy: false, onAgain: () => {}, onBack: () => {},
    }));
    assert.match(html, /1,250/);
    assert.match(html, /\+300 points/);
    assert.doesNotMatch(html, /\+100/);
    assert.match(html, /Unit 3 only/);
  }
});

test("restored matchmaking and result views show the server scope with historical All Units fallback", () => {
  for (const scope of [null, 1, 2, 3, 4] as const) {
    const waiting = reviewSnapshot("Waiting");
    waiting.match!.unit_scope = scope;
    const label = scope === null ? "All Units" : `Unit ${scope} only`;
    const queue = renderToStaticMarkup(createElement(TimeBattleScreen, {
      snapshot: waiting, playerId: reviewPlayer, now: Date.parse(waiting.server_now),
      busy: false, reconnecting: false, onCommand: () => {},
    }));
    assert.ok(queue.includes(label));
    const done = reviewSnapshot("Victory");
    done.match!.unit_scope = scope;
    const result = renderToStaticMarkup(createElement(TimeResults, {
      snapshot: done, playerId: reviewPlayer, busy: false, onAgain: () => {}, onBack: () => {},
    }));
    assert.ok(result.includes(label));
  }
});

test("placement results show progress before match five and scaled RP when placed", () => {
  const snapshot = reviewSnapshot("Victory");
  const props = {
    snapshot, playerId: reviewPlayer, busy: false, onAgain: () => {}, onBack: () => {},
  };
  snapshot.match!.result!.ranked = {
    season_id: "2026-10-01",
    counted: true,
    reason: "ranked",
    players: {},
    placements: { [reviewPlayer]: 4 },
    placement_target: 5,
  };
  const placing = renderToStaticMarkup(createElement(TimeResults, props));
  assert.match(placing, /Unranked/);
  assert.match(placing, /4\/5 placements/);
  assert.doesNotMatch(placing, /\+120 RP|10,000/);
  snapshot.match!.result!.ranked.placements![reviewPlayer] = 5;
  snapshot.match!.result!.ranked.placement_completed = [reviewPlayer];
  snapshot.match!.result!.ranked.players[reviewPlayer] = { before: 1000, after: 1012 };
  const placed = renderToStaticMarkup(createElement(TimeResults, props));
  assert.match(placed, /10,000/);
  assert.match(placed, /10,120/);
  assert.match(placed, /data-tier="gold"/);
  assert.match(placed, /Placements complete · Rank revealed/);
  assert.match(placed, /180 RP/);
  assert.match(placed, /Progress toward Platinum/);
  assert.doesNotMatch(placed, /Promoted|Demoted/);
  assert.match(placed, /\+120 RP/);
  assert.doesNotMatch(placed, /Unranked|5\/5 placements/);
});

test("ranked result feedback distinguishes promotion, demotion and Master", () => {
  for (const [before, after, feedback, tier] of [
    [1029, 1030, "Promoted to Platinum", "platinum"],
    [1065, 1064, "Demoted to Platinum", "platinum"],
    [1099, 1100, "Promoted to Master", "master"],
  ] as const) {
    const snapshot = reviewSnapshot("Victory");
    snapshot.match!.result!.ranked = {
      season_id: "2026-10-01",
      counted: true,
      reason: "ranked",
      players: { [reviewPlayer]: { before, after } },
      placements: { [reviewPlayer]: 5 },
      placement_target: 5,
      placement_completed: [],
    };
    const html = renderToStaticMarkup(createElement(TimeResults, {
      snapshot, playerId: reviewPlayer, busy: false, onAgain: () => {}, onBack: () => {},
    }));
    assert.ok(html.includes(feedback));
    assert.ok(html.includes(`data-tier="${tier}"`));
    assert.doesNotMatch(html, /Rank revealed/);
    if (tier === "master") {
      assert.match(html, /Highest tier reached/);
      assert.doesNotMatch(html, /Progress toward/);
    }
  }
});

test("a late-season result shows its own tier while the new season is still unranked", async () => {
  const { fixtureBoard } = await import("../src/dev/season-preview/fixtures");
  const snapshot = reviewSnapshot("Victory");
  snapshot.season = {
    season: { ...fixtureBoard.season, id: "2026-11-01" },
    position: null,
    placementMatches: 0,
  };
  snapshot.match!.result!.ranked = {
    season_id: "2026-10-01",
    counted: true,
    reason: "ranked",
    players: { [reviewPlayer]: { before: 1040, after: 1052 } },
    placements: { [reviewPlayer]: 5 },
    placement_target: 5,
    placement_completed: [reviewPlayer],
  };
  const html = renderToStaticMarkup(createElement(TimeResults, {
    snapshot, playerId: reviewPlayer, busy: false, onAgain: () => {}, onBack: () => {},
  }));
  assert.match(html, /October 2026 Season/);
  assert.match(html, /data-tier="platinum"/);
  assert.match(html, /10,520/);
  assert.match(html, /Placements complete · Rank revealed/);
  assert.doesNotMatch(html, /November 2026 Season|Unranked/);
});

test("profile, lobby and leaderboard share the display tier and respect real-name visibility", async () => {
  const { fixtureBoard, fixtureId } = await import("../src/dev/season-preview/fixtures");
  // The title editor imports a Next.js server action. Stub that unrelated
  // child while using the real profile identity component in Node SSR.
  const profileUrl = new URL("../src/components/profiles/profile-overview.tsx", import.meta.url);
  const profileRequire = createRequire(profileUrl);
  const profileExports: typeof import("../src/components/profiles/profile-overview") = {} as typeof import("../src/components/profiles/profile-overview");
  runInNewContext(ts.transpileModule(readFileSync(profileUrl, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText, {
    exports: profileExports,
    require: (name: string) => name === "./profile-progression"
      ? { ProfileProgression: () => null }
      : profileRequire(name),
  });
  const { ProfileOverview } = profileExports;
  const { RankedLeaderboard } = await import("../src/components/seasons/ranked-leaderboard");
  const { RankedLobby } = await import("../src/components/time-attack/ranked-lobby");
  const position = { ...fixtureBoard.entries[0]!, matches: 5, rp: 1030 };
  const season = { season: fixtureBoard.season, position };
  const profile = { id: fixtureId, nickname: "Ranked fixture", profile_image_path: null, rating: 1000 };
  const screens = [
    createElement(ProfileOverview, {
      profile, season, realName: "Profile Real Name",
      progression: { total_xp: 0, equipped_title_id: null, achievements: [] },
    }),
    createElement(RankedLeaderboard, {
      board: { ...fixtureBoard, entries: [position], your_position: position },
      currentUserId: fixtureId,
    }),
    createElement(RankedLobby, {
      player: { id: fixtureId, nickname: profile.nickname, hasPhoto: false, rating: 1000, kind: "student" },
      totalXp: 0,
      season,
      unitScope: "all",
      onUnitScope: () => {},
      onFind: () => {},
      loading: false,
      busy: false,
    }),
  ];
  const rendered = screens.map(screen => renderToStaticMarkup(screen));
  for (const html of rendered) {
    assert.match(html, /data-tier="platinum"/);
    assert.match(html, /10,300/);
  }
  assert.match(rendered[0]!, /Profile Real Name/);
  assert.doesNotMatch(rendered[1]!, /Profile Real Name/);
  assert.doesNotMatch(rendered[2]!, /Profile Real Name/);
  assert.match(renderToStaticMarkup(createElement(RankedLeaderboard, {
    board: { ...fixtureBoard, entries: [position] },
    currentUserId: fixtureId,
    identities: { [fixtureId]: "Profile Real Name" },
  })), /Profile Real Name/);
});

test("the match result has accessible level-up feedback past Level 5", () => {
  const snapshot=reviewSnapshot("Victory");
  const player=snapshot.match!.result!.players.find(p=>p.user_id===reviewPlayer)!;
  Object.assign(player,{ xp_before:1960,xp_earned:100,total_xp:2060,level_before:5,level_after:6 });
  const html=renderToStaticMarkup(createElement(TimeResults,{
    snapshot, playerId:reviewPlayer, busy:false, onAgain:()=>{}, onBack:()=>{},
  }));
  assert.match(html.replace(/<!--.*?-->/g,""),/role="status">Level up · 5 → 6/);
  assert.match(html,/640 XP remaining/);
});

test("profile season history displays recorded standings without filling missing values", async () => {
  const { SeasonHistory } = await import("../src/components/profiles/season-history");
  const html=renderToStaticMarkup(createElement(SeasonHistory,{
    entries: [
      { season_id:"2026-11-01", rank:1, rp:1160, matches:10, wins:8, losses:1, draws:1, official:true },
      { season_id:"2026-10-01", rank:3, official:false },
    ],
  }));
  assert.match(html,/11,600 RP/);
  assert.match(html,/data-tier="master"/);
  assert.match(html,/8W · 1L · 1D/);
  assert.match(html,/Final position 3/);
  assert.match(html,/Unofficial/);
  const incomplete=html.slice(html.indexOf("October 2026 Season"));
  assert.doesNotMatch(incomplete,/ RP|[0-9][WLD]|data-tier=/);
});
