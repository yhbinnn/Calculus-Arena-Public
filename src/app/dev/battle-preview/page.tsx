import { notFound } from "next/navigation";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Local Battle Preview",
  robots: { index: false, follow: false },
};

export default async function BattlePreviewPage() {
  // Positive, compile-time gate: fixtures are never imported in a production build.
  if (process.env.NODE_ENV === "development") {
    const { BattlePreview } = await import("@/dev/battle-preview/controller");
    return <BattlePreview />;
  }
  notFound();
}
