import { notFound } from "next/navigation";
import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Account design review",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const view = (await searchParams).view ?? "lobby";
  if (!["lobby", "stats", "leaderboard", "profile"].includes(view)) notFound();
  if (
    process.env.NODE_ENV === "development" ||
    process.env.ARENA_DESIGN_REVIEW_ENABLED === "true"
  ) {
    const { LobbyPreview } = await import("@/dev/lobby-preview/controller");
    return (
      <LobbyPreview
        view={view as "lobby" | "stats" | "leaderboard" | "profile"}
      />
    );
  }
  notFound();
}
