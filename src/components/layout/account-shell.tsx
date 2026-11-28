import { deriveLevel } from "@/features/progression/rules";
import type { ReactNode } from "react";
import type { Profile } from "@/lib/supabase/database.types";
import { LogoutButton } from "@/components/auth/auth-buttons";
import { ProfilePhoto } from "@/components/profiles/profile-photo";
import { GameClientFrame } from "./game-client-frame";
import {
  AccountNavigation,
  type ReviewDestination,
} from "./account-navigation";
import Link from "next/link";
import { ArrowUpRight, LogOut } from "lucide-react";
export function AccountShell({
  profile,
  eyebrow,
  title,
  children,
  reviewPage,
}: {
  profile: Profile;
  eyebrow: string;
  title: string;
  children: ReactNode;
  reviewPage?: ReviewDestination;
}) {
  return (
    <GameClientFrame
      authenticated
      eyebrow={eyebrow}
      title={title}
      navigation={
        <>
          <Link
            href={reviewPage ? "/dev/lobby-preview?view=lobby" : "/battle"}
            className="client-brand"
            aria-label="Calculus Arena lobby"
          >
            <span aria-hidden="true">∫</span>
            <strong>
              CALCULUS<small>ARENA</small>
            </strong>
          </Link>
          <AccountNavigation reviewPage={reviewPage} />
          <div className="client-sidebar-footer">
            {reviewPage ? (
              <button
                type="button"
                disabled
                className="button-link button-secondary"
              >
                <LogOut size={15} aria-hidden="true" />
                Sign out
              </button>
            ) : (
              <LogoutButton />
            )}
            <nav className="client-sidebar-legal" aria-label="Legal information">
              <Link href="/privacy">Privacy</Link>
              <span aria-hidden="true">·</span>
              <Link href="/terms">Terms</Link>
            </nav>
          </div>
        </>
      }
      identity={
        <>
          <Link
            href={reviewPage ? "/dev/lobby-preview?view=profile" : "/profile"}
            className="client-account"
            aria-label={`View ${profile.nickname ?? "Student"}'s profile`}
          >
            <ProfilePhoto
              id={profile.id}
              name={profile.nickname ?? "Student"}
              hasPhoto={!!profile.profile_image_path}
              version={profile.updated_at}
              size={32}
            />
            <span>
              <strong>{profile.nickname ?? "Student"}</strong>
              <small>Level {deriveLevel(profile.total_xp)}</small>
            </span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        </>
      }
    >
      {children}
    </GameClientFrame>
  );
}
