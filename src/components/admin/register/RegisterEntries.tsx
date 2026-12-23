import { useState } from "react";
import { Button, cx, Icons, Input } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { amountFrom } from "@/lib/register/money";
import type { Booking, EntryKind, RegisterEntry } from "@/lib/register/types";
import { shortDay, useDraft, type AddEntry, type Change } from "./registerUi";

const TEXT: Record<EntryKind, { add: string; name: string; minus: string; empty: string }> = {
  payment: { add: "Төлбөр нэмэх", name: "Тайлбар (заавал биш)", minus: "Буцаасан мөнгө", empty: "Төлбөр бичигдээгүй байна." },
  extra: { add: "Нэмэх", name: "Юуны төлбөр вэ", minus: "Хөнгөлөлт (хасна)", empty: "" },
  land: { add: "Ланд төлсөн", name: "Тайлбар (заавал биш)", minus: "Ланд буцаасан", empty: "Ландад төлөөгүй байна." },
  cost: { add: "Зардал нэмэх", name: "Зардлын нэр", minus: "Буцаж ирсэн", empty: "" },
};
type Form = { amount: string; name: string; /** Null: today, also after midnight. */ day: string | null; minus: boolean };
const BLANK: Form = { amount: "", name: "", day: null, minus: false };

/** The amounts of one kind on a booking, and the line that adds another. */
export function RegisterEntries({ booking, kind, today, left, offer = false, busy, onAdd, onChange }: {
  booking: Booking;
  kind: EntryKind;
  today: string;
  /** What is still open: an amount under 1,000₮ is taken when it is exactly this. */
  left: number;
  /** Offers the whole of it as one press. */
  offer?: boolean;
  busy: boolean;
  onAdd: AddEntry;
  onChange: Change;
}) {
  const text = TEXT[kind];
  const dated = kind === "payment" || kind === "land";
  const [draft, setDraft, drafted] = useDraft<Form>(`${booking.id}:${kind}`);
  const form = draft ?? BLANK;
  const set = (patch: Partial<Form>) => { setDraft({ ...form, ...patch }); setError(""); };
  const [error, setError] = useState("");
  const [removed, setRemoved] = useState<RegisterEntry | null>(null);
  const entries = booking.entries.filter((entry) => entry.kind === kind);

  async function add() {
    const read = amountFrom(form.amount, left);
    if ("error" in read) return setError(read.error);
    if (!dated && !form.name.trim()) return setError("Нэрийг нь бичнэ үү.");
    setError("");
    // Emptied at once, so the next amount can be typed while this one is saved.
    setDraft(null);
    if (!(await onAdd(booking, { kind, amount: form.minus ? -read.amount : read.amount, day: form.day ?? today, name: form.name.trim() })) && !drafted()) setDraft(form);
  }

  return (
    <div className="space-y-2">
      {entries.length > 0 ? (
        <ul className="divide-y divide-line rounded-lg border border-line-strong">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center gap-2 px-3 py-1.5 text-sm text-ink">
              <span className="w-14 shrink-0 tabular-nums">{shortDay(entry.day)}</span>
              <span className="min-w-0 flex-1 break-words">{entry.name}{entry.documentId !== null && <span title="Шилжүүлгийн зургаас"> 📷</span>}</span>
              <strong className="shrink-0 tabular-nums">{formatMoney(entry.amount)}₮</strong>
              <button type="button" disabled={busy} aria-label={`Хасах: ${formatMoney(entry.amount)}₮`} title={entry.createdBy ? `Бичсэн: ${entry.createdBy}` : undefined}
                onClick={() => void onChange({ action: "removeEntry", id: entry.id }).then((ok) => { if (ok) setRemoved(entry); })}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-danger-soft hover:text-danger"><Icons.trash size={14} /></button>
            </li>
          ))}
        </ul>
      ) : text.empty && <p className="text-sm text-ink">{text.empty}</p>}
      {removed && (
        <p className="flex items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-1.5 text-sm text-ink">Хаслаа: {formatMoney(removed.amount)}₮
          <button type="button" className="font-semibold text-brand underline" onClick={() => void onChange({ action: "restoreEntry", id: removed.id }).then((ok) => { if (ok) setRemoved(null); })}>Буцаах</button>
        </p>
      )}
      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (!busy) void add(); }}>
        {!dated && <Input aria-label={text.name} placeholder={text.name} value={form.name} onChange={(event) => set({ name: event.target.value })} />}
        <div className="flex gap-2">
          <span className="min-w-0 flex-1"><Input aria-label={`${text.add}: дүн`} inputMode="numeric" placeholder="1,500,000" value={form.amount} onChange={(event) => set({ amount: event.target.value })} /></span>
          <span className="w-36 shrink-0"><Input aria-label={`${text.add}: өдөр`} type="date" value={form.day ?? today} onChange={(event) => set({ day: event.target.value || null })} /></span>
        </div>
        {dated && <Input aria-label={text.name} placeholder={text.name} value={form.name} onChange={(event) => set({ name: event.target.value })} />}
        {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button size="sm" type="submit" disabled={busy}><Icons.plus size={14} /> {text.add}</Button>
          {offer && left > 0 && <button type="button" className="text-[13px] font-semibold text-brand underline" onClick={() => set({ amount: formatMoney(left), minus: false })}>Үлдэгдэл бүгд: {formatMoney(left)}₮</button>}
          <label className={cx("flex items-center gap-1.5 text-[13px] text-ink", form.minus && "font-semibold")}><input type="checkbox" checked={form.minus} onChange={(event) => set({ minus: event.target.checked })} /> {text.minus}</label>
          {form.amount && <span className="text-[13px] font-semibold text-danger">Нэмээгүй байна</span>}
        </div>
      </form>
    </div>
  );
}
