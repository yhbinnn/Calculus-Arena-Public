import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-line/60 py-5">
      <div className="page-width flex flex-wrap justify-between gap-3 text-[10px] text-muted">
        <span>CALCULUS ARENA</span>
        <nav className="flex flex-wrap gap-4" aria-label="Legal information">
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms of Service</Link>
        </nav>
        <span>School Arena</span>
      </div>
    </footer>
  );
}
