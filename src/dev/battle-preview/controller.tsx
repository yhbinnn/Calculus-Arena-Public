"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Play, Square } from "lucide-react";
import { GameClientFrame } from "@/components/layout/game-client-frame";
import { BattleLobby } from "@/components/battle/battle-lobby";
import { BattleSearching } from "@/components/battle/battle-searching";
import { BattleMatchFound } from "@/components/battle/battle-match-found";
import { BattleHUD } from "@/components/battle/battle-hud";
import { BattleStatus } from "@/components/battle/battle-status";
import { BattleQuestion } from "@/components/battle/battle-question";
import { BattleWaiting } from "@/components/battle/battle-waiting";
import { BattleResults } from "@/components/battle/battle-results";
import { BattleProgression } from "@/components/battle/battle-progression";
import { RatingDisplay } from "@/components/motion/rating-display";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  previewClock,
  previewOpponent,
  previewPlayer,
  previewQuestions,
  previewRematch,
  previewResult,
  previewRivalry,
} from "./fixtures";
import {
  adjacentScreen,
  demoFrames,
  previewScreens,
  type PreviewScreen,
} from "./model";

export function BattlePreview() {
  const [manualScreen, setManualScreen] = useState<PreviewScreen>("lobby");
  const [frameIndex, setFrameIndex] = useState<number | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [locked, setLocked] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [run, setRun] = useState(0);
  const [countdown, setCountdown] = useState(3);
  const [expired, setExpired] = useState(false);
  const [declined, setDeclined] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const frame = frameIndex === null ? undefined : demoFrames[frameIndex];
  const screen = frame?.screen ?? manualScreen;
  const index = screen === "clutch" ? 4 : (frame?.question ?? questionIndex);
  const question = previewQuestions[index]!;
  const playing = frameIndex !== null;
  const current = previewScreens.find((s) => s.id === screen)!;
  const matchId = `local-preview-${run}-${screen}`;
  function select(screen: PreviewScreen) {
    setFrameIndex(null);
    setManualScreen(screen);
    setLocked(false);
    setExpired(false);
    setDeclined(false);
    setFeedback("");
    setRun((r) => r + 1);
  }
  useEffect(() => {
    if (frameIndex === null) return;
    const timer = setTimeout(() => {
      if (frameIndex + 1 < demoFrames.length) setFrameIndex(frameIndex + 1);
      else {
        setManualScreen("rematch");
        setFrameIndex(null);
        setFeedback("Demo complete. All activity was simulated locally.");
      }
    }, demoFrames[frameIndex]!.duration);
    return () => clearTimeout(timer);
  }, [frameIndex]);
  useEffect(() => {
    if (!locked || playing) return;
    const timer = setTimeout(() => {
      setLocked(false);
      if (questionIndex < 4) setQuestionIndex((q) => q + 1);
      else setManualScreen("waiting");
    }, 650);
    return () => clearTimeout(timer);
  }, [locked, playing, questionIndex]);
  const active = ["active", "opponent-advanced", "close", "clutch"].includes(
    screen,
  );
  const pressure = {
    final: index === 4,
    clutch: screen === "clutch",
    close: screen === "close" || screen === "clutch",
  };
  const result = previewResult(
    screen === "defeat" ? "defeat" : screen === "draw" ? "draw" : "victory",
    screen === "achievement",
  );
  const navigation = (
    <>
      <p className="arena-label mb-4 text-electric">PREVIEW CONTROLLER</p>
      <div
        className="hidden space-y-1 lg:block"
        role="group"
        aria-label="Battle preview states"
      >
        {previewScreens.map((s, i) => (
          <button
            key={s.id}
            type="button"
            className={`preview-state-button ${screen === s.id ? "is-active" : ""}`}
            aria-pressed={screen === s.id}
            onClick={() => select(s.id)}
          >
            <span className="font-mono text-[10px] text-muted">
              {String(i + 1).padStart(2, "0")}
            </span>
            {s.label}
          </button>
        ))}
      </div>
      <div className="lg:hidden">
        <label htmlFor="preview-screen" className="sr-only">
          Battle preview state
        </label>
        <select
          id="preview-screen"
          value={screen}
          className="text-field"
          onChange={(e) => select(e.target.value as PreviewScreen)}
        >
          {previewScreens.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </div>
    </>
  );
  return (
    <GameClientFrame
      navigation={navigation}
      identity={<Badge variant="outline">DEVELOPMENT ONLY</Badge>}
      eyebrow="LOCAL BATTLE PREVIEW"
      title={current.label}
    >
      <div className="preview-tools">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="h-11"
            onClick={() => {
              if (playing) {
                setManualScreen(screen);
                setQuestionIndex(index);
                setCountdown(frame?.countdown ?? countdown);
                setFrameIndex(null);
              } else {
                setRun((r) => r + 1);
                setQuestionIndex(0);
                setCountdown(3);
                setExpired(false);
                setDeclined(false);
                setLocked(false);
                setFeedback("");
                setFrameIndex(0);
              }
            }}
          >
            {playing ? (
              <Square size={14} aria-hidden="true" />
            ) : (
              <Play size={14} aria-hidden="true" />
            )}
            {playing ? "STOP DEMO" : "PLAY DEMO"}
          </Button>
          <Button
            variant="outline"
            type="button"
            className="h-11"
            aria-label="Previous preview state"
            onClick={() => select(adjacentScreen(screen, -1))}
          >
            <ArrowLeft size={15} aria-hidden="true" />
          </Button>
          <Button
            variant="outline"
            type="button"
            className="h-11"
            aria-label="Next preview state"
            onClick={() => select(adjacentScreen(screen, 1))}
          >
            <ArrowRight size={15} aria-hidden="true" />
          </Button>
        </div>
        <div>
          <label className="arena-label text-muted" htmlFor="preview-question">
            QUESTION IMAGE
          </label>
          <select
            id="preview-question"
            value={index}
            disabled={playing || screen === "clutch"}
            className="preview-question-select ml-3"
            onChange={(e) => {
              setQuestionIndex(Number(e.target.value));
              setLocked(false);
            }}
          >
            {previewQuestions.map((q, i) => (
              <option key={q.id} value={i}>
                Q{i + 1}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="mb-6 text-xs leading-5 text-muted">
        Synthetic players and results. Local simulation only; no multiplayer
        session or database writes.
      </p>
      <div role="status" className="mb-3 min-h-5 text-xs text-electric">
        {feedback}
      </div>
      {screen === "lobby" && (
        <BattleLobby
          player={previewPlayer}
          level={1}
          totalXp={175}
          pending={false}
          showHistory={false}
          onFind={() => select("searching")}
        />
      )}
      {screen === "searching" && (
        <BattleSearching pending={false} onCancel={() => select("lobby")} />
      )}
      {["match-found", "countdown"].includes(screen) && (
        <>
          <BattleMatchFound
            key={matchId}
            player={previewPlayer}
            opponent={previewOpponent}
            countdown={frame?.countdown ?? countdown}
            matchId={matchId}
            rivalry={previewRivalry}
          />
          {!playing && (
            <div
              className="mt-4 flex gap-2"
              role="group"
              aria-label="Preview countdown"
            >
              {[3, 2, 1, 0].map((n) => (
                <Button
                  key={n}
                  type="button"
                  variant="outline"
                  className="h-11"
                  aria-pressed={countdown === n}
                  onClick={() => setCountdown(n)}
                >
                  {n || "GO"}
                </Button>
              ))}
            </div>
          )}
        </>
      )}
      {active && (
        <>
          <BattleStatus
            event={screen === "opponent-advanced" ? `local-event-${run}` : null}
            pressure={pressure}
          />
          <BattleHUD
            player={previewPlayer}
            opponent={previewOpponent}
            completed={index}
            opponentCompleted={
              screen === "opponent-advanced" ? Math.min(5, index + 1) : index
            }
            total={5}
            elapsedMs={12000 + index * 17000}
            clutch={pressure.clutch}
          />
          <BattleQuestion
            key={`${screen}:${index}`}
            pressure={pressure}
            question={question}
            number={index + 1}
            total={5}
            pending={false}
            locked={locked}
            headingRef={heading}
            onSubmit={() => {
              setFrameIndex(null);
              setManualScreen(screen);
              setQuestionIndex(index);
              setLocked(true);
              setFeedback(
                "Simulated answer locked. No grading or request sent.",
              );
            }}
          />
        </>
      )}
      {screen === "waiting" && (
        <BattleWaiting
          player={previewPlayer}
          opponent={previewOpponent}
          total={5}
          opponentCompleted={3}
          finishedMs={93200}
        />
      )}
      {["victory", "defeat", "draw", "rematch"].includes(screen) && (
        <BattleResults
          key={matchId}
          result={result}
          player={previewPlayer}
          opponent={previewOpponent}
          matchId={matchId}
          rivalry={previewRivalry}
          rematch={
            screen === "rematch"
              ? {
                  ...previewRematch,
                  status: declined ? "declined" : "requested",
                }
              : null
          }
          serverNow={expired ? previewClock + 60000 : previewClock}
          pending={false}
          onAgain={() => select("lobby")}
          onBack={() => select("lobby")}
          onRematch={(decision) => {
            if (decision === "accept") select("match-found");
            else if (decision === "request") select("rematch");
            else {
              setDeclined(true);
              setFeedback("Simulated request declined. No request sent.");
            }
          }}
        />
      )}
      {["xp", "achievement"].includes(screen) && (
        <section className="arena-panel p-5 sm:p-8">
          <RatingDisplay before={1000} after={1015} matchId={matchId} />
          <BattleProgression
            key={matchId}
            result={result.progression}
            matchId={matchId}
          />
        </section>
      )}
      {screen === "rematch" && (
        <Button
          type="button"
          variant="outline"
          className="mt-4 h-11"
          onClick={() => setExpired((v) => !v)}
        >
          {expired ? "RESET REQUEST TIMER" : "PREVIEW EXPIRY"}
        </Button>
      )}
    </GameClientFrame>
  );
}
