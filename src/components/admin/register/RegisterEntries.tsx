import { useRef, useState } from "react";
import { Button, cx, Icons, Input } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { amountFrom, dayTyped } from "@/lib/register/money";
import type { Booking, EntryKind, RegisterEntry } from "@/lib/register/types";
import { DayField, useDayText } from "./RegisterDay";
import { leftBox, longDay, readDraft, shortDay, useDraft, writeDraft, type AddEntry, type Change, type InCell } from "./registerUi";

const TEXT: Record<EntryKind, { add: string; open: string; name: string; minus: string; empty: string }> = {
  payment: { add: "Төлбөр нэмэх", open: "Төлбөр нэмэх", name: "Тайлбар (заавал биш)", minus: "Буцаасан мөнгө", empty: "Төлбөр бичигдээгүй байна." },
  extra: { add: "Нэмэх", open: "Нэмэлт төлбөр, хөнгөлөлт бичих", name: "Юуны төлбөр вэ", minus: "Хөнгөлөлт (хасна)", empty: "" },
  land: { add: "Ланд төлсөн", open: "Ландад төлсөн мөнгө бичих", name: "Тайлбар (заавал биш)", minus: "Ланд буцаасан", empty: "Ландад төлөөгүй байна." },
  cost: { add: "Зардал нэмэх", open: "Зардал бичих", name: "Зардлын нэр", minus: "Буцаж ирсэн", empty: "" },
};
type Form = { amount: string; name: string; /** Null: today, also after midnight. */ day: string | null; minus: boolean };
const BLANK: Form = { amount: "", name: "", day: null, minus: false };
export const entryKey = (bookingId: string, kind: EntryKind): string => `${bookingId}:${kind}`;
/** Sent and not saved: each waits on a line of its own, so the next amount typed never takes its place. */
type Lost = { amount: number; day: string | null; name: string };
/** A day typed for an amount already written, not saved: no such day, or the server refused it. */
type DayDraft = { entry: string; text: string };
export const dayKey = (bookingId: string): string => `${bookingId}:paid-day`;
export const lostKey = (bookingId: string, kind: EntryKind): string => `${bookingId}:${kind}-lost`;
/** What was typed on the cell begins a new form: a day or a refund tick left from another amount does not come along. A minus is money back. */
export function startEntry(bookingId: string, kind: EntryKind, field: "amount" | "name", text: string): void {
  const key = entryKey(bookingId, kind);
  if (field === "name") return writeDraft(key, { ...(readDraft<Form>(key) ?? BLANK), name: text });
  const minus = /^\s*[-−–]/.test(text);
  if (minus || /\d/.test(text)) writeDraft(key, { ...BLANK, minus, amount: text.replace(/^\s*[-−–]\s*/, "") });
}

/** One amount already written. Its day can be put in or corrected; the amount is taken out and written again. */
function Entry({ bookingId, entry, dated, today, startDay, busy, onChange, onRemoved, onSent }: { bookingId: string; entry: RegisterEntry; /** The day matters for money that came or went, not for an extra charge. */ dated: boolean; today: string; /** Opened on its day, with this typed. */ startDay?: string; busy: boolean; onChange: Change; onRemoved: () => void; onSent?: () => void }) {
  const waiting = () => { const kept = readDraft<DayDraft>(dayKey(bookingId)); return kept?.entry === entry.id ? kept.text : null; };
  const [editing, setEditing] = useState(() => startDay !== undefined || waiting() !== null);
  const { text, error, setText, refuse } = useDayText(startDay || (waiting() ?? (entry.day ? entry.day.replaceAll("-", "/") : "")));
  /** Sent or thrown away: leaving the box after that says nothing more. */
  const settled = useRef(false);
  const read = (value: string) => dayTyped(value, today);
  const keep = () => writeDraft(dayKey(bookingId), { entry: entry.id, text });
  async function save(sent: boolean) {
    if (settled.current) return;
    const day = read(text);
    if (!day && text.trim()) { keep(); return refuse(); }
    if (waiting() !== null) writeDraft(dayKey(bookingId), null);
    settled.current = true;
    setEditing(false);
    if (sent) onSent?.();
    if (day && day !== entry.day && !(await onChange({ action: "entryDay", id: entry.id, day }, `${formatMoney(entry.amount)}₮: ${longDay(day)}`, true))) keep();
  }
  return (
    <li className="flex min-h-8 flex-wrap items-center gap-x-2 py-0.5 text-[13px] text-ink">
      {!entry.day && !dated ? null : !editing
        ? <button type="button" title="Өдрийг засах" aria-label={`Өдрийг засах: ${formatMoney(entry.amount)}₮, ${shortDay(entry.day)}`} onClick={() => { settled.current = false; setText(entry.day ? entry.day.replaceAll("-", "/") : ""); setEditing(true); }} className={cx("w-14 shrink-0 rounded-sm text-left tabular-nums underline decoration-dotted underline-offset-2 hover:text-brand", !entry.day && "font-semibold text-brand")}>{entry.day ? shortDay(entry.day) : "өдөр?"}</button>
        : (
          <span className="w-40 shrink-0" onBlur={(event) => { if (leftBox(event)) void save(false); }}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void save(true); } if (event.key === "Escape") { settled.current = true; if (waiting() !== null) writeDraft(dayKey(bookingId), null); if (!onSent) { event.stopPropagation(); setEditing(false); } } }}>
            <DayField autoFocus label="Төлсөн өдөр" field="entry-day" text={text} read={read} error={error} onText={setText} />
          </span>
        )}
      <span className="min-w-0 flex-1 break-words">{entry.name}{entry.documentId !== null && <span title="Шилжүүлгийн зургаас" className="ml-1 inline-block align-[-2px]"><Icons.image size={14} /></span>}</span>
      <strong className="shrink-0 tabular-nums">{formatMoney(entry.amount)}₮</strong>
      <button type="button" disabled={busy} aria-label={`Хасах: ${formatMoney(entry.amount)}₮`} title={entry.createdBy ? `Бичсэн: ${entry.createdBy}` : undefined}
        onClick={() => void onChange({ action: "removeEntry", id: entry.id }).then((ok) => { if (ok) onRemoved(); })}
        className="flex h-8 w-7 shrink-0 items-center justify-center rounded-sm hover:bg-danger-soft hover:text-danger"><Icons.trash size={14} /></button>
    </li>
  );
}

/** The amounts of one kind on a booking, and the line that adds another. */
export function RegisterEntries({ booking, kind, today, left, offer = false, folded = false, inCell, dayText, busy, onAdd, onChange }: {
  booking: Booking;
  kind: EntryKind;
  today: string;
  /** What is still open: an amount under 1,000₮ is taken when it is exactly this. */
  left: number;
  /** Offers the whole of it as one press. */
  offer?: boolean;
  /** The form waits behind a button: it is not needed on most bookings. */
  folded?: boolean;
  inCell?: InCell;
  /** Opened on the day column: the first amount without a day gets this one, and no new amount is asked for. */
  dayText?: string;
  busy: boolean;
  onAdd: AddEntry;
  onChange: Change;
}) {
  const text = TEXT[kind];
  const dated = kind === "payment" || kind === "land";
  const [draft, setDraft] = useDraft<Form>(entryKey(booking.id, kind));
  const [lost, setLost] = useDraft<Lost[]>(lostKey(booking.id, kind));
  const form = draft ?? BLANK;
  const set = (patch: Partial<Form>) => {
    const next = { ...form, ...patch };
    // Emptied again by hand: nothing waits to be saved.
    setDraft(next.amount || next.name || next.minus || next.day ? next : null);
    setError("");
  };
  const [error, setError] = useState("");
  const [removed, setRemoved] = useState<RegisterEntry | null>(null);
  const [opened, setOpened] = useState(!folded);
  const entries = booking.entries.filter((entry) => entry.kind === kind);
  const [dayOf] = useState(() => (dayText === undefined ? null : (entries.find((entry) => entry.id === readDraft<DayDraft>(dayKey(booking.id))?.entry) ?? entries.find((entry) => !entry.day) ?? entries.at(-1))?.id ?? null));
  /** Opened on the day column with no payment yet: its day is typed first, then the amount. */
  const [firstDay, setFirstDay] = useState(dayText !== undefined && !dayOf ? dayText : null);
  const readDay = (value: string) => dayTyped(value, today);
  const typeDay = (value: string) => { setFirstDay(value); const day = readDay(value); set({ day: day === today ? null : day }); };

  const keepLost = (item: Lost) => setLost([...(readDraft<Lost[]>(lostKey(booking.id, kind)) ?? []), item]);
  const dropLost = (item: Lost) => { const rest = (readDraft<Lost[]>(lostKey(booking.id, kind)) ?? []).filter((other) => other !== item); setLost(rest.length ? rest : null); };
  async function add() {
    if (firstDay?.trim() && !readDay(firstDay)) return setError("Өдрийг 12/27 гэж бичнэ үү.");
    const read = amountFrom(form.amount, left);
    if ("error" in read) return setError(read.error);
    if (!dated && !form.name.trim()) return setError("Нэрийг нь бичнэ үү.");
    setError("");
    const sent: Lost = { amount: form.minus ? -read.amount : read.amount, day: form.day ?? today, name: form.name.trim() };
    // Emptied at once, so the next amount can be typed while this one is saved.
    setDraft(null);
    inCell?.onSent();
    if (!(await onAdd(booking, { kind, ...sent }))) keepLost(sent);
  }
  /** Back to the amount, so that Enter saves instead of pressing the same button again. */
  const toAmount = (from: HTMLElement) => from.closest("form")?.querySelector<HTMLInputElement>('[data-field="amount"]')?.focus();

  const list = (
    <>
      {entries.length > 0 ? <ul className="divide-y divide-line border-y border-line">{entries.map((entry) => <Entry key={entry.id} bookingId={booking.id} entry={entry} dated={dated} today={today} startDay={entry.id === dayOf ? dayText : undefined} busy={busy} onChange={onChange} onRemoved={() => setRemoved(entry)} onSent={inCell?.onSent} />)}</ul>
        : text.empty && <p className="text-[13px] text-ink">{text.empty}</p>}
      {removed && (
        <p className="flex items-center justify-between gap-2 rounded-sm bg-warning-soft px-2 py-1 text-[13px] text-ink">Хаслаа: {formatMoney(removed.amount)}₮
          <button type="button" className="font-semibold text-brand underline" onClick={() => void onChange({ action: "restoreEntry", id: removed.id }).then((ok) => { if (ok) setRemoved(null); })}>Буцаах</button>
        </p>
      )}
    </>
  );
  const unsent = lost?.map((item, index) => (
    <p key={index} role="alert" className="flex flex-wrap items-center gap-x-3 rounded-sm bg-danger-soft px-2 py-1 text-[13px] font-semibold text-ink">Хадгалагдаагүй: {formatMoney(item.amount)}₮{item.name && ` ${item.name}`}
      <button type="button" disabled={busy} className="text-brand underline" onClick={() => { dropLost(item); void onAdd(booking, { kind, ...item }).then((ok) => { if (!ok) keepLost(item); }); }}>Дахин илгээх</button>
      <button type="button" className="text-brand underline" onClick={() => dropLost(item)}>Болих</button>
    </p>
  ));
  if (dayOf) return list;
  if (!inCell && !opened && !draft) return <div className="space-y-1.5">{list}{unsent}<button type="button" className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand hover:underline" onClick={() => setOpened(true)}><Icons.plus size={14} /> {text.open}</button></div>;
  return (
    <div className="space-y-1.5">
      {!inCell && list}
      {/* In the sheet the next amount is typed while the last one is on its way; they are sent one after another. */}
      <form className="space-y-1.5" onSubmit={(event) => {
        event.preventDefault();
        if (firstDay && readDay(firstDay) && !form.amount) return toAmount(event.currentTarget);
        if (!busy || inCell) void add();
      }}>
        <div className="flex gap-1.5">
          <span className="min-w-0 flex-1"><Input dense data-field="amount" aria-label={`${text.add}: дүн`} inputMode="numeric" autoComplete="off" placeholder="1,500,000" className="tabular-nums" value={form.amount} onChange={(event) => set({ amount: event.target.value })} /></span>
          {firstDay !== null ? <span className="w-[10rem] shrink-0"><DayField label={`${text.add}: өдөр`} field="entry-day" text={firstDay} read={readDay} onText={typeDay} /></span> : <span className="w-[7.75rem] shrink-0"><Input dense data-field="day" aria-label={`${text.add}: өдөр`} type="date" value={form.day ?? today} onChange={(event) => set({ day: event.target.value && event.target.value !== today ? event.target.value : null })} /></span>}
        </div>
        <div className="flex gap-1.5">
          <span className="min-w-0 flex-1"><Input dense data-field="name" aria-label={text.name} placeholder={text.name} value={form.name} onChange={(event) => set({ name: event.target.value })} /></span>
          <Button size="xs" type="submit" disabled={busy && !inCell}><Icons.plus size={14} /> {text.add}</Button>
        </div>
        {error && <p role="alert" className="text-[13px] font-medium text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {offer && left > 0 && <button type="button" className="text-[13px] font-semibold text-brand underline" onClick={(event) => { set({ amount: formatMoney(left), minus: false }); toAmount(event.currentTarget); }}>Үлдэгдэл бүгд: {formatMoney(left)}₮</button>}
          <label className={cx("flex items-center gap-1.5 text-[13px] text-ink", form.minus && "rounded bg-danger-soft px-1.5 font-semibold")}><input type="checkbox" checked={form.minus} onChange={(event) => { set({ minus: event.target.checked }); toAmount(event.currentTarget); }} /> {text.minus}</label>
          {!inCell && form.amount && <span className="text-[13px] font-semibold text-danger">Нэмээгүй байна</span>}
        </div>
      </form>
      {unsent}
      {inCell && (entries.length > 0 || removed) && list}
    </div>
  );
}
