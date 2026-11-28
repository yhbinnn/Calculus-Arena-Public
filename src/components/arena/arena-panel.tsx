import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export function ArenaPanel({ className, ...props }: ComponentProps<"section">) {
  return (
    <section className={cn("arena-panel p-5 sm:p-7", className)} {...props} />
  );
}
export function SectionHeader({
  eyebrow,
  title,
  detail,
  action,
}: {
  eyebrow?: string;
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <div className="section-header">
      <div>
        {eyebrow && <p className="arena-label text-accent">{eyebrow}</p>}
        <h2 className="mt-2 text-xl font-semibold tracking-tight sm:text-2xl">
          {title}
        </h2>
        {detail && (
          <p className="mt-2 max-w-xl text-sm leading-6 text-muted">{detail}</p>
        )}
      </div>
      {action}
    </div>
  );
}
