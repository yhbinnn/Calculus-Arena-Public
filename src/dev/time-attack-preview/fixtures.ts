import type {
  TimeSnapshot,
  TimeResultPlayer,
} from "@/features/time-attack/types";
export const reviewPlayer = "10000000-0000-4000-8000-000000000001";
const peer = "20000000-0000-4000-8000-000000000002",
  match = "30000000-0000-4000-8000-000000000003";
export const reviewNow = Date.parse("2095-01-10T00:00:30Z");
export const reviewStates = [
  "Reconnecting",
  "Command error",
  "Hot streak",
  "On fire",
  "Item Battle",
  "Waiting",
  "Ready",
  "Countdown",
  "Correct",
  "Incorrect",
  "Blackout",
  "Shuffle",
  "Shield",
  "Shield blocked",
  "Reflect",
  "Reflected",
  "Item acquired",
  "Item used",
  "Final 30 seconds",
  "50/50",
  "Victory",
  "Defeat",
  "Draw",
  "Rematch",
] as const;
export type ReviewState = (typeof reviewStates)[number];
/** Isolated presentation data. Never a substitute for authenticated API/SQL play. */
export function reviewSnapshot(stage: ReviewState | "Normal"): TimeSnapshot {
  const id = "40000000-0000-4000-8000-000000000004";
  const s: TimeSnapshot = {
    server_now: new Date(reviewNow).toISOString(),
    legacy_active: false,
    match: {
      id: match,
      mode: stage === "Normal" ? "normal" : "items",
      duration_seconds: stage === "Normal" ? 180 : 210,
      status: "active",
      created_at: "2095-01-10T00:00:00Z",
      started_at: "2095-01-10T00:00:03Z",
      ends_at: stage === "Normal" ? "2095-01-10T00:03:03Z" : "2095-01-10T00:03:33Z",
      finalized_at: null,
      revision: 1,
      result: null,
    },
    players: [
      {
        match_id: match,
        user_id: reviewPlayer,
        slot: 1,
        ready: true,
        is_current: true,
        score: 500,
        correct: 5,
        attempted: 8,
        items_used: 2,
        nickname: "TIME_ATTACK_REVIEW_FIXTURE",
        hasPhoto: false,
      },
      {
        match_id: match,
        user_id: peer,
        slot: 2,
        ready: true,
        is_current: true,
        score: 300,
        correct: 3,
        attempted: 7,
        items_used: 1,
        nickname: "INTEGRAL_PLAYER",
        hasPhoto: false,
      },
    ],
    question: {
      instance_id: id,
      id: "SYNTH-U1-005",
      number: 9,
      unit: 1,
      topic: "factoring",
      difficulty: 2,
      target_seconds: 10,
      text: "Evaluate the limit of (4x + 6) as x → 5.",
      issued_at: "2095-01-10T00:00:25Z",
      fifty_used: false,
      choices: ["18", "22", "26", "30"].map((text, i) => ({
        id: `50000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
        text,
      })),
    },
    own: {
      charge: 60,
      shield: false,
      reflect: false,
      effect: null,
      protected_until: null,
      inventory: [
        { id: "60000000-0000-4000-8000-000000000001", kind: "blackout" },
        { id: "60000000-0000-4000-8000-000000000002", kind: "double_points" },
      ],
    },
    opponent_status: {
      shield: false,
      reflect: false,
      protected_until: null,
      effect_until: null,
    },
    events: [],
  };
  if (stage === "Hot streak" || stage === "On fire") {
    s.own!.streak = stage === "Hot streak" ? 3 : 5;
    s.players[0]!.streak = s.own!.streak;
    s.players[0]!.streak_multiplier = stage === "Hot streak" ? 1.3 : 1.7;
  }
  if (stage === "Waiting") {
    s.match!.status = "waiting";
    s.match!.started_at = null;
    s.match!.ends_at = null;
    s.players = s.players.slice(0, 1);
    s.question = null;
  }
  if (stage === "Ready") {
    s.match!.status = "ready";
    s.match!.started_at = null;
    s.match!.ends_at = null;
    s.players.forEach((p) => (p.ready = false));
    s.question = null;
  }
  if (stage === "Countdown") {
    s.match!.status = "countdown";
    s.match!.started_at = new Date(reviewNow + 3000).toISOString();
    s.match!.ends_at = new Date(reviewNow + 213000).toISOString();
    s.question = null;
  }
  if (stage === "Correct" || stage === "Incorrect")
    s.feedback = {
      id: "feedback-fixture",
      correct: stage === "Correct",
      explanation: "The one-sided limits differ.",
      at: s.server_now,
    };
  if (stage === "Incorrect")
    s.own!.answer_available_at = new Date(reviewNow + 2500).toISOString();
  if (stage === "Blackout" || stage === "Shuffle") {
    s.own!.effect = {
      id: "effect-fixture",
      kind: stage === "Blackout" ? "blackout" : "shuffle",
      question_instance_id: id,
      until: new Date(
        reviewNow + (stage === "Blackout" ? 5500 : 750),
      ).toISOString(),
    };
    s.own!.protected_until = new Date(reviewNow + 11000).toISOString();
    s.events = [{
      id: "incoming-fixture",
      actor: peer,
      target: reviewPlayer,
      kind: "item_used",
      item_kind: s.own!.effect.kind,
      at: s.server_now,
    }];
    if (stage === "Shuffle") s.question!.choices.reverse();
  }
  if (stage === "Shield") {
    s.events = [{
      id: "shield-fixture",
      actor: reviewPlayer,
      target: reviewPlayer,
      kind: "item_used",
      item_kind: "shield",
      at: s.server_now,
    }];
    s.own!.shield = true;
    s.own!.shield_until = new Date(reviewNow + 20000).toISOString();
  }
  if (stage === "Shield blocked") {
    s.own!.shield = true;
    s.own!.shield_until = new Date(reviewNow + 20000).toISOString();
    s.events = [
      {
        id: "blocked-fixture",
        actor: peer,
        target: reviewPlayer,
        kind: "shield_blocked",
        item_kind: "blackout",
        at: s.server_now,
      },
    ];
  }
  if (stage === "Reflect") s.own!.reflect = true;
  if (stage === "Reflected")
    s.events = [
      {
        id: "reflect-fixture",
        kind: "attack_reflected",
        actor: reviewPlayer,
        target: peer,
        at: s.server_now,
        item_kind: "blackout",
      },
    ];
  if (stage === "Item acquired" || stage === "Item used")
    s.events = [
      {
        id: `item-fixture:${stage}`,
        kind: stage === "Item acquired" ? "item_acquired" : "item_used",
        actor: reviewPlayer,
        target: peer,
        at: s.server_now,
        item_kind: "blackout",
        item_id: s.own!.inventory[0]!.id,
      },
    ];
  if (stage === "Item used") s.own!.inventory = s.own!.inventory.slice(1);
  if (stage === "Final 30 seconds")
    s.match!.ends_at = new Date(reviewNow + 30000).toISOString();
  if (stage === "50/50") {
    s.question!.choices = s.question!.choices.filter(
      (_, index) => index === 1 || index === 2,
    );
    s.question!.fifty_used = true;
  }
  if (["Victory", "Defeat", "Draw", "Rematch"].includes(stage)) {
    s.match!.status = "completed";
    s.match!.finalized_at = s.server_now;
    s.match!.ends_at = s.server_now;
    s.match!.started_at = new Date(reviewNow - 210000).toISOString();
    s.question = null;
    const winner =
      stage === "Draw"
        ? null
        : stage === "Victory" || stage === "Rematch"
          ? reviewPlayer
          : peer;
    if (stage === "Defeat") {
      s.players[0]!.score = 300;
      s.players[0]!.correct = 3;
      s.players[1]!.score = 500;
      s.players[1]!.correct = 5;
    }
    if (stage === "Draw") {
      s.players[1]!.score = 500;
      s.players[1]!.correct = 5;
    }
    const players: TimeResultPlayer[] = s.players.map((p) => ({
      user_id: p.user_id,
      score: p.score,
      correct: p.correct,
      attempted: p.attempted,
      items_used: p.items_used,
      xp_earned: winner === p.user_id ? 75 : 50,
      xp_before: 1000,
      total_xp: 1000 + (winner === p.user_id ? 75 : 50),
      level_before: 4,
      level_after: 4,
    }));
    s.match!.result = {
      winner,
      reason: "time_limit",
      ranked: {
        season_id: "2026-10-01",
        counted: true,
        reason: "ranked",
        players: Object.fromEntries(
          players.map((p) => [
            p.user_id,
            {
              before: 1120,
              after: !winner ? 1120 : winner === p.user_id ? 1132 : 1108,
            },
          ]),
        ),
      },
      players,
    };
    if (stage === "Rematch")
      s.rematch = {
        source_match_id: match,
        requester_id: peer,
        opponent_id: reviewPlayer,
        status: "requested",
        created_at: s.server_now,
        expires_at: new Date(reviewNow + 60000).toISOString(),
        accepted_match_id: null,
      };
    s.own = {
      charge: 0,
      shield: false,
      reflect: false,
      effect: null,
      protected_until: null,
      inventory: [],
    };
  }
  return s;
}
