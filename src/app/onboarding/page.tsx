import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireProfile } from "@/features/auth/session";
import { AccountShell } from "@/components/layout/account-shell";
import { ProfileForm } from "@/components/profiles/profile-form";
import { PhotoUpload } from "@/components/profiles/photo-upload";

export const metadata: Metadata = {
  title: "Set up your profile",
  robots: { index: false, follow: false },
};

export default async function OnboardingPage() {
  const { profile } = await requireProfile({ onboarding: true });
  if (profile.onboarding_completed) redirect("/dashboard");
  return (
    <AccountShell
      profile={profile}
      eyebrow="Your first step"
      title="Make yourself at home."
    >
      <p className="mb-7 max-w-xl text-sm leading-6 text-muted">
        Choose how you’ll appear to your school community. Your verified email and
        account permissions are already linked securely.
      </p>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <ProfileForm
          onboarding
          realName={profile.real_name}
          nickname={profile.nickname}
        />
        <PhotoUpload
          id={profile.id}
          name={profile.real_name ?? "Your"}
          hasPhoto={!!profile.profile_image_path}
          version={profile.updated_at}
        />
      </div>
    </AccountShell>
  );
}
