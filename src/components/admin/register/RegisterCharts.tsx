import type { ReactNode } from "react";
import { cx } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { moneyShort } from "./registerUi";

/** Where a fare goes. Checked for colour-blind eyes in this order; the names and amounts are always written under it. */
const PARTS = [["land", "Ланд", "#c77a12"], ["cost", "Бусад зардал", "#5b8def"], ["profit", "Ашиг", "#00897b"]] as const;
export function SplitBar({ land, cost, profit, tall = false }: { land: number; cost: number; profit: number; tall?: boolean }) {
  const amounts = { land, cost, profit };
  const whole = land + cost + profit;
  // A loss, or a cost that came back, has no share of the bar: the amounts under it say it.
  const drawn = PARTS.filter(([key]) => amounts[key] > 0), sum = drawn.reduce((all, [key]) => all + amounts[key], 0);
  return (
    <div className="space-y-2 text-ink">
      <div aria-hidden="true" className={cx("flex gap-0.5 overflow-hidden rounded", tall ? "h-7" : "h-3")}>{drawn.map(([key, , colour]) => <span key={key} style={{ width: `${(amounts[key] / sum) * 100}%`, background: colour }} />)}</div>
      <dl className="space-y-1 text-[13px]">
        {PARTS.map(([key, name, colour]) => (
          <div key={key} className="flex items-baseline gap-2"><dt className="flex flex-1 items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: colour }} />{name}</dt>
            <dd className="font-semibold tabular-nums">{amounts[key] < 0 && "−"}{formatMoney(Math.abs(amounts[key]))}₮</dd><dd className="w-10 text-right tabular-nums">{whole > 0 ? `${Math.round((amounts[key] / whole) * 100)}%` : ""}</dd></div>
        ))}
      </dl>
    </div>
  );
}

export type Bar = {
  key: string;
  /** Under the bar. */
  name: string;
  note?: string;
  value: number;
  /** The same thing a year before: a line across the bar's place. */
  before?: number;
  tone?: "brand" | "danger" | "open";
  /** In the tip, and read out: the whole of it in words. */
  tip: ReactNode;
  says: string;
  onPress: (() => void) | null;
};
const FILL = { brand: "bg-brand", danger: "bg-danger", open: "bg-[#6fb3ac]" };

/** Columns of one measure. Each is a button that opens its customers; every amount is written over its bar, so nothing depends on pointing at it. */
export function Bars({ bars, format = moneyShort, height, label }: { bars: Bar[]; format?: (value: number) => string; height: number; label: string }) {
  const most = Math.max(1, ...bars.map((bar) => Math.max(bar.value, bar.before ?? 0)));
  return (
    <div role="group" aria-label={label} className="flex items-stretch">
      {bars.map((bar, index) => (
        <button key={bar.key} type="button" aria-label={bar.says} aria-disabled={!bar.onPress} onClick={() => bar.onPress?.()}
          className={cx("group relative min-w-0 flex-1 rounded-sm px-0.5 pt-1 text-ink outline-offset-[-2px]", bar.onPress ? "hover:bg-surface-sunken" : "cursor-default")}>
          <span className="flex flex-col justify-end border-b border-line-strong" style={{ height }}>
            <span className="relative mx-auto block w-full max-w-7" style={{ height: `${(Math.max(bar.value, bar.before ?? 0) / most) * (height - 22)}px` }}>
              {bar.value > 0 && <span className={cx("absolute inset-x-0 bottom-0 mx-auto w-full max-w-6 rounded-t", FILL[bar.tone ?? "brand"])} style={{ height: `${(bar.value / most) * (height - 22)}px`, minHeight: 2 }} />}
              {bar.before !== undefined && bar.before > 0 && <span className="absolute -inset-x-1 h-0.5 bg-ink ring-1 ring-surface" style={{ bottom: `${(bar.before / most) * (height - 22)}px` }} />}
              {bar.value > 0 && <span className="absolute inset-x-1/2 flex justify-center whitespace-nowrap text-[12px] font-semibold tabular-nums" style={{ bottom: `${(Math.max(bar.value, bar.before ?? 0) / most) * (height - 22) + 3}px` }}>{format(bar.value)}</span>}
            </span>
          </span>
          <span className={cx("block truncate pt-1 text-[12px] tabular-nums", bar.tone === "danger" && "font-semibold text-danger")}>{bar.name}</span>
          {bar.note !== undefined && <span className="block h-4 truncate text-[12px] tabular-nums">{bar.note}</span>}
          <span role="presentation" className={cx("pointer-events-none absolute bottom-full z-20 mb-1 hidden w-max max-w-60 rounded-sm bg-ink px-2.5 py-1.5 text-left text-[12.5px] leading-snug text-white shadow-md group-hover:block group-focus-visible:block", index === 0 ? "left-0" : index > bars.length - 3 ? "right-0" : "left-1/2 -translate-x-1/2")}>{bar.tip}</span>
        </button>
      ))}
    </div>
  );
}
