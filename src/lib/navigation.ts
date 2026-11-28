import type { Route } from "next";

export const arenaNavigation = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/battle", label: "Battle" },
  { href: "/leaderboard", label: "Leaderboard" },
  { href: "/profile", label: "Profile" },
  { href: "/admin", label: "Admin" },
] as const satisfies ReadonlyArray<{ href: Route; label: string }>;
