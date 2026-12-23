import { useState } from "react";
import { Button, Input, Select } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { amountFrom, inOrder } from "@/lib/register/money";
import { bookingsForShot, sureBooking } from "@/lib/register/shots";
import type { Booking, TransferShot } from "@/lib/register/types";
import { shortDay, type AddEntry, type SkipShot } from "./registerUi";

const label = (booking: Booking) => `${booking.facts.customer} · ${shortDay(booking.facts.startDate)} · ${booking.facts.trip}`.slice(0, 90);

/** One transfer screenshot: the picture, what is read from it, whose it is, and the button that enters it. */
export function RegisterShot({ shot, bookings, fixed, today, busy, onAdd, onSkip }: {
  shot: TransferShot;
  bookings: Booking[];
  /** Shown inside one booking: the person is already chosen. */
  fixed?: Booking;
  today: string;
  busy: boolean;
  onAdd: AddEntry;
  onSkip: SkipShot;
}) {
  const likely = fixed ? [fixed] : bookingsForShot(shot, bookings);
  // Two people it may be, only a name, or a trip already paid for: staff choose, nothing is picked for them.
  const sure = sureBooking(shot, bookings, today);
  const [picked, setChosen] = useState<string | null>(null);
  const chosen = fixed?.id ?? picked ?? sure?.id ?? "";
  const foreign = shot.currency !== "MNT" && shot.currency !== "₮";
  const [amount, setAmount] = useState(shot.amount && !foreign ? formatMoney(shot.amount) : "");
  const [day, setDay] = useState(shot.day ?? "");
  const [error, setError] = useState("");
  const others = inOrder(bookings.filter((booking) => !booking.cancelled && !likely.includes(booking)));

  async function enter() {
    const booking = bookings.find((item) => item.id === chosen);
    if (!booking) return setError("Хэний төлбөр болохыг сонгоно уу.");
    const read = amountFrom(amount);
    if ("error" in read) return setError(read.error);
    setError("");
    await onAdd(booking, { kind: "payment", amount: read.amount, day: day || null, name: "", documentId: shot.id });
  }

  return (
    <article className="flex gap-3 rounded-sm border border-line-strong bg-surface p-2.5 text-ink">
      <a href={shot.previewUrl} target="_blank" rel="noreferrer" title="Томоор харах" className="shrink-0">
        {/* A signed, expiring link of our own server: next/image cannot cache it. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shot.previewUrl} alt="Шилжүүлгийн зураг" loading="lazy" className="h-28 w-[4.5rem] rounded-sm border border-line object-cover object-top" />
      </a>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="break-words text-[13px] leading-snug"><strong>{shot.senderName || "Нэргүй"}</strong>{shot.description && <> · {shot.description}</>}{foreign && shot.amount > 0 && <strong> · {formatMoney(shot.amount)} {shot.currency}</strong>}</p>
        {!fixed && (
          <Select dense aria-label="Хэний төлбөр" value={chosen} onChange={(event) => { setChosen(event.target.value); setError(""); }}>
            <option value="">{likely.length > 0 ? `${likely.length} бүртгэл таарч байна: сонгоно уу` : "Хэний төлбөр вэ?"}</option>
            {likely.map((booking) => <option key={booking.id} value={booking.id}>{label(booking)}</option>)}
            {likely.length > 0 && <option disabled>──────────</option>}
            {others.map((booking) => <option key={booking.id} value={booking.id}>{label(booking)}</option>)}
          </Select>
        )}
        {fixed && sure?.id !== fixed.id && <p className="text-[13px] font-semibold text-danger">Өөр хүний, эсвэл өөр аяллынх байж магадгүй. Нэр, утгыг нь шалгаарай.</p>}
        <div className="flex gap-2">
          <span className="min-w-0 flex-1"><Input dense aria-label="Орсон дүн" inputMode="numeric" value={amount} placeholder="1,500,000" onChange={(event) => { setAmount(event.target.value); setError(""); }} /></span>
          <span className="w-32 shrink-0"><Input dense aria-label="Орсон өдөр" type="date" value={day} onChange={(event) => setDay(event.target.value)} /></span>
        </div>
        {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
        <div className="flex items-center justify-between gap-3">
          <Button size="xs" disabled={busy} onClick={() => void enter()}>Дансанд орсон</Button>
          <button type="button" disabled={busy} className="text-[13px] font-semibold text-ink underline" onClick={() => onSkip(shot)}>Хамаагүй зураг</button>
        </div>
      </div>
    </article>
  );
}
