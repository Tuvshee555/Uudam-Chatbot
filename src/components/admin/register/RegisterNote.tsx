import { Textarea } from "@/components/ui";
import type { Booking } from "@/lib/register/types";
import { readDraft, useDraft, writeDraft, type Change, type InCell } from "./registerUi";

type Draft = { text: string; /** The note somebody started from: a colleague's newer one is never written over. */ was: string };
const noteKey = (bookingId: string) => `${bookingId}:note`;
/** Typing on the cell goes on after what is there: a note is not lost to one key, as it would be in Excel. */
export function startNote(booking: Booking, text: string): void {
  const now = readDraft<Draft>(noteKey(booking.id)) ?? { text: booking.note, was: booking.note };
  writeDraft(noteKey(booking.id), { ...now, text: now.text ? `${now.text} ${text}` : text });
}

/** The note, in the side panel or on its cell. Saved when it is left; on the cell Enter saves and Shift+Enter is a new line. */
export function RegisterNote({ booking, inCell, onChange }: { booking: Booking; inCell?: InCell; onChange: Change }) {
  // Empty until somebody types, so a colleague's newer note is shown.
  const [note, setNote, noteOpen] = useDraft<Draft>(noteKey(booking.id));
  const clash = note !== null && note.was !== booking.note && note.text.trim() !== booking.note;
  async function save(force = false) {
    // Already sent with Enter, or thrown away with Esc: leaving the box says nothing more.
    if (!note || !noteOpen()) return;
    setNote(null);
    if (note.text.trim() === booking.note) return;
    if (!(await onChange({ action: "details", bookingId: booking.id, patch: { note: note.text, ...(!force && { noteWas: note.was }) } }, "Тэмдэглэл хадгалагдлаа.", true)) && !noteOpen()) setNote(note);
  }
  return (
    <div className="space-y-1.5">
      <Textarea dense data-field="note" label={inCell ? undefined : "Тэмдэглэл"} aria-label="Тэмдэглэл" rows={3} value={note?.text ?? booking.note} onChange={(event) => setNote({ text: event.target.value, was: note?.was ?? booking.note })}
        onBlur={() => { if (!clash) void save(); }} onKeyDown={(event) => { if (inCell && event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (!clash) void save(); inCell.onSent(); } }} />
      {clash && (
        <div className="rounded-sm bg-warning-soft px-2.5 py-1.5 text-[13px] text-ink">
          <p>Энэ хооронд өөр хүн бичсэн: <span className="whitespace-pre-line font-semibold">{booking.note || "(хоосолсон)"}</span></p>
          <p className="mt-1 flex gap-4"><button type="button" className="font-semibold text-brand underline" onClick={() => void save(true)}>Минийхээр хадгалах</button><button type="button" className="font-semibold text-brand underline" onClick={() => setNote(null)}>Тэднийхийг үлдээх</button></p>
        </div>
      )}
    </div>
  );
}
