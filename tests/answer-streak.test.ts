import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb, A, B } from "./helpers/battle-db";
import type { TimeSnapshot } from "../src/features/time-attack/types";

test("ranked streaks settle into the answer ledger once, synchronize and compose with Double Points", async () => {
  const db = new PGlite();
  try {
    await setupBattleDb(db, true, true, undefined, true, true, true, true, true, true, true, true, true, true);
    await db.exec(`
      create or replace function private.arena_time_now() returns timestamptz
      language sql volatile set search_path='' as $$select current_setting('fixture.fixed_now')::timestamptz$$;
      create or replace function private.ranked_clock() returns timestamptz
      language sql volatile set search_path='' as $$select private.arena_time_now()$$;
      select set_config('fixture.fixed_now','2096-01-10 00:00:00+00',false);
      select private.activate_unified_ranked_test('2096-01-01','RESET CURRENT TEST SEASON TO ZERO');
      update private.arena_time_questions set publication_status='archived';
      update private.arena_time_config set rules=jsonb_set(rules,'{weights}','{"double_points":1}');
      insert into private.arena_time_questions(id,unit,topic,subtopic,difficulty,target_seconds,question,choices,correct_answer,explanation,validation_status,publication_status)
      select 'STREAK-'||n,1,'Limits','Limits',1,10,'Evaluate the limit '||n,'{"A":"1","B":"2","C":"3","D":"4"}',
        'A','Fixture explanation','validated','published' from generate_series(1,20) n;
    `);
    const call = async (player: string, action: string, payload: object = {}) =>
      (await db.transaction(async (tx) => {
        await tx.exec("set local role service_role");
        return tx.query<{ snapshot: TimeSnapshot }>(
          "select public.arena_time_request($1,$2,$3) as snapshot",
          [player, action, JSON.stringify(payload)],
        );
      })).rows[0]!.snapshot;
    const advance = async (seconds: number) => db.query(
      "select set_config('fixture.fixed_now',(private.arena_time_now()+$1*interval '1 second')::text,false)",
      [seconds],
    );
    const settings = { mode: "items", duration_seconds: 210, unit_scope: 1 };
    const startMatch = async () => {
      const first = await call(A, "matchmake", settings);
      const match_id = first.match!.id;
      assert.equal((await call(B, "matchmake", settings)).match!.id, match_id);
      await call(A, "ready", { match_id });
      await call(B, "ready", { match_id });
      await advance(4);
      await call(B, "restore");
      const snapshot = await call(A, "restore");
      assert.equal(Date.parse(snapshot.match!.ends_at!) - Date.parse(snapshot.match!.started_at!), 210_000);
      return snapshot;
    };
    const answer = async (player: string, state: TimeSnapshot, key: "A" | "B") => {
      const instance_id = state.question!.instance_id;
      const choice_id = (await db.query<{ token: string }>(
        "select choice_ids->>$2::text as token from private.arena_time_instances where id=$1",
        [instance_id, key],
      )).rows[0]!.token;
      const command = { match_id: state.match!.id, instance_id, choice_id };
      await advance(3);
      return { snapshot: await call(player, "answer", command), command };
    };
    let legacy = await startMatch();
    const legacyId = legacy.match!.id;
    legacy = (await answer(A, legacy, "A")).snapshot;
    assert.equal(legacy.feedback!.awarded_points, 100);

    const readLedger = () => db.query(`
      select (select jsonb_agg(to_jsonb(p) order by slot) from public.arena_time_players p where match_id=$1) as players,
        (select jsonb_agg(to_jsonb(i) order by user_id,ordinal) from private.arena_time_instances i where match_id=$1) as instances,
        (select to_jsonb(d) from private.arena_time_decks d where match_id=$1) as deck,
        (select to_jsonb(m) from public.arena_time_matches m where id=$1) as match
    `, [legacyId]).then((result) => result.rows);
    const before = await readLedger();
    await db.exec(await readFile(new URL(
      "../supabase/migrations/20261113125536_answer_streak_multiplier.sql", import.meta.url,
    ), "utf8"));
    assert.deepEqual(await readLedger(), before);

    legacy = (await answer(A, legacy, "A")).snapshot;
    assert.equal(legacy.feedback!.awarded_points, 100);
    assert.equal(legacy.players[0]!.streak, 2);
    assert.equal(legacy.players[0]!.streak_multiplier, 1);
    assert.equal(legacy.players[0]!.score, 200);
    await call(A, "leave", { match_id: legacyId });

    let state = await startMatch();
    const match_id = state.match!.id;

    let score = 0;
    const multipliers = [1, 1.1, 1.3, 1.5, 1.7, 1.9, 2.2, 2.4, 2.7, 3, 3, 1, 1];
    for (const [index, multiplier] of multipliers.entries()) {
      const correct = index !== 11;
      const streak = index < 11 ? index + 1 : correct ? 1 : 0;
      const double = index === 5 || index === 11;
      if (double) {
        state = await call(A, "item", {
          match_id,
          item_id: state.own!.inventory.find((item) => item.kind === "double_points")!.id,
        });
        assert.equal(state.own!.double_points, true);
        assert.equal(state.own!.streak, index);
      }
      const question = state.question!;
      const accepted = await answer(A, state, correct ? "A" : "B");
      state = accepted.snapshot;
      const earned = correct ? Math.round(question.base_points! * multiplier * (double ? 2 : 1)) : 0;
      score += earned;
      assert.equal(state.feedback!.awarded_points, earned);
      assert.equal(state.own!.double_points, false);
      assert.equal(state.own!.streak, streak);
      assert.deepEqual(state.players.map((p) => [p.score, p.streak, p.streak_multiplier]),
        [[score, streak, multiplier], [0, 0, 1]]);
      const peer = await call(B, "restore");
      assert.deepEqual(peer.players, state.players);
      if (index === 5) {
        assert.equal(earned, 380);
        await assert.rejects(call(A, "answer", accepted.command), /Answer already locked/);
        assert.deepEqual((await call(A, "restore")).players, state.players);
      }
    }
    for (let index = 0; index < 5; index++) {
      await answer(B, await call(B, "restore"), "B");
    }
    await db.exec(`
      select set_config('fixture.fixed_now',(select ends_at::text from public.arena_time_matches where id='${match_id}'),false);
      update private.arena_time_state set last_seen=private.arena_time_now();
    `);
    const completed = await call(B, "restore");
    assert.equal(completed.match!.result!.winner, A);
    assert.equal(completed.match!.result!.ranked && completed.match!.result!.ranked.counted, true);
    assert.equal(completed.match!.result!.players.find((p) => p.user_id === A)!.score, score);
  } finally {
    await db.close();
  }
});
