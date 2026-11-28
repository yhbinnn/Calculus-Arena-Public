import { installRankedClock, passRankedPenalty } from "./helpers/ranked-clock";
import { test, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  calculateMomentum,
  battlePressure,
  opponentAdvance,
} from "../src/features/battle/mechanics";
import {
  completionXp,
  deriveLevel,
  levelProgress,
  titleName,
} from "../src/features/progression/rules";
import { validateBattleBody } from "../src/features/battle/request";
import type {
  MatchResult,
  RematchRequest,
  RivalryRecord,
  MatchRow,
  MatchPlayerRow,
} from "../src/features/battle/types";
import { setupBattleDb, A, B, C, OUT, sessionId } from "./helpers/battle-db";

const db = new PGlite();
before(() => setupBattleDb(db));
after(() => db.close());
beforeEach(async () => {
  await db.exec("begin");
  await installRankedClock(db);
});
afterEach(() => db.exec("rollback"));
const scalar = async <T>(sql: string, args: unknown[] = []) =>
  (await db.query<{ value: T }>(sql, args)).rows[0]!.value;
type Snapshot = {
  match: MatchRow | null;
  players: MatchPlayerRow[];
  rivalry: RivalryRecord | null;
  rematch: RematchRequest | null;
};
const snapshot = (actor = A, match?: string) =>
  scalar<Snapshot>("select battle_snapshot($1,$2) as value", [
    actor,
    match ?? null,
  ]);
const rematch = (actor: string, match: string, decision: string) =>
  scalar<string>("select battle_rematch($1,$2,$3) as value", [
    actor,
    match,
    decision,
  ]);
async function rejected(fn: () => Promise<unknown>, pattern: RegExp) {
  await db.exec("savepoint expected_rejection");
  try {
    await assert.rejects(fn(), pattern);
  } finally {
    await db.exec("rollback to expected_rejection;release expected_rejection");
  }
}
async function asActor<T>(
  actor: string | null,
  fn: () => Promise<T>,
  session = actor ? sessionId(actor) : null,
) {
  await db.exec(
    `savepoint actor;set local role ${actor ? "authenticated" : "anon"}`,
  );
  await db.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({
      sub: actor,
      session_id: session,
      amr: [{ method: "oauth" }],
    }),
  ]);
  try {
    return await fn();
  } finally {
    await db.exec("rollback to actor;release actor");
  }
}
async function pair(a = A, b = B) {
  const id = await scalar<string>("select battle_matchmake($1) as value", [a]);
  assert.equal(await scalar("select battle_matchmake($1) as value", [b]), id);
  await db.query(
    "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
    [id],
  );
  await snapshot(a, id);
  return id;
}
async function submit(actor: string, id: string, correct: readonly boolean[]) {
  for (const [index, value] of correct.entries()) {
    await passRankedPenalty(db, actor, id);
    await db.query("select battle_submit_answer($1,$2,$3,'B',$4)", [
      actor,
      id,
      `battle-q${index + 1}`,
      value,
    ]);
  }
}
async function complete(scoreA = 4, scoreB = 3, timeA = 1000, timeB = 2000) {
  const id = await pair();
  await submit(
    A,
    id,
    Array.from({ length: 5 }, (_, i) => i < scoreA),
  );
  await submit(
    B,
    id,
    Array.from({ length: 4 }, (_, i) => i < scoreB),
  );
  await db.query(
    "update battle_matches set started_at=clock_timestamp()-($2::text||' milliseconds')::interval where id=$1",
    [id, timeB],
  );
  await db.query(
    "update battle_match_players set finished_at=(select started_at from battle_matches where id=$1)+($2::text||' milliseconds')::interval where match_id=$1 and user_id=$3",
    [id, timeA, A],
  );
  // Owner-only disposable fixture: the draw assertion must not depend on CPU/IPC
  // delays between queries exceeding the production 100 ms tie tolerance.
  await db.query("select set_config('fixture.time_b_ms',$1,true)", [
    String(timeB),
  ]);
  await db.exec(`create or replace function private.fixture_finished_time() returns trigger language plpgsql as $$
    begin
      if new.user_id='${B}' and old.finished_at is null and new.finished_at is not null then
        new.finished_at:=(select started_at from public.battle_matches where id=new.match_id)
          +current_setting('fixture.time_b_ms')::integer * interval '1 millisecond';
      end if;
      return new;
    end;$$;
    create trigger fixture_finished_time before update on public.battle_match_players for each row execute function private.fixture_finished_time();`);
  await passRankedPenalty(db, B, id);
  await db.query("select battle_submit_answer($1,$2,'battle-q5','B',$3)", [
    B,
    id,
    scoreB === 5,
  ]);
  await db.exec(
    "drop trigger fixture_finished_time on public.battle_match_players",
  );
  const result = (await snapshot(A, id)).match!.result!;
  return { id, result };
}
const progression = (r: MatchResult, user = A) => r.progression![user]!;
const badges = (actor = A) =>
  db.query<{ achievement_id: string }>(
    "select achievement_id from user_achievements where user_id=$1 order by achievement_id",
    [actor],
  );

test("momentum grows for consecutive correct answers", () =>
  assert.deepEqual(calculateMomentum([true, true, true]), {
    current: 3,
    maximum: 3,
  }));
test("incorrect answers reset momentum without losing the maximum", () =>
  assert.deepEqual(calculateMomentum([true, true, false, true]), {
    current: 1,
    maximum: 2,
  }));
test("maximum momentum handles empty, all-wrong and separated runs", () => {
  assert.equal(calculateMomentum([]).maximum, 0);
  assert.equal(calculateMomentum([false, false]).maximum, 0);
  assert.deepEqual(calculateMomentum([true, false, true, true, true]), {
    current: 3,
    maximum: 3,
  });
});
test("active snapshots never disclose momentum or progression even after the local player finishes", async () => {
  const id = await pair();
  await submit(A, id, [true, true, true, true, true]);
  const raw = JSON.stringify(await snapshot(A, id));
  assert.doesNotMatch(
    raw,
    /max_momentum|xp_earned|is_correct|correctness|submitted_answer/,
  );
  assert.equal((await snapshot(A, id)).match!.result, null);
});
test("server-derived best momentum follows question order and never changes the winner", async () => {
  const id = await pair();
  await submit(A, id, [true, true, false, true, true]);
  await submit(B, id, [true, true, true, false, false]);
  const r = (await snapshot()).match!.result!;
  assert.equal(progression(r).max_momentum, 2);
  assert.equal(progression(r, B).max_momentum, 3);
  assert.equal(r.winner, A); // 4 correct beats 3 despite lower momentum.
});
test("opponent progress increase generates one event", () => {
  const before = { matchId: A, opponentId: B, count: 2 };
  assert.equal(opponentAdvance(before, { ...before, count: 3 }).advanced, true);
});
test("duplicate Realtime progress and backwards responses do not repeat the event", () => {
  const initial = { matchId: A, opponentId: B, count: 2 };
  const first = opponentAdvance(initial, { ...initial, count: 3 });
  assert.equal(
    opponentAdvance(first.tracker, { ...initial, count: 3 }).advanced,
    false,
  );
  assert.equal(
    opponentAdvance(first.tracker, { ...initial, count: 2 }).advanced,
    false,
  );
});
test("restoring or changing matches establishes a baseline without a fake advance notification", () => {
  assert.equal(
    opponentAdvance(null, { matchId: A, opponentId: B, count: 4 }).advanced,
    false,
  );
  assert.equal(
    opponentAdvance(
      { matchId: A, opponentId: B, count: 4 },
      { matchId: C, opponentId: B, count: 0 },
    ).advanced,
    false,
  );
});
test("Q5 has the final-question state", () =>
  assert.deepEqual(battlePressure(4, 4, 1), {
    close: false,
    final: true,
    clutch: false,
  }));
test("close Q5 is clutch and close uses submitted progress only", () => {
  assert.deepEqual(battlePressure(4, 4, 3), {
    close: true,
    final: true,
    clutch: true,
  });
  assert.equal(battlePressure(2, 2, 1).close, false);
  assert.equal(battlePressure(2, 2, 4).close, false);
});
test("clutch is presentation-only and HTTP rejects attempts to change scoring", () => {
  assert.throws(() =>
    validateBattleBody("answer", {
      matchId: A,
      questionId: "battle-q5",
      submittedAnswer: "B",
      clutchBonus: 25,
    }),
  );
});
test("valid participant can request a same-opponent rematch", async () => {
  const { id } = await complete();
  assert.equal(await rematch(A, id, "request"), id);
  const r = (await snapshot(B, id)).rematch!;
  assert.equal(r.requester_id, A);
  assert.equal(r.opponent_id, B);
  assert.equal(r.status, "requested");
});
test("unrelated user cannot request a rematch", async () => {
  const { id } = await complete();
  await rejected(() => rematch(C, id, "request"), /access denied/);
});
test("opponent accepting creates a fresh shared countdown with the same pair", async () => {
  const { id } = await complete();
  await rematch(A, id, "request");
  const next = await rematch(B, id, "accept");
  assert.notEqual(next, id);
  assert.equal((await snapshot()).match!.id, next);
  assert.equal((await snapshot(B)).match!.id, next);
  assert.equal((await snapshot()).match!.status, "countdown");
  assert.equal((await snapshot()).players.length, 2);
});
test("requester and outsider cannot accept on behalf of the opponent", async () => {
  const { id } = await complete();
  await rematch(A, id, "request");
  await rejected(() => rematch(A, id, "accept"), /Only the opponent/);
  await rejected(() => rematch(C, id, "accept"), /access denied/);
});
test("mutual requests and repeated acceptance create only one new Battle", async () => {
  const { id } = await complete();
  await rematch(A, id, "request");
  const next = await rematch(B, id, "request");
  assert.equal(await rematch(B, id, "accept"), next);
  assert.equal(await rematch(A, id, "request"), next);
  assert.equal(
    await scalar("select count(*)::int as value from battle_matches"),
    2,
  );
});
test("rematch leaves original result, answers, XP and rating unchanged", async () => {
  const { id, result } = await complete();
  const before = (
    await db.query(
      "select id,total_xp,rating,wins,losses from profiles order by id",
    )
  ).rows;
  await rematch(A, id, "request");
  await rematch(B, id, "accept");
  assert.deepEqual((await snapshot(A, id)).match!.result, result);
  assert.deepEqual(
    (
      await db.query(
        "select id,total_xp,rating,wins,losses from profiles order by id",
      )
    ).rows,
    before,
  );
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.battle_answers where match_id=$1",
      [id],
    ),
    10,
  );
});
test("opponent can decline, and declined requests cannot create matches", async () => {
  const { id } = await complete();
  await rematch(A, id, "request");
  await rematch(B, id, "decline");
  await rematch(B, id, "accept");
  assert.equal((await snapshot(A, id)).rematch!.status, "declined");
  assert.equal(
    await scalar("select count(*)::int as value from battle_matches"),
    1,
  );
});
test("requests expire after their server deadline and acceptance cannot resurrect them", async () => {
  const { id } = await complete();
  await rematch(A, id, "request");
  await db.query(
    "update battle_rematch_requests set created_at=clock_timestamp()-interval '61 seconds',expires_at=clock_timestamp()-interval '1 second' where source_match_id=$1",
    [id],
  );
  await rematch(B, id, "accept");
  assert.equal((await snapshot(A, id)).rematch!.status, "expired");
  assert.equal(
    await scalar("select count(*)::int as value from battle_matches"),
    1,
  );
});
test("normal matchmaking while a rematch is pending cannot create a second current membership", async () => {
  const { id } = await complete();
  await rematch(A, id, "request");
  await scalar("select battle_matchmake($1) as value", [A]);
  await rejected(() => rematch(B, id, "accept"), /current match/);
  assert.equal(
    await scalar(
      "select count(*)::int as value from battle_match_players where user_id=$1 and is_current",
      [A],
    ),
    1,
  );
});
test("incomplete matches, invalid decisions and non-school accounts cannot request rematches", async () => {
  const id = await pair();
  await rejected(() => rematch(A, id, "request"), /Completed match/);
  await rejected(() => rematch(A, id, "fake"), /Invalid rematch/);
  await rejected(() => rematch(OUT, id, "request"), /School access/);
});
test("first completed meeting derives the canonical rivalry record", async () => {
  const { result } = await complete();
  assert.equal(result.rivalry!.total_matches, 1);
  assert.equal(result.rivalry!.player_a, A);
  assert.equal(result.rivalry!.player_b, B);
  assert.equal(result.rivalry!.wins_a, 1);
});
test("subsequent reversed-order meetings update the same derived rivalry", async () => {
  await complete();
  await complete(1, 4);
  const forward = await scalar<RivalryRecord>(
    "select private.battle_rivalry($1,$2) as value",
    [A, B],
  );
  const reverse = await scalar<RivalryRecord>(
    "select private.battle_rivalry($1,$2) as value",
    [B, A],
  );
  assert.deepEqual(forward, reverse);
  assert.equal(forward.total_matches, 2);
  assert.equal(forward.wins_a, 1);
  assert.equal(forward.wins_b, 1);
});
test("draws increment rivalry draws without inventing a winner", async () => {
  const { result } = await complete(5, 5, 1000, 1000);
  assert.equal(result.winner, null);
  assert.equal(result.rivalry!.draws, 1);
  assert.equal(result.rivalry!.wins_a, 0);
  assert.equal(result.rivalry!.wins_b, 0);
});
for (const [name, a, b, expectedA, expectedB] of [
  ["win adds 25 to completion XP", 4, 3, 75, 50],
  ["loss still earns completion XP", 1, 4, 50, 75],
  ["perfect winning Battle adds both bonuses", 5, 4, 100, 50],
  ["perfect draw earns completion and perfect bonuses", 5, 5, 75, 75],
  ["non-perfect draw earns only completion XP", 3, 3, 50, 50],
] as const)
  test(name, async () => {
    const { result } = await complete(a, b, 1000, a === b ? 1000 : 2000);
    assert.equal(progression(result).xp_earned, expectedA);
    assert.equal(progression(result, B).xp_earned, expectedB);
    for (const id of [A, B])
      assert.equal(
        progression(result, id).xp_earned,
        completionXp(
          true,
          result.winner === id,
          result.players.find((p) => p.user_id === id)!.correct,
        ),
      );
  });
test("incomplete/abandoned Battles grant no XP or achievements", async () => {
  const id = await pair();
  await submit(A, id, [true, true, true, true, true]);
  assert.equal(
    await scalar("select sum(total_xp)::int as value from profiles"),
    0,
  );
  assert.equal((await badges()).rows.length, 0);
  assert.equal(completionXp(false, true, 5), 0);
});
test("repeated finalization and restore cannot award XP or achievements twice", async () => {
  const { id, result } = await complete(5, 0);
  const before = (
    await db.query(
      "select * from user_achievements order by user_id,achievement_id",
    )
  ).rows;
  for (let i = 0; i < 3; i++) {
    await db.query("select private.finalize_battle($1)", [id]);
    await snapshot();
  }
  assert.equal(
    await scalar("select total_xp as value from profiles where id=$1", [A]),
    100,
  );
  assert.deepEqual(
    (
      await db.query(
        "select * from user_achievements order by user_id,achievement_id",
      )
    ).rows,
    before,
  );
  assert.deepEqual((await snapshot()).match!.result, result);
});
test("legacy level thresholds through Level 5 agree with current presentation", async () => {
  for (const [xp, level] of [
    [0, 1],
    [199, 1],
    [200, 2],
    [499, 2],
    [500, 3],
    [899, 3],
    [900, 4],
    [1399, 4],
    [1400, 5],
  ]) {
    assert.equal(deriveLevel(xp!), level);
    assert.equal(
      await scalar("select private.battle_level($1) as value", [xp]),
      level,
    );
  }
  assert.throws(() => deriveLevel(-1));
  assert.throws(() => deriveLevel(2.5));
  assert.equal(levelProgress(1400).nextThreshold, 2000);
});
test("result level-up is server-derived from old and new XP", async () => {
  await db.query("update profiles set total_xp=150 where id=$1", [A]);
  const { result } = await complete();
  assert.equal(progression(result).xp_before, 150);
  assert.equal(progression(result).total_xp, 225);
  assert.equal(progression(result).level_before, 1);
  assert.equal(progression(result).level_after, 2);
});
test("first win unlocks First Blood", async () => {
  const { result } = await complete();
  assert.ok(progression(result).new_achievements.includes("first_blood"));
  assert.equal(
    (await badges()).rows.filter((b) => b.achievement_id === "first_blood")
      .length,
    1,
  );
});
test("5/5 unlocks Perfect Run even when the player loses on time", async () => {
  const { result } = await complete(5, 5, 3000, 1000);
  assert.ok(progression(result).new_achievements.includes("perfect_run"));
  assert.equal(result.winner, B);
});
test("three actual successive wins unlock Hot Streak", async () => {
  await complete();
  await complete();
  const { result } = await complete();
  assert.ok(progression(result).new_achievements.includes("hot_streak"));
});
test("third completed rivalry match unlocks Rival for both players", async () => {
  await complete();
  await complete(2, 4);
  const { result } = await complete();
  assert.ok(progression(result).new_achievements.includes("rival"));
  assert.ok(progression(result, B).new_achievements.includes("rival"));
});
test("equal-accuracy speed winner unlocks Speed Demon", async () => {
  const { result } = await complete(3, 3, 1000, 2000);
  assert.equal(result.winner, A);
  assert.ok(progression(result).new_achievements.includes("speed_demon"));
  assert.ok(!progression(result, B).new_achievements.includes("speed_demon"));
});
test("unequal accuracy never unlocks Speed Demon and draws do not unlock it", async () => {
  const first = await complete(4, 3);
  const second = await complete(3, 3, 1000, 1000);
  for (const r of [first.result, second.result])
    assert.ok(!progression(r).new_achievements.includes("speed_demon"));
});
test("already unlocked achievements are never reported as newly earned in later matches", async () => {
  await complete(5, 0);
  const { result } = await complete(5, 0);
  assert.ok(!progression(result).new_achievements.includes("first_blood"));
  assert.ok(!progression(result).new_achievements.includes("perfect_run"));
});
test("unlocked title can be equipped and cleared by its owner", async () => {
  await complete();
  await asActor(A, () => db.query("select equip_profile_title('first_blood')")); // scope rolls back the title change
  await db.query("select set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({
      sub: A,
      session_id: sessionId(A),
      amr: [{ method: "oauth" }],
    }),
  ]);
  await db.query("select equip_profile_title('first_blood')");
  assert.equal(
    await scalar(
      "select equipped_title_id as value from profiles where id=$1",
      [A],
    ),
    "first_blood",
  );
  assert.equal(titleName("first_blood"), "Arena Rookie");
  await db.query("select equip_profile_title(null)");
  assert.equal(
    await scalar(
      "select equipped_title_id as value from profiles where id=$1",
      [A],
    ),
    null,
  );
});
test("locked titles and another player's unlocked titles cannot be equipped", async () => {
  await complete();
  await assert.rejects(
    asActor(B, () => db.query("select equip_profile_title('first_blood')")),
    /locked/,
  );
  await assert.rejects(
    asActor(A, () => db.query("select equip_profile_title('hot_streak')")),
    /locked/,
  );
  await assert.rejects(
    asActor(A, () => db.query("select equip_profile_title('invented')")),
    /locked/,
  );
});
test("a title RPC always acts on auth.uid and cannot change another profile", async () => {
  await complete();
  await asActor(A, async () => {
    await db.query("select equip_profile_title('first_blood')");
    assert.equal(
      await scalar(
        "select (get_player_progression($1)->>'equipped_title_id') as value",
        [B],
      ),
      null,
    );
    await assert.rejects(
      db.query(
        "update profiles set equipped_title_id='first_blood' where id=$1",
        [B],
      ),
      /permission denied/,
    );
  });
});
test("composite foreign key prevents trusted tooling from equipping another user's unlock", async () => {
  await complete();
  await rejected(
    () =>
      db.query(
        "update profiles set equipped_title_id='first_blood' where id=$1",
        [B],
      ),
    /foreign key/,
  );
});
test("browser roles cannot directly award XP, unlock badges, change rivalry or fabricate rematches", async () => {
  const { id } = await complete();
  for (const actor of [A, B, C, null])
    for (const sql of [
      "update profiles set total_xp=999999",
      `insert into user_achievements(user_id,achievement_id) values('${C}','rival')`,
      "update user_achievements set achievement_id='hot_streak'",
      "update battle_matches set winner_user_id='" + C + "'",
      `insert into battle_rematch_requests(source_match_id,requester_id,opponent_id) values('${id}','${A}','${C}')`,
      "update battle_rematch_requests set status='accepted'",
      `select battle_rematch('${B}','${id}','accept')`,
      `select private.award_battle_progression('${id}')`,
    ])
      await assert.rejects(
        asActor(actor, () => db.query(sql)),
        /permission denied/,
      );
});
test("HTTP rejects progression and fake participant fields on every mutation", () => {
  for (const [action, body] of [
    ["answer", { matchId: A, questionId: "battle-q1", submittedAnswer: "B" }],
    ["rematch", { matchId: A, decision: "request" }],
    ["matchmake", {}],
  ] as const)
    for (const key of [
      "xpEarned",
      "level",
      "newXP",
      "achievementUnlock",
      "opponentId",
      "requesterId",
      "userId",
      "equipped_title_id",
      "maxMomentum",
    ])
      assert.throws(() => validateBattleBody(action, { ...body, [key]: 100 }));
});
test("progression projection is school-only and excludes email, roles and private answer data", async () => {
  await complete();
  const data = await asActor(B, () =>
    scalar<Record<string, unknown>>(
      "select get_player_progression($1) as value",
      [A],
    ),
  );
  assert.deepEqual(Object.keys(data).sort(), [
    "achievements",
    "equipped_title_id",
    "total_xp",
  ]);
  assert.equal(
    await asActor(OUT, () =>
      scalar("select get_player_progression($1) as value", [A]),
    ),
    null,
  );
  assert.equal(
    await asActor(
      A,
      () => scalar("select get_player_progression($1) as value", [B]),
      "revoked",
    ),
    null,
  );
  await assert.rejects(
    asActor(null, () => db.query("select get_player_progression($1)", [A])),
    /permission denied/,
  );
});
test("rematch RLS reveals requests only to actual participants with a live school session", async () => {
  const { id } = await complete();
  await rematch(A, id, "request");
  assert.equal(
    (await asActor(A, () => db.query("select * from battle_rematch_requests")))
      .rows.length,
    1,
  );
  assert.equal(
    (await asActor(B, () => db.query("select * from battle_rematch_requests")))
      .rows.length,
    1,
  );
  assert.equal(
    (await asActor(C, () => db.query("select * from battle_rematch_requests")))
      .rows.length,
    0,
  );
  assert.equal(
    (
      await asActor(
        A,
        () => db.query("select * from battle_rematch_requests"),
        "revoked",
      )
    ).rows.length,
    0,
  );
});
test("new function ACL/search_path and new-table RLS catalog checks pass under broad defaults", async () => {
  const rows = (
    await db.query<{
      name: string;
      config: string[];
      pub: boolean;
      anon: boolean;
      authenticated: boolean;
      service: boolean;
    }>(`select p.proname as name,p.proconfig as config,
    exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') as pub,
    has_function_privilege('anon',p.oid,'EXECUTE') as anon,has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
    has_function_privilege('service_role',p.oid,'EXECUTE') as service from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.proname in ('battle_level','battle_rivalry','award_battle_progression','get_player_progression','equip_profile_title','battle_rematch')`)
  ).rows;
  assert.equal(rows.length, 6);
  for (const r of rows) {
    assert.deepEqual(r.config, ['search_path=""']);
    assert.equal(r.pub, false, r.name);
    assert.equal(r.anon, false, r.name);
    assert.equal(
      r.authenticated,
      ["get_player_progression", "equip_profile_title"].includes(r.name),
    );
    assert.equal(r.service, r.name === "battle_rematch");
  }
  const tables = (
    await db.query<{ relrowsecurity: boolean }>(
      "select relrowsecurity from pg_class where relname in ('user_achievements','battle_rematch_requests')",
    )
  ).rows;
  assert.equal(tables.length, 2);
  assert.ok(tables.every((t) => t.relrowsecurity));
});
test("migration preserves the original accuracy-first and rating algorithm verbatim", () => {
  const old = readFileSync(
    new URL(
      "../supabase/migrations/20261004005537_battle_multiplayer.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const next = readFileSync(
    new URL(
      "../supabase/migrations/20261008101106_battle_game_mechanics.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const start = old.indexOf("  -- Accuracy first;");
  const end = old.indexOf("  payload:=", start);
  assert.ok(next.includes(old.slice(start, end)));
  assert.doesNotMatch(next, /\b(drop|truncate|delete)\s+(table|from|column)/i);
});

test("upgrading a populated pre-mechanics database preserves old results/stats and performs no reward backfill", async () => {
  const oldDb = new PGlite();
  try {
    await setupBattleDb(oldDb, false);
    const id = (
      await oldDb.query<{ id: string }>("select battle_matchmake($1) as id", [
        A,
      ])
    ).rows[0]!.id;
    await oldDb.query("select battle_matchmake($1)", [B]);
    await oldDb.query(
      "update battle_matches set started_at=clock_timestamp()-interval '10 seconds' where id=$1",
      [id],
    );
    for (let q = 1; q <= 5; q++)
      for (const actor of [A, B])
        await oldDb.query("select battle_submit_answer($1,$2,$3,'B',$4)", [
          actor,
          id,
          `battle-q${q}`,
          actor === A,
        ]);
    const before = (
      await oldDb.query(
        "select id,email,nickname,rating,wins,losses,current_streak,best_streak,profile_image_path from profiles order by id",
      )
    ).rows;
    const result = (
      await oldDb.query<{ result: MatchResult }>(
        "select result from battle_matches where id=$1",
        [id],
      )
    ).rows[0]!.result;
    await oldDb.exec(
      await readFile(
        new URL(
          "../supabase/migrations/20261008101106_battle_game_mechanics.sql",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    assert.deepEqual(
      (
        await oldDb.query(
          "select id,email,nickname,rating,wins,losses,current_streak,best_streak,profile_image_path from profiles order by id",
        )
      ).rows,
      before,
    );
    assert.deepEqual(
      (
        await oldDb.query<{ result: MatchResult }>(
          "select result from battle_matches where id=$1",
          [id],
        )
      ).rows[0]!.result,
      result,
    );
    await oldDb.query("select private.finalize_battle($1)", [id]);
    assert.equal(
      (
        await oldDb.query<{ total: number }>(
          "select sum(total_xp)::int as total from profiles",
        )
      ).rows[0]!.total,
      0,
    );
    assert.equal(
      (await oldDb.query("select * from user_achievements")).rows.length,
      0,
    );
  } finally {
    await oldDb.close();
  }
});

test("progression failure rolls back final answer, rating, XP, achievements and completion atomically", async () => {
  const id = await pair();
  await submit(A, id, [true, true, true, true, true]);
  await submit(B, id, [false, false, false, false]);
  await passRankedPenalty(db, B, id);
  await db.query("update profiles set total_xp=2147483647 where id=$1", [A]);
  const before = (
    await db.query(
      "select id,rating,wins,losses,total_xp from profiles order by id",
    )
  ).rows;
  await rejected(
    () =>
      db.query("select battle_submit_answer($1,$2,'battle-q5','B',false)", [
        B,
        id,
      ]),
    /out of range/,
  );
  assert.equal((await snapshot()).match!.status, "active");
  assert.equal((await snapshot()).match!.result, null);
  assert.deepEqual(
    (
      await db.query(
        "select id,rating,wins,losses,total_xp from profiles order by id",
      )
    ).rows,
    before,
  );
  assert.equal(
    await scalar(
      "select count(*)::int as value from private.battle_answers where match_id=$1",
      [id],
    ),
    9,
  );
  assert.equal(
    (await db.query("select * from user_achievements")).rows.length,
    0,
  );
});
