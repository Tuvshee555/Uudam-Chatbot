import { useState } from "react";
import { Button, cx, Input } from "@/components/ui";
import { dueTyped, type BookingMoney } from "@/lib/register/money";
import type { Booking } from "@/lib/register/types";
import { leftBox, longDay, readDraft, useDraft, type Change } from "./registerUi";

/** A day typed as «12/27» or picked from the calendar, with the whole day it was understood as: the year is never a guess nobody sees. */
export function DayField({ label, field, text, read, error, autoFocus, example = "12/27", onText }: { label: string; field: string; text: string; read: (text: string) => string | null; error?: string; autoFocus?: boolean; example?: string; onText: (text: string) => void }) {
  const day = read(text);
  return (
    <span className="block min-w-0 flex-1">
      <span className="flex gap-1.5">
        <span className="min-w-0 flex-1"><Input dense autoFocus={autoFocus} data-field={field} aria-label={label} autoComplete="off" placeholder={example} className="tabular-nums" value={text} onChange={(event) => onText(event.target.value)} /></span>
        <span className="w-9 shrink-0 overflow-hidden"><Input dense aria-label="Хуанлиас сонгох" type="date" className="!px-1.5" value={day ?? ""} onChange={(event) => { if (event.target.value) onText(event.target.value.replaceAll("-", "/")); }} /></span>
      </span>
      {(day || error) && <span role={error ? "alert" : undefined} className={cx("mt-1 block text-[12px]", error ? "font-medium text-danger" : "text-ink")}>{error || longDay(day!)}</span>}
    </span>
  );
}
/** The text of a day, kept until it is a day that exists. */
export function useDayText(start: string): { text: string; error: string; setText: (text: string) => void; refuse: () => void } {
  const [text, set] = useState(start);
  const [error, setError] = useState("");
  return { text, error, setText: (next) => { set(next); setError(""); }, refuse: () => setError("Өдрийг 12/27 гэж бичнэ үү.") };
}

/** The day the balance is due, typed as «12/27» or picked: on its cell and in the side panel. Saved with Enter or when it is left; what is not a day stays, marked on the cell. */
export function DueDay({ booking, money, today, onChange, onSent }: { booking: Booking; money: BookingMoney; today: string; onChange: Change; onSent?: () => void }) {
  const [draft, setDraft, drafted] = useDraft<string>(`${booking.id}:due`);
  const [error, setError] = useState("");
  const read = (text: string) => dueTyped(text, today, booking.facts.startDate);
  /** What was typed is taken away first: moving on leaves the box, and would send it once more. */
  async function send(day: string | null, text: string | null, sent: boolean) {
    setDraft(null);
    if (sent) onSent?.();
    if (day === booking.dueDate || (day !== null && day === money.due)) return;
    if (!(await onChange({ action: "details", bookingId: booking.id, patch: { dueDate: day } }, day ? `${booking.facts.customer}: ${longDay(day)}` : undefined, true)) && !drafted()) setDraft(text);
  }
  function save(sent: boolean) {
    const text = readDraft<string>(`${booking.id}:due`);
    if (text === null && !sent) return;
    const day = text === null ? money.due : read(text);
    if (text?.trim() && !day) return setError("Өдрийг 12/27 гэж бичнэ үү.");
    if (text === null || !day) { setDraft(null); if (sent) onSent?.(); return; }
    void send(day, text, sent);
  }
  return (
    <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); save(true); }} onBlur={(event) => { if (leftBox(event)) save(false); }}>
      <div className="flex items-start gap-1.5">
        <DayField label="Үлдэгдэл төлөх өдөр" field="due" text={draft ?? (money.due ? money.due.replaceAll("-", "/") : "")} read={read} error={error} onText={(text) => { setDraft(text); setError(""); }} />
        <Button size="xs" type="submit">Хадгалах</Button>
      </div>
      {booking.dueDate && <button type="button" className="text-[13px] font-semibold text-brand underline" onClick={() => void send(null, null, true)}>Автоматаар: явахаас 14 хоногийн өмнө</button>}
    </form>
  );
}
