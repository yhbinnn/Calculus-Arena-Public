import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { AnswerFeedback } from "../src/components/arena/answer-feedback";
import { TimeQuestionPanel } from "../src/components/time-attack/question-panel";
import type { TimeBattleScreen } from "../src/components/time-attack/battle-screen";
import { reviewSnapshot, reviewNow, reviewPlayer } from "../src/dev/time-attack-preview/fixtures";
import { advanceFeedback, emptyFeedback, isBlackoutActive, shieldRemainingMs } from "../src/features/time-attack/feedback";

const start = Date.parse("2026-11-08T10:00:00Z");
const feedback = (correct: boolean, id = "answer-1") => ({id, correct, at: new Date(start).toISOString()});
const render = (correct: boolean, elapsed: number, pending = false) => renderToStaticMarkup(createElement(AnswerFeedback, {
  feedback: feedback(correct), now: start + elapsed, pending, points: correct ? 150 : 0,
  availableAt: correct ? null : new Date(start + 2500).toISOString(),
}));

test("confirmed feedback appears immediately and keeps the existing correct/incorrect intervals", () => {
  for (const elapsed of [0, 499]) {
    assert.match(render(true, elapsed), />CORRECT</);
    assert.match(render(true, elapsed), /\+150 POINTS/);
  }
  assert.equal(render(true, 500), "");
  assert.equal(render(true, 4000), "");
  assert.match(render(false, 0), />INCORRECT</);
  assert.match(render(false, 0), /2\.5<small/);
  assert.match(render(false, 1200), /1\.3<small/);
  assert.match(render(false, 2499), />INCORRECT</);
  assert.equal(render(false, 2500), "");
  assert.equal(render(false, 10000), "");
});

test("pending verification replaces old feedback without a stale penalty countdown", () => {
  const html = render(false, 1000, true);
  assert.match(html, /Checking answer/);
  assert.doesNotMatch(html, /INCORRECT|Next question|answer-response-countdown/);
});

test("deadline wakeup removes feedback between clock ticks and never replays the same confirmation", () => {
  const require = createRequire(import.meta.url);
  const exports: {AnswerFeedback?: typeof AnswerFeedback} = {};
  let expired: string | null = null;
  const timers: {fn: () => void; ms: number}[] = [];
  const effects: (() => void | (() => void))[] = [];
  runInNewContext(ts.transpileModule(readFileSync("src/components/arena/answer-feedback.tsx", "utf8"), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText, {
    exports,
    require: (id: string) => id === "react" ? {
      useState: () => [expired, (value: string) => {expired = value;}],
      useEffect: (fn: () => void | (() => void)) => effects.push(fn),
    } : require(id),
    setTimeout: (fn: () => void, ms: number) => {timers.push({fn, ms});return timers.length;},
    clearTimeout: () => {},
  });
  for (const correct of [true, false]) {
    expired = null; timers.length = 0; effects.length = 0;
    const props = {feedback: feedback(correct), now: start + (correct ? 400 : 2400), pending: false,
      availableAt: correct ? null : new Date(start + 2500).toISOString()};
    assert.ok(exports.AnswerFeedback!(props));
    effects.splice(0).forEach(fn => fn());
    assert.equal(timers[0]!.ms, 100);
    timers[0]!.fn();
    assert.equal(exports.AnswerFeedback!(props), null, "No parent clock update is required to hide it");
    assert.ok(exports.AnswerFeedback!({...props, feedback: feedback(correct, "answer-2")}));
  }
});

test("long scrollable questions cannot contain or displace the feedback overlay, which stays below Blackout", () => {
  const require = createRequire(import.meta.url);
  const exports: {TimeBattleScreen?: typeof TimeBattleScreen} = {};
  const empty = () => null;
  runInNewContext(ts.transpileModule(readFileSync("src/components/time-attack/battle-screen.tsx", "utf8"), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText, {
    exports,
    require: (id: string) => {
      if (id === "./battle-layout.module.css") return {default:{battleLayout:"layout",answerFeedbackOverlay:"feedback-overlay",blackout:"blackout"}};
      if (id === "./arena-viewport") return {ArenaViewport:({children}: {children: React.ReactNode}) => children};
      if (id === "./question-panel") return {TimeQuestionPanel};
      if (id === "@/components/arena/answer-feedback") return {AnswerFeedback};
      if (id === "@/features/time-attack/feedback") return {isBlackoutActive,shieldRemainingMs};
      if (id === "@/features/time-attack/use-battle-feedback") return {useBattleFeedback:(snapshot: Parameters<typeof advanceFeedback>[1], playerId: string, now: number)=>({notices:[], banner:advanceFeedback(emptyFeedback,snapshot,playerId,now).banner?.notice})};
      if (id === "@/features/time-attack/unit-scope") return {unitScopeLabel:()=>"All Units"};
      if (id === "radix-ui") return {Dialog:{Root:empty}};
      if (id === "./hud") return {TimeHUD:empty};
      if (id === "./item-tray") return {TimeItemTray:empty};
      if (id === "./battle-banner") return {BattleBanner:({notice}: {notice?: {title: string; detail: string}})=>createElement("div",{role:"status"},notice?.title,notice?.detail)};
      if (id === "./arena-effects") return {ArenaEffects:empty};
      if (id === "@/components/audio/sound-controls") return {SoundControls:empty};
      if (id === "@/components/profiles/profile-photo") return {ProfilePhoto:empty};
      if (id === "@/components/ui/button") return {Button:empty};
      return require(id);
    },
  });
  const snapshot=reviewSnapshot("Correct");
  snapshot.question!.text="A long calculus question. ".repeat(200)+"Evaluate $\\frac{x^2-4}{x-2}$.";
  snapshot.question!.assets=[{type:"table",caption:"Function values",headers:["$x$","$f(x)$"],rows:[["2","4"]]}];
  const props={snapshot,playerId:reviewPlayer,now:reviewNow,busy:false,reconnecting:false,onCommand:()=>{}};
  const html=renderToStaticMarkup(createElement(exports.TimeBattleScreen!,props));
  assert.match(html,/<table/);
  assert.match(html,/class="katex"/);
  assert.ok(html.indexOf('class="feedback-overlay"')>html.indexOf('</section>'),"Feedback is a sibling outside the entire scrollable question");
  const status=html.slice(html.indexOf('aria-label="Battle status"'),html.indexOf('<section'));
  assert.doesNotMatch(status,/answer-response/);
  snapshot.own!.blackout_until=new Date(reviewNow+5500).toISOString();
  const dark=renderToStaticMarkup(createElement(exports.TimeBattleScreen!,props));
  assert.match(dark,/style="visibility:hidden" inert="" aria-hidden="true"/);
  assert.ok(dark.indexOf('class="feedback-overlay"')<dark.indexOf('class="blackout"'));
  assert.match(dark,/>BLACKOUT</);
  snapshot.own!.blackout_until=null;
  snapshot.events=[{id:'confirmed-attack',actor:reviewPlayer,target:'peer',kind:'item_used',item_kind:'blackout',item_id:'manual-item',at:snapshot.server_now,sequence:2}];
  const success=renderToStaticMarkup(createElement(exports.TimeBattleScreen!,props));
  assert.match(success,/BLACKOUT HIT!/);assert.match(success,/Opponent’s screen hidden/);
  const confirmed = snapshot.events[0]!;
  snapshot.events = [];
  for(const error of ['Request failed. Retry safely.','Attack blocked by immunity. Your item was not consumed.']) {
    const failed=renderToStaticMarkup(createElement(exports.TimeBattleScreen!,{...props,error}));
    assert.ok(failed.includes(error));assert.doesNotMatch(failed,/BLACKOUT HIT!/);
  }
  snapshot.events = [{...confirmed,id:'shield-block',kind:'shield_blocked',sequence:1},confirmed];
  const blocked=renderToStaticMarkup(createElement(exports.TimeBattleScreen!,props));
  assert.match(blocked,/ATTACK BLOCKED!/);assert.match(blocked,/Opponent’s Shield absorbed/);
  assert.doesNotMatch(blocked,/BLACKOUT HIT!/);
  snapshot.own!.shield=true;snapshot.own!.shield_until=new Date(reviewNow+20000).toISOString();
  assert.match(renderToStaticMarkup(createElement(exports.TimeBattleScreen!,props)),/SHIELD ACTIVE/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(exports.TimeBattleScreen!,{...props,now:reviewNow+20000})),/SHIELD ACTIVE/);
});
