import { redirect } from "next/navigation";
import { ArenaEntry } from "@/components/landing/arena-entry";
import { getSessionContext } from "@/features/auth/session";
import "./landing.css";

export default async function HomePage() {
  const context = await getSessionContext();
  if (context.status === "ready")
    redirect(context.profile.onboarding_completed ? "/battle" : "/onboarding");

  return (
    <main id="main-content" className="public-landing">
      <div className="landing-motif" aria-hidden="true">
        ∫
      </div>
      <section className="landing-hero" aria-labelledby="landing-title">
        <p className="landing-eyebrow">RANKED 1V1 · NORMAL &amp; ITEM BATTLE</p>
        <h1 id="landing-title" className="landing-title">
          <span>CALCULUS</span>
          <span>ARENA</span>
        </h1>
        <p className="landing-description">Competitive calculus.</p>
        <ArenaEntry />
        <p className="landing-access">Approved Google accounts only.</p>
      </section>
    </main>
  );
}
