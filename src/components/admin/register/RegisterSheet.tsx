import { Fragment, memo, useEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { cx, Icons } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { inFilter, landPeopleChanged, listDay, partyText, peopleOf, stateText, tonesOf, totalsOf, type BookingMoney } from "@/lib/register/money";
import { peopleState } from "@/lib/register/people";
import type { Booking } from "@/lib/register/types";
import { bandDay, hasDraft, shortDay, toneClass } from "./registerUi";

export type Row = { booking: Booking; money: BookingMoney };

/** Widths in pixels at 100 %, each wide enough for the longest thing written there: an amount cut short reads as another amount. The trip and the note share what room is left. */
type Column = { name: string; full?: string; width: number; grows?: boolean; right?: boolean; center?: boolean };
const COLUMNS: Column[] = [
  { name: "Нэр", width: 168 }, { name: "Утас", width: 84 }, { name: "Аялал", width: 180, grows: true }, { name: "Хүн", full: "Хүн: т = том хүн, х = хүүхэд, н = нярай", width: 76 },
  { name: "Паспорт", width: 66, center: true }, { name: "Тариф", width: 132 }, { name: "Нийт", width: 96, right: true }, { name: "Төлсөн", width: 104, right: true }, { name: "Үлдэгдэл", width: 108, right: true },
  { name: "Төлөх өдөр", width: 108 }, { name: "Батал.", full: "Баталгаажсан", width: 50, center: true }, { name: "Тэмдэглэл", width: 180, grows: true },
];
const OWNER_COLUMNS: Column[] = [
  { name: "Ланд", full: "Ланд компани", width: 80 }, { name: "Ланд үнэ", width: 98, right: true }, { name: "Ланд төлсөн", width: 96, right: true }, { name: "Бусад зардал", width: 98, right: true }, { name: "Ашиг", width: 98, right: true },
];
const NUMBERS = 38;
const columnsOf = (ownerView: boolean) => (ownerView ? [...COLUMNS, ...OWNER_COLUMNS] : COLUMNS);
/** How wide the sheet is at 100 %, for «Багтаах». */
export const sheetWidth = (ownerView: boolean): number => columnsOf(ownerView).reduce((sum, column) => sum + column.width, NUMBERS);

const cell = "h-[26px] truncate border-b border-r border-line px-1.5";
export const headCell = "sticky top-0 z-10 h-[28px] truncate border-b border-r border-line-strong bg-[#dce9f9] px-1.5 text-left text-[12px] font-bold";
/** More to read by pointing at it: the corner mark an Excel cell with a comment has. */
const MORE = "bg-[linear-gradient(225deg,var(--color-brand)_4px,transparent_4.5px)]";
const signed = (amount: number, name: string) => `${amount > 0 ? "+" : "−"}${formatMoney(Math.abs(amount))} ${name}`;

/** The whole sentence is in the tip and in the side panel. */
const SHORT: Record<string, string> = { contract_deleted: "Гэрээ устсан", no_price: "Үнэ алга", no_day: "Өдөр шалгах", wrong_day: "Өдөр шалгах" };
/** «3т 1х», as the boss writes it. */
const partyShort = ({ facts }: Booking) => [facts.adults && `${facts.adults}т`, facts.children && `${facts.children}х`, facts.infants && `${facts.infants}н`].filter(Boolean).join(" ");

function Cell({ children, className, title, more, tone }: { children?: ReactNode; className?: string; title?: string; more?: boolean; tone?: string }) {
  return <td title={title || undefined} className={cx(cell, tone, more && MORE, className)}>{children}</td>;
}

const SheetRow = memo(function SheetRow({ booking, sums, number, selected, tabbable, unsaved, ownerView, shots, onOpen }: { booking: Booking; sums: BookingMoney; number: number; selected: boolean; /** The one line the Tab key stops at; the arrows go on from there. */ tabbable: boolean; /** A land price typed and not saved. */ unsaved: boolean; ownerView: boolean; shots: number; onOpen: (id: string) => void }) {
  const { facts, entries } = booking;
  const tones = tonesOf(sums);
  const rowTone = toneClass(tones.row);
  const payments = entries.filter((entry) => entry.kind === "payment");
  const extras = [...facts.adjustments.map((extra) => `${signed(extra.amount, extra.name)} (гэрээнд орсон)`), ...entries.filter((entry) => entry.kind === "extra").map((entry) => signed(entry.amount, entry.name))];
  const costs = entries.filter((entry) => entry.kind === "cost");
  const people = peopleState(booking);
  const awaited = inFilter(sums, "people");
  const passportNotes = awaited ? [people.missing > 0 && `${people.missing} хүний паспорт дутуу`, people.grave > 0 && `Шалгах ${people.grave}`, people.ask > 0 && "Энэ аялалд хамаарах эсэхийг сонгох паспорт байна", people.extra > 0 && `Гэрээнээс ${people.extra} хүн илүү`].filter(Boolean).join("\n") : "";
  const state = sums.phase === "gone" && !sums.away && !sums.problem || sums.phase === "history" ? "" : stateText(sums);
  const due = sums.owed > 0 && sums.due ? `${shortDay(sums.due)}${sums.overdue ? " хэтэрсэн" : ""}` : "";
  const land = toneClass(tones.land), miscounted = ownerView && landPeopleChanged(booking);
  const pinned = rowTone || "bg-surface group-hover:bg-brand-soft";
  return (
    <tr onClick={(event) => { onOpen(booking.id); event.currentTarget.querySelector<HTMLElement>("[data-row]")?.focus({ preventScroll: true }); }} aria-selected={selected}
      className={cx("group cursor-pointer", rowTone || "hover:bg-brand-soft", booking.cancelled && "line-through", selected && "[&>*]:shadow-[inset_0_2px_0_var(--color-brand),inset_0_-2px_0_var(--color-brand)]")}>
      <td className={cx(cell, "sticky left-0 z-[5] border-line-strong text-center text-[11px] tabular-nums", selected ? "bg-brand font-bold text-white" : "bg-surface-sunken")}>{number}</td>
      <th scope="row" title={[facts.customer, booking.channel].filter(Boolean).join(" · ")} className={cx(cell, "sticky left-[38px] z-[5] border-r-line-strong text-left font-semibold", pinned)}>
        <button type="button" data-row={booking.id} tabIndex={tabbable ? 0 : -1} className="block w-full truncate text-left outline-offset-[-1px]">{facts.customer}</button>
      </th>
      <Cell className="tabular-nums" title={facts.phone}>{facts.phone}</Cell>
      <Cell title={facts.trip}>{facts.trip}</Cell>
      <Cell title={partyText(facts)}>{partyShort(booking)}</Cell>
      <Cell className="text-center tabular-nums" title={passportNotes} more={Boolean(passportNotes)} tone={awaited ? toneClass(people.missing ? "pink" : people.complete ? "green" : "paleYellow") : ""}>
        {people.need > 0 && (awaited || booking.people.length > 0) && `${people.passports}/${people.need}`}{awaited && people.grave > 0 && <strong className="text-danger"> !</strong>}{awaited && people.ask > 0 && <strong> ?</strong>}
      </Cell>
      <Cell className="tabular-nums" more={facts.fares.length > 1} title={facts.fares.map((fare) => `${fare.count} × ${formatMoney(fare.price)}`).join("\n")}>
        {facts.fares[0] && `${facts.fares[0].count} × ${formatMoney(facts.fares[0].price)}`}{facts.fares.length > 1 && <span className="ml-1.5 rounded bg-surface-sunken px-1 text-[11px]">+{facts.fares.length - 1}</span>}
      </Cell>
      <Cell className="text-right tabular-nums" more={extras.length > 0} title={[formatMoney(sums.total), ...extras].join("\n")}>{sums.problem === "no_price" ? "—" : formatMoney(sums.total)}</Cell>
      <Cell className="text-right tabular-nums" tone={toneClass(tones.paid)} more={payments.length > 1} title={payments.map((entry) => `${shortDay(entry.day)}: ${formatMoney(entry.amount)}${entry.name ? ` ${entry.name}` : ""}`).join("\n")}>
        {shots > 0 && <span role="img" aria-label={`Бүртгээгүй шилжүүлгийн зураг ${shots}`} title={`Бүртгээгүй шилжүүлгийн зураг ${shots}`} className="float-left mt-[3px] text-brand"><Icons.image size={14} /></span>}
        {sums.paid ? formatMoney(sums.paid) : ""}
      </Cell>
      <Cell className="text-right font-semibold tabular-nums" tone={toneClass(tones.balance)} title={sums.balance < 0 ? `Илүү төлсөн: ${formatMoney(-sums.balance)}` : formatMoney(sums.balance)}>
        {sums.problem || sums.phase === "cancelled" || (sums.phase === "history" && sums.balance > 0) ? "—" : sums.balance < 0 ? `Илүү ${formatMoney(-sums.balance)}` : formatMoney(sums.balance)}
      </Cell>
      <Cell className={cx("tabular-nums", (sums.overdue || sums.problem) && "font-semibold text-danger")} more={Boolean(due && state)} title={[due, state].filter(Boolean).join(" · ")}>{due || SHORT[sums.problem ?? ""] || state}</Cell>
      <Cell className="text-center" tone={toneClass(tones.confirmed)}>{sums.confirmed && <span aria-label="Баталгаажсан">✓</span>}</Cell>
      <Cell title={booking.note}>{booking.note}</Cell>
      {ownerView && (
        <>
          <Cell title={booking.land?.company}>{booking.land?.company}</Cell>
          <Cell className="text-right tabular-nums" tone={land} more={unsaved} title={[sums.land ? formatMoney(sums.land) : "", unsaved && "Ланд үнийг бичээд хадгалаагүй байна"].filter(Boolean).join("\n")}>{unsaved && <strong className="text-danger">! </strong>}{sums.land ? formatMoney(sums.land) : ""}</Cell>
          <Cell className="text-right tabular-nums" tone={land}>{sums.landPaid ? formatMoney(sums.landPaid) : ""}</Cell>
          <Cell className="text-right tabular-nums" more={costs.length > 0} title={costs.map((entry) => `${entry.name} ${formatMoney(entry.amount)}`).join("\n")}>{costs.length > 0 && formatMoney(sums.cost)}</Cell>
          <Cell className={cx("text-right font-semibold tabular-nums", sums.profit !== null && sums.profit < 0 && "text-danger")} more={miscounted} title={[sums.profit === null ? "" : formatMoney(sums.profit), miscounted && "Хүний тоо өөрчлөгдсөн: ланд үнийг шалгана уу"].filter(Boolean).join("\n")}>{miscounted && <strong className="text-danger">! </strong>}{sums.profit === null ? "—" : formatMoney(sums.profit)}</Cell>
        </>
      )}
    </tr>
  );
});

/** Which trips leave on the day, when it is more than one, and how many people on each. */
function tripsOf(bookings: Booking[]): Array<{ name: string; people: number }> {
  const trips = new Map<string, { name: string; people: number }>();
  for (const { facts } of bookings) {
    const key = facts.trip.toLowerCase();
    trips.set(key, { name: trips.get(key)?.name ?? (facts.trip || "Нэргүй аялал"), people: (trips.get(key)?.people ?? 0) + peopleOf(facts) });
  }
  return trips.size > 1 ? [...trips.values()].sort((a, b) => b.people - a.people) : [];
}

/** One departure day: how many of those listed leave and their sums; beside it everybody who leaves that day, whatever is searched for. */
function Band({ day, today, rows, leaving, ownerView, busy, onPeople }: { day: string; today: string; rows: Row[]; leaving: Booking[]; ownerView: boolean; busy: boolean; onPeople: (day: string) => void }) {
  const totals = totalsOf(rows);
  const trips = day ? tripsOf(leaving) : [];
  // More names than this would leave a letter or two of each.
  const few = trips.length > 3 ? 2 : 3;
  const people = leaving.reduce((sum, booking) => sum + peopleOf(booking.facts), 0);
  const live = rows.filter(({ money }) => money.phase !== "cancelled" && money.problem !== "contract_deleted");
  const band = "h-[26px] truncate border-b border-line-strong bg-[#eaf1fb] px-1.5 text-[12px] font-bold";
  const sum = (amount: number) => <td className={cx(band, "text-right tabular-nums")}>{amount ? formatMoney(amount) : ""}</td>;
  return (
    <tr>
      <th scope="rowgroup" colSpan={2} className={cx(band, "sticky left-0 z-[5] text-left")}>{day ? <>{bandDay(day, today)}{totals.people > 0 && ` · ${totals.people} хүн`}</> : "Явах өдрийг шалгах"}</th>
      <td colSpan={5} title={trips.map((trip) => `${trip.name}: ${trip.people} хүн`).join("\n")} className={cx(band, "font-medium")}>
        <span className="flex items-center gap-3">
          {day !== "" && leaving.some((booking) => booking.people.length) && <button type="button" disabled={busy} title="Зорчигчдын жагсаалтыг Excel-ээр татах" className="shrink-0 font-semibold text-brand underline-offset-2 hover:underline" onClick={() => onPeople(day)}>Зорчигчдын Excel</button>}
          {day !== "" && people !== totals.people && people > 0 && <span className="shrink-0">Тэр өдөр нийт {people} хүн</span>}
          {trips.slice(0, few).map((trip) => <span key={trip.name} className="flex min-w-0"><span className="truncate">{trip.name}</span><strong className="ml-1 shrink-0 tabular-nums">{trip.people}</strong></span>)}
          {trips.length > few && <span className="shrink-0">бусад {trips.length - few} аялал <strong className="tabular-nums">{trips.slice(few).reduce((sum, trip) => sum + trip.people, 0)}</strong></span>}
        </span>
      </td>
      {sum(totals.total)}{sum(totals.paid)}{sum(totals.owed)}
      <td colSpan={ownerView ? 4 : 3} className={band} />
      {ownerView && <>{sum(live.reduce((all, row) => all + row.money.land, 0))}{sum(live.reduce((all, row) => all + row.money.landPaid, 0))}{sum(live.reduce((all, row) => all + row.money.cost, 0))}<td title={totals.noLand > 0 ? `${totals.noLand} бүртгэлд ланд үнэ бичээгүй тул ороогүй` : undefined} className={cx(band, "text-right tabular-nums", totals.noLand > 0 && MORE)}>{totals.profit ? `${formatMoney(totals.profit)}${totals.noLand > 0 ? "*" : ""}` : ""}</td></>}
    </tr>
  );
}

/** The scrolling area. Ctrl and the wheel zoom it, as in Excel; a trackpad sends many small steps, gathered into one. */
export function ZoomArea({ area, onStep, children }: { area: RefObject<HTMLDivElement | null>; onStep: (direction: 1 | -1) => void; children: ReactNode }) {
  const step = useRef(onStep);
  useEffect(() => { step.current = onStep; });
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    let gathered = 0;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      gathered += event.deltaY;
      if (Math.abs(gathered) < 40) return;
      step.current(gathered < 0 ? 1 : -1);
      gathered = 0;
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [area]);
  return <div ref={area} className="scroll-area min-h-0 flex-1 overflow-auto bg-surface">{children}</div>;
}

/** Every customer on one line, by departure day, as in the boss's Excel. */
export function RegisterSheet({ rows, all, today, openId, ownerView, zoom, busy, shotsOf, onOpen, onClose, onPeople }: {
  rows: Row[];
  /** The whole register, for how many leave on a day. */
  all: Row[];
  today: string;
  openId: string | null;
  ownerView: boolean;
  zoom: number;
  busy: boolean;
  shotsOf: Map<string, unknown[]>;
  onOpen: (id: string) => void;
  onClose: () => void;
  onPeople: (day: string) => void;
}) {
  const groups: Array<{ day: string; from: number; rows: Row[] }> = [];
  rows.forEach((row, index) => {
    const day = listDay(row.booking), last = groups.at(-1);
    if (last && last.day === day) last.rows.push(row); else groups.push({ day, from: index, rows: [row] });
  });
  const leavingOn = new Map<string, Booking[]>();
  for (const { booking } of all) if (!booking.cancelled && !booking.contractDeleted) leavingOn.set(listDay(booking), [...(leavingOn.get(listDay(booking)) ?? []), booking]);

  const tabStop = rows.some(({ booking }) => booking.id === openId) ? openId : rows[0]?.booking.id;

  /** The arrows go from customer to customer; with the side panel open it follows, and Enter goes into it. */
  function onKeyDown(event: KeyboardEvent<HTMLTableElement>) {
    if (event.key === "Escape" && openId) return onClose();
    if (event.key === "Enter" && openId && (event.target as HTMLElement).dataset.row === openId) {
      event.preventDefault();
      return document.querySelector<HTMLElement>("#register-panel input")?.focus();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-row]")];
    const next = buttons[buttons.indexOf(event.target as HTMLButtonElement) + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next || !(event.target as HTMLElement).dataset.row) return;
    event.preventDefault();
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (openId) onOpen(next.dataset.row!);
  }

  return (
    <table onKeyDown={onKeyDown} style={{ zoom: zoom / 100, minWidth: sheetWidth(ownerView) }} className="w-full table-fixed border-separate [--sheet-name:168px] max-md:[--sheet-name:130px] border-spacing-0 text-[13px] leading-[18px] text-ink [&_button[data-row]]:scroll-mt-16 [&_button[data-row]]:scroll-mb-4">
      <colgroup>
        <col style={{ width: NUMBERS }} />
        {columnsOf(ownerView).map((column) => <col key={column.name} style={column.grows ? undefined : { width: column.name === "Нэр" ? "var(--sheet-name)" : column.width }} />)}
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className={cx(headCell, "left-0 z-20 text-center")}><span className="sr-only">Дугаар</span>№</th>
          {columnsOf(ownerView).map((column, index) => (
            <th key={column.name} scope="col" title={column.full ?? column.name} className={cx(headCell, column.right && "text-right", column.center && "text-center", index === 0 && "left-[38px] z-20")}>{column.name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <Fragment key={`${group.day}:${group.from}`}>
            <Band day={group.day} today={today} rows={group.rows} leaving={leavingOn.get(group.day) ?? []} ownerView={ownerView} busy={busy} onPeople={onPeople} />
            {group.rows.map(({ booking, money }, index) => <SheetRow key={booking.id} booking={booking} sums={money} number={group.from + index + 1} selected={openId === booking.id} tabbable={tabStop === booking.id} unsaved={ownerView && hasDraft(`${booking.id}:land-price`)} ownerView={ownerView} shots={shotsOf.get(booking.id)?.length ?? 0} onOpen={onOpen} />)}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}
