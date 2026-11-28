import { RankBadge } from "@/components/seasons/rank-badge";
import { formatPlacements, formatRp } from "@/features/seasons/rules";
import { placedTier } from "@/features/seasons/tiers";
import type { SeasonSummary } from "@/features/seasons/types";
import { ProfilePhoto } from "./profile-photo";
import { SeasonHistory } from "./season-history";
import { ProfileProgression } from "./profile-progression";
import {
  deriveLevel,
  titleName,
  type PlayerProgression,
} from "@/features/progression/rules";
import type { SchoolProfile } from "@/lib/supabase/database.types";

export function ProfileOverview({
  profile,
  realName,
  progression,
  season,
  version,
  editable = false,
  readOnly = false,
}: {
  profile: Pick<
    SchoolProfile,
    "id" | "nickname" | "profile_image_path" | "rating"
  >;
  realName?: string | null;
  progression: PlayerProgression;
  season?: SeasonSummary;
  version?: string;
  editable?: boolean;
  readOnly?: boolean;
}) {
  const position = season?.position;
  const title = titleName(progression.equipped_title_id);
  return (
    <>
      <section
        className="arena-panel account-section profile-identity"
        aria-label="Player identity"
      >
        <ProfilePhoto
          id={profile.id}
          name={profile.nickname ?? "Student"}
          hasPhoto={!!profile.profile_image_path}
          version={version}
          size={80}
        />
        <div>
          <h2>{profile.nickname ?? "Student"}</h2>
          {realName && <p className="mt-1 break-words text-sm text-muted">{realName}</p>}
          {title && (
            <p className="profile-equipped-title identity-title">{title}</p>
          )}
          <p className="account-caption mt-2">
            Level {deriveLevel(progression.total_xp)}
          </p>
          {season && (
            <div className="mt-3 flex flex-wrap items-center gap-2" aria-label="Current seasonal rank">
              <RankBadge tier={placedTier(position?.rp, position?.matches ?? 0)} />
              {position ? (
                <span className="account-caption">{formatRp(position.rp)} RP</span>
              ) : season.placementMatches !== undefined && (
                <span className="account-caption">
                  {formatPlacements(season.placementMatches, season.season.ranking_rules.placement_matches)}
                </span>
              )}
            </div>
          )}
        </div>
      </section>
      <ProfileProgression
        progression={progression}
        editable={editable}
        readOnly={readOnly}
      />
      {progression.season_history && <SeasonHistory entries={progression.season_history} />}
      <details className="arena-panel account-section profile-legacy-rating">
        <summary>Legacy career rating</summary>
        <p className="mt-4">
          <strong>{profile.rating.toLocaleString("en-US")}</strong>
        </p>
        <p className="account-caption mt-2">
          Frozen Classic career rating. This is separate from current Season RP
          and does not determine your leaderboard position.
        </p>
      </details>
    </>
  );
}
