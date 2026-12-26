import { useMemo, useState, type ReactNode } from "react";
import { cx, Icons } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { totalsOf, type RegisterFilter } from "@/lib/register/money";
import { departuresOf, dueWeeks, landDebts, monthsLeaving, splitOf, tasksOf, type OverviewRow, type Pick, type Task } from "@/lib/register/overview";
import { INSURE_DAYS, shownUnder } from "@/lib/register/insurance";
import { Bars, SplitBar } from "./RegisterCharts";
import { Meter } from "./RegisterParts";
import { bandDay, moneyShort, shortDay, toneClass } from "./registerUi";

/** The customers a bar stands for, and what the list calls them. */
export type Shown = Pick & { name: string };
const TASKS: Record<Task["key"], string> = {
  overdue: "Үлдэгдлийн хугацаа хэтэрсэн", soon: "7 хоногт үлдэгдлээ төлөх", shots: "Бүртгээгүй шилжүүлгийн зураг", people: "Паспорт дутуу", insure: "7 хоногт явна, даатгал дутуу", noland: "Ланд үнэ бичээгүй", land: "Ландад төлөх",
  fix: "Засах шаардлагатай", active: "Явах", debt: "Үлдэгдэлтэй", gone: "Явсан", cancelled: "Цуцалсан",
};
const LINK = "text-[13px] font-semibold text-brand hover:underline";

function Panel({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section aria-label={title} className={cx("flex min-w-0 flex-col rounded-md border border-line bg-surface p-4 text-ink", className)}>
      <header className="relative z-10 mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><h2 className="text-[15px] font-bold">{title}</h2>{aside}</header>
      {children}
    </section>
  );
}

/** «Самбар»: what needs somebody today and how the trips ahead stand. Every number opens the customers behind it, and is the same as in the list. */
export function RegisterHome({ rows, shots, today, ownerView, onFilter, onPick, onShots, onMonths, onInsure }: {
  rows: OverviewRow[];
  shots: number;
  today: string;
  ownerView: boolean;
  onFilter: (filter: RegisterFilter) => void;
  onPick: (filter: RegisterFilter, shown: Shown) => void;
  onShots: () => void;
  onMonths: () => void;
  onInsure: (day: string) => void;
}) {
  const [measure, setMeasure] = useState<"people" | "sales">("people");
  const active = useMemo(() => totalsOf(rows.filter((row) => shownUnder(row.booking, row.money, "active"))), [rows]);
  const tasks = useMemo(() => tasksOf(rows, shots, ownerView), [rows, shots, ownerView]);
  const weeks = useMemo(() => dueWeeks(rows, today), [rows, today]);
  const leaving = useMemo(() => departuresOf(rows, today), [rows, today]);
  const months = useMemo(() => monthsLeaving(rows, today), [rows, today]);
  const split = useMemo(() => splitOf(rows), [rows]);
  const debts = useMemo(() => landDebts(rows), [rows]);
  const owed = weeks.reduce((sum, week) => sum + week.amount, 0), owing = weeks.reduce((sum, week) => sum + week.count, 0);

  const weekName = (week: (typeof weeks)[number]) => (week.key === "late" ? "Хэтэрсэн" : week.key === "later" ? "Дараа нь" : week.key === "undated" ? "Өдөргүй" : `${shortDay(week.from)}–${week.from!.slice(5, 7) === week.to!.slice(5, 7) ? Number(week.to!.slice(8)) : shortDay(week.to)}`);
  const monthLabel = (month: string) => `${month.slice(0, 4)} оны ${Number(month.slice(5))} сар`;
  const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
  const inMeasure = (people: number, sales: number) => (measure === "people" ? `${people} хүн` : `${formatMoney(sales)}₮`);
  const figure = (name: string, value: string, under: ReactNode, onPress: () => void) => (
    <button type="button" onClick={onPress} className="flex min-w-0 flex-col justify-start px-4 py-3 text-left outline-offset-[-2px] max-sm:px-3 hover:bg-surface-sunken">
      <span className="block text-[13px]">{name}</span><span className="block text-[20px] font-bold leading-tight max-sm:text-[17px]">{value}</span><span className="block text-[13px]">{under}</span>
    </button>
  );

  return (
    <div className="scroll-area min-h-0 flex-1 overflow-y-auto bg-canvas">
      <div className="mx-auto grid max-w-[1400px] gap-3 p-3 lg:grid-cols-12">
        <section aria-label="Явах аяллууд" className={cx("grid grid-cols-2 divide-x divide-line rounded-md border border-line bg-surface text-ink max-xl:[&>*:nth-child(n+3)]:border-t max-xl:[&>*:nth-child(3)]:!border-l-0 [&>*]:border-line lg:col-span-12", ownerView ? "xl:grid-cols-4" : "xl:grid-cols-3")}>
          {figure("Явах, үлдэгдэлтэй аялагчид", `${active.people} хүн`, `${active.bookings} бүртгэл${active.problems ? `, ${active.problems} нь засах` : ""}`, () => onFilter("active"))}
          {figure("Төлсөн", `${formatMoney(active.paid)}₮`, <><Meter part={active.paid} whole={active.paid + active.owed} label={`${formatMoney(active.paid)}₮ төлсөн, ${formatMoney(active.owed)}₮ үлдсэн`} className="my-1.5" />төлөх ёстой {formatMoney(active.paid + active.owed)}₮-өөс</>, () => onFilter("active"))}
          {figure("Үлдэгдэл", `${formatMoney(active.owed)}₮`, active.overdue > 0 ? <strong className="text-danger">{formatMoney(active.overdue)}₮ хугацаа хэтэрсэн</strong> : "хугацаа хэтэрсэн нь алга", () => onFilter("debt"))}
          {ownerView && figure("Ашиг", active.noLand > 0 && active.noLand === active.bookings ? "—" : `${active.profit < 0 ? "−" : ""}${formatMoney(Math.abs(active.profit))}₮`, active.noLand > 0 ? `${active.noLand} бүртгэлийн ашиг ороогүй` : "бүх бүртгэлийнх", () => onFilter("active"))}
        </section>

        <Panel title="Өнөөдөр анхаарах" className="lg:col-span-5 xl:col-span-4">
          {tasks.length === 0 ? <p className="text-[13px]">Одоо хийх зүйл алга.</p> : (
            <ul className="-mx-2 divide-y divide-line">
              {tasks.map((task) => (
                <li key={task.key}>
                  <button type="button" onClick={() => (task.key === "shots" ? onShots() : onFilter(task.key))} className="flex min-h-10 w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-[13.5px] hover:bg-surface-sunken">
                    <span className={cx("min-w-8 shrink-0 rounded px-1.5 py-0.5 text-center text-[13px] font-bold tabular-nums", task.urgent ? "bg-danger text-white" : toneClass("paleYellow"))}>{task.count}</span>
                    <span className="min-w-0 flex-1 font-medium">{TASKS[task.key]}</span>
                    {task.amount !== null && <span className="shrink-0 font-semibold tabular-nums" title={`${formatMoney(task.amount)}₮`}>{moneyShort(task.amount)}</span>}
                    <span aria-hidden="true" className="shrink-0"><Icons.chevronRight size={15} /></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Үлдэгдэл хэзээ орох вэ" aside={<button type="button" className={LINK} onClick={() => onFilter("debt")}>{owing} бүртгэл, {formatMoney(owed)}₮</button>} className="lg:col-span-7 xl:col-span-8">
          {owing === 0 ? <p className="text-[13px]">Үлдэгдэлтэй аялагч алга.</p> : (
            <div className="pointer-events-none -mt-20 overflow-x-auto pt-20"><div className="pointer-events-auto min-w-[34rem]"><Bars label="Үлдэгдэл төлөх долоо хоногоор" height={250} bars={weeks.map((week) => ({
              key: week.key, name: weekName(week), note: week.count ? `${week.count} бүртгэл` : "", value: week.amount, tone: week.key === "late" ? "danger" as const : "brand" as const,
              tip: <><strong className="block tabular-nums">{formatMoney(week.amount)}₮</strong>{week.key === "late" ? "Төлөх өдөр нь өнгөрсөн" : week.key === "undated" ? "Төлөх өдөр нь тодорхойгүй" : week.key === "later" ? "Дараагийн 6 долоо хоногоос хойш" : `${shortDay(week.from)}-аас ${shortDay(week.to)} хүртэл`}: {week.count} бүртгэл</>,
              says: `${weekName(week)}: ${formatMoney(week.amount)}₮, ${week.count} бүртгэл`,
              onPress: week.count ? () => (week.key === "late" ? onFilter("overdue") : onPick("debt", { by: "due", from: week.from, to: week.to, name: week.key === "undated" ? "Төлөх өдөр нь тодорхойгүй" : week.key === "later" ? "Төлөх өдөр: дараа нь" : `Төлөх өдөр: ${weekName(week)}` })) : null,
            }))} /></div></div>
          )}
        </Panel>

        <Panel title="Удахгүй явах аяллууд" aside={<button type="button" className={LINK} onClick={() => onFilter("active")}>Бүгдийг харах</button>} className={ownerView ? "lg:col-span-12 xl:col-span-8" : "lg:col-span-12"}>
          {leaving.length === 0 ? <p className="text-[13px]">Явах аялал алга.</p> : (
            <div className="-mx-2 overflow-x-auto">
              <table className="w-full min-w-[34rem] text-[13px]">
                <thead><tr className="text-left [&>th]:px-2 [&>th]:pb-1.5 [&>th]:font-semibold"><th scope="col">Явах өдөр</th><th scope="col">Аялал</th><th scope="col" className="text-right">Хүн</th><th scope="col" className="w-[34%]">Төлбөр</th><th scope="col" className="text-right">Паспорт</th><th scope="col" className="text-right">Даатгал</th></tr></thead>
                <tbody className="divide-y divide-line border-t border-line">
                  {leaving.map((day) => (
                    <tr key={day.day} className="cursor-pointer hover:bg-surface-sunken [&>*]:px-2 [&>*]:py-1.5" onClick={() => onPick("active", { by: "leave", from: day.day, to: day.day, name: `Явах өдөр: ${bandDay(day.day, today)}` })}>
                      <th scope="row" className="whitespace-nowrap text-left"><button type="button" className="font-bold">{bandDay(day.day, today)}</button><span className="block font-normal">{day.daysLeft === 0 ? "өнөөдөр" : day.daysLeft === 1 ? "маргааш" : `${day.daysLeft} хоног`}</span></th>
                      <td className="max-w-0 w-[34%]"><span className="block truncate" title={day.trips.join("\n")}>{day.trips[0]}</span>{day.trips.length > 1 && <span className="block">бусад {day.trips.length - 1} аялал</span>}</td>
                      <td className="text-right font-semibold tabular-nums">{day.people}</td>
                      <td><Meter part={day.unpriced > 0 && day.owed <= 0 ? 0 : day.paid} whole={day.total} label={`${formatMoney(day.total)}₮-өөс ${formatMoney(day.paid)}₮ төлсөн`} /><span className="mt-1 block whitespace-nowrap tabular-nums">{day.owed > 0 && <>үлдэгдэл <strong>{formatMoney(day.owed)}₮</strong></>}{day.unpriced > 0 ? <strong className="block text-danger">{day.unpriced} бүртгэлийг засах</strong> : day.owed <= 0 && "бүгд төлсөн"}</span></td>
                      <td className="text-right"><span className={cx("inline-block rounded px-1.5 font-semibold tabular-nums", toneClass(day.passports < day.passportsNeeded ? "pink" : day.passportsReady ? "green" : "paleYellow"))} title={day.passportsReady || day.passports < day.passportsNeeded ? undefined : "Шалгах паспорт байна"}>{day.passports}/{day.passportsNeeded}{!day.passportsReady && day.passports >= day.passportsNeeded && " !"}</span></td>
                      <td className="text-right"><button type="button" aria-label={`Даатгал ${bandDay(day.day, today)}: ${day.insured}/${day.insuranceNeeded}`} title={day.insuranceReady ? "Бүгд даатгуулсан" : day.insured >= day.insuranceNeeded ? "Бүгдийг илгээсэн, даатгуулсныг нь тэмдэглээгүй" : "Даатгалын жагсаалт нээх"} onClick={(event) => { event.stopPropagation(); onInsure(day.day); }}
                        className={cx("inline-block rounded px-1.5 font-semibold tabular-nums underline underline-offset-2", toneClass(day.insuranceReady ? "green" : day.insured >= day.insuranceNeeded ? "paleYellow" : day.daysLeft <= INSURE_DAYS ? "pink" : null))}>{day.insured}/{day.insuranceNeeded}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {ownerView && (
          <Panel title="Явах аяллын мөнгө юунд явах вэ" aside={<button type="button" className={LINK} onClick={onMonths}>Сарын дүн</button>} className="lg:col-span-12 xl:col-span-4">
            {split.bookings > 0 ? <><p className="mb-2 text-[13px]">Ланд үнэ бичсэн {split.bookings} бүртгэл, борлуулалт <strong className="tabular-nums">{formatMoney(split.sales)}₮</strong></p><SplitBar tall land={split.land} cost={split.cost} profit={split.profit} /></>
              : <p className="text-[13px]">Ланд үнэ бичихэд эндээс ашиг харагдана.</p>}
            {split.noLand > 0 && (
              <button type="button" onClick={() => onPick("noland", { by: "leave", from: today, to: null, name: "явах аялал" })} className={cx("mt-4 flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-[13px] hover:brightness-95", toneClass("paleYellow"))}>
                <span className="flex-1"><strong>{split.noLand} бүртгэлд ланд үнэ бичээгүй.</strong> Тэдний {formatMoney(split.noLandSales)}₮ энд ороогүй. Бичих</span><Icons.chevronRight size={15} />
              </button>
            )}
            {debts.length > 0 && (
              <div className="mt-4 border-t border-line pt-3">
                <h3 className="mb-1 text-[14px] font-bold">Аль ландад төлөх вэ</h3>
                <ul className="-mx-2 divide-y divide-line text-[13px]">
                  {debts.slice(0, 5).map((debt) => (
                    <li key={debt.key}><button type="button" onClick={() => onPick("land", { by: "company", from: debt.key, to: null, name: `төлөх ланд: ${debt.company || "компани бичээгүй"}` })} className="flex min-h-9 w-full items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-surface-sunken">
                      <span className="min-w-0 flex-1 truncate font-medium">{debt.company || "Компани бичээгүй"}</span><span className="shrink-0">{debt.bookings} бүртгэл</span><strong className="w-24 shrink-0 text-right tabular-nums">{formatMoney(debt.left)}₮</strong>
                    </button></li>
                  ))}
                </ul>
                {debts.length > 5 && <button type="button" className={LINK} onClick={() => onFilter("land")}>Бусад {debts.length - 5} компани</button>}
              </div>
            )}
          </Panel>
        )}

        <Panel title={measure === "people" ? "Аялагчдын тоо, явах сараар" : "Борлуулалт, явах сараар"} className="lg:col-span-12" aside={(
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
            <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-brand" />Дууссан сар</span>
            <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px] bg-[#6fb3ac]" />Захиалга нэмэгдсээр байгаа</span>
            <span className="flex items-center gap-1.5"><span aria-hidden="true" className="h-0.5 w-3.5 bg-ink" />Өмнөх оны мөн сар</span>
            <span role="group" aria-label="Юуг харуулах" className="flex rounded-sm border border-line-strong p-0.5">{([["people", "Хүн"], ["sales", "Мөнгө"]] as const).map(([key, name]) => <button key={key} type="button" aria-pressed={measure === key} onClick={() => setMeasure(key)} className={cx("h-6 rounded-[6px] px-2.5 font-semibold", measure === key ? "bg-brand text-white" : "hover:bg-surface-sunken")}>{name}</button>)}</span>
          </span>)}>
          <div className="pointer-events-none -mt-20 overflow-x-auto pt-20"><div className="pointer-events-auto min-w-[36rem]">
            <Bars label={measure === "people" ? "Аялагчдын тоо, явах сараар" : "Борлуулалт, явах сараар"} height={170} format={measure === "people" ? String : (value) => String(Math.round(value / 1_000_000))} bars={months.map((month, index) => ({
              key: month.month, name: `${Number(month.month.slice(5))}-р сар`, note: index === 0 || month.month.endsWith("-01") ? month.month.slice(0, 4) : "", value: measure === "people" ? month.people : month.sales, before: measure === "people" ? month.peopleBefore : month.salesBefore, tone: month.open ? "open" as const : "brand" as const,
              tip: <><strong className="block tabular-nums">{inMeasure(month.people, month.sales)}</strong>{monthLabel(month.month)}{month.open && ", захиалга нэмэгдсээр байна"}<span className="block tabular-nums">Өмнөх онд {inMeasure(month.peopleBefore, month.salesBefore)}</span></>,
              says: `${monthLabel(month.month)}: ${inMeasure(month.people, month.sales)}, өмнөх онд ${inMeasure(month.peopleBefore, month.salesBefore)}`,
              onPress: month.people || month.sales ? () => onPick("all", { by: "leave", from: `${month.month}-01`, to: lastDay(month.month), name: `${month.open ? "Явах" : "Явсан"} сар: ${monthLabel(month.month)}` }) : null,
            }))} />
          </div></div>
          <p className="mt-2 text-[12px]">{measure === "sales" && "Сая төгрөгөөр. "}Цуцалсан нь ороогүй. Өмнөх оных хуучин Excel, гэрээнд бичигдсэнээр: дутуу байж болно.</p>
        </Panel>
      </div>
    </div>
  );
}
