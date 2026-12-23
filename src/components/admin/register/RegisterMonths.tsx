import { Fragment, useMemo, useState } from "react";
import { Button, cx, IconButton, Icons, Input, Select } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { amountFrom, landPeopleChanged, partyText, peopleOf } from "@/lib/register/money";
import { emptyMonth, EXPENSE_GROUPS, FIRST_MONTH, isCompanyCost, monthName, monthsOf, type Expense, type ExpenseGroup, type MonthRow } from "@/lib/register/months";
import type { Booking } from "@/lib/register/types";
import { headCell } from "./RegisterSheet";
import { readDraft, shortDay, toneClass, useDraft, type Change } from "./registerUi";

const link = "text-[13px] font-semibold text-brand underline disabled:opacity-60";
const money = (amount: number) => `${amount < 0 ? "−" : ""}${formatMoney(Math.abs(amount))}`;

type Form = { amount: string; back: boolean; name: string; group: ExpenseGroup; day: string; month: string };
/** `tried`: the name this id was sent with and no answer came. It may be saved, so another expense must not take its id. */
type Draft = { id: string; form: Form; tried?: string };

/** One expense: new, or an old one being put right. What is typed stays when another month, a search or a customer is opened. */
function ExpenseForm({ expense, month, today, known, busy, onChange, onClose }: { expense: Expense | null; month: string | null; today: string; known: Expense[]; busy: boolean; onChange: Change; onClose?: () => void }) {
  const key = `expense:${expense?.id ?? `new:${month}`}`;
  const [ownId, setOwnId] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useDraft<Draft>(key);
  const [failed, setFailed] = useDraft<Draft[]>(`${key}:failed`);
  // A month other than this one: the day is not today, so it is left for staff.
  const start: Form = { amount: expense ? formatMoney(Math.abs(expense.amount)) : "", back: (expense?.amount ?? 0) < 0, name: expense?.name ?? "", group: expense?.group ?? "Бусад", day: expense ? expense.day ?? "" : month === today.slice(0, 7) ? today : "", month: expense?.month ?? month ?? "" };
  const { form, tried, id } = draft ?? { form: start, tried: undefined, id: expense?.id ?? ownId };
  const [error, setError] = useState("");
  const [asked, setAsked] = useState(false);
  const lost = (failed ?? []).filter((item) => !known.some((saved) => saved.id === item.id));
  const set = (patch: Partial<Form>) => { setDraft({ id, tried, form: { ...form, ...patch } }); setError(""); setAsked(false); };
  async function save() {
    const read = amountFrom(form.amount);
    if ("error" in read) return setError(read.error);
    if (!form.name.trim()) return setError("Юунд зарцуулснаа бичнэ үү.");
    if (!form.month) return setError("Аль сарын зардал болохыг сонгоно уу.");
    const amount = form.back ? -read.amount : read.amount;
    const sent: Draft = { form, id: !expense && tried !== undefined && (tried !== form.name.trim() || known.some((item) => item.id === id)) ? crypto.randomUUID() : id };
    if (!asked && known.some((item) => item.id !== sent.id && item.month === form.month && item.amount === amount && item.name.trim().toLowerCase() === form.name.trim().toLowerCase())) {
      setAsked(true);
      return setError("Яг ийм зардал энэ сард бичигдсэн байна. Дахиад нэг болох нь үнэн бол дахин дарна уу.");
    }
    // The boxes are free for the next one at once; what could not be saved comes back, or waits below when something new is there.
    if (!expense) { setOwnId(crypto.randomUUID()); setDraft(null); setAsked(false); }
    const saved = await send(sent, amount);
    if (expense) { if (saved && (readDraft<Draft>(key)?.form ?? form) === form) { setDraft(null); onClose?.(); } }
    else if (!saved && !readDraft(key)) setDraft({ ...sent, tried: form.name.trim() });
    else if (!saved) setFailed([...(readDraft<Draft[]>(`${key}:failed`) ?? []), sent]);
  }
  const amountOf = ({ form: { amount, back } }: Draft) => { const read = amountFrom(amount); return "error" in read ? 0 : back ? -read.amount : read.amount; };
  const send = ({ id: sentId, form: { name, group, day, month: of } }: Draft, amount: number) =>
    onChange({ action: "expense", id: sentId, expense: { amount, name, group, day: day || null, month: of } }, `${name.trim()}: ${money(amount)}₮ бичигдлээ.`);
  const drop = (item: Draft) => { const rest = (readDraft<Draft[]>(`${key}:failed`) ?? []).filter((other) => other.id !== item.id); setFailed(rest.length ? rest : null); };
  return (
    <form className="space-y-2 rounded-sm border border-line-strong bg-surface p-2.5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[1.6fr_1fr_1fr_1fr_1fr]">
        <Input dense label="Юунд" placeholder="Оффис түрээс, интернэт…" value={form.name} onChange={(event) => set({ name: event.target.value })} />
        <Input dense label="Дүн" inputMode="numeric" placeholder="1,500,000" value={form.amount} onChange={(event) => set({ amount: event.target.value })} />
        <Select dense label="Бүлэг" value={form.group} onChange={(event) => set({ group: event.target.value as ExpenseGroup })}>{EXPENSE_GROUPS.map((group) => <option key={group} value={group}>{group}{isCompanyCost(group) ? "" : " (ашгаас хасахгүй)"}</option>)}</Select>
        <Input dense label="Төлсөн өдөр" type="date" value={form.day} onChange={(event) => set({ day: event.target.value, ...(event.target.value && (!form.month || form.month === form.day.slice(0, 7)) && { month: event.target.value.slice(0, 7) }) })} />
        <Input dense label="Аль сарын" type="month" value={form.month} onChange={(event) => set({ month: event.target.value })} />
      </div>
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="xs" type="submit" loading={busy}>{expense ? "Хадгалах" : asked ? "Дахин нэмэх" : "Зардал нэмэх"}</Button>
        {onClose && <Button size="xs" type="button" variant="secondary" onClick={() => { setDraft(null); onClose(); }}>Болих</Button>}
        <label className="flex items-center gap-2 text-[13px] text-ink"><input type="checkbox" checked={form.back} onChange={(event) => set({ back: event.target.checked })} /> Буцаж орсон мөнгө</label>
      </div>
      {lost.map((item) => <p key={item.id} role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-danger">Хадгалагдаагүй: {item.form.name.trim()} {money(amountOf(item))}₮
        <button type="button" className={link} disabled={busy} onClick={() => void send(item, amountOf(item)).then((ok) => { if (ok) drop(item); })}>Дахин илгээх</button>
        <button type="button" className={link} onClick={() => drop(item)}>Болих</button></p>)}
    </form>
  );
}

function ExpenseList({ expenses, known, today, busy, onChange, onRemoved }: { expenses: Expense[]; /** Every expense, for «the same one again». */ known: Expense[]; today: string; busy: boolean; onChange: Change; onRemoved: (expense: Expense) => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <div className="divide-y divide-line border border-line-strong bg-surface text-[13px] text-ink empty:hidden">
      {expenses.map((expense) => editing === expense.id
        ? <ExpenseForm key={expense.id} expense={expense} month={expense.month} today={today} known={known} busy={busy} onChange={onChange} onClose={() => setEditing((now) => (now === expense.id ? null : now))} />
        : (
          <div key={expense.id} className="flex items-center gap-2.5 px-2">
            <span className="w-14 shrink-0">{shortDay(expense.day)}</span>
            <span className="min-w-0 flex-1 break-words">{expense.name} <span className="text-[13px]">({expense.group}{isCompanyCost(expense.group) ? "" : ", ашгаас хасаагүй"})</span></span>
            <strong className="tabular-nums">{money(expense.amount)}₮</strong>
            <IconButton size="xs" label={`Засах: ${expense.name}`} onClick={() => setEditing(expense.id)}><Icons.edit size={15} /></IconButton>
            <IconButton size="xs" label={`Хасах: ${expense.name}`} disabled={busy} onClick={() => void onChange({ action: "removeExpense", id: expense.id }).then((ok) => { if (ok) onRemoved(expense); })}><Icons.trash size={15} /></IconButton>
          </div>
        ))}
    </div>
  );
}

/** «Сарын дүн»: each month's trips, what they earned, what the office cost, and what is left. Owners only. */
export function RegisterMonths({ bookings, expenses, today, zoom, busy, onChange, onOpen }: { bookings: Booking[]; expenses: Expense[]; today: string; zoom: number; busy: boolean; onChange: Change; onOpen: (bookingId: string) => void }) {
  const { months, undated, noDay } = useMemo(() => monthsOf(bookings, expenses, today), [bookings, expenses, today]);
  const thisMonth = today.slice(0, 7);
  const [open, setOpen] = useState<string | null>(thisMonth);
  const [showOld, setShowOld] = useState(false);
  // Here and not in the list: a month whose only expense was removed is gone, and the way back with it.
  const [removed, setRemoved] = useState<Expense | null>(null);
  const old = months.filter((row) => row.month < FIRST_MONTH);
  // This month is always there, so its first expense has a place to be written.
  const now = months.some((row) => row.month === thisMonth) ? months : [...months, emptyMonth(thisMonth)].sort((a, b) => b.month.localeCompare(a.month));
  const shown = now.filter((row) => showOld || row.month >= FIRST_MONTH);
  const cell = "h-[30px] border-b border-r border-line px-2 py-1";
  const number = cx(cell, "whitespace-nowrap text-right tabular-nums");

  function inside(row: MonthRow) {
    return (
      <div className="max-w-5xl space-y-4 py-2">
        <section className="space-y-2">
          <h3 className="text-[13px] font-bold">Оффисын зардал: {money(row.office)}₮{row.personal !== 0 && <span className="font-medium"> · Хувийн, өр зээл {money(row.personal)}₮ (ашгаас хасаагүй)</span>}</h3>
          <ExpenseList expenses={row.expenses} known={expenses} today={today} busy={busy} onChange={onChange} onRemoved={setRemoved} />
          <ExpenseForm key={row.month} expense={null} month={row.month} today={today} known={expenses} busy={busy} onChange={onChange} />
          <p className="text-[13px]">Нэг аяллын зардлыг (билет, буцаалт, буудлын зөрүү) энд биш, тэр хүний бүртгэлийн «Бусад зардал» дээр бичнэ.</p>
        </section>
        {row.trips.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="text-[13px] font-bold">Аяллууд</h3>
            <ul className="divide-y divide-line border border-line-strong bg-surface">
              {row.trips.map(({ booking, money: sums }) => (
                <li key={booking.id} className="flex flex-wrap items-baseline gap-x-3 px-2 py-1 text-[13px]">
                  <span className="w-12 shrink-0 tabular-nums">{shortDay(booking.facts.startDate)}</span>
                  <button type="button" className="min-w-0 break-words text-left font-semibold text-brand underline" onClick={() => onOpen(booking.id)}>{booking.facts.customer}</button>
                  <span className="min-w-0 flex-1 break-words">{booking.facts.trip} · {partyText(booking.facts)}</span>
                  {sums.profit === null ? <span className={cx("rounded px-2 font-semibold", toneClass("pink"))}>{sums.problem ? "Засах" : sums.land > 0 ? "Үнэ бичээгүй" : "Ланд үнэ алга"}</span>
                    : <span className="tabular-nums"><strong className={cx(sums.profit < 0 && "text-danger")}>{money(sums.profit)}₮</strong>{peopleOf(booking.facts) > 0 && ` (нэг хүнээс ${money(Math.round(sums.profit / peopleOf(booking.facts)))})`}{landPeopleChanged(booking) && <span className="block text-[12px] font-semibold text-danger">Хүний тоо өөрчлөгдсөн: ланд үнийг шалгах</span>}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {row.cancelledPaid !== 0 && <p className="text-sm">Цуцалсан бүртгэлд үлдсэн мөнгө {money(row.cancelledPaid)}₮ байна. Ашигт тооцоогүй.</p>}
        {row.cancelledLost !== 0 && <p className="text-sm">Цуцалсан бүртгэлд гарсан зардал {money(row.cancelledLost)}₮ «Аяллын зардал»-д орсон.</p>}
      </div>
    );
  }

  return (
    <div className="text-ink">
      {removed && <p className="flex items-center justify-between gap-2 bg-warning-soft px-3 py-1.5 text-[13px]">Хаслаа: {removed.name} {money(removed.amount)}₮ <button type="button" className={link} disabled={busy} onClick={() => void onChange({ action: "restoreExpense", id: removed.id }).then((ok) => { if (ok) setRemoved(null); })}>Буцаах</button></p>}
      <table style={{ zoom: zoom / 100 }} className="w-full border-separate border-spacing-0 text-[13px]">
        <thead><tr>{["Явах сар", "Бүртгэл", "Борлуулалт", "Ланд", "Аяллын зардал", "Аяллын ашиг", "Оффисын зардал", "Цэвэр ашиг", "Дутуу"].map((name, index) => <th key={name} scope="col" className={cx(headCell, "px-2", index > 1 && index < 8 && "text-right")}>{name}</th>)}</tr></thead>
        <tbody>
          {shown.map((row) => (
            <Fragment key={row.month}>
              <tr className="cursor-pointer hover:bg-brand-soft" onClick={() => setOpen(open === row.month ? null : row.month)}>
                <th scope="row" className={cx(cell, "whitespace-nowrap text-left")}><button type="button" aria-expanded={open === row.month} className="inline-flex items-center gap-1 font-bold" onClick={(event) => { event.stopPropagation(); setOpen(open === row.month ? null : row.month); }}><span aria-hidden="true" className={cx(open === row.month && "rotate-90")}><Icons.chevronRight size={14} /></span>{monthName(row.month)}</button></th>
                <td className={cx(cell, "whitespace-nowrap")}>{row.bookings} / {row.people} хүн</td>
                <td className={number}>{money(row.sales)}</td>
                <td className={number}>{money(row.land)}</td>
                <td className={number}>{money(row.tripCosts)}</td>
                <td className={cx(number, "font-bold")}>{money(row.tripProfit)}</td>
                <td className={number}>{money(row.office)}</td>
                <td className={cx(number, "font-bold", row.net < 0 ? "text-danger" : !row.early && toneClass("green"))}>{row.early && <span className="mr-2 text-[12px] font-medium text-ink">урьдчилсан</span>}{money(row.net)}</td>
                <td className={cell}>{row.noLand > 0 && <span className={cx("inline-block rounded px-1.5", toneClass("pink"))}>{row.noLand} бүртгэлийн ашиг тодорхойгүй: {money(row.noLandSales)}₮</span>}{row.landCheck > 0 && <span className="block font-semibold text-danger">{row.landCheck} бүртгэлийн ланд үнийг шалгах</span>}</td>
              </tr>
              {open === row.month && <tr><td colSpan={9} className="border-b border-line-strong bg-surface-sunken px-3 py-1">{inside(row)}</td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
      <div className="space-y-2 px-3 py-3 text-[13px]">
        <p>Аялал явах сардаа тооцогдоно. Ланд үнэ бичээгүй бүртгэл борлуулалт, ашгийн аль алинд нь ороогүй.{noDay > 0 && ` Явах өдөр нь тодорхойгүй ${noDay} бүртгэл аль ч сард ороогүй.`}</p>
        {(old.length > 0 || undated.length > 0) && <button type="button" className={link} aria-expanded={showOld} onClick={() => setShowOld(!showOld)}>{showOld ? "Өмнөх саруудыг хаах" : `Өмнөх сарууд (${old.length})`}</button>}
        {showOld && undated.length > 0 && <section className="space-y-2"><h3 className="text-[13px] font-bold">Сар нь тодорхойгүй хуучин зардал: {undated.length}</h3><ExpenseList expenses={undated} known={expenses} today={today} busy={busy} onChange={onChange} onRemoved={setRemoved} /></section>}
      </div>
    </div>
  );
}
