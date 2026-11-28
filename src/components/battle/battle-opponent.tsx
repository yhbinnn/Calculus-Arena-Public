import { ProfilePhoto } from "@/components/profiles/profile-photo";
import type { BattleParticipant } from "@/features/battle/types";
import { titleName } from "@/features/progression/rules";

export function BattleOpponent({
  participant,
  label,
  compact = false,
  size = compact ? 40 : 80,
  showRating = !compact,
  showTitle = !compact,
}: {
  participant: BattleParticipant;
  label: string;
  compact?: boolean;
  size?: number;
  showRating?: boolean;
  showTitle?: boolean;
}) {
  return (
    <div
      className={`battle-identity flex min-w-0 items-center ${compact ? "flex-wrap gap-2 sm:flex-nowrap sm:gap-3" : "flex-col gap-4 text-center"}`}
    >
      <ProfilePhoto
        id={participant.id}
        name={participant.nickname}
        hasPhoto={participant.hasPhoto}
        version={participant.photoVersion}
        size={size}
      />
      <div className="min-w-0 max-w-full">
        <p className="arena-label text-muted">{label}</p>
        <p
          className={`${compact ? "mt-1 text-sm" : "mt-2 text-base sm:text-xl"} [overflow-wrap:anywhere] font-semibold tracking-tight`}
        >
          {participant.nickname}
        </p>
        {showTitle && titleName(participant.titleId) && (
          <p className="mt-1 text-xs text-accent">
            {titleName(participant.titleId)}
          </p>
        )}
        {showRating && (
          <p className="mt-2 text-xs text-muted">
            {participant.rating === null ? (
              "Simulated opponent"
            ) : (
              <>
                <span className="font-mono text-foreground">
                  {participant.rating.toLocaleString("en-US")}
                </span>{" "}
                career rating
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
