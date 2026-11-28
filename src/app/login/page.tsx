import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { GoogleLogin, LogoutButton } from "@/components/auth/auth-buttons";
import { getSessionContext } from "@/features/auth/session";
import { getSiteOrigin } from "@/features/auth/origin";
import { schoolGoogleRequired } from "@/features/auth/access-message";
import "../landing.css";
import "./login.css";

export const metadata: Metadata = {
  title: "Sign up or log in",
  robots: { index: false, follow: false },
};
const messages: Record<string, string> = {
  oauth:
    "Sign-in wasn’t completed. Please try again with a verified Google account from your school.",
  identity: schoolGoogleRequired,
  unavailable: "We couldn’t load your account. Please try again in a moment.",
  configuration: "Google sign-in is being configured. Please check back soon.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const context = await getSessionContext();
  if (context.status === "ready")
    redirect(
      context.profile.onboarding_completed ? "/dashboard" : "/onboarding",
    );
  const { error } = await searchParams;
  const configured = context.status !== "unconfigured" && !!getSiteOrigin();
  const message = !configured
    ? messages.configuration
    : context.status === "denied"
      ? messages.identity
      : context.status === "unavailable"
        ? messages.unavailable
        : error
          ? messages[error]
          : null;
  return (
    <main id="main-content" className="public-login">
      <section className="login-card" aria-labelledby="login-title">
        <h1 id="login-title" className="login-title">
          Welcome to Calculus Arena
        </h1>
        <p className="login-description">
          Sign up or sign in with a verified Google account from your school.
        </p>
        {message && (
          <p role="alert" className="login-alert">
            {message}
          </p>
        )}
        <div className="login-actions">
          {configured &&
            (context.status === "denied" ? <LogoutButton /> : <GoogleLogin />)}
        </div>
        <p className="login-access">
          New here? Continue with your school Google account to create your profile.
        </p>
        <p className="login-access">
          Read our <Link className="underline" href="/privacy">Privacy Policy</Link> and <Link className="underline" href="/terms">Terms of Service</Link>.
        </p>
      </section>
    </main>
  );
}
