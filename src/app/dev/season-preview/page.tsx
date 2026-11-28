import { notFound } from "next/navigation";
import type { Metadata } from "next";
export const metadata: Metadata = {
  title: "Local ranked season review",
  robots: { index: false, follow: false },
};
export default async function Page() {
  if (process.env.NODE_ENV === "development") {
    const { SeasonPreview } = await import("@/dev/season-preview/controller");
    return <SeasonPreview />;
  }
  notFound();
}
