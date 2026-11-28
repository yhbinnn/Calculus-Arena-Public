"use client";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { Brand } from "./brand";
export function SiteHeader() {
  const pathname = usePathname();
  const publicPage =
    pathname === "/" || pathname === "/login" || pathname === "/privacy" || pathname === "/terms" || pathname.startsWith("/auth/");
  return (
    <header className="site-header">
      <div className="page-width flex min-h-16 items-center justify-between gap-4">
        <Brand />
        {publicPage ? (
          <Link
            href="/login"
            className="inline-flex min-h-11 items-center px-3 font-mono text-xs text-muted hover:text-foreground"
          >
            LOGIN
          </Link>
        ) : (
          <span className="arena-label text-muted">
            {process.env.NODE_ENV === "development" &&
            pathname.startsWith("/dev/")
              ? "LOCAL PREVIEW"
              : "SCHOOL ARENA"}
          </span>
        )}
      </div>
    </header>
  );
}
