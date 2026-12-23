import type { ReactNode } from "react";
import { cx } from "@/components/ui";

/** One part of the side panel: its name, what it comes to, and what is inside. */
export function Section({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cx("space-y-2 border-t border-line px-4 py-3", className)}>
      <h3 className="flex min-h-5 items-baseline justify-between gap-2 text-[14px] font-bold text-ink"><span>{title}</span>{aside && <span className="text-right text-[13px] font-semibold tabular-nums">{aside}</span>}</h3>
      {children}
    </section>
  );
}

/** How much of the whole is here: green came in, pink is still owed, as in the sheet. */
export function Meter({ part, whole, label, className }: { part: number; whole: number; label: string; className?: string }) {
  const share = whole > 0 ? Math.min(1, Math.max(0, part / whole)) : 0;
  return (
    <span role="img" aria-label={label} className={cx("block h-2 overflow-hidden rounded-full bg-[#f0c3d3]", className)}>
      <span className="block h-full rounded-full bg-[#2f8a5b]" style={{ width: `${share * 100}%` }} />
    </span>
  );
}
