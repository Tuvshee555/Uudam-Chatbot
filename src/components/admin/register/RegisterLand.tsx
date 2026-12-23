import { useState } from "react";
import { Button, cx, Icons, IconButton, Input } from "@/components/ui";
import { formatMoney, toNumber } from "@/lib/contracts/form";
import { landGap, landLike, landPeopleChanged, landTotal, partyText, peopleOf, yuanFrom, yuanText, type BookingMoney } from "@/lib/register/money";
import type { Booking, Land } from "@/lib/register/types";
import { SplitBar } from "./RegisterCharts";
import { RegisterEntries } from "./RegisterEntries";
import { Section } from "./RegisterParts";
import { readDraft, useDraft, writeDraft, type AddEntry, type Change, type InCell } from "./registerUi";

type Line = { unit: string; count: string; currency: "CNY" | "MNT" };
type Form = { company: string; rate: string; lines: Line[] };
const blankLine = (count: number): Line => ({ unit: "", count: count ? String(count) : "", currency: "CNY" });
const landKey = (bookingId: string) => `${bookingId}:land-price`;
function formOf({ land: saved, facts }: Booking, rate: number): Form {
  return {
    company: saved?.company ?? "", rate: saved?.rate || rate ? yuanText(saved?.rate || rate) : "",
    lines: saved?.lines.length ? saved.lines.map((line) => ({ unit: yuanText(line.unit), count: String(line.count), currency: line.currency })) : [blankLine(facts.adults), ...(facts.children ? [blankLine(facts.children)] : [])],
  };
}
/** What was typed on the cell begins the form: the company, or the price of the first line. */
export function startLand(booking: Booking, rate: number, field: "company" | "unit", text: string): void {
  const form = readDraft<Form>(landKey(booking.id)) ?? formOf(booking, rate);
  writeDraft(landKey(booking.id), field === "company" ? { ...form, company: text } : { ...form, lines: form.lines.map((line, index) => (index ? line : { ...line, unit: text })) });
}

/** What the land costs: company, price for one × how many, and the yuan rate. In the side panel and on its cells. */
export function LandPrice({ booking, bookings, rate, companies, inCell, busy, onChange }: {
  booking: Booking;
  bookings: Booking[];
  /** The yuan rate typed last, offered on a new one. */
  rate: number;
  companies: string[];
  inCell?: InCell;
  busy: boolean;
  onChange: Change;
}) {
  const { facts, land: saved } = booking;
  const [draft, setDraft, drafted] = useDraft<Form>(landKey(booking.id));
  const form = draft ?? formOf(booking, rate);
  const land: Land = {
    company: form.company, rate: yuanFrom(form.rate), people: peopleOf(facts),
    lines: form.lines.map((line) => ({ unit: line.currency === "CNY" ? yuanFrom(line.unit) : toNumber(line.unit), count: Math.trunc(toNumber(line.count)), currency: line.currency })),
  };
  const [error, setError] = useState("");
  const set = (patch: Partial<Form>) => { setDraft({ ...form, ...patch }); setError(""); };
  const change = (index: number, patch: Partial<Line>) => set({ lines: form.lines.map((line, at) => (at === index ? { ...line, ...patch } : line)) });
  async function save() {
    const gap = landGap(land);
    if (gap) return setError(gap);
    // Only the company was corrected: the price was still worked out for the old number of people, and goes on saying so.
    const sameLines = saved !== null && JSON.stringify(saved.lines.map(({ unit, count, currency }) => [unit, count, currency])) === JSON.stringify(land.lines.map(({ unit, count, currency }) => [unit, count, currency]));
    const sent = sameLines && form.company.trim() !== saved.company ? { ...land, people: saved.people } : land;
    setDraft(null);
    inCell?.onSent();
    if (!(await onChange({ action: "land", bookingId: booking.id, land: sent }, "Ланд үнэ хадгалагдлаа.")) && !drafted()) setDraft(form);
  }
  // The same trip has one price for everybody: it is offered with this booking's own people, and saved only by hand.
  const like = saved?.lines.length ? null : landLike(booking, bookings);
  const line = (at: number, count: number): Line => { const from = like?.land?.lines[at]; return { ...blankLine(count), ...(from && { unit: yuanText(from.unit), currency: from.currency }) }; };
  const unitText = (at: number) => { const from = like?.land?.lines[at]; return from ? `${yuanText(from.unit)} ${from.currency === "CNY" ? "юань" : "₮"}` : ""; };
  /** Back to the price, so that Enter saves instead of pressing the same button again. */
  const toUnit = (from: HTMLElement, index: number) => from.closest("form")?.querySelectorAll<HTMLInputElement>("[data-unit]")[index]?.focus();
  const listId = `register-land-companies${inCell ? "-cell" : ""}`;

  return (
    <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (!busy || inCell) void save(); }}>
      {landPeopleChanged(booking) && <p className="rounded-sm bg-danger-soft px-2.5 py-1.5 text-[13px] font-medium text-ink">Ланд үнийг {saved!.people} хүнээр бодсон, одоо {peopleOf(facts)} хүн байна ({partyText(facts)}). Шалгаад «Хадгалах» дарна уу.</p>}
      {like && !form.lines.some((item) => item.unit) && (
        <button type="button" className="block w-full rounded-sm border border-brand-border bg-brand-soft px-2.5 py-1.5 text-left text-[13px] text-ink hover:border-brand"
          onClick={(event) => { toUnit(event.currentTarget, 0); setDraft({ company: like.land!.company, rate: like.land!.rate ? yuanText(like.land!.rate) : form.rate, lines: [line(0, facts.adults), ...(facts.children ? [line(1, facts.children)] : [])] }); }}>
          <strong className="text-brand">Ижил аяллын үнээр бөглөх:</strong> {[like.land!.company, unitText(0), facts.children > 0 && unitText(1)].filter(Boolean).join(", ")} <span className="block text-[12px]">{like.facts.customer} дээр бичсэнээр. Шалгаад хадгална.</span>
        </button>
      )}
      <Input dense data-field="company" label="Ланд компани" list={listId} autoComplete="off" value={form.company} onChange={(event) => set({ company: event.target.value })} />
      <datalist id={listId}>{companies.map((name) => <option key={name} value={name} />)}</datalist>
      <div className="space-y-1.5">
        <p className="text-[13px] font-semibold text-ink">Нэг хүний ланд үнэ × хүн</p>
        {form.lines.map((item, index) => (
          <div key={index} className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1"><Input dense data-unit data-field={index ? undefined : "unit"} aria-label="Нэг хүний ланд үнэ" inputMode="decimal" autoComplete="off" placeholder={item.currency === "CNY" ? "4,000" : "2,500,000"} value={item.unit} onChange={(event) => change(index, { unit: event.target.value })} /></span>
            <button type="button" aria-label="Юань, төгрөг солих" title="Юань, төгрөг солих" onClick={(event) => { toUnit(event.currentTarget, index); change(index, { currency: item.currency === "CNY" ? "MNT" : "CNY" }); }} className="h-8 w-14 shrink-0 rounded-sm max-md:h-10 border border-line-strong bg-surface text-[13px] font-semibold text-ink">{item.currency === "CNY" ? "юань" : "₮"}</button>
            <span className="w-14 shrink-0"><Input dense aria-label="Хүний тоо" inputMode="numeric" autoComplete="off" placeholder="2" value={item.count} onChange={(event) => change(index, { count: event.target.value })} /></span>
            {form.lines.length > 1 && <IconButton size="xs" label="Мөр хасах" onClick={() => set({ lines: form.lines.filter((_, at) => at !== index) })}><Icons.trash size={14} /></IconButton>}
          </div>
        ))}
        <button type="button" className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand hover:underline" onClick={() => set({ lines: [...form.lines, blankLine(0)] })}><Icons.plus size={14} /> Өөр үнэтэй хүн</button>
      </div>
      {error && <p role="alert" className="text-[13px] font-medium text-danger">{error}</p>}
      <div className="flex items-end gap-3">
        {form.lines.some((item) => item.currency === "CNY") && <span className="w-24"><Input dense label="Юанийн ханш" inputMode="decimal" autoComplete="off" placeholder="550" value={form.rate} onChange={(event) => set({ rate: event.target.value })} /></span>}
        <p className="flex-1 pb-1.5 text-[13px] text-ink">Нийт <strong className="tabular-nums">{formatMoney(landTotal(land))}₮</strong>{draft && !inCell && <span className="block font-semibold text-danger">Хадгалаагүй</span>}</p>
        <Button size="xs" type="submit" disabled={busy && !inCell}>Хадгалах</Button>
      </div>
    </form>
  );
}

/** The owner's part of the side panel: what the land costs, what of it is paid, other costs and the profit. */
export function RegisterLand({ booking, bookings, money, today, busy, rate, companies, onAdd, onChange }: {
  booking: Booking; bookings: Booking[]; money: BookingMoney; today: string; busy: boolean; rate: number; companies: string[]; onAdd: AddEntry; onChange: Change;
}) {
  return (
    <div className="border-t border-line-strong bg-[#fffbeb]">
      <Section className="!border-t-0" title="Ашиг" aside={money.profit !== null && <span className={cx("text-[16px] font-bold", money.profit < 0 && "text-danger")}>{money.profit < 0 && "−"}{formatMoney(Math.abs(money.profit))}₮</span>}>
        {money.profit === null
          ? <p className="text-[13px] text-ink">{money.land > 0 ? "Энэ бүртгэлийн ашгийг тооцохгүй байна." : "Ланд үнийг бичихэд ашиг гарна."}</p>
          : <SplitBar land={money.land} cost={money.cost} profit={money.profit} />}
        <p className="text-[12px] text-ink">Энэ хэсэг зөвхөн эрхтэй хүнд харагдана.</p>
      </Section>
      <Section title="Ланд үнэ">
        <LandPrice booking={booking} bookings={bookings} rate={rate} companies={companies} busy={busy} onChange={onChange} />
      </Section>
      <Section title="Ландад төлсөн" aside={money.land > 0 && `${formatMoney(money.landPaid)} / ${formatMoney(money.land)}₮`}>
        <RegisterEntries booking={booking} kind="land" today={today} left={money.landLeft} offer folded={money.landLeft <= 0} busy={busy} onAdd={onAdd} onChange={onChange} />
      </Section>
      <Section title="Бусад зардал" aside={money.cost !== 0 && `${formatMoney(money.cost)}₮`}>
        <RegisterEntries booking={booking} kind="cost" today={today} left={0} folded busy={busy} onAdd={onAdd} onChange={onChange} />
      </Section>
    </div>
  );
}
