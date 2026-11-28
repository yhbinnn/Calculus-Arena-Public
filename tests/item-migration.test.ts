import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { setupBattleDb } from "./helpers/battle-db";
test("upgrade preserves historical Hint records and finished rules, converts live inventory and configured weight only", async () => {
  const db = new PGlite();
  try {
    await setupBattleDb(db, true, true, async (db, file) => {
      if (!file.endsWith("_item_battle_reflect_feedback.sql")) return;
      await db.exec(`
    insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values('99999999-9999-4999-8999-999999999999','migration@example.com',now(),'{"provider":"google"}');
    insert into public.profiles(id,email,real_name,nickname,onboarding_completed) values('99999999-9999-4999-8999-999999999999','migration@example.com','Migration Fixture','Migration',true);
    insert into public.arena_time_matches(id,mode,duration_seconds) values('90000000-0000-4000-8000-000000000001','items',180),('90000000-0000-4000-8000-000000000002','items',180);
    update public.arena_time_matches set status='completed',finalized_at=now() where id='90000000-0000-4000-8000-000000000002';
    insert into public.arena_time_players(match_id,user_id,slot) values('90000000-0000-4000-8000-000000000001','99999999-9999-4999-8999-999999999999',1);
    insert into private.arena_time_state(match_id,user_id) values('90000000-0000-4000-8000-000000000001','99999999-9999-4999-8999-999999999999');
    update private.arena_time_config set rules=jsonb_set(rules,'{weights,hint}','37');
    insert into private.arena_time_decks select id,array['SYNTH-U1-001'],(select rules from private.arena_time_config) from public.arena_time_matches;
    insert into private.arena_time_items(match_id,user_id,kind,awarded_at,consumed_at) values('90000000-0000-4000-8000-000000000001','99999999-9999-4999-8999-999999999999','hint',now(),null),('90000000-0000-4000-8000-000000000001','99999999-9999-4999-8999-999999999999','hint',now(),now());
   `);
    });
    const items = (
      await db.query<{ kind: string; consumed: boolean }>(
        "select kind,consumed_at is not null as consumed from private.arena_time_items order by consumed_at nulls first",
      )
    ).rows;
    assert.deepEqual(items, [
      { kind: "reflect", consumed: false },
      { kind: "hint", consumed: true },
    ]);
    const rules = (
      await db.query<{
        rules: { weights: Record<string, number> };
        finished: boolean;
      }>(
        "select d.rules,m.finalized_at is not null as finished from private.arena_time_decks d join public.arena_time_matches m on m.id=d.match_id",
      )
    ).rows;
    const live = rules.find((r) => !r.finished)!.rules.weights,
      done = rules.find((r) => r.finished)!.rules.weights;
    assert.equal(live.reflect, 37);
    assert.ok(!("hint" in live));
    assert.equal(done.hint, 37);
    assert.ok(!("reflect" in done));
    assert.equal(
      (
        await db.query<{ reflect: boolean }>(
          "select reflect from private.arena_time_state",
        )
      ).rows[0]!.reflect,
      false,
    );
  } finally {
    await db.close();
  }
});
