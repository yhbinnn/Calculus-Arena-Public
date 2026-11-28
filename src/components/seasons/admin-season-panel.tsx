import { seasonKstInput, seasonLabel } from "@/features/seasons/rules";
import type { AdminSeasonBoard } from "@/features/seasons/types";
import { RankedLeaderboard } from "./ranked-leaderboard";
import { ReviewForm, ScheduleDateFields } from "./review-form";
import { ExportButton } from "./export-button";
export function AdminSeasonPanel({
  board,
  currentUserId,
  preview = false,
  scheduleClock,
}: {
  board: AdminSeasonBoard;
  currentUserId: string;
  preview?: boolean;
  scheduleClock?: string;
}) {
  const season = board.season;
  const editingSchedule = season.custom_schedule && season.phase === "scheduled";
  const participants = [
    ...board.entries,
    ...(board.placement_entries ?? []).map((entry) => ({
      ...entry,
      rank: null,
      distinct_opponents: null,
      provisional_eligible: false,
      reward_status: "pending" as const,
    })),
  ];
  return (
    <div className="space-y-7">
      <p className="rounded border border-warning/40 p-4 text-xs leading-6 text-warning">
        Eligibility verification only. Criteria and individual rewards require
        authorized staff approval. This tool never edits school grades.
      </p>
      <RankedLeaderboard
        board={board}
        currentUserId={currentUserId}
        identities={board.identities}
        schoolEmails={board.verified_school_emails}
      />
      <section className="arena-panel p-5 sm:p-7">
        <h2 className="mb-3 text-lg font-semibold">
          {editingSchedule ? "Edit official season schedule" : "Schedule an official season"}
        </h2>
        <p className="mb-5 text-sm text-muted">
          Enter both times in Korea Standard Time (UTC+9). Choose a start after the current KST time.
          {scheduleClock && <> Server time when this page loaded: {seasonKstInput(scheduleClock).replace("T", " ")} KST.</>}
          {" "}After a custom season is scheduled, new ranked matches are accepted only during configured season windows.
        </p>
        <ReviewForm
          key={editingSchedule ? `${season.id}:${season.starts_at}:${season.ends_at}` : "new-schedule"}
          kind="schedule"
          season={editingSchedule ? season.id : undefined}
          label="SAVE SEASON SCHEDULE"
          disabled={preview}
        >
          <ScheduleDateFields
            earliestStart={scheduleClock ? seasonKstInput(new Date(Date.parse(scheduleClock) + 1000).toISOString()) : undefined}
            initialStart={editingSchedule ? seasonKstInput(season.starts_at) : undefined}
            initialEnd={editingSchedule ? seasonKstInput(season.ends_at) : undefined}
          />
        </ReviewForm>
      </section>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="arena-panel p-5 sm:p-7">
          <h2 className="mb-5 text-lg font-semibold">
            Proposed reward criteria
          </h2>
          <p className="mb-5 text-xs leading-6 text-muted">
            Updates monthly season criteria. Custom official seasons use three eligible students,
            at least 10 counted matches and at least 2 distinct opponents.
          </p>
          <ReviewForm
            key={board.configuration.version}
            kind="configure"
            label="SAVE CRITERIA"
            disabled={preview}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              {(
                [
                  ["top_places", "Top places", 1, 20],
                  ["minimum_matches", "Valid matches", 1, 1000],
                  ["minimum_opponents", "Distinct opponents", 1, 100],
                ] as const
              ).map(([name, label, min, max]) => (
                <label key={name} className="block text-xs text-muted">
                  {label}
                  <input
                    className="text-field mt-2"
                    name={name}
                    type="number"
                    min={min}
                    max={max}
                    step={1}
                    required
                    defaultValue={board.configuration[name]}
                  />
                </label>
              ))}
            </div>
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                name="approved"
                defaultChecked={board.configuration.teacher_approved}
              />
              Teacher approves these criteria
            </label>
          </ReviewForm>
        </section>
        <section className="arena-panel p-5 sm:p-7">
          <h2 className="mb-5 text-lg font-semibold">
            Selected season criteria approval
          </h2>
          <p className="mb-5 text-xs text-muted">
            Approves the frozen criteria, not a student reward.
          </p>
          <ReviewForm
            kind="policy"
            key={`${season.id}:${season.policy_approved}`}
            season={season.id}
            disabled={preview}
            label="RECORD CRITERIA DECISION"
          >
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                name="approved"
                defaultChecked={season.policy_approved}
              />
              Criteria approved for this season
            </label>
          </ReviewForm>
          <div className="mt-6 border-t border-line pt-6">
            <ExportButton
              season={season.id}
              disabled={preview || !season.finalized_at}
            />
            <p className="mt-3 text-xs text-muted">
              Finalized results only. CSV includes private verification identity
              and records an export audit event.
            </p>
          </div>
        </section>
      </div>
      {board.official_rewards && (
        <section className="arena-panel p-5 sm:p-7" aria-label="Official season achievements">
          <h2 className="text-xl font-semibold">Official season achievements</h2>
          <p className="mt-2 text-sm text-muted">
            Season confirmation awards game badges and titles. Extra Credit uses the individual teacher decisions below.
          </p>
          <div className="mt-5 grid gap-6 lg:grid-cols-2">
            {!board.custom_scheduling && <div className="space-y-3">
              <h3 className="font-semibold">{seasonLabel(board.official_rewards.next_season_id)}</h3>
              {board.official_rewards.next_declared ? (
                <p className="text-sm text-muted">Official season scheduled.</p>
              ) : (
                <ReviewForm kind="official" season={board.official_rewards.next_season_id}
                  label="DECLARE NEXT SEASON OFFICIAL" disabled={preview}>
                  <p className="text-xs text-muted">Register the upcoming season before it starts to enable these awards.</p>
                </ReviewForm>
              )}
            </div>}
            <div className="space-y-3">
              <h3 className="font-semibold">{seasonLabel(season.id, season.starts_at)}</h3>
              {!board.official_rewards.is_official ? (
                <p className="text-sm text-muted">Unofficial season.</p>
              ) : board.official_rewards.confirmed_at ? (
                <p className="text-sm text-victory">Official results confirmed and achievements awarded.</p>
              ) : season.finalized_at ? (
                <ReviewForm kind="season_awards" season={season.id}
                  label="CONFIRM SEASON AWARDS" disabled={preview}>
                  <p className="text-xs text-muted">Complete integrity reviews before confirming. Earned seasonal achievements are permanent.</p>
                </ReviewForm>
              ) : (
                <p className="text-sm text-muted">Official season. Awards are available for review after standings are finalized.</p>
              )}
            </div>
          </div>
        </section>
      )}
      <section className="arena-panel p-5 sm:p-7">
        <h2 className="mb-5 text-xl font-semibold">
          Eligibility and integrity review
        </h2>
        {!season.finalized_at && (
          <p className="mb-5 text-xs text-muted">
            Individual rewards can be approved after standings are finalized.
          </p>
        )}
        <div className="space-y-4">
          {participants.map((e) => {
            const flag = board.integrity.find((f) => f.user_id === e.user_id);
            return (
              <details
                key={e.user_id}
                className="rounded-lg border border-line p-4"
              >
                <summary className="flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-3">
                  <span>
                    {e.rank === null ? "Unranked" : `#${e.rank}`} {e.display_name}
                    {board.identities?.[e.user_id] && <span className="ml-2 text-muted">{board.identities[e.user_id]}</span>}
                    {board.verified_school_emails?.[e.user_id] && (
                      <span className="ml-2 [overflow-wrap:anywhere] text-xs text-muted">
                        {board.verified_school_emails[e.user_id]}
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-muted">
                    {e.matches} valid
                    {e.distinct_opponents !== null && ` · ${e.distinct_opponents} opponents · ${e.reward_status}`}
                  </span>
                </summary>
                {e.user_id === currentUserId && (
                  <p className="mt-4 text-xs text-warning">
                    Another authorized staff member must review your own
                    eligibility or integrity finding.
                  </p>
                )}
                <div className="mt-5 grid gap-7 lg:grid-cols-2">
                  <div>
                    <h3 className="mb-4 text-sm font-semibold">
                      Teacher reward decision
                    </h3>
                    <ReviewForm
                      kind="review"
                      season={season.id}
                      userId={e.user_id}
                      disabled={preview || !season.finalized_at || e.rank === null || e.user_id === currentUserId}
                      label="SAVE REWARD DECISION"
                    >
                      <label className="block text-xs text-muted">
                        Decision
                        <select
                          className="text-field mt-2"
                          name="decision"
                          defaultValue="rejected"
                        >
                          <option
                            value="approved"
                            disabled={
                              !e.provisional_eligible || !season.policy_approved
                            }
                          >
                            Approve eligible reward
                          </option>
                          <option value="rejected">Reject reward</option>
                        </select>
                      </label>
                    </ReviewForm>
                  </div>
                  <div>
                    <h3 className="mb-4 text-sm font-semibold">
                      Confirmed integrity findings
                    </h3>
                    {flag && (
                      <p className="mb-4 text-xs leading-6 text-warning">
                        {flag.confirmed ? "Confirmed" : "Cleared"}:{" "}
                        {flag.reason}
                      </p>
                    )}
                    <ReviewForm
                      kind="integrity"
                      season={season.id}
                      userId={e.user_id}
                      disabled={preview || e.user_id === currentUserId}
                      label="RECORD INTEGRITY REVIEW"
                    >
                      <label className="flex min-h-11 items-center gap-3 text-sm">
                        <input
                          type="checkbox"
                          name="confirmed"
                          defaultChecked={flag?.confirmed ?? false}
                        />
                        Confirmed competitive integrity violation
                      </label>
                      <p className="text-xs leading-6 text-muted">
                        Use verified evidence, including duplicate identities or
                        farming. Confirmation revokes an existing reward
                        approval; clearing a finding does not approve a reward.
                      </p>
                    </ReviewForm>
                  </div>
                </div>
              </details>
            );
          })}
        </div>
      </section>
      <section className="arena-panel p-5 sm:p-7">
        <h2 className="mb-5 text-lg font-semibold">Append-only audit trail</h2>
        <p className="mb-4 text-xs text-muted">
          Latest 100 review/configuration/export events. Full history remains
          stored.
        </p>
        {board.audit.length === 0 ? (
          <p className="text-xs text-muted">No review events recorded.</p>
        ) : (
          <ol className="space-y-3">
            {board.audit.map((a) => (
              <li key={a.id} className="rounded border border-line p-4 text-xs">
                <p className="text-electric">
                  #{a.id} · {a.action} · {a.at}
                </p>
                <p className="mt-2 break-all text-muted">
                  Actor: {a.actor ?? "System"}
                  {a.user_id ? ` · Player ${a.user_id}` : ""}
                </p>
                <pre className="mt-3 whitespace-pre-wrap break-all text-muted">
                  {JSON.stringify(a.details, null, 2)}
                </pre>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
