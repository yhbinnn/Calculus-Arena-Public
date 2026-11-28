"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { TimeCommand, TimeSnapshot } from "./types";
export function useTimeSession() {
  const [snapshot, setSnapshot] = useState<TimeSnapshot | null>(null),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [answerPending, setAnswerPending] = useState(false),
    [error, setError] = useState<string | null>(null),
    [reconnecting, setReconnecting] = useState(false),
    [now, setNow] = useState(0),
    [completedId, setCompletedId] = useState<string | null>(null);
  const current = useRef<TimeSnapshot | null>(null),
    mounted = useRef(false),
    pending = useRef(false),
    fetching = useRef(false),
    epoch = useRef(0),
    refreshLatest = useRef<() => void>(() => {}),
    live = useRef(false),
    realtimeDirty = useRef(false),
    boundaryRefresh = useRef(0),
    anchor = useRef({ server: 0, local: 0 });
  const accept = useCallback((next: TimeSnapshot, version: number) => {
    if (!mounted.current || version !== epoch.current) return;
    const previous = current.current;
    if (
      next.match?.id === previous?.match?.id &&
      next.match &&
      previous?.match &&
      (next.match.revision < previous.match.revision ||
        (next.match.revision === previous.match.revision &&
          Date.parse(next.server_now) < Date.parse(previous.server_now)))
    )
      return;
    if (next.match?.id !== previous?.match?.id) setCompletedId(null);
    if (
      previous?.match &&
      next.match?.id === previous.match.id &&
      ["active", "countdown", "ready"].includes(previous.match.status) &&
      ["completed", "cancelled"].includes(next.match.status)
    )
      setCompletedId(next.match.id);
    current.current = next;
    anchor.current = {
      server: Date.parse(next.server_now),
      local: performance.now(),
    };
    setNow(anchor.current.server);
    setSnapshot(next);
  }, []);
  const refresh = useCallback(async () => {
    if (fetching.current) return;
    realtimeDirty.current = false;
    fetching.current = true;
    const version = epoch.current;
    try {
      const response = await fetch("/api/time-attack", {
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      const body = await response.json();
      if (!response.ok)
        throw new Error(body.error ?? "Could not restore Time Attack.");
      accept(body, version);
      if (mounted.current && version === epoch.current) setError(null);
    } catch (reason) {
      if (mounted.current && version === epoch.current)
        setError(
          reason instanceof Error
            ? reason.message
            : "Connection lost. Retry to restore.",
        );
    } finally {
      fetching.current = false;
      if (mounted.current) {
        // A command superseded this GET, but its reply may contain an opponent
        // attack (especially if the command failed without a snapshot). Do not
        // lose the invalidation just because refresh already cleared dirty.
        if (version !== epoch.current) realtimeDirty.current = true;
        if (version === epoch.current) setLoading(false);
        if (realtimeDirty.current)
          setTimeout(() => refreshLatest.current(), 0);
      }
    }
  }, [accept]);
  const command = useCallback(
    async (body: TimeCommand) => {
      if (pending.current) return;
      pending.current = true;
      const version = ++epoch.current;
      setBusy(true);
      setAnswerPending(body.action === "answer");
      setError(null);
      try {
        const response = await fetch("/api/time-attack", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15000),
        });
        const data = await response.json();
        if (data.server_now) accept(data, version);
        if (!response.ok)
          throw new Error(
            data.error ??
              data.rejection ??
              "Action unavailable. Restore your match.",
          );
      } catch (reason) {
        if (mounted.current && version === epoch.current)
          setError(
            reason instanceof Error
              ? reason.message
              : "Request failed. Retry safely.",
          );
      } finally {
        pending.current = false;
        if (mounted.current) {
          setBusy(false);
          setAnswerPending(false);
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
    const requestEpoch = epoch;
    const first = setTimeout(() => void refresh(), 0);
    // SUBSCRIBED does not prove delivery of every invalidation. Active matches
    // retain a one-second safety restore so a missed event cannot hide a short
    // attack until the victim next interacts (the old heartbeat was ten seconds).
    const poll = setInterval(() => {
      const status = current.current?.match?.status;
      if (!current.current) {
        void refresh();
        return;
      }
      if (
        (status === "completed" &&
          current.current?.rematch?.status !== "requested") ||
        status === "cancelled" ||
        !status
      )
        return;
      const age = performance.now() - anchor.current.local;
      if (status === "active" || ((!live.current || age >= 10000) && age >= 2000)) void refresh();
    }, 1000);
    const tick = setInterval(() => {
      const status = current.current?.match?.status;
      if (
        anchor.current.server &&
        (status === "active" ||
          status === "countdown" ||
          current.current?.rematch?.status === "requested")
      ) {
        const time =
          anchor.current.server + performance.now() - anchor.current.local;
        setNow(time);
        const m = current.current?.match;
        if (
          m &&
          ((m.status === "countdown" && time >= Date.parse(m.started_at!)) ||
            (m.status === "active" && time >= Date.parse(m.ends_at!)))
        ) {
          if (performance.now() - boundaryRefresh.current >= 1000) {
            boundaryRefresh.current = performance.now();
            void refresh();
          }
        }
      }
    }, 200);
    const restore = () => {
      if (document.visibilityState !== "hidden") void refresh();
    };
    window.addEventListener("online", restore);
    window.addEventListener("focus", restore);
    document.addEventListener("visibilitychange", restore);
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
  // Wake at the authoritative deadline, including fractional seconds. This is
  // not a new effect duration: restores and delayed responses retain server expiry.
  useEffect(() => {
    if (snapshot?.match?.status !== "active") return;
    const serverTime = () => anchor.current.server + performance.now() - anchor.current.local;
    const deadlines = [snapshot.own?.blackout_until, snapshot.own?.shield_until,
      snapshot.own?.effect?.until, snapshot.match.ends_at]
      .map((stamp) => Date.parse(stamp ?? ""))
      .filter((stamp) => stamp > serverTime());
    const timers = deadlines.map((stamp) => setTimeout(() => setNow(serverTime()), Math.max(0, Math.ceil(stamp - serverTime()))));
    return () => timers.forEach(clearTimeout);
  }, [snapshot]);
  useEffect(() => {
    if (!matchId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Start immediately; the in-flight GET guard coalesces bursts and the dirty
    // flag retains attacks received while an answer or restore is in flight.
    const changed = () => {
      if (!alive) return;
      realtimeDirty.current = true;
      void refresh();
    };
    let cleanup = () => {};
    try {
      const client = createClient();
      const channel = client
        .channel(`time-attack:${matchId}`)
        .on(
          "postgres_changes",
          {
            event: "UPDATE",
            schema: "public",
            table: "arena_time_matches",
            filter: `id=eq.${matchId}`,
          },
          changed,
        )
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "arena_time_players",
            filter: `match_id=eq.${matchId}`,
          },
          changed,
        )
        .subscribe((status) => {
          if (alive) {
            live.current = status === "SUBSCRIBED";
            setReconnecting(!live.current);
            if (status === "SUBSCRIBED") void refresh();
          }
        });
      cleanup = () => {
        void client.removeChannel(channel);
      };
    } catch {
      live.current = false;
      timer = setTimeout(() => {
        if (alive) setReconnecting(true);
      }, 0);
      /* The API reports missing setup; polling remains authoritative. */
    }
    return () => {
      alive = false;
      live.current = false;
      clearTimeout(timer);
      cleanup();
    };
  }, [matchId, refresh]);
  return {
    snapshot,
    loading,
    busy,
    answerPending,
    error,
    reconnecting,
    now,
    completedId,
    refresh,
    command,
  };
}
