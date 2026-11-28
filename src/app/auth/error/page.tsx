import { LogoutButton } from "@/components/auth/auth-buttons";
import { ButtonLink } from "@/components/ui/button-link";
import { schoolGoogleRequired } from "@/features/auth/access-message";

export default function AccessDenied() {
  return (
    <main id="main-content" className="page-width min-h-[65vh] py-20">
      <p className="eyebrow">Verified Google account required</p>
      <h1 className="mt-4 text-4xl font-semibold">
        This account can’t enter the arena.
      </h1>
      <p className="my-6 max-w-lg text-muted">
        {schoolGoogleRequired} Sign out to choose a different account.
      </p>
      <div className="flex flex-wrap gap-3">
        <LogoutButton />
        <ButtonLink href="/" variant="secondary">
          Back to home
        </ButtonLink>
      </div>
    </main>
  );
}
