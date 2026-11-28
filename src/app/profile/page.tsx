import type { Metadata } from "next";
import Link from "next/link";
import { loadSeasonBoard } from "@/features/seasons/load.server";
import { seasonSummary } from "@/features/seasons/types";
import { requireProfile } from "@/features/auth/session";
import { AccountShell } from "@/components/layout/account-shell";
import { ProfileForm } from "@/components/profiles/profile-form";
import { PhotoUpload } from "@/components/profiles/photo-upload";
import { ProfileOverview } from "@/components/profiles/profile-overview";

export const metadata: Metadata = {
  title: "Your profile",
  robots: { index: false, follow: false },
};

export default async function ProfilePage() {
  const { profile, supabase } = await requireProfile();
  const [progression, board] = await Promise.all([
    supabase.rpc("get_player_progression", { p_id: profile.id }),
    loadSeasonBoard(supabase),
  ]);
  if (progression.error || !progression.data)
    throw new Error("Player progression is temporarily unavailable.");
  return (
    <AccountShell
      profile={profile}
      eyebrow="Identity & progression"
      title="Profile"
    >
      <div className="account-page profile-page">
        <ProfileOverview
          profile={profile}
          progression={progression.data}
          season={board ? seasonSummary(board) : undefined}
          version={profile.updated_at}
          editable
        />
        <div className="mt-10 border-t border-line pt-7">
          <h2 className="mt-2 text-xl font-semibold">Account settings</h2>
        </div>
        <dl className="mb-8 grid gap-5 rounded-xl border border-line p-6 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted">Real name</dt>
            <dd className="mt-2 break-words">{profile.real_name}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">
              School email · visible only to you
            </dt>
            <dd className="mt-2 break-all">{profile.email}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Joined</dt>
            <dd className="mt-2">
              {new Intl.DateTimeFormat("en", {
                dateStyle: "medium",
                timeZone: "Asia/Seoul",
              }).format(new Date(profile.created_at))}
            </dd>
          </div>
        </dl>
        <div className="mt-5 grid items-start gap-5 lg:grid-cols-2">
          <ProfileForm
            onboarding={false}
            realName={profile.real_name}
            nickname={profile.nickname}
          />
          <PhotoUpload
            id={profile.id}
            name={profile.nickname ?? "Your"}
            hasPhoto={!!profile.profile_image_path}
            version={profile.updated_at}
          />
        </div>
        <p className="mt-6 text-sm text-muted">
          Your real name is read-only after setup. Contact your school
          administrator for corrections.
        </p>
        <Link
          href={`/profile/${profile.id}`}
          className="nav-link mt-4 inline-block text-sm text-accent"
        >
          View your school-visible profile →
        </Link>
      </div>
    </AccountShell>
  );
}
