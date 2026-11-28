import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireProfile } from "@/features/auth/session";

export const metadata: Metadata = {
  title: "School standings",
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  const { profile } = await requireProfile();
  if (profile.role === "admin") redirect("/admin/questions");
  redirect("/leaderboard");
}
