import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { seasonSummary } from "../src/features/seasons/types";
import { BattleError } from "../src/features/battle/request";
import type { handleBattle } from "../src/features/battle/api.server";
test("authenticated stale Classic clients receive 410 and cannot reach any old game service", async () => {
  let calls = 0;
  const exports: { handleBattle?: typeof handleBattle } = {};
  const source = ts.transpileModule(
    readFileSync("src/features/battle/api.server.ts", "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    },
  ).outputText;
  runInNewContext(source, {
    exports,
    URL,
    Response,
    require: (name: string) => {
      if (name === "server-only") return {};
      if (name === "@/features/seasons/types") return { seasonSummary };
      if (name === "next/server")
        return { NextResponse: { json: Response.json } };
      if (name === "@/features/auth/session")
        return {
          getSessionContext: async () => ({
            status: "ready",
            profile: {
              email: "fixture@school.example",
              onboarding_completed: true,
              id: "fixture",
            },
          }),
        };
      if (name === "@/features/auth/origin")
        return { getSiteOrigin: () => "https://arena.example.invalid" };
      if (name === "./request") return { BattleError };
      if (name === "./access.server")
        return { isBattleValidationAccount: () => true };
      if (name === "./service.server")
        return {
          snapshot: () => {
            calls++;
            throw Error("Retired mutation must not reach snapshot");
          },
        };
      throw Error(`Unexpected dependency: ${name}`);
    },
  });
  for (const action of ["matchmake", "answer", "rematch", "cancel"] as const) {
    const response = await exports.handleBattle!(
      new Request("https://arena.example.invalid/api/battle", {
        method: "POST",
        headers: {
          origin: "https://arena.example.invalid",
          "content-type": "application/json",
        },
        body: "{}",
      }),
      action,
    );
    assert.equal(response.status, 410);
    assert.match((await response.json()).error, /retired/);
  }
  assert.equal(calls, 0);
});

import {
  reviewSnapshot,
  reviewPlayer,
} from "../src/dev/time-attack-preview/fixtures";
import { isUuid, readBattleBody } from "../src/features/battle/request";
import type { handleTimeAttack } from "../src/features/time-attack/api.server";
for (const [completed, insufficientPool, protectedTarget] of [[false, false, false], [true, false, false], [false, true, false], [false, false, true]])
  test(`${protectedTarget ? "attack immunity" : insufficientPool ? "insufficient pool" : completed ? "completed" : "active"} snapshots: focused error handling and season refresh`, async () => {
    const snapshot = reviewSnapshot(completed ? "Victory" : "Item Battle");
    let boardCalls = 0,
      gameCalls = 0;
    const board = {
      season: { id: "2026-10-01", ranking_rules: { initial_rp: 0 } },
      your_position: null,
      your_placement_matches: 4,
    };
    const exports: { handleTimeAttack?: typeof handleTimeAttack } = {};
    const source = ts.transpileModule(
      readFileSync("src/features/time-attack/api.server.ts", "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      },
    ).outputText;
    runInNewContext(source, {
      exports,
      URL,
      Response,
      performance,
      process: { env: { SUPABASE_SECRET_KEY: "sb_secret_local_fixture_only" } },
      require: (name: string) => {
        if (name === "server-only") return {};
        if (name === "@/features/seasons/types") return { seasonSummary };
        if (name === "@supabase/supabase-js")
          return {
            createClient: () => ({
              rpc: async (method: string) => {
                assert.equal(method, "arena_time_request");
                gameCalls++;
                if (protectedTarget) return {data:null,error:{code:"P0001",message:"Opponent is protected; item not consumed"}};
                if (insufficientPool) return { data: null, error: { code: "P0201" } };
                return { data: snapshot, error: null };
              },
            }),
          };
        if (name === "@/lib/supabase/config")
          return {
            getPublicSupabaseConfig: () => ({
              url: "https://fixture.invalid",
              publishableKey: "fixture",
            }),
          };
        if (name === "@/features/auth/session")
          return {
            getSessionContext: async () => ({
              status: "ready",
              profile: {
                id: reviewPlayer,
                email: "fixture@school.example",
                onboarding_completed: true,
              },
              supabase: {
                rpc: async (method: string) => {
                  assert.equal(method, "ranked_board");
                  boardCalls++;
                  return { data: board, error: null };
                },
              },
            }),
          };
        if (name === "@/features/auth/origin")
          return { getSiteOrigin: () => "https://arena.example.invalid" };
        if (name === "@/features/battle/access.server")
          return { isBattleValidationAccount: () => true };
        if (name === "@/features/battle/request")
          return { BattleError, isUuid, readBattleBody };
        if (name === "./request")
          return {
            validateTimeCommand: () => {
              if(protectedTarget)return {action:"item",match_id:snapshot.match!.id,item_id:"fixture-item"};
              throw Error("GET does not parse commands");
            },
          };
        throw Error(`Unexpected dependency: ${name}`);
      },
    });
    const response = await exports.handleTimeAttack!(
      new Request("https://arena.example.invalid/api/time-attack",protectedTarget?{
        method:"POST",headers:{origin:"https://arena.example.invalid","content-type":"application/json"},body:"{}",
      }:undefined),
    );
    if(protectedTarget){
      assert.equal(response.status,409);
      assert.match((await response.json()).error,/blocked by immunity.*not consumed/);
      assert.equal(boardCalls,0);
      return;
    }
    if (insufficientPool) {
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /Not enough validated, published questions.*minimum 4/);
      assert.equal(boardCalls, 0);
      return;
    }
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(gameCalls, 1);
    assert.equal(boardCalls, completed ? 1 : 0);
    if (completed)
      assert.deepEqual(body.season, {
        season: board.season,
        position: board.your_position,
        placementMatches: board.your_placement_matches,
      });
    else assert.equal(body.season, undefined);
    assert.deepEqual(body.match, snapshot.match);
  });
