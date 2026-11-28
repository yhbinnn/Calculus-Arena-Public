"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { BattleSnapshot } from "./types";
import { opponentAdvance, type ProgressTracker } from "./mechanics";

export function useBattleSession(playerId: string) {
  const [snapshot, setSnapshot] = useState<BattleSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [serverNow, setServerNow] = useState(0);
  const [opponentEvent, setOpponentEvent] = useState<string | null>(null);
  const [completedInSession, setCompletedInSession] = useState<string | null>(
    null,
  );
  const progressTracker = useRef<ProgressTracker | null>(null);
  const anchor = useRef({ server: 0, local: 0 });
  const current = useRef<BattleSnapshot | null>(null);
  const mounted = useRef(false);
  const epoch = useRef(0);
  const pending = useRef(false);
  const fetching = useRef(false);
  const refreshLatest = useRef<() => void>(() => {});
  const realtimeDirty = useRef(false);
  const live = useRef(false);
  const accept = useCallback(
    (next: BattleSnapshot, requestEpoch: number, preserveError = false) => {
      if (!mounted.current || requestEpoch !== epoch.current) return false;
      const previous = current.current;
      if (
        next.match &&
        previous?.match?.id === next.match.id &&
        (next.match.revision < previous.match.revision ||
          (next.match.revision === previous.match.revision &&
            Date.parse(next.server_now) < Date.parse(previous.server_now)))
      )
        return false;
      if (next.match?.id !== previous?.match?.id) setCompletedInSession(null);
      if (
        previous?.match?.status === "active" &&
        next.match?.status === "completed" &&
        previous.match.id === next.match.id
      )
        setCompletedInSession(next.match.id);
      const opponent = next.players.find((p) => p.user_id !== playerId);
      if (next.match && opponent) {
        const transition = opponentAdvance(progressTracker.current, {
          matchId: next.match.id,
          opponentId: opponent.user_id,
          count: opponent.submitted_count,
        });
        progressTracker.current = transition.tracker;
        if (
          next.match.id !== previous?.match?.id ||
          next.match.status !== "active"
        )
          setOpponentEvent(null);
        if (transition.advanced && next.match.status === "active")
          setOpponentEvent(`${next.match.id}:${opponent.submitted_count}`);
      } else {
        progressTracker.current = null;
        setOpponentEvent(null);
      }
      current.current = next;
      anchor.current = {
        server: Date.parse(next.server_now),
        local: performance.now(),
      };
      setSnapshot(next);
      setServerNow(anchor.current.server);
      if (!preserveError) setError(null);
      setExpired(false);
      return true;
    },
    [playerId],
  );
  const refresh = useCallback(
    async (preserveError = false): Promise<BattleSnapshot | null> => {
      if (pending.current || fetching.current) return null;
      realtimeDirty.current = false;
      fetching.current = true;
      const version = epoch.current;
      try {
        const response = await fetch("/api/battle", {
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        });
        const data = await response.json();
        // Stale failures must not expire a session restored by a newer request.
        if (!mounted.current || version !== epoch.current) return null;
        if (!response.ok) {
          if (response.status === 401 && mounted.current) setExpired(true);
          throw new Error(
            data.error ?? "Could not restore your Battle. Please retry.",
          );
        }
        return accept(data as BattleSnapshot, version, preserveError)
          ? (data as BattleSnapshot)
          : null;
      } catch (reason) {
        if (mounted.current && version === epoch.current)
          setError(
            reason instanceof Error
              ? reason.message
              : "Could not restore your Battle.",
          );
        return null;
      } finally {
        fetching.current = false;
        if (mounted.current && version === epoch.current) setLoading(false);
        if (mounted.current && realtimeDirty.current && !pending.current)
          setTimeout(() => refreshLatest.current(), 0);
      }
    },
    [accept],
  );
  const mutate = useCallback(
    async (
      path: "matchmaking" | "answer" | "cancel" | "rematch",
      body: Record<string, unknown>,
    ) => {
      if (pending.current) return null;
      pending.current = true;
      const version = ++epoch.current;
      setBusy(true);
      setError(null);
      try {
        const response = await fetch(`/api/battle/${path}`, {
          method: "POST",
          signal: AbortSignal.timeout(15000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await response.json();
        if (!mounted.current || version !== epoch.current) return null;
        if (!response.ok) {
          if (response.status === 401) setExpired(true);
          throw new Error(data.error ?? "Battle request failed. Please retry.");
        }
        return accept(data as BattleSnapshot, version)
          ? (data as BattleSnapshot)
          : null;
      } catch (reason) {
        if (mounted.current && version === epoch.current)
          setError(
            reason instanceof Error
              ? reason.message
              : "Battle connection failed. Please retry.",
          );
        return null;
      } finally {
        pending.current = false;
        if (mounted.current) {
          setBusy(false);
          if (realtimeDirty.current) void refresh();
        }
      }
    },
    [accept, refresh],
  );
  useEffect(() => {
    mounted.current = true;
    refreshLatest.current = () => {
      if (mounted.current) void refresh();
    };
    const first = setTimeout(() => void refresh(), 0);
    const requestEpoch = epoch;
    const poll = setInterval(() => {
      if (
        (!current.current || current.current.match) &&
        (!live.current || performance.now() - anchor.current.local >= 10000)
      )
        void refresh();
    }, 5000);
    const restore = () => void refresh();
    window.addEventListener("online", restore);
    window.addEventListener("focus", restore);
    document.addEventListener("visibilitychange", restore);
    const tick = setInterval(() => {
      const match = current.current?.match;
      if (
        !anchor.current.server ||
        !match ||
        (match.status !== "countdown" && match.status !== "active")
      )
        return;
      const now =
        anchor.current.server + performance.now() - anchor.current.local;
      setServerNow(now);
      if (
        match?.status === "countdown" &&
        match.started_at &&
        now >= Date.parse(match.started_at)
      )
        void refresh();
    }, 250);
    return () => {
      mounted.current = false;
      requestEpoch.current++;
      clearTimeout(first);
      clearInterval(poll);
      clearInterval(tick);
      window.removeEventListener("online", restore);
      window.removeEventListener("focus", restore);
      document.removeEventListener("visibilitychange", restore);
    };
  }, [refresh]);
  const matchId = snapshot?.match?.id;
  useEffect(() => {
    if (!opponentEvent) return;
    const dismiss = setTimeout(() => setOpponentEvent(null), 3000);
    return () => clearTimeout(dismiss);
  }, [opponentEvent]);
  useEffect(() => {
    if (!matchId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = () => {
      if (!alive) return;
      realtimeDirty.current = true;
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (alive && realtimeDirty.current) void refresh();
      }, 80);
    };
    const supabase = createClient();
    const channel = supabase
      .channel(`battle:${matchId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "battle_rematch_requests",
          filter: `source_match_id=eq.${matchId}`,
        },
        changed,
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "battle_matches",
          filter: `id=eq.${matchId}`,
        },
        changed,
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "battle_match_players",
          filter: `match_id=eq.${matchId}`,
        },
        changed,
      )
      .subscribe((status) => {
        if (!alive) return;
        live.current = status === "SUBSCRIBED";
        setReconnecting(!live.current);
        if (status === "SUBSCRIBED") void refresh();
      });
    return () => {
      alive = false;
      live.current = false;
      clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [matchId, refresh]);
  return {
    snapshot,
    loading,
    busy,
    error,
    expired,
    reconnecting,
    serverNow,
    opponentEvent,
    refresh,
    mutate,
    clearError: () => setError(null),
    completedInSession,
    dismissCompletion: () => setCompletedInSession(null),
  };
}
