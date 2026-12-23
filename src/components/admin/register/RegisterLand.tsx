import { Button, Icons, IconButton, Input } from "@/components/ui";
import { formatMoney, toNumber } from "@/lib/contracts/form";
import { landPeopleChanged, landTotal, partyText, peopleOf, yuanFrom, yuanText, type BookingMoney } from "@/lib/register/money";
import type { Booking, Land } from "@/lib/register/types";
import { RegisterEntries } from "./RegisterEntries";
import { useDraft, type AddEntry, type Change } from "./registerUi";

type Line = { unit: string; count: string; currency: "CNY" | "MNT" };
type Form = { company: string; rate: string; lines: Line[] };
const blankLine = (count: number): Line => ({ unit: "", count: count ? String(count) : "", currency: "CNY" });

/** The owner's part: what the land costs, what of it is paid, other costs and the profit. */
export function RegisterLand({ booking, money, today, busy, rate, companies, onAdd, onChange }: {
  booking: Booking;
  money: BookingMoney;
  today: string;
  busy: boolean;
  /** The yuan rate typed last, offered on a new one. */
  rate: number;
  companies: string[];
  onAdd: AddEntry;
  onChange: Change;
}) {
  const { facts, land: saved } = booking;
  const [draft, setDraft, drafted] = useDraft<Form>(`${booking.id}:land-price`);
  const form: Form = draft ?? {
    company: saved?.company ?? "", rate: saved?.rate || rate ? yuanText(saved?.rate || rate) : "",
    lines: saved?.lines.length ? saved.lines.map((line) => ({ unit: yuanText(line.unit), count: String(line.count), currency: line.currency })) : [blankLine(facts.adults), ...(facts.children ? [blankLine(facts.children)] : [])],
  };
  const land: Land = {
    company: form.company, rate: yuanFrom(form.rate), people: peopleOf(facts),
    lines: form.lines.map((line) => ({ unit: line.currency === "CNY" ? yuanFrom(line.unit) : toNumber(line.unit), count: Math.trunc(toNumber(line.count)), currency: line.currency })),
  };
  const set = (patch: Partial<Form>) => setDraft({ ...form, ...patch });
  const change = (index: number, patch: Partial<Line>) => set({ lines: form.lines.map((line, at) => (at === index ? { ...line, ...patch } : line)) });
  async function save() {
    setDraft(null);
    if (!(await onChange({ action: "land", bookingId: booking.id, land }, "Ланд үнэ хадгалагдлаа.")) && !drafted()) setDraft(form);
  }

  return (
    <section className="space-y-2.5 border-t border-line-strong bg-[#fffbeb] px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-bold text-ink">Ланд ба ашиг</h3>
        <span className="text-[12px] font-medium text-ink">Зөвхөн эрхтэй хүнд харагдана</span>
      </div>
      {landPeopleChanged(booking) && <p className="rounded-sm bg-danger-soft px-2.5 py-1.5 text-[13px] font-medium text-ink">Ланд үнийг {saved!.people} хүнээр бодсон, одоо {peopleOf(facts)} хүн байна ({partyText(facts)}). Шалгаад «Хадгалах» дарна уу.</p>}
      <Input dense label="Ланд компани" list="register-land-companies" value={form.company} onChange={(event) => set({ company: event.target.value })} />
      <datalist id="register-land-companies">{companies.map((name) => <option key={name} value={name} />)}</datalist>
      <div className="space-y-1.5">
        <p className="text-[13px] font-semibold text-ink">Нэг хүний ланд үнэ × хүн</p>
        {form.lines.map((line, index) => (
          <div key={index} className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1"><Input dense aria-label="Нэг хүний ланд үнэ" inputMode="decimal" placeholder={line.currency === "CNY" ? "4,000" : "2,500,000"} value={line.unit} onChange={(event) => change(index, { unit: event.target.value })} /></span>
            <button type="button" aria-label="Юань, төгрөг солих" title="Юань, төгрөг солих" onClick={() => change(index, { currency: line.currency === "CNY" ? "MNT" : "CNY" })} className="h-8 w-14 shrink-0 rounded-sm max-md:h-10 border border-line-strong bg-surface text-[13px] font-semibold text-ink">{line.currency === "CNY" ? "юань" : "₮"}</button>
            <span className="w-14 shrink-0"><Input dense aria-label="Хүний тоо" inputMode="numeric" placeholder="2" value={line.count} onChange={(event) => change(index, { count: event.target.value })} /></span>
            {form.lines.length > 1 && <IconButton size="xs" label="Мөр хасах" onClick={() => set({ lines: form.lines.filter((_, at) => at !== index) })}><Icons.trash size={14} /></IconButton>}
          </div>
        ))}
        <button type="button" className="text-[13px] font-semibold text-brand underline" onClick={() => set({ lines: [...form.lines, blankLine(0)] })}>Өөр үнэтэй хүн нэмэх</button>
      </div>
      <div className="flex items-end gap-3">
        {form.lines.some((line) => line.currency === "CNY") && <span className="w-28"><Input dense label="Юанийн ханш" inputMode="decimal" placeholder="550" value={form.rate} onChange={(event) => set({ rate: event.target.value })} /></span>}
        <p className="flex-1 pb-1.5 text-[13px] text-ink">Нийт: <strong className="tabular-nums">{formatMoney(landTotal(land))}₮</strong>{draft && <span className="block font-semibold text-danger">Хадгалаагүй</span>}</p>
        <Button size="xs" disabled={busy} onClick={() => void save()}>Хадгалах</Button>
      </div>

      <h4 className="pt-1 text-[13px] font-bold text-ink">Ландад төлсөн{money.land > 0 && <span className="font-medium">: {formatMoney(money.landPaid)}₮ / {formatMoney(money.land)}₮</span>}</h4>
      <RegisterEntries booking={booking} kind="land" today={today} left={money.landLeft} offer busy={busy} onAdd={onAdd} onChange={onChange} />
      <h4 className="pt-1 text-[13px] font-bold text-ink">Бусад зардал</h4>
      <RegisterEntries booking={booking} kind="cost" today={today} left={0} busy={busy} onAdd={onAdd} onChange={onChange} />

      <div className="rounded-sm border border-line-strong bg-surface px-2.5 py-2 text-[13px] text-ink">
        {money.profit === null
          ? <p>{money.land > 0 ? "Энэ бүртгэлийн ашгийг тооцохгүй байна." : "Ланд үнийг бичихэд ашиг гарна."}</p>
          : <><p className="flex items-baseline justify-between"><span className="font-bold">Ашиг</span><strong className="text-[15px] tabular-nums">{formatMoney(money.profit)}₮</strong></p>
            <p className="mt-0.5 text-[13px]">{formatMoney(money.total)} − ланд {formatMoney(money.land)} − зардал {formatMoney(money.cost)}</p></>}
      </div>
    </section>
  );
}
