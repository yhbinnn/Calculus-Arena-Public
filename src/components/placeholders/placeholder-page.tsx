import { ArrowLeft, ArrowUpRight, Construction } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import { arenaNavigation } from "@/lib/navigation";
import Link from "next/link";

type PlaceholderPageProps = {
  title: string;
  description: string;
  icon: LucideIcon;
  planned: string;
};

export function PlaceholderPage({ title, description, icon: Icon, planned }: PlaceholderPageProps) {
  return (
    <main id="main-content" className="page-width min-h-[70vh] py-16 sm:py-24">
      <div className="max-w-2xl">
        <p className="eyebrow">Calculus Arena / Platform preview</p>
        <div className="mt-8 flex size-14 items-center justify-center rounded-xl border border-line bg-surface text-accent"><Icon size={26} aria-hidden="true" /></div>
        <h1 className="mt-6 text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-xl text-lg leading-8 text-muted">{description}</p>
        <div className="mt-8 rounded-xl border border-line bg-surface p-6">
          <p className="flex items-center gap-2 text-sm font-medium"><Construction size={16} className="text-accent" aria-hidden="true" /> Not available yet</p>
          <p className="mt-3 text-sm leading-6 text-muted">{planned} This feature is planned for a future milestone.</p>
        </div>
        <ButtonLink href="/" variant="secondary" className="mt-8"><ArrowLeft size={16} aria-hidden="true" /> Back to home</ButtonLink>
      </div>
      <nav aria-label="Explore platform placeholders" className="mt-14 flex flex-wrap gap-x-6 gap-y-4 border-t border-line pt-7">
        {arenaNavigation.map(({ href, label }) => <Link key={href} href={href} className="nav-link inline-flex items-center gap-2 text-sm text-muted">{label}<ArrowUpRight size={13} aria-hidden="true" /></Link>)}
      </nav>
    </main>
  );
}
