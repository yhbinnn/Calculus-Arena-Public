"use client";
import { useRef, useState, type ReactNode } from "react";
import { Check, Contrast, Crosshair, LogOut, Radio, Shield, WifiOff } from "lucide-react";
import { Dialog } from "radix-ui";
import { SoundControls } from "@/components/audio/sound-controls";
import { Button } from "@/components/ui/button";
import { ProfilePhoto } from "@/components/profiles/profile-photo";
import type { TimeCommand, TimeSnapshot } from "@/features/time-attack/types";
import { unitScopeLabel } from "@/features/time-attack/unit-scope";
import { AnswerFeedback } from "@/components/arena/answer-feedback";
import { TimeHUD } from "./hud";
import { TimeQuestionPanel } from "./question-panel";
import { TimeItemTray } from "./item-tray";
import { BattleBanner } from "./battle-banner";
import { ArenaEffects } from "./arena-effects";
import { ArenaViewport } from "./arena-viewport";
import { useBattleFeedback } from "@/features/time-attack/use-battle-feedback";
import { isBlackoutActive, shieldRemainingMs } from "@/features/time-attack/feedback";
import styles from "./battle-layout.module.css";
export function TimeBattleScreen({
  snapshot,
  playerId,
  now,
  busy,
  answerPending = false,
  reconnecting,
  onCommand,
  error,
  onRestore,
  reviewControls,
}: {
  snapshot: TimeSnapshot;
  playerId: string;
  now: number;
  busy: boolean;
  answerPending?: boolean;
  reconnecting: boolean;
  onCommand: (command: TimeCommand) => void;
  error?: string | null;
  onRestore?: () => void;
  reviewControls?: ReactNode;
}) {
  const [confirmLeave, setConfirmLeave] = useState(false),
    m = snapshot.match!,
    me = snapshot.players.find((p) => p.user_id === playerId)!;
  const keepPlaying = useRef<HTMLButtonElement>(null);
  const feedback = useBattleFeedback(snapshot, playerId, now),
    remaining = Math.max(0, Date.parse(m.ends_at ?? "") - now);
  const blackout = isBlackoutActive(snapshot, now);
  const shieldRemaining = shieldRemainingMs(snapshot, now);
  const renderWorkspace = (questionPanel: ReactNode, lockButton: ReactNode) => (
    <>
        <div className="combat-battle-zone">
          {m.status === "active" && !blackout && <BattleBanner notice={feedback.banner} />}
          <div className="combat-status-area" aria-label="Battle status">
            {shieldRemaining > 0 && (
              <p className={styles.shieldStatus} role="status">
                <Shield size={14} aria-hidden="true" />
                <strong>SHIELD ACTIVE</strong>
                <span>{Math.ceil(shieldRemaining / 1000)}s</span>
              </p>
            )}
            {reconnecting && !error && (
              <p className="combat-link-warning" role="status">
                Reconnecting · your match is still active
              </p>
            )}
            {error && (
              <div className="combat-connection-error" role="alert">
                <span>{error}</span>
                {onRestore && (
                  <button disabled={busy} onClick={onRestore}>
                    RESTORE MATCH
                  </button>
                )}
              </div>
            )}
          </div>
          {m.status === "ready" ? (
            <div className="combat-ready">
              <span className="combat-micro">MATCH FOUND</span>
              <h2>Ready to play?</h2>
              <div className="combat-ready-players">
                {snapshot.players.map((p) => (
                  <div key={p.user_id}>
                    <ProfilePhoto
                      id={p.user_id}
                      name={p.nickname ?? "Student"}
                      hasPhoto={!!p.hasPhoto}
                      size={56}
                    />
                    <strong>{p.nickname}</strong>
                    <span>
                      {p.ready ? (
                        <>
                          <Check size={14} />
                          READY
                        </>
                      ) : (
                        "STANDING BY"
                      )}
                    </span>
                  </div>
                ))}
              </div>
              <Button
                disabled={busy || me.ready}
                onClick={() => onCommand({ action: "ready", match_id: m.id })}
              >
                {me.ready ? "WAITING FOR OPPONENT" : "I’M READY"}
              </Button>
            </div>
          ) : m.status === "countdown" ? (
            <div className="combat-countdown" role="status">
              <span className="combat-micro">Both players ready</span>
              <strong key={Math.ceil((Date.parse(m.started_at!) - now) / 1000)}>
                {Math.max(
                  0,
                  Math.ceil((Date.parse(m.started_at!) - now) / 1000),
                ) || "BATTLE!"}
              </strong>
              <i />
              <i />
            </div>
          ) : now >= Date.parse(m.ends_at!) ? (
            <div className="combat-time-up" role="status">
              <span className="combat-micro">OFFICIAL TIMER EXPIRED</span>
              <h2>TIME’S UP.</h2>
              <p>Confirming the final server result…</p>
            </div>
          ) : snapshot.question ? (
            questionPanel
          ) : (
            <p role="status" className="combat-restoring">
              Restoring question…
            </p>
          )}
        </div>
        <div className="combat-bottom-bar" role="group" aria-label="Battle actions">
          {snapshot.own ? (
            <TimeItemTray
              snapshot={snapshot}
              now={now}
              busy={busy}
              blocked={confirmLeave}
              onUse={(id) =>
                onCommand({ action: "item", match_id: m.id, item_id: id })
              }
            />
          ) : (
            <footer className="combat-action-hud">
              <span className="combat-micro">Syncing items…</span>
            </footer>
          )}
          <div className="combat-lock-target">{lockButton}</div>
        </div>
    </>
  );
  if (m.status === "waiting")
    return (
      <section className="arena-panel combat-queue p-8 text-center">
        <p className="arena-label text-electric">MATCHMAKING</p>
        <h2 className="mt-5 text-2xl font-bold">Finding your opponent</h2>
        <p className="mt-4 text-sm text-muted">
          {m.mode === "items" ? "Item Battle" : "Normal"} ·{" "}
          {unitScopeLabel(m.unit_scope)} · {Math.floor(m.duration_seconds / 60)}m {m.duration_seconds % 60}s ·
          ranked
        </p>
        <Button
          className="mt-7 min-h-12"
          variant="outline"
          disabled={busy}
          onClick={() => onCommand({ action: "cancel", match_id: m.id })}
        >
          CANCEL SEARCH
        </Button>
      </section>
    );
  return (
    <ArenaViewport
      label="Calculus Battle arena"
      reviewControls={blackout ? undefined : reviewControls}
    >
      <div
        className={`combat-scene ${styles.battleLayout} ${remaining <= 30000 && m.status === "active" ? "combat-final-phase" : ""}`}
        style={blackout ? { visibility: "hidden" } : undefined}
        inert={blackout}
        aria-hidden={blackout}
        data-mode={m.mode}
        data-status={m.status}
      >
        <div className="combat-command-bar">
          <span className="combat-wordmark">
            <Crosshair size={16} aria-hidden="true" />
            CALCULUS <b>ARENA</b>
            <i />
            {unitScopeLabel(m.unit_scope)}
          </span>
          <div className="combat-connection">
            {reconnecting ? (
              <>
                <WifiOff size={12} />
                RECONNECTING
              </>
            ) : (
              <>
                <Radio size={12} />
                CONNECTED
              </>
            )}
          </div>
          <div className="combat-utilities">
            <SoundControls />
            <button type="button" onClick={() => setConfirmLeave(true)}>
              <LogOut size={14} />
              <span>LEAVE</span>
            </button>
          </div>
        </div>
        <TimeHUD snapshot={snapshot} playerId={playerId} now={now} />
        {snapshot.question && m.status === "active" && now < Date.parse(m.ends_at!) ? (
            <TimeQuestionPanel
              snapshot={snapshot}
              renderLayout={renderWorkspace}
              now={now}
              busy={busy || confirmLeave}
              onAnswer={(choice) =>
                onCommand({
                  action: "answer",
                  match_id: m.id,
                  instance_id: snapshot.question!.instance_id,
                  choice_id: choice,
                })
              }
            />
        ) : renderWorkspace(null, null)}
        <ArenaEffects
          snapshot={snapshot}
          now={now}
          notices={feedback.notices}
        />
        {m.status === "active" && now < Date.parse(m.ends_at!) && (
          <div className={styles.answerFeedbackOverlay}>
            <AnswerFeedback
              feedback={snapshot.feedback}
              points={snapshot.feedback?.awarded_points}
              availableAt={snapshot.own?.answer_available_at}
              now={now}
              pending={answerPending}
            />
          </div>
        )}
      </div>
      {blackout && (
        <div className={styles.blackout}>
          <BattleBanner notice={feedback.banner} />
          <Contrast size={64} aria-hidden="true" />
          <strong role="status" aria-label="Blackout active">BLACKOUT</strong>
        </div>
      )}
      <Dialog.Root open={confirmLeave && !blackout} onOpenChange={setConfirmLeave}>
        <Dialog.Portal>
          <Dialog.Overlay className="combat-confirm-backdrop" />
          <Dialog.Content
            className="combat-confirm"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              keepPlaying.current?.focus();
            }}
          >
            <Dialog.Title>LEAVE THE ARENA?</Dialog.Title>
            <Dialog.Description>
              Leaving an active match forfeits it. No XP is awarded.
            </Dialog.Description>
            <div>
              <Button
                variant="destructive"
                disabled={busy}
                onClick={() => onCommand({ action: "leave", match_id: m.id })}
              >
                CONFIRM LEAVE
              </Button>
              <Button
                ref={keepPlaying}
                variant="outline"
                onClick={() => setConfirmLeave(false)}
              >
                KEEP PLAYING
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </ArenaViewport>
  );
}
