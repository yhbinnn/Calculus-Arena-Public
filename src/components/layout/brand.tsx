import Link from "next/link";
export function Brand() {
  return (
    <Link
      href="/"
      aria-label="Calculus Arena home"
      className="inline-flex items-center gap-3"
    >
      <span
        aria-hidden="true"
        className="flex size-9 items-center justify-center rounded-md border border-electric/35 bg-accent/15 font-serif text-3xl text-electric"
      >
        ∫
      </span>
      <span className="text-[13px] font-extrabold tracking-[.06em]">
        CALCULUS<span className="ml-1.5 text-electric">ARENA</span>
      </span>
    </Link>
  );
}
