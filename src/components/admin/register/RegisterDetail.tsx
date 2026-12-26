import { useState } from "react";
import { Menu } from "@/components/admin/Menu";
import { Button, cx, IconButton, Icons, Input } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { inFilter, partyText, returnOf, stateText, tonesOf, type BookingMoney } from "@/lib/register/money";
import type { Booking, FoundPassport, TransferShot } from "@/lib/register/types";
import { DueDay } from "./RegisterDay";
import { RegisterEntries } from "./RegisterEntries";
import { RegisterLand } from "./RegisterLand";
import { RegisterNote } from "./RegisterNote";
import { Meter, Section } from "./RegisterParts";
import { RegisterPeople } from "./RegisterPeople";
import { RegisterShot } from "./RegisterShots";
import { longDay, shortDay, toneClass, type AddEntry, type Change, type SkipShot } from "./registerUi";

/** Everything about one booking. Remounted for each booking (key), so nothing typed for one can be saved to another. */
export function RegisterDetail({ booking, money, today, shots, bookings, ownerView, rate, companies, busy, onAdd, onChange, onSkip, onOpenContract, onOpenChat, onEdit, onMerge, onFind, onPeopleExcel, onInsure, onReread, onClose }: {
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
  onInsure: () => void;
  onReread: (documentId: number) => Promise<void>;
  onClose: () => void;
}) {
  const { facts } = booking;
  const [channel, setChannel] = useState<string | null>(null);
  const tones = tonesOf(money);
  const back = returnOf(booking);
  const details = (patch: Record<string, unknown>, done?: string) => onChange({ action: "details", bookingId: booking.id, patch }, done);
  const quietly = (patch: Record<string, unknown>) => onChange({ action: "details", bookingId: booking.id, patch }, undefined, true);
  async function saveChannel() {
    if (channel !== null && channel.trim() !== booking.channel && !(await quietly({ channel }))) return;
    setChannel(null);
  }
  const daysTo = (day: string) => Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
  // As in the list: no balance is shown where none is counted.
  const uncounted = money.problem !== null || money.phase === "cancelled" || (money.phase === "history" && money.balance > 0);
  const left = facts.startDate && !booking.dateDoubt && money.phase === "coming" ? daysTo(facts.startDate) : null;
  const state = stateText(money) || (left === null ? "" : left === 0 ? "Өнөөдөр явна" : `${left} хоногийн дараа явна`);
  const late = money.overdue && money.due ? -daysTo(money.due) : 0;
  const extras = booking.entries.filter((entry) => entry.kind === "extra");
  const warnings = [
    booking.dateDoubt && "Гэрээн дээрх явах өдөр буруу бололтой. Гэрээг нээж засна уу.",
    booking.contractDeleted && "Гэрээг нь устгасан байна. Төлбөр эсвэл даатгал бичигдсэн тул энд үлдсэн, үлдэгдэлд тооцохгүй. Шинэ гэрээ рүү нь нэгтгэх, эсвэл аяллыг цуцална уу.",
    money.problem === "no_price" && "Аялагчийн үнэ бичигдээгүй тул үлдэгдлийг тооцохгүй байна.",
    money.problem === "no_day" && !booking.dateDoubt && "Явах өдөр бичигдээгүй тул үлдэгдлийг тооцохгүй байна. Гэрээг нээж өдрийг нь бичнэ үү.",
  ].filter((text): text is string => typeof text === "string");
  const priceLine = (key: string, name: string, amount: number, detail = "") => (
    <div key={key} className="flex items-baseline gap-2"><dt className="min-w-0 flex-1 break-words">{name}{detail && <span className="tabular-nums"> {detail}</span>}</dt><dd className="shrink-0 font-semibold tabular-nums">{amount < 0 && "−"}{formatMoney(Math.abs(amount))}₮</dd></div>
  );

  return (
    <aside id="register-panel" aria-label={`Бүртгэл: ${facts.customer}`} onKeyDown={(event) => { if (event.key === "Escape" && !(event.target as HTMLElement).closest('[role="dialog"]')) onClose(); }} className="scroll-area flex min-h-0 shrink-0 flex-col overflow-y-auto border-l border-line-strong bg-surface max-lg:absolute max-lg:inset-0 max-lg:z-30 lg:w-[24rem]">
      <header className="sticky top-0 z-10 border-b border-line-strong bg-surface px-4 pb-2.5 pt-3 text-ink">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 break-words text-[17px] font-bold leading-tight">{facts.customer}</h2>
          <IconButton size="xs" label="Хаах" className="!border-transparent" onClick={onClose}><Icons.close size={18} /></IconButton>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {facts.phone && <a href={`tel:${facts.phone.replace(/[^\d+]/g, "")}`} className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-line-strong px-2.5 text-[13px] font-semibold tabular-nums hover:bg-surface-sunken"><Icons.phone size={14} /> {facts.phone}</a>}
          {booking.contractId
            ? <Button size="xs" variant="secondary" disabled={booking.contractDeleted} aria-label={`Гэрээ ${booking.contractNumber}`} title={booking.contractNumber} onClick={() => onOpenContract(booking.contractId!)}><Icons.file size={14} /> Гэрээ</Button>
            : <Button size="xs" variant="secondary" onClick={onEdit}><Icons.edit size={14} /> Засах</Button>}
          {booking.senderId && <Button size="xs" variant="secondary" onClick={() => onOpenChat(booking.senderId!)}>Чат</Button>}
          <Menu label="Бүртгэлийн бусад үйлдэл" items={[
            { label: "Нэгтгэх", hint: "Нэг хүн хоёр бичигдсэн бол.", onSelect: onMerge },
            { label: booking.cancelled ? "Цуцлалтыг буцаах" : "Аялал цуцалсан", danger: !booking.cancelled, disabled: busy, onSelect: () => void details({ cancelled: !booking.cancelled }, booking.cancelled ? "Бүртгэлд буцаалаа." : "Цуцалсан гэж тэмдэглэлээ.") },
          ]}><Icons.more size={16} /></Menu>
        </div>
      </header>

      <div className="space-y-2 px-4 py-3 text-[13px] text-ink">
        <p className="break-words text-[14px] font-semibold leading-snug">{facts.trip || "Аяллын нэр бичигдээгүй"}</p>
        <p className="leading-snug">{facts.startDate ? longDay(facts.startDate) : "Явах өдөр бичигдээгүй"}{partyText(facts) && `, ${partyText(facts)}`}{back?.known && <span className="block">Ирэх: {longDay(back.day)}</span>}{booking.contractNumber && <span className="block">Гэрээ <span className="font-semibold">{booking.contractNumber}</span></span>}</p>
        {booking.chatName && booking.chatName !== facts.customer && <p className="leading-snug">Facebook нэр: <span className="font-semibold">{booking.chatName}</span></p>}
        {state && <p><span className={cx("inline-block rounded px-1.5 py-0.5 font-semibold", money.problem ? "bg-danger-soft text-danger" : money.phase === "cancelled" ? "bg-surface-sunken" : money.phase === "coming" ? "bg-brand-soft" : toneClass("green"))}>{state}</span></p>}
        {warnings.map((text) => <p key={text} className="rounded-sm bg-warning-soft px-2.5 py-1.5 font-medium">{text}</p>)}
        {booking.merged.map((item) => (
          <p key={item.id} className="flex items-center justify-between gap-2 rounded-sm bg-surface-sunken px-2.5 py-1.5"><span className="min-w-0 break-words">Нэгтгэсэн: {item.name}</span>
            <button type="button" disabled={busy} className="shrink-0 font-semibold text-brand underline" onClick={() => void onChange({ action: "unmerge", from: item.id }, "Салгалаа.")}>Салгах</button>
          </p>
        ))}
      </div>

      <section aria-label="Үлдэгдэл" className={cx("mx-4 mb-3 space-y-2 rounded-md px-3.5 py-3 text-ink", money.phase === "cancelled" || money.problem ? "bg-surface-sunken" : toneClass(tones.balance))}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-semibold">{money.balance < 0 && !uncounted ? "Илүү төлсөн" : "Үлдэгдэл"}</span>
          {money.owed > 0 && money.due && <span className={cx("text-[13px] font-semibold", late > 0 && "text-danger-hover")}>{late > 0 ? `${shortDay(money.due)}-нд төлөх байсан, ${late} хоног хэтэрсэн` : daysTo(money.due) === 0 ? "Өнөөдөр төлнө" : `${shortDay(money.due)} хүртэл, ${daysTo(money.due)} хоног`}</span>}
        </div>
        <p className="text-[24px] font-bold leading-none">{uncounted ? "—" : money.balance === 0 ? "Бүгд төлсөн" : `${formatMoney(Math.abs(money.balance))}₮`}</p>
        <Meter part={money.paid} whole={money.total} label={`${formatMoney(money.total)}₮-өөс ${formatMoney(money.paid)}₮ төлсөн`} className={uncounted || money.balance <= 0 ? "!bg-white/70" : "!bg-white"} />
        <p className="flex justify-between gap-2 text-[13px]"><span>Төлсөн <strong className="tabular-nums">{formatMoney(money.paid)}₮</strong></span><span>Нийт <strong className="tabular-nums">{formatMoney(money.total)}₮</strong></span></p>
        {money.phase === "history" && money.balance > 0 && <p className="text-[13px]">Бүртгэл эхлэхээс өмнө явсан аялал. Үлдэгдлийг төлсөн эсэх бичигдээгүй тул өр гэж тооцохгүй.</p>}
      </section>

      <Section title="Төлбөр">
        {shots.map((shot) => <RegisterShot key={shot.id} shot={shot} bookings={bookings} fixed={booking} today={today} busy={busy} onAdd={onAdd} onSkip={onSkip} />)}
        <RegisterEntries booking={booking} kind="payment" today={today} left={Math.abs(money.balance)} offer={money.balance > 0 && !uncounted} folded={money.balance <= 0 || money.phase === "history"} busy={busy} onAdd={onAdd} onChange={onChange} />
        <label className="flex min-h-8 items-center gap-2 text-[13px] text-ink">
          <input type="checkbox" checked={money.confirmed} disabled={busy} onChange={(event) => void details({ confirmed: event.target.checked === (money.paid > 0) ? null : event.target.checked })} /> <strong>Баталгаажсан</strong>
          <span>{booking.confirmed === null ? "(төлбөр ороход өөрөө тэмдэглэгдэнэ)" : "(гараар өөрчилсөн)"}</span>
        </label>
      </Section>

      <Section title="Үнэ" aside={`${formatMoney(money.total)}₮`}>
        <dl className="space-y-1 text-[13px] text-ink">
          {facts.fares.map((fare, index) => priceLine(`fare${index}`, fare.label, fare.count * fare.price, `${fare.count} × ${formatMoney(fare.price)}`))}
          {facts.adjustments.map((extra, index) => priceLine(`extra${index}`, `${extra.name} (гэрээнд орсон)`, extra.amount))}
        </dl>
        <RegisterEntries booking={booking} kind="extra" today={today} left={Math.abs(money.balance)} folded busy={busy} onAdd={onAdd} onChange={onChange} />
        {extras.length > 0 && facts.adjustments.length > 0 && <p className="text-[12px] text-ink">«Гэрээнд орсон» дүн нийт үнэд аль хэдийн багтсан.</p>}
      </Section>

      <RegisterPeople booking={booking} left={!inFilter(money, "people")} busy={busy} onChange={onChange} onFind={onFind} onDownload={onPeopleExcel} onInsure={onInsure} onReread={onReread} />

      <Section title="Тэмдэглэл, хугацаа">
        <RegisterNote booking={booking} onChange={onChange} />
        <div className="space-y-1.5">
          <p className="text-[13px] font-semibold text-ink">Үлдэгдэл төлөх өдөр</p>
          <DueDay booking={booking} money={money} today={today} onChange={onChange} />
          {!booking.dueDate && money.due && <p className="text-[12px] text-ink">Автоматаар: явахаас 14 хоногийн өмнө.</p>}
          <Input dense label="Суваг" placeholder="Viber, оффис…" value={channel ?? booking.channel} onChange={(event) => setChannel(event.target.value)} onBlur={() => void saveChannel()} />
        </div>
      </Section>

      {ownerView && <RegisterLand booking={booking} bookings={bookings} money={money} today={today} busy={busy} rate={rate} companies={companies} onAdd={onAdd} onChange={onChange} />}
    </aside>
  );
}
