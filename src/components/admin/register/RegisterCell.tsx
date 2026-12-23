import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { formatMoney } from "@/lib/contracts/form";
import type { BookingMoney } from "@/lib/register/money";
import type { Booking, EntryKind } from "@/lib/register/types";
import { DueDay } from "./RegisterDay";
import { dayKey, entryKey, lostKey, RegisterEntries, startEntry } from "./RegisterEntries";
import { LandPrice, startLand } from "./RegisterLand";
import { RegisterNote, startNote } from "./RegisterNote";
import { hasDraft, writeDraft, type AddEntry, type Change } from "./registerUi";

export type ColumnKey = "name" | "phone" | "trip" | "party" | "passport" | "fare" | "total" | "paid" | "paidOn" | "balance" | "due" | "confirmed" | "state" | "note" | "company" | "land" | "landPaid" | "cost" | "costName" | "profit";
/** Which form opens on a cell, and the box the keyboard goes to. The other columns come from the contract or are worked out. */
const ENTRY: Partial<Record<ColumnKey, [EntryKind, string]>> = { total: ["extra", "amount"], paid: ["payment", "amount"], paidOn: ["payment", "entry-day"], landPaid: ["land", "amount"], cost: ["cost", "amount"], costName: ["cost", "name"] };
export const isEditable = (column: ColumnKey): boolean => column in ENTRY || column === "due" || column === "note" || column === "company" || column === "land" || column === "confirmed";
const TITLE: Partial<Record<ColumnKey, string>> = { total: "Нэмэлт төлбөр, хөнгөлөлт", paid: "Аялагчийн төлбөр", paidOn: "Төлбөр орсон өдөр", due: "Үлдэгдэл төлөх өдөр", note: "Тэмдэглэл", company: "Ланд үнэ", land: "Ланд үнэ", landPaid: "Ландад төлсөн", cost: "Бусад зардал", costName: "Бусад зардал" };
/** The drafts a cell shows as «typed, not saved». */
export const draftKeys = (id: string, column: ColumnKey): string[] => {
  const kind = column === "paid" ? "payment" : column === "total" ? "extra" : column === "landPaid" ? "land" : column === "cost" ? "cost" : null;
  return column === "paidOn" ? [dayKey(id)] : kind ? [entryKey(id, kind), lostKey(id, kind)] : column === "land" ? [`${id}:land-price`] : column === "note" || column === "due" ? [`${id}:${column}`] : [];
};
const keyOf = (id: string, column: ColumnKey) => (column in ENTRY ? entryKey(id, ENTRY[column]![0]) : column === "note" || column === "due" ? `${id}:${column}` : `${id}:land-price`);

/** What was typed on the cell before the form is open goes into it, as in Excel. A day typed on «Төлсөн өдөр» goes to the payment itself (RegisterEntries). */
export function startCell(booking: Booking, column: ColumnKey, text: string, rate: number): void {
  if (!text || column === "paidOn") return;
  if (column === "costName") startEntry(booking.id, "cost", "name", text);
  else if (column in ENTRY) startEntry(booking.id, ENTRY[column]![0], "amount", text);
  else if (column === "note") startNote(booking, text);
  else if (column === "due") writeDraft(`${booking.id}:due`, text);
  else if (column === "company") startLand(booking, rate, "company", text);
  else if (column === "land" && /\d/.test(text)) startLand(booking, rate, "unit", text);
}

/** The form over a cell of the sheet. Enter saves and goes one line down, Esc throws away what was typed, and a press elsewhere keeps an amount that was not sent, marked on its cell. */
export function RegisterCell({ booking, money, bookings, column, text, today, rate, companies, busy, onAdd, onChange, onDone, onClose }: {
  booking: Booking;
  money: BookingMoney;
  bookings: Booking[];
  column: ColumnKey;
  /** Typed on «Төлсөн өдөр» to open it; the others have it in their draft. */
  text: string;
  today: string;
  rate: number;
  companies: string[];
  busy: boolean;
  onAdd: AddEntry;
  onChange: Change;
  /** Sent: on to the next line. */
  onDone: () => void;
  /** Where the keyboard goes: back to the cell (0), to the one beside it, or nowhere because of a press elsewhere (null). */
  onClose: (to: 0 | 1 | -1 | null) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  /** Over its cell, wherever the sheet is scrolled to and however large it is shown; moved into sight at the edges. */
  function place() {
    const box = root.current, cell = document.querySelector<HTMLElement>(`[data-cell="${booking.id}:${column}"]`);
    if (!box || !cell) return;
    const at = cell.getBoundingClientRect(), { width, height } = box.getBoundingClientRect();
    const edge = document.getElementById("admin-content")?.getBoundingClientRect().left ?? 0;
    box.style.left = `${Math.max(edge + 8, Math.min(at.left - 9, window.innerWidth - width - 8))}px`;
    // Its first box lies on the cell, so the form's name stands above it.
    const top = at.top - 9 - ((box.children[1] as HTMLElement).offsetTop - (box.children[0] as HTMLElement).offsetTop);
    box.style.top = `${Math.max(8, top + height > window.innerHeight - 8 ? Math.min(at.bottom + 9, window.innerHeight - 8) - height : top)}px`;
  }
  const placed = useRef(place);
  // After every drawing: a line above that has just left the list moves this one's cell.
  useLayoutEffect(() => { close.current = onClose; placed.current = place; place(); });
  useLayoutEffect(() => {
    const again = () => placed.current(), size = new ResizeObserver(again);
    size.observe(root.current!);
    window.addEventListener("resize", again);
    document.addEventListener("scroll", again, true);
    return () => { size.disconnect(); window.removeEventListener("resize", again); document.removeEventListener("scroll", again, true); };
  }, []);
  useEffect(() => {
    const field = column in ENTRY ? ENTRY[column]![1] : column === "land" ? "unit" : column;
    const box = (name: string) => root.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field="${name}"]`);
    // No payment yet, so there is no day to put right: the first amount is asked for.
    const input = box(field) ?? box("amount");
    input?.focus({ preventScroll: true });
    if ((column === "due" && !hasDraft(`${booking.id}:due`)) || (column === "paidOn" && !text)) input?.select(); else if (input) input.setSelectionRange(input.value.length, input.value.length);
    // A press elsewhere (the box is left first, which is what saves a note), but not on the question «is it the same payment?» that may open over it.
    const outside = (event: PointerEvent) => { const target = event.target as HTMLElement; if (root.current?.contains(target) || target.closest('[role="dialog"]')) return; if (root.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); close.current(null); };
    // The button just pressed can be gone with its line, and the keyboard with it: the next key comes back to the form.
    const stranded = (event: globalThis.KeyboardEvent) => {
      if (document.activeElement !== document.body || document.querySelector('[role="dialog"]')) return;
      if (event.key === "Escape") return close.current(0);
      (box("amount") ?? root.current?.querySelector<HTMLElement>("input,textarea,button"))?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", stranded);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", stranded); };
  }, [booking.id, column, text]);
  const inCell = { onSent: onDone };
  const kind = ENTRY[column]?.[0];
  const left = kind === "land" ? money.landLeft : Math.abs(money.balance);
  const context = kind === "payment" ? (money.owed > 0 ? `үлдэгдэл ${formatMoney(money.owed)}₮` : "") : kind === "land" ? (money.landLeft > 0 ? `төлөх ${formatMoney(money.landLeft)}₮` : "") : "";
  /** The day of a payment already written is put right here: a new amount waiting on «Төлсөн» is not this form's to throw away. */
  const dayOnly = column === "paidOn" && booking.entries.some((entry) => entry.kind === "payment");
  /** Esc throws away what was typed; Tab out of the last box goes on to the next cell, and what was typed stays there. */
  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") { event.stopPropagation(); if (!dayOnly) writeDraft(keyOf(booking.id, column), null); return onClose(0); }
    if (event.key !== "Tab") return;
    const boxes = [...(root.current?.querySelectorAll<HTMLElement>("input,textarea,button:not(:disabled)") ?? [])];
    if (document.activeElement !== (event.shiftKey ? boxes[0] : boxes.at(-1))) return;
    event.preventDefault();
    (document.activeElement as HTMLElement).blur();
    onClose(event.shiftKey ? -1 : 1);
  }
  const width = column === "note" ? "w-72" : column === "due" ? "w-64" : "w-[21rem]";
  // Outside the page's own boxes: one that moves would otherwise become what «fixed» is measured from.
  return createPortal(
    <div ref={root} role="group" aria-label={`${booking.facts.customer}: ${TITLE[column]}`} onKeyDown={onKeyDown}
      className={`fixed left-0 top-0 z-30 max-h-[80vh] overflow-y-auto rounded-md border border-brand bg-surface p-2 text-ink shadow-md ${width}`}>
      <p className="mb-1.5 text-[13px]"><strong>{TITLE[column]}</strong>{context && <>, {context}</>}</p>
      {kind ? <RegisterEntries booking={booking} kind={kind} today={today} left={left} offer={kind === "payment" ? money.owed > 0 : kind === "land"} inCell={inCell} dayText={column === "paidOn" ? text : undefined} busy={busy} onAdd={onAdd} onChange={onChange} />
        : column === "note" ? <RegisterNote booking={booking} inCell={inCell} onChange={onChange} />
          : column === "due" ? <DueDay booking={booking} money={money} today={today} onChange={onChange} onSent={onDone} />
            : <LandPrice booking={booking} bookings={bookings} rate={rate} companies={companies} inCell={inCell} busy={busy} onChange={onChange} />}
      <p className="mt-1.5 border-t border-line pt-1.5 text-[12px]"><strong>{booking.facts.customer}</strong>. Enter хадгална, Esc болино.</p>
    </div>,
    document.body,
  );
}
