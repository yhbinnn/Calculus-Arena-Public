import Link from "next/link";

const pages = [
  { href: "/admin/questions", label: "Question bank" },
  { href: "/admin/seasons", label: "Season administration" },
  { href: "/admin/users", label: "Users" },
] as const;

export function AdminNavigation({ current }: { current: (typeof pages)[number]["href"] }) {
  return (
    <nav aria-label="Admin navigation" className="mb-5 flex flex-wrap gap-x-4 gap-y-2">
      {pages.map(({ href, label }) =>
        href === current ? (
          <span key={href} aria-current="page" className="text-sm font-semibold">{label}</span>
        ) : (
          <Link key={href} href={href} className="account-inline-link" prefetch={false}>{label}</Link>
        ),
      )}
    </nav>
  );
}
