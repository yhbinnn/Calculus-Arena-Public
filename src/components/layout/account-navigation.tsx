"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Swords, ChartColumn, Trophy, UserRound } from "lucide-react";
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@/components/ui/navigation-menu";
export type ReviewDestination = "lobby" | "stats" | "leaderboard" | "profile";
const links = [
  { destination: "lobby", href: "/battle", label: "Lobby", icon: Swords },
  {
    destination: "stats",
    href: "/dashboard",
    label: "Stats",
    icon: ChartColumn,
  },
  {
    destination: "leaderboard",
    href: "/leaderboard",
    label: "Leaderboard",
    icon: Trophy,
  },
  {
    destination: "profile",
    href: "/profile",
    label: "Profile",
    icon: UserRound,
  },
] as const;
export function AccountNavigation({
  reviewPage,
}: {
  reviewPage?: ReviewDestination;
}) {
  const pathname = usePathname();
  const currentPath = reviewPage
    ? links.find((link) => link.destination === reviewPage)!.href
    : pathname;
  return (
    <NavigationMenu
      aria-label="Account navigation"
      viewport={false}
      className="game-navigation"
    >
      <NavigationMenuList className="game-navigation-list">
        {links.map(({ destination, href, label, icon: Icon }) => {
          const active =
            currentPath === href || currentPath.startsWith(`${href}/`);
          return (
            <NavigationMenuItem key={href}>
              <NavigationMenuLink
                asChild
                active={active}
                className={`account-nav-link ${active ? "is-active" : ""}`}
              >
                <Link
                  href={
                    reviewPage ? `/dev/lobby-preview?view=${destination}` : href
                  }
                  aria-current={active ? "page" : undefined}
                >
                  <Icon size={20} aria-hidden="true" />
                  <span>{label}</span>
                </Link>
              </NavigationMenuLink>
            </NavigationMenuItem>
          );
        })}
      </NavigationMenuList>
    </NavigationMenu>
  );
}
