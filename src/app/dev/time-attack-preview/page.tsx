import { notFound } from "next/navigation";
import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Battle design review",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  if (
    process.env.NODE_ENV === "development" ||
    process.env.ARENA_DESIGN_REVIEW_ENABLED === "true"
  ) {
    const { reviewStates } = await import("@/dev/time-attack-preview/fixtures");
    const state = (await searchParams).state ?? "Item Battle";
    if (!reviewStates.some((entry) => entry === state)) notFound();
    const { TimeAttackPreview } =
      await import("@/dev/time-attack-preview/controller");
    return (
      <TimeAttackPreview
        initialStage={state as (typeof reviewStates)[number]}
      />
    );
  }
  notFound();
}
