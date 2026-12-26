import { Icons } from "@/components/ui";

/** «Итгэмжлэл»: pink wherever a child under 18 goes without the father, until staff press the button (guardianConsent.ts). */
const PINK = "border border-[#ec7fa9] bg-[#fcdce7] text-ink";

export function ConsentAlarm({ name, text, busy, onSettle }: { /** Left out where the person's own row is right above. */ name?: string; text: string; busy: boolean; onSettle: () => void }) {
  return (
    <div role="status" className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md px-3 py-2 text-[13px] ${PINK}`}>
      <p className="min-w-[12rem] flex-1"><span aria-hidden="true">⚠️ </span>{name && <><strong>{name}</strong>: </>}{text}</p>
      <button type="button" disabled={busy} onClick={onSettle}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#b8145a] px-3 py-1.5 text-[13px] font-semibold text-white shadow-sm transition-colors hover:bg-[#970f49] active:scale-95 disabled:opacity-60">
        <Icons.check size={14} /> Ээжтэйгээ яваа
      </button>
    </div>
  );
}

/** On a customer's card in the list. */
export function ConsentBadge({ names }: { names: string[] }) {
  return <span title={names.join(", ")} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PINK}`}><span aria-hidden="true">⚠️ </span>Итгэмжлэл шалгах: {names.length} хүүхэд</span>;
}
