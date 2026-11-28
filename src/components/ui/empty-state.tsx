import type { LucideIcon } from "lucide-react";

export function EmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-4 py-6">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md border border-line text-muted">
        <Icon size={18} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-2 max-w-md text-sm leading-6 text-muted">
          {description}
        </p>
      </div>
    </div>
  );
}
