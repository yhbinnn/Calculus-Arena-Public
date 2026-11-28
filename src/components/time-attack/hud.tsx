"use client";
import { Crown, Flame, Shield } from "lucide-react";
import { ProfilePhoto } from "@/components/profiles/profile-photo";
import { streakMilestones } from "@/features/time-attack/feedback";
import { accuracy } from "@/features/time-attack/rules";
import type { TimeSnapshot } from "@/features/time-attack/types";
import { unitScopeLabel } from "@/features/time-attack/unit-scope";
export function TimeHUD({
  snapshot,
  playerId,
  now,
}: {
  snapshot: TimeSnapshot;
  playerId: string;
  now: number;
}) {
  const m = snapshot.match!,
    own = snapshot.players.find((p) => p.user_id === playerId)!,
    peer = snapshot.players.find((p) => p.user_id !== playerId);
  const remaining =
    m.status === "active"
      ? Math.max(0, Math.ceil((Date.parse(m.ends_at ?? "") - now) / 1000)) || 0
      : m.duration_seconds;
  const leading =
    !peer || peer.score === own.score
      ? "NECK AND NECK"
      : own.score > peer.score
        ? "YOU LEAD"
        : "OPPONENT LEADS";
  return (
    <header
      className={`combat-hud ${remaining <= 30 && m.status === "active" ? "combat-hud-final" : ""}`}
      aria-label="Match score and timer"
    >
      {[own, null, peer].map((p, index) => {
        if (index === 1)
          return (
            <div key="clock" className="combat-clock">
              <span className="combat-micro">
                {m.mode === "items" ? "ITEM BATTLE" : "NORMAL BATTLE"}
              </span>
              <div
                role="timer"
                aria-label="Time remaining"
                className="combat-time"
              >
                {m.status === "ready"
                  ? "VS"
                  : `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`}
              </div>
              <span
                className="combat-clock-status"
                aria-label={`${m.status}: ${unitScopeLabel(m.unit_scope)}`}
              >
                <i />
                {unitScopeLabel(m.unit_scope)}
              </span>
            </div>
          );
        const state = index === 0 ? snapshot.own : snapshot.opponent_status,
          isLeader =
            !!p && p.score > (index === 0 ? (peer?.score ?? 0) : own.score);
        const streak = p?.streak ?? (index === 0 ? snapshot.own?.streak : 0) ?? 0;
        const multiplier = (p?.streak_multiplier ?? 1).toFixed(1);
        const shieldActive = state?.shield && (!state.shield_until || Date.parse(state.shield_until) > now);
        return (
          <div
            key={p?.user_id ?? "opponent"}
            className={`combat-player combat-player-${index === 0 ? "own" : "peer"} ${shieldActive ? "combat-defense-shield" : ""}`}
          >
            <div className="combat-avatar">
              <ProfilePhoto
                id={p?.user_id ?? playerId}
                name={p?.nickname ?? "Opponent"}
                hasPhoto={!!p?.hasPhoto}
                size={48}
              />
              {isLeader && (
                <Crown
                  className="combat-crown"
                  size={14}
                  aria-label="Leading"
                />
              )}
            </div>
            <div className="combat-player-info">
              <span className="combat-micro">
                {index === 0 ? "YOU" : "OPPONENT"}
              </span>
              <span className="combat-nickname" title={p?.nickname}>
                {p?.nickname ?? "Opponent"}
              </span>
              <span className="combat-player-stats">
                {p?.correct ?? 0}/{p?.attempted ?? 0} CORRECT <b>·</b>{" "}
                {accuracy(p?.correct ?? 0, p?.attempted ?? 0)}%
              </span>
            </div>
            <div className="combat-score-wrap">
              <strong key={`score:${p?.score}`} className="combat-score">
                {p?.score ?? 0}
              </strong>
              <span
                key={`streak:${streak}`}
                className="combat-streak"
                data-empty={streak === 0}
                data-milestone={streakMilestones.includes(streak)}
                aria-label={`${streak} correct in a row, ${multiplier} times points`}
              >
                <Flame size={12} aria-hidden="true" />
                {streak} <b>{multiplier}×</b>
              </span>
            </div>
            <div className="combat-defense-indicators">
              {shieldActive && (
                <span title="Shield armed">
                  <Shield size={13} />
                  SHIELD
                </span>
              )}
            </div>
          </div>
        );
      })}
      <div className="combat-lead-rail">
        <span />
        {leading}
        <span />
      </div>
    </header>
  );
}
