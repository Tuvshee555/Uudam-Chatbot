import { useState } from "react";
import { Button, cx, IconButton, Icons, Input, Textarea } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { inFilter, partyText, stateText, tonesOf, type BookingMoney } from "@/lib/register/money";
import type { Booking, FoundPassport, TransferShot } from "@/lib/register/types";
import { RegisterEntries } from "./RegisterEntries";
import { RegisterLand } from "./RegisterLand";
import { RegisterPeople } from "./RegisterPeople";
import { RegisterShot } from "./RegisterShots";
import { longDay, toneClass, useDraft, type AddEntry, type Change, type SkipShot } from "./registerUi";

/** Everything about one booking. Remounted for each booking (key), so nothing typed for one can be saved to another. */
export function RegisterDetail({ booking, money, today, shots, bookings, ownerView, rate, companies, busy, onAdd, onChange, onSkip, onOpenContract, onOpenChat, onEdit, onMerge, onFind, onPeopleExcel, onReread, onClose }: {
  booking: Booking;
  money: BookingMoney;
  today: string;
  shots: TransferShot[];
  bookings: Booking[];
  ownerView: boolean;
  rate: number;
  companies: string[];
  busy: boolean;
  onAdd: AddEntry;
  onChange: Change;
  onSkip: SkipShot;
  onOpenContract: (contractId: string) => void;
  onOpenChat: (senderId: string) => void;
  onEdit: () => void;
  onMerge: () => void;
  onFind: (search: string) => Promise<FoundPassport[] | null>;
  onPeopleExcel: () => void;
  onReread: (documentId: number) => Promise<void>;
  onClose: () => void;
}) {
  const { facts } = booking;
  // Empty until somebody types, so a colleague's newer note is shown, and is never written over by opening the box.
  const [note, setNote, noteOpen] = useDraft<{ text: string; was: string }>(`${booking.id}:note`);
  const [channel, setChannel] = useState<string | null>(null);
  const tones = tonesOf(money);
  const details = (patch: Record<string, unknown>, done?: string) => onChange({ action: "details", bookingId: booking.id, patch }, done);
  const quietly = (patch: Record<string, unknown>, done?: string) => onChange({ action: "details", bookingId: booking.id, patch }, done, true);
  async function saveNote(force = false) {
    if (!note) return;
    if (note.text.trim() === booking.note) return setNote(null);
    setNote(null);
    if (!(await quietly({ note: note.text, ...(!force && { noteWas: note.was }) }, "Тэмдэглэл хадгалагдлаа.")) && !noteOpen()) setNote(note);
  }
  async function saveChannel() {
    if (channel !== null && channel.trim() !== booking.channel && !(await quietly({ channel }))) return;
    setChannel(null);
  }
  const noteClash = note !== null && note.was !== booking.note && note.text.trim() !== booking.note;
  // As in the list: no balance is shown where none is counted.
  const uncounted = money.problem !== null || money.phase === "cancelled" || (money.phase === "history" && money.balance > 0);
  const box = "min-w-0 px-2 py-1.5 text-ink";

  return (
    <aside id="register-panel" aria-label={`Бүртгэл: ${facts.customer}`} onKeyDown={(event) => { if (event.key === "Escape" && !(event.target as HTMLElement).closest('[role="dialog"]')) onClose(); }} className="scroll-area flex min-h-0 shrink-0 flex-col overflow-y-auto border-l border-line-strong bg-surface max-lg:absolute max-lg:inset-0 max-lg:z-30 lg:w-[22.5rem]">
      <header className="flex items-start sticky top-0 z-10 gap-2 border-b border-line bg-surface px-3 py-2.5">
        <div className="min-w-0 flex-1 text-ink">
          <h2 className="break-words text-[15px] font-bold leading-tight">{facts.customer}</h2>
          {facts.phone && <a href={`tel:${facts.phone.replace(/[^\d+]/g, "")}`} className="text-[13px] font-semibold text-brand">{facts.phone}</a>}
          <p className="mt-0.5 break-words text-[13px] leading-snug">{facts.trip || "Аяллын нэр бичигдээгүй"}</p>
          <p className="text-[13px] leading-snug">{[facts.startDate ? longDay(facts.startDate) : "Явах өдөр бичигдээгүй", partyText(facts), stateText(money)].filter(Boolean).join(" · ")}</p>
        </div>
        <IconButton size="xs" label="Хаах" onClick={onClose}><Icons.close size={18} /></IconButton>
      </header>

      <div className="space-y-4 px-3 py-3">
        {booking.dateDoubt && <p className="rounded-sm bg-danger-soft px-2.5 py-1.5 text-[13px] font-medium text-ink">Гэрээн дээрх явах өдөр буруу бололтой. Гэрээг нээж засна уу.</p>}
        {booking.contractDeleted && <p className="rounded-sm bg-warning-soft px-2.5 py-1.5 text-[13px] font-medium text-ink">Гэрээг нь устгасан байна. Төлбөр бичигдсэн тул энд үлдсэн, үлдэгдэлд тооцохгүй. Шинэ гэрээ рүү нь нэгтгэх, эсвэл аяллыг цуцална уу.</p>}
        {money.problem === "no_price" && <p className="rounded-sm bg-warning-soft px-2.5 py-1.5 text-[13px] font-medium text-ink">Аялагчийн үнэ бичигдээгүй тул үлдэгдлийг тооцохгүй байна.</p>}
        {money.problem === "no_day" && !booking.dateDoubt && <p className="rounded-sm bg-warning-soft px-2.5 py-1.5 text-[13px] font-medium text-ink">Явах өдөр бичигдээгүй тул үлдэгдлийг тооцохгүй байна. Гэрээг нээж өдрийг нь бичнэ үү.</p>}
        <div className="flex flex-wrap gap-1.5">
          {booking.contractId
            ? <Button size="xs" variant="secondary" disabled={booking.contractDeleted} onClick={() => onOpenContract(booking.contractId!)}><Icons.edit size={14} /> Гэрээ {booking.contractNumber}</Button>
            : <Button size="xs" variant="secondary" onClick={onEdit}><Icons.edit size={14} /> Засах</Button>}
          {booking.senderId && <Button size="xs" variant="secondary" onClick={() => onOpenChat(booking.senderId!)}>Чат</Button>}
          <Button size="xs" variant="secondary" onClick={onMerge}>Нэгтгэх</Button>
        </div>
        {booking.merged.map((item) => (
          <p key={item.id} className="flex items-center justify-between gap-2 rounded-sm border border-line-strong px-2.5 py-1.5 text-[13px] text-ink"><span className="min-w-0 break-words">Нэгтгэсэн: {item.name}</span>
            <button type="button" disabled={busy} className="shrink-0 font-semibold text-brand underline" onClick={() => void onChange({ action: "unmerge", from: item.id }, "Салгалаа.")}>Салгах</button>
          </p>
        ))}

        <div className="grid grid-cols-3 divide-x divide-line-strong overflow-hidden rounded-sm border border-line-strong">
          <div className={box}><p className="text-[12px]">Нийт</p><p className="text-[14px] font-bold tabular-nums">{formatMoney(money.total)}</p></div>
          <div className={cx(box, toneClass(tones.paid))}><p className="text-[12px]">Төлсөн</p><p className="text-[14px] font-bold tabular-nums">{formatMoney(money.paid)}</p></div>
          <div className={cx(box, toneClass(tones.balance))}><p className="text-[12px]">{money.balance < 0 ? "Илүү төлсөн" : "Үлдэгдэл"}</p><p className="text-[14px] font-bold tabular-nums">{uncounted ? "—" : formatMoney(Math.abs(money.balance))}</p></div>
        </div>
        {facts.fares.length > 0 && <p className="text-[13px] tabular-nums text-ink">Тариф: {facts.fares.map((fare) => `${fare.count} × ${formatMoney(fare.price)}₮`).join(", ")}</p>}
        {facts.adjustments.map((extra, index) => <p key={index} className="text-[13px] text-ink">{extra.amount > 0 ? "+" : "−"}{formatMoney(Math.abs(extra.amount))}₮ {extra.name}: гэрээнд орсон, дахин нэмэх хэрэггүй.</p>)}
        {money.phase === "history" && money.balance > 0 && <p className="text-[13px] text-ink">Бүртгэл эхлэхээс өмнө явсан аялал. Үлдэгдлийг төлсөн эсэх бичигдээгүй тул өр гэж тооцохгүй.</p>}

        <section className="space-y-1.5">
          <h3 className="text-[13px] font-bold text-ink">Аялагчийн төлбөр</h3>
          {shots.map((shot) => <RegisterShot key={shot.id} shot={shot} bookings={bookings} fixed={booking} today={today} busy={busy} onAdd={onAdd} onSkip={onSkip} />)}
          <RegisterEntries booking={booking} kind="payment" today={today} left={Math.abs(money.balance)} offer={money.balance > 0 && !uncounted} busy={busy} onAdd={onAdd} onChange={onChange} />
        </section>

        <section className="space-y-1.5">
          <h3 className="text-[13px] font-bold text-ink">Нэмэлт төлбөр</h3>
          <RegisterEntries booking={booking} kind="extra" today={today} left={Math.abs(money.balance)} busy={busy} onAdd={onAdd} onChange={onChange} />
        </section>

        <RegisterPeople booking={booking} left={!inFilter(money, "people")} busy={busy} onChange={onChange} onFind={onFind} onDownload={onPeopleExcel} onReread={onReread} />

        <section className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <Input dense key={money.due ?? "none"} label="Үлдэгдэл төлөх өдөр" type="date" defaultValue={money.due ?? ""} onBlur={(event) => { const { value } = event.target; if (value !== (money.due ?? "")) void quietly({ dueDate: value || null }); }} />
            <Input dense label="Суваг" placeholder="Viber, оффис…" value={channel ?? booking.channel} onChange={(event) => setChannel(event.target.value)} onBlur={() => void saveChannel()} />
          </div>
          {booking.dueDate
            ? <button type="button" className="text-[13px] font-semibold text-brand underline" onClick={() => void details({ dueDate: null })}>Өдрийг автоматаар болгох</button>
            : money.due && <p className="text-[13px] text-ink">Явахаас 14 хоногийн өмнө гэж автоматаар тавив. Өөрчилж болно.</p>}
          <label className={cx("flex items-center gap-2 min-h-8 rounded-sm border border-line-strong px-2.5 py-1 text-[13px] font-semibold text-ink", toneClass(tones.confirmed))}>
            <input type="checkbox" checked={money.confirmed} disabled={busy} onChange={(event) => void details({ confirmed: event.target.checked === (money.paid > 0) ? null : event.target.checked })} /> Баталгаажсан
            {booking.confirmed === null && <span className="font-normal">(төлбөр ороход өөрөө тэмдэглэгдэнэ)</span>}
            {booking.confirmed !== null && <span className="font-normal">(гараар өөрчилсөн)</span>}
          </label>
          <Textarea dense label="Тэмдэглэл" rows={3} value={note?.text ?? booking.note} onChange={(event) => setNote({ text: event.target.value, was: note?.was ?? booking.note })} onBlur={() => { if (!noteClash) void saveNote(); }} />
          {noteClash && (
            <div className="rounded-sm bg-warning-soft px-2.5 py-1.5 text-[13px] text-ink">
              <p>Энэ хооронд өөр хүн бичсэн: <span className="whitespace-pre-line font-semibold">{booking.note || "(хоосолсон)"}</span></p>
              <p className="mt-1 flex gap-4"><button type="button" className="font-semibold text-brand underline" onClick={() => void saveNote(true)}>Минийхээр хадгалах</button><button type="button" className="font-semibold text-brand underline" onClick={() => setNote(null)}>Тэднийхийг үлдээх</button></p>
            </div>
          )}
        </section>
      </div>

      {ownerView && <RegisterLand booking={booking} money={money} today={today} busy={busy} rate={rate} companies={companies} onAdd={onAdd} onChange={onChange} />}

      <div className="border-t border-line px-3 py-3">
        <Button size="xs" variant="secondary" disabled={busy} onClick={() => void details({ cancelled: !booking.cancelled }, booking.cancelled ? "Бүртгэлд буцаалаа." : "Цуцалсан гэж тэмдэглэлээ.")}>{booking.cancelled ? "Цуцлалтыг буцаах" : "Аялал цуцалсан"}</Button>
      </div>
    </aside>
  );
}
