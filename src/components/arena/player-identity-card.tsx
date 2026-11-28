import { ProfilePhoto } from "@/components/profiles/profile-photo";
import { formatRp } from "@/features/seasons/rules";
import { Badge } from "@/components/ui/badge";
import {
  deriveLevel,
  titleName,
  type PlayerProgression,
} from "@/features/progression/rules";
export function PlayerIdentityCard({
  id,
  nickname,
  hasPhoto,
  version,
  rating,
  seasonRp,
  progression,
}: {
  id: string;
  nickname: string;
  hasPhoto: boolean;
  version?: string;
  rating: number;
  seasonRp?: number;
  progression: Pick<PlayerProgression, "total_xp" | "equipped_title_id">;
}) {
  const title = titleName(progression.equipped_title_id);
  return (
    <div className="player-identity">
      <ProfilePhoto
        id={id}
        name={nickname}
        hasPhoto={hasPhoto}
        version={version}
        size={76}
      />
      <div className="min-w-0 flex-1">
        <p className="arena-label text-muted">PLAYER PROFILE</p>
        <h2 className="mt-2 break-words text-2xl font-bold tracking-tight sm:text-3xl">
          {nickname}
        </h2>
        {title && <p className="identity-title mt-2">{title}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Badge variant="secondary">
            LEVEL {deriveLevel(progression.total_xp)}
          </Badge>
          <span className="text-sm tabular-nums">
            <strong>{seasonRp === undefined ? rating.toLocaleString("en-US") : formatRp(seasonRp)}</strong>
            <span className="ml-2 text-xs text-muted">
              {seasonRp === undefined ? "LEGACY CAREER RATING" : "SEASON RP"}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
