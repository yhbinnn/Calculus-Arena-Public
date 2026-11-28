import { titleName } from "@/features/progression/rules";
import Link from "next/link";
import { Crown } from "lucide-react";
import type { RankedEntry, SeasonBoard } from "@/features/seasons/types";
import { formatPlacements, formatRp, seasonLabel } from "@/features/seasons/rules";
import { RankBadge } from "./rank-badge";
import { placedTier } from "@/features/seasons/tiers";
import { ProfilePhoto } from "@/components/profiles/profile-photo";

const winRate = (entry: RankedEntry) =>
  entry.matches ? `${Math.round((entry.wins / entry.matches) * 100)}%` : "—";

function PodiumPlayer({
  entry,
  own,
  active,
  realName,
  schoolEmail,
}: {
  entry: RankedEntry;
  own: boolean;
  active: boolean;
  realName?: string;
  schoolEmail?: string;
}) {
  const leader = entry.rank === 1;
  const title = titleName(entry.equipped_title_id);
  return (
    <li
      value={entry.rank}
      className={`podium-player podium-place-${entry.rank}`}
    >
      <article aria-label={`Rank ${entry.rank}: ${entry.display_name}`}>
        <div className="podium-placement">
          {leader && <Crown size={20} aria-hidden="true" />}
          <span>#{entry.rank}</span>
        </div>
        <Link href={`/profile/${entry.user_id}`} className="podium-identity">
          <ProfilePhoto
            id={entry.user_id}
            name={entry.display_name}
            hasPhoto={!!entry.has_photo}
            size={leader ? 56 : 44}
          />
          <h3 title={entry.display_name}>{entry.display_name}</h3>
        </Link>
        {realName && <p className="break-words text-xs text-muted">{realName}</p>}
        {schoolEmail && <p className="[overflow-wrap:anywhere] text-xs text-muted">{schoolEmail}</p>}
        <div className="podium-details">
          {leader && active && <span className="podium-leader">Current Leader</span>}
          {title && <span className="podium-title">{title}</span>}
          <RankBadge tier={placedTier(entry.rp, entry.matches)} />
          {own && <span className="podium-you">You</span>}
        </div>
        <div className="podium-rating">
          <strong>{formatRp(entry.rp)}</strong>
          <p>Season RP</p>
          <p className="podium-record">
            {entry.wins}W · {entry.losses}L
          </p>
        </div>
      </article>
    </li>
  );
}

function RankedPlayerRow({ entry, own, realName, schoolEmail }: { entry: RankedEntry; own: boolean; realName?: string; schoolEmail?: string }) {
  const title = titleName(entry.equipped_title_id);
  return (
    <li
      value={entry.rank}
      className={`ranked-player-row${own ? " is-own" : ""}`}
    >
      <article
        aria-label={`Rank ${entry.rank}: ${entry.display_name}`}
        className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[2rem_minmax(0,1fr)_auto_auto] sm:gap-4"
      >
        <span className="font-mono text-sm text-muted">#{entry.rank}</span>
        <Link
          href={`/profile/${entry.user_id}`}
          className="flex min-w-0 items-center gap-2 sm:gap-3"
        >
          <ProfilePhoto
            id={entry.user_id}
            name={entry.display_name}
            hasPhoto={!!entry.has_photo}
            size={32}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="[overflow-wrap:anywhere] text-sm font-semibold hover:text-electric">
                {entry.display_name}
              </h3>
              {own && <span className="ranked-row-you">You</span>}
            </div>
            {realName && <p className="break-words text-xs text-muted">{realName}</p>}
            {schoolEmail && <p className="[overflow-wrap:anywhere] text-xs text-muted">{schoolEmail}</p>}
            <div className="ranked-row-meta">
              <RankBadge tier={placedTier(entry.rp, entry.matches)} />
              {title && <span>{title}</span>}
              <span>{entry.wins}W · {entry.losses}L</span>
            </div>
          </div>
        </Link>
        <span className="hidden text-xs text-muted sm:block">
          {winRate(entry)} win rate
        </span>
        <strong className="text-right text-base tabular-nums">{formatRp(entry.rp)}</strong>
      </article>
    </li>
  );
}

export function RankedLeaderboard({
  board,
  currentUserId,
  identities,
  schoolEmails,
}: {
  board: SeasonBoard;
  currentUserId: string;
  identities?: Record<string, string>;
  schoolEmails?: Record<string, string>;
}) {
  const { season, entries, your_position: position } = board;
  const active = season.phase ? season.phase === "live" : !season.finalized_at && season.id === board.active_season;
  const podium = [2, 1, 3].flatMap((rank) =>
    entries.filter((entry) => entry.rank === rank),
  );
  const remaining = entries.filter((entry) => entry.rank > 3);
  return (
    <section
      aria-label="Season rankings"
      className="ranked-standings space-y-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-5 pb-2">
        <div>
          <p className="arena-label text-electric">
            {season.finalized_at
              ? "FINAL STANDINGS"
              : season.phase === "scheduled"
                ? "SCHEDULED"
                : active
                  ? "PROVISIONAL STANDINGS"
                  : "FINALIZING · OUTSTANDING MATCHES"}
          </p>
          <h2 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">
            {seasonLabel(season.id, season.starts_at)}
          </h2>
        </div>
        <span className="arena-label text-muted">
          {entries.length} RANKED PLAYERS
        </span>
      </div>
      {podium.length > 0 && (
        <ol aria-label="Season podium" className="season-podium">
          {podium.map((entry) => (
            <PodiumPlayer
              key={entry.user_id}
              entry={entry}
              own={entry.user_id === currentUserId}
              active={active}
              realName={identities?.[entry.user_id]}
              schoolEmail={schoolEmails?.[entry.user_id]}
            />
          ))}
        </ol>
      )}
      <div
        className="arena-panel ranked-position flex flex-wrap items-center justify-between gap-3 p-4"
        aria-label="Your season position"
      >
        <div>
          <p className="arena-label text-electric">YOUR POSITION</p>
          <p className="mt-2 text-xs text-muted">
            {board.your_position
              ? `${board.your_position.matches} ranked battles completed`
              : season.ranking_rules.placement_matches
                ? formatPlacements(board.your_placement_matches, season.ranking_rules.placement_matches)
                : "No official position in this season."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <RankBadge tier={placedTier(position?.rp, position?.matches ?? 0)} />
          {position && <strong className="font-display text-2xl tabular-nums">#{position.rank}</strong>}
          {position && (
            <span className="font-mono text-xl font-bold text-electric tabular-nums">
              {formatRp(position.rp)}
              <span className="ml-2 font-sans text-[10px] font-medium text-muted">RP</span>
            </span>
          )}
        </div>
      </div>
      {remaining.length > 0 && (
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-3">
            <h3 className="arena-label text-muted">Ranked players</h3>
            <span className="arena-label text-muted">Season RP</span>
          </div>
          <ol
            aria-label="Remaining season rankings"
            tabIndex={0}
            className="max-h-[28rem] space-y-1.5 overflow-y-auto overscroll-contain"
          >
            {remaining.map((entry) => (
              <RankedPlayerRow
                key={entry.user_id}
                entry={entry}
                own={entry.user_id === currentUserId}
                realName={identities?.[entry.user_id]}
                schoolEmail={schoolEmails?.[entry.user_id]}
              />
            ))}
          </ol>
        </div>
      )}
      {entries.length === 0 && (
        <p className="arena-panel p-8 text-sm text-muted">
          {season.ranking_rules.placement_matches
            ? "No players have completed placements this season."
            : "No ranked battles were recorded this season."}
        </p>
      )}
      <details className="arena-panel p-5 text-xs leading-6 text-muted">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-foreground">
          Season rules &amp; eligibility
        </summary>
        <p className="mt-3">
          {season.ranking_rules.placement_matches
            ? `${season.ranking_rules.placement_matches} counted matches to place. An active forfeit or disconnect counts as a loss. At the time limit, higher score wins when both players answer, a sole responder wins, and a match with no answers is void.`
            : "Archived season rules and standings."}{" "}
          Same pair: up to {season.ranking_rules.daily_pair_cap} ranked
          matches/day (KST)
          {season.ranking_rules.season_pair_cap === null
            ? "; no season limit."
            : `; ${season.ranking_rules.season_pair_cap}/season.`}
          Lifetime XP is separate.
        </p>
        <p className="mt-2">
          {season.custom_schedule
            ? `Extra credit: top ${season.reward_policy.top_places} eligible students with at least `
            : `Proposed extra credit: top ${season.reward_policy.top_places}, at least `}
          {season.reward_policy.minimum_matches} valid ranked matches,{" "}
          {season.reward_policy.minimum_opponents} distinct opponents and no
          confirmed integrity violation. Criteria require teacher approval.
          Eligibility does not automatically award extra credit or modify school
          grades.
        </p>
      </details>
    </section>
  );
}
