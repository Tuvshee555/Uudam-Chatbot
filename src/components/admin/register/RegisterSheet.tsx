import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from "react";
import { copyText } from "@/components/admin/CustomerDocumentCard";
import { cx, Icons } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { inFilter, landPeopleChanged, listDay, partyText, peopleOf, stateText, tonesOf, totalsOf, type BookingMoney } from "@/lib/register/money";
import { insuranceOf } from "@/lib/register/insurance";
import { consentOf, peopleState } from "@/lib/register/people";
import type { Booking } from "@/lib/register/types";
import { draftKeys, isEditable, RegisterCell, startCell, type ColumnKey } from "./RegisterCell";
import { bandDay, hasDraft, shortDay, toneClass, useDraftMarks, type AddEntry, type Change } from "./registerUi";

export type Row = { booking: Booking; money: BookingMoney };

/** Widths in pixels at 100 %, each wide enough for the longest thing written there: an amount cut short reads as another amount. The trip and the note share what room is left. */
type Column = { key: ColumnKey; name: string; full?: string; width: number; grows?: boolean; right?: boolean; center?: boolean };
const COLUMNS: Column[] = [
  { key: "name", name: "Нэр", width: 168 }, { key: "phone", name: "Утас", width: 84 }, { key: "trip", name: "Аялал", width: 170, grows: true }, { key: "party", name: "Хүн", full: "Хүн: т = том хүн, х = хүүхэд, н = нярай", width: 76 },
  { key: "passport", name: "Паспорт", width: 66, center: true }, { key: "fare", name: "Тариф", width: 132 }, { key: "total", name: "Нийт", width: 96, right: true }, { key: "paid", name: "Төлсөн", width: 104, right: true },
  { key: "paidOn", name: "Төлсөн өдөр", full: "Урьдчилгаа, төлбөр орсон өдрүүд", width: 116 }, { key: "balance", name: "Үлдэгдэл", width: 108, right: true },
  { key: "due", name: "Төлөх өдөр", width: 108 }, { key: "confirmed", name: "Батал.", full: "Баталгаажсан", width: 50, center: true }, { key: "state", name: "Төлөв", width: 106 }, { key: "note", name: "Тэмдэглэл", width: 160, grows: true },
];
const OWNER_COLUMNS: Column[] = [
  { key: "company", name: "Ланд", full: "Ланд компани", width: 80 }, { key: "land", name: "Ланд үнэ", width: 98, right: true }, { key: "landPaid", name: "Ланд төлсөн", width: 96, right: true }, { key: "cost", name: "Бусад зардал", width: 98, right: true }, { key: "costName", name: "Зардлын нэр", width: 130 }, { key: "profit", name: "Ашиг", width: 98, right: true },
];
/** Worked out from what is written elsewhere, so nothing can be typed there. */
const WORKED = new Set<ColumnKey>(["balance", "state", "profit", "passport"]);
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

const typed = <strong title="Бичээд хадгалаагүй байна" className="text-danger">! </strong>;

type CellProps = { id: string; col: ColumnKey; editing: ColumnKey | null; children?: ReactNode; className?: string; title?: string; more?: boolean; tone?: string };
/** One cell. The keyboard's own focus is the selected cell, so moving about draws nothing again. */
function Cell({ id, col, editing, children, className, title, more, tone }: CellProps) {
  return (
    <td title={title || undefined} data-col={col} data-cell={`${id}:${col}`} tabIndex={-1}
      className={cx(cell, tone, more && MORE, isEditable(col) && "cursor-cell hover:!shadow-[inset_0_0_0_1px_var(--color-brand)]", "focus:outline-2 focus:outline-offset-[-2px] focus:outline-brand", editing === col && "outline-2 outline-offset-[-2px] outline-brand", className)}>{children}</td>
  );
}
/** «12/3, 12/20»: the days the money came in. Most of the old Excel's amounts have none. */
function paidDays(days: Array<string | null>): string {
  const known = days.filter((day): day is string => day !== null).sort();
  return known.length ? [known.slice(0, 2).map(shortDay).join(", "), known.length > 2 && `+${known.length - 2}`].filter(Boolean).join(" ") : days.length ? "өдөр?" : "";
}

const SheetRow = memo(function SheetRow({ booking, sums, number, selected, tabbable, unsaved, editing, ownerView, shots }: { booking: Booking; sums: BookingMoney; number: number; selected: boolean; /** The one line the Tab key stops at; the arrows go on from there. */ tabbable: boolean; /** The columns with something typed and not saved, as one word. */ unsaved: string; editing: ColumnKey | null; ownerView: boolean; shots: number }) {
  const { facts, entries } = booking;
  const tones = tonesOf(sums);
  const rowTone = toneClass(tones.row);
  const payments = entries.filter((entry) => entry.kind === "payment");
  const extras = [...facts.adjustments.map((extra) => `${signed(extra.amount, extra.name)} (гэрээнд орсон)`), ...entries.filter((entry) => entry.kind === "extra").map((entry) => signed(entry.amount, entry.name))];
  const costs = entries.filter((entry) => entry.kind === "cost");
  const people = peopleState(booking);
  const awaited = inFilter(sums, "people");
  const unaccompanied = awaited ? booking.people.filter((person) => consentOf(person, booking)?.settled === false).length : 0;
  const passportNotes = awaited ? [people.missing > 0 && `${people.missing} хүний паспорт дутуу`, people.grave > 0 && `Шалгах ${people.grave}`, people.ask > 0 && "Энэ аялалд хамаарах эсэхийг сонгох паспорт байна", people.extra > 0 && `Гэрээнээс ${people.extra} хүн илүү`, unaccompanied > 0 && `Итгэмжлэл шалгах ${unaccompanied} хүүхэд`].filter(Boolean).join("\n") : "";
  const state = SHORT[sums.problem ?? ""] || stateText(sums);
  const waits = (col: ColumnKey) => unsaved.split(" ").includes(col) && typed;
  const at = { id: booking.id, editing };
  const due = sums.owed > 0 && sums.due ? `${shortDay(sums.due)}${sums.overdue ? " хэтэрсэн" : ""}` : "";
  const land = toneClass(tones.land), miscounted = ownerView && landPeopleChanged(booking);
  const pinned = rowTone || "bg-surface group-hover:bg-brand-soft";
  return (
    <tr data-id={booking.id} aria-selected={selected}
      className={cx("group cursor-pointer", rowTone || "hover:bg-brand-soft", booking.cancelled && "line-through", selected && "[&>*]:shadow-[inset_0_2px_0_var(--color-brand),inset_0_-2px_0_var(--color-brand)]")}>
      <td className={cx(cell, "sticky left-0 z-[5] border-line-strong text-center text-[11px] tabular-nums", selected ? "bg-brand font-bold text-white" : "bg-surface-sunken")}>{number}</td>
      <th scope="row" data-col="name" title={[facts.customer, booking.channel].filter(Boolean).join(" · ")} className={cx(cell, "sticky left-[38px] z-[5] border-r-line-strong text-left font-semibold", pinned)}>
        <button type="button" data-row={booking.id} tabIndex={tabbable ? 0 : -1} className="block w-full truncate text-left outline-offset-[-1px]">{facts.customer}</button>
      </th>
      <Cell {...at} col="phone" className="tabular-nums" title={facts.phone}>{facts.phone}</Cell>
      <Cell {...at} col="trip" title={facts.trip}>{facts.trip}</Cell>
      <Cell {...at} col="party" title={partyText(facts)}>{partyShort(booking)}</Cell>
      <Cell {...at} col="passport" className="text-center tabular-nums" title={passportNotes} more={Boolean(passportNotes)} tone={awaited ? toneClass(people.missing ? "pink" : people.complete ? "green" : "paleYellow") : ""}>
        {people.need > 0 && (awaited || booking.people.length > 0) && `${people.passports}/${people.need}`}{awaited && people.grave > 0 && <strong className="text-danger"> !</strong>}{awaited && people.ask > 0 && <strong> ?</strong>}
      </Cell>
      <Cell {...at} col="fare" className="tabular-nums" more={facts.fares.length > 1} title={facts.fares.map((fare) => `${fare.count} × ${formatMoney(fare.price)}`).join("\n")}>
        {facts.fares[0] && `${facts.fares[0].count} × ${formatMoney(facts.fares[0].price)}`}{facts.fares.length > 1 && <span className="ml-1.5 rounded bg-surface-sunken px-1 text-[11px]">+{facts.fares.length - 1}</span>}
      </Cell>
      <Cell {...at} col="total" className="text-right tabular-nums" more={extras.length > 0} title={[formatMoney(sums.total), ...extras].join("\n")}>{waits("total")}{sums.problem === "no_price" ? "—" : formatMoney(sums.total)}</Cell>
      <Cell {...at} col="paid" className="text-right tabular-nums" tone={toneClass(tones.paid)} more={payments.length > 1} title={payments.map((entry) => `${shortDay(entry.day)}: ${formatMoney(entry.amount)}${entry.name ? ` ${entry.name}` : ""}`).join("\n")}>
        {shots > 0 && <span role="img" aria-label={`Бүртгээгүй шилжүүлгийн зураг ${shots}`} title={`Бүртгээгүй шилжүүлгийн зураг ${shots}`} className="float-left mt-[3px] text-brand"><Icons.image size={14} /></span>}
        {waits("paid")}{sums.paid ? formatMoney(sums.paid) : ""}
      </Cell>
      <Cell {...at} col="paidOn" className="tabular-nums" tone={toneClass(tones.paid)} title={payments.map((entry) => `${entry.day ? shortDay(entry.day) : "өдөр бичигдээгүй"}: ${formatMoney(entry.amount)}`).join("\n")}>{waits("paidOn")}{sums.phase === "history" && payments.every((entry) => !entry.day) ? "" : paidDays(payments.map((entry) => entry.day))}</Cell>
      <Cell {...at} col="balance" className="text-right font-semibold tabular-nums" tone={toneClass(tones.balance)} title={sums.balance < 0 ? `Илүү төлсөн: ${formatMoney(-sums.balance)}` : formatMoney(sums.balance)}>
        {sums.problem || sums.phase === "cancelled" || (sums.phase === "history" && sums.balance > 0) ? "—" : sums.balance < 0 ? `Илүү ${formatMoney(-sums.balance)}` : formatMoney(sums.balance)}
      </Cell>
      <Cell {...at} col="due" className={cx("tabular-nums", sums.overdue && "font-semibold text-danger")} title={due}>{waits("due")}{due}</Cell>
      <Cell {...at} col="confirmed" className="text-center" tone={toneClass(tones.confirmed)}>{sums.confirmed && <span aria-label="Баталгаажсан">✓</span>}</Cell>
      <Cell {...at} col="state" className={cx(sums.problem && "font-semibold text-danger")} title={stateText(sums)}>{state}</Cell>
      <Cell {...at} col="note" title={booking.note}>{waits("note")}{booking.note}</Cell>
      {ownerView && (
        <>
          <Cell {...at} col="company" title={booking.land?.company}>{booking.land?.company}</Cell>
          <Cell {...at} col="land" className="text-right tabular-nums" tone={land} title={sums.land ? formatMoney(sums.land) : ""}>{waits("land")}{sums.land ? formatMoney(sums.land) : ""}</Cell>
          <Cell {...at} col="landPaid" className="text-right tabular-nums" tone={land}>{waits("landPaid")}{sums.landPaid ? formatMoney(sums.landPaid) : ""}</Cell>
          <Cell {...at} col="cost" className="text-right tabular-nums">{waits("cost")}{costs.length > 0 && formatMoney(sums.cost)}</Cell>
          <Cell {...at} col="costName" more={costs.length > 1} title={costs.map((entry) => `${entry.name}: ${formatMoney(entry.amount)}`).join("\n")}>{costs.map((entry) => entry.name).filter(Boolean).join(", ")}</Cell>
          <Cell {...at} col="profit" className={cx("text-right font-semibold tabular-nums", sums.profit !== null && sums.profit < 0 && "text-danger")} more={miscounted} title={[sums.profit === null ? "" : formatMoney(sums.profit), miscounted && "Хүний тоо өөрчлөгдсөн: ланд үнийг шалгана уу"].filter(Boolean).join("\n")}>{miscounted && <strong className="text-danger">! </strong>}{sums.profit === null ? "—" : formatMoney(sums.profit)}</Cell>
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
function Band({ day, today, rows, leaving, ownerView, busy, onPeople, onInsure }: { day: string; today: string; rows: Row[]; leaving: Booking[]; ownerView: boolean; busy: boolean; onPeople: (day: string) => void; onInsure: (day: string) => void }) {
  const totals = totalsOf(rows);
  const trips = day ? tripsOf(leaving) : [];
  // More names than this would leave a letter or two of each.
  const few = trips.length > 3 ? 2 : 3;
  const people = leaving.reduce((sum, booking) => sum + peopleOf(booking.facts), 0);
  const insurance = day >= today ? (leaving.length ? leaving : rows.map((row) => row.booking)).map(insuranceOf) : [];
  const live = rows.filter(({ booking, money }) => money.phase !== "cancelled" && !booking.contractDeleted);
  const band = "h-[26px] truncate border-b border-line-strong bg-[#eaf1fb] px-1.5 text-[12px] font-bold";
  const sum = (amount: number) => <td className={cx(band, "text-right tabular-nums")}>{amount ? formatMoney(amount) : ""}</td>;
  return (
    <tr>
      <th scope="rowgroup" colSpan={2} className={cx(band, "sticky left-0 z-[5] text-left")}>{day ? <>{bandDay(day, today)}{totals.people > 0 && ` · ${totals.people} хүн`}</> : "Явах өдрийг шалгах"}</th>
      <td colSpan={5} title={trips.map((trip) => `${trip.name}: ${trip.people} хүн`).join("\n")} className={cx(band, "font-medium")}>
        <span className="flex items-center gap-3">
          {day !== "" && leaving.some((booking) => booking.people.length) && <button type="button" disabled={busy} title="Зорчигчдын жагсаалтыг Excel-ээр татах" className="shrink-0 font-semibold text-brand underline-offset-2 hover:underline" onClick={() => onPeople(day)}>Зорчигчдын Excel</button>}
          {insurance.length > 0 && <button type="button" title="Даатгалд илгээх жагсаалт. Тоо: илгээсэн, даатгуулсан хүн / нийт" className="shrink-0 font-semibold text-brand underline-offset-2 hover:underline" onClick={() => onInsure(day)}>Даатгал <span className="tabular-nums">{insurance.reduce((sum, item) => sum + item.sent + item.done, 0)}/{insurance.reduce((sum, item) => sum + item.need, 0)}</span></button>}
          {day !== "" && people !== totals.people && people > 0 && <span className="shrink-0">Тэр өдөр нийт {people} хүн</span>}
          {trips.slice(0, few).map((trip) => <span key={trip.name} className="flex min-w-0"><span className="truncate">{trip.name}</span><strong className="ml-1 shrink-0 tabular-nums">{trip.people}</strong></span>)}
          {trips.length > few && <span className="shrink-0">бусад {trips.length - few} аялал <strong className="tabular-nums">{trips.slice(few).reduce((sum, trip) => sum + trip.people, 0)}</strong></span>}
        </span>
      </td>
      {sum(totals.total)}{sum(totals.paid)}<td className={band} />{sum(totals.owed)}
      <td colSpan={ownerView ? 5 : 4} className={band} />
      {ownerView && <>{sum(live.reduce((all, row) => all + row.money.land, 0))}{sum(live.reduce((all, row) => all + row.money.landPaid, 0))}{sum(live.reduce((all, row) => all + row.money.cost, 0))}<td className={band} /><td title={totals.noLand > 0 ? `${totals.noLand} бүртгэлийн ашиг ороогүй: ланд үнэ, эсвэл аялагчийн үнэ нь бичигдээгүй` : undefined} className={cx(band, "text-right tabular-nums", totals.noLand > 0 && MORE)}>{totals.profit ? `${formatMoney(totals.profit)}${totals.noLand > 0 ? "*" : ""}` : ""}</td></>}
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
export function RegisterSheet({ rows, all, today, openId, ownerView, zoom, downloading, busy, rate, companies, shotsOf, onOpen, onClose, onPeople, onInsure, onAdd, onChange, onLocked, onEditing }: {
  rows: Row[];
  /** The whole register, for how many leave on a day. */
  all: Row[];
  today: string;
  openId: string | null;
  ownerView: boolean;
  zoom: number;
  downloading: boolean;
  busy: boolean;
  rate: number;
  companies: string[];
  shotsOf: Map<string, unknown[]>;
  onOpen: (id: string) => void;
  onClose: () => void;
  onPeople: (day: string) => void;
  onInsure: (day: string) => void;
  onAdd: AddEntry;
  onChange: Change;
  /** Somebody typed on what the contract says. */
  onLocked: (booking: Booking, worked: boolean) => void;
  /** The line whose cell is open: it stays listed, and no question comes over the form, until it is closed. */
  onEditing: (id: string | null) => void;
}) {
  const [edit, setOpenCell] = useState<{ id: string; col: ColumnKey; text: string } | null>(null);
  const setEdit = (next: typeof edit) => { setOpenCell(next); onEditing(next?.id ?? null); };
  const table = useRef<HTMLTableElement>(null);
  /** The cell that was selected before this press: a second press on it opens it. */
  const before = useRef<string | null>(null);
  const finger = useRef(false);
  /** Where the keyboard is, and on which line: a line that leaves the list hands it to the one that takes its place. */
  const at = useRef<{ id: string; col: string; line: number } | null>(null);
  useDraftMarks();
  const groups: Array<{ day: string; from: number; rows: Row[] }> = [];
  rows.forEach((row, index) => {
    const day = listDay(row.booking), last = groups.at(-1);
    if (last && last.day === day) last.rows.push(row); else groups.push({ day, from: index, rows: [row] });
  });
  const leavingOn = new Map<string, Booking[]>();
  for (const { booking } of all) if (!booking.cancelled && !booking.contractDeleted) leavingOn.set(listDay(booking), [...(leavingOn.get(listDay(booking)) ?? []), booking]);

  const tabStop = rows.some(({ booking }) => booking.id === openId) ? openId : rows[0]?.booking.id;

  const lines = () => [...(table.current?.querySelectorAll<HTMLElement>("tr[data-id]") ?? [])];
  const cellOf = (line: Element | undefined, col: string) => line?.querySelector<HTMLElement>(col === "name" ? "button[data-row]" : `[data-col="${col}"]`);
  function select(target: HTMLElement | null | undefined) {
    if (!target) return;
    target.focus({ preventScroll: true });
    // Words marked earlier with the mouse are not what Ctrl+C means now.
    window.getSelection()?.removeAllRanges();
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  /** One line up or down in the same column; the side panel follows when it is open. */
  function step(id: string, col: string, by: 1 | -1, from = lines()) {
    const next = from[from.findIndex((line) => line.dataset.id === id) + by];
    if (!next) return select(cellOf(from.find((line) => line.dataset.id === id), col));
    select(cellOf(next, col));
    if (openId) onOpen(next.dataset.id!);
  }
  function begin(id: string, col: ColumnKey, text = "") {
    const row = rows.find(({ booking }) => booking.id === id);
    if (!row) return;
    if (col === "confirmed") {
      const next = !row.money.confirmed;
      return void onChange({ action: "details", bookingId: id, patch: { confirmed: next === row.money.paid > 0 ? null : next } }, undefined, true);
    }
    if (!isEditable(col)) return onLocked(row.booking, WORKED.has(col));
    startCell(row.booking, col, text, rate);
    setEdit({ id, col, text: col === "paidOn" ? text : "" });
  }

  /** One press selects, the next one on the same cell opens it for typing. What comes from the contract opens the side panel, and so does a finger on any cell. */
  function onClick(event: MouseEvent<HTMLTableElement>) {
    const target = event.target as HTMLElement, id = target.closest<HTMLElement>("tr[data-id]")?.dataset.id;
    if (!id) return;
    const col = (target.closest<HTMLElement>("[data-col]")?.dataset.col ?? "name") as ColumnKey;
    const editable = isEditable(col) && !finger.current;
    if (editable && before.current === `${id}:${col}`) return begin(id, col);
    cellOf(target.closest("tr")!, col)?.focus({ preventScroll: true });
    if (!editable || openId) onOpen(id);
  }

  /** The arrows go from cell to cell, typing opens the cell, Enter opens it or goes into the side panel. */
  function onKeyDown(event: KeyboardEvent<HTMLTableElement>) {
    const target = event.target as HTMLElement, line = target.closest<HTMLElement>("tr[data-id]");
    if (event.key === "Escape" && openId) return onClose();
    const id = line?.dataset.id, col = (target.dataset.row ? "name" : target.dataset.col) as ColumnKey | undefined;
    if (!id || !col) return;
    if ((event.ctrlKey || event.metaKey) && event.code === "KeyC" && !window.getSelection()?.toString()) return void copyText(target.innerText.trim());
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); return step(id, col, event.key === "ArrowDown" ? 1 : -1); }
    const beside = event.key === "ArrowRight" || (event.key === "Tab" && !event.shiftKey) ? 1 : event.key === "ArrowLeft" || (event.key === "Tab" && event.shiftKey) ? -1 : 0;
    if (beside) {
      const columns = columnsOf(ownerView), next = columns[columns.findIndex((column) => column.key === col) + beside];
      // Tab leaves the sheet from its first and last column, and from the name, where it came in.
      if (event.key === "Tab" && (!next || col === "name")) return;
      event.preventDefault();
      return next && select(cellOf(line!, next.key));
    }
    if (col === "name") {
      if (event.key === "Enter" && openId === id) { event.preventDefault(); document.querySelector<HTMLElement>("#register-panel input")?.focus(); }
      return;
    }
    if (event.key === "Enter" || event.key === "F2") { event.preventDefault(); return isEditable(col) ? begin(id, col) : onOpen(id); }
    if (event.key === " ") { event.preventDefault(); return col === "confirmed" ? begin(id, col) : undefined; }
    if (event.key.length !== 1 || event.repeat || col === "confirmed") return;
    event.preventDefault();
    begin(id, col, event.key);
  }
  /** Into the selected cell. The browser sends a paste to where text was last marked, which can be another line. */
  function onPaste(event: ClipboardEvent) {
    const target = document.activeElement as HTMLElement | null;
    if (!target || !table.current?.contains(target)) return;
    const id = target.closest<HTMLElement>("tr[data-id]")?.dataset.id, col = target.dataset.col as ColumnKey | undefined;
    const text = event.clipboardData?.getData("text/plain").trim();
    if (!id || !col || !text || col === "confirmed" || !isEditable(col)) return;
    event.preventDefault();
    begin(id, col, text);
  }
  const paste = useRef(onPaste);
  useEffect(() => { paste.current = onPaste; });
  useEffect(() => {
    const listen = (event: ClipboardEvent) => paste.current(event);
    document.addEventListener("paste", listen);
    return () => document.removeEventListener("paste", listen);
  }, []);
  useLayoutEffect(() => {
    const last = at.current;
    if (!last || (document.activeElement && document.activeElement !== document.body)) return;
    const all = lines(), line = all.find((item) => item.dataset.id === last.id) ?? all[Math.min(last.line, all.length - 1)];
    cellOf(line, last.col)?.focus({ preventScroll: true });
  }, [rows]);
  function onFocus(target: HTMLElement) {
    const line = target.closest<HTMLElement>("tr[data-id]"), col = target.dataset.row ? "name" : target.dataset.col;
    if (line && col) at.current = { id: line.dataset.id!, col, line: lines().indexOf(line) };
  }
  const unsavedOf = (id: string) => (columnsOf(ownerView).filter((column) => draftKeys(id, column.key).some(hasDraft)).map((column) => column.key).join(" "));
  // Also when the change just saved took the line out of what is listed.
  const edited = edit && all.find(({ booking }) => booking.id === edit.id);

  return (
    <>
    <table ref={table} role="grid" onPointerDownCapture={(event) => { finger.current = event.pointerType === "touch"; }} onMouseDownCapture={() => { before.current = (document.activeElement as HTMLElement | null)?.dataset.cell ?? null; }} onClick={onClick} onKeyDown={onKeyDown} onFocus={(event) => onFocus(event.target as HTMLElement)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) at.current = null; }} style={{ zoom: zoom / 100, minWidth: sheetWidth(ownerView) }} className="w-full table-fixed border-separate [--sheet-name:168px] max-md:[--sheet-name:130px] border-spacing-0 text-[13px] leading-[18px] text-ink [&_button[data-row]]:scroll-mt-16 [&_button[data-row]]:scroll-mb-4 [&_td[data-col]]:scroll-mb-4 [&_td[data-col]]:scroll-mt-16 [&_td[data-col]]:scroll-ml-52">
      <colgroup>
        <col style={{ width: NUMBERS }} />
        {columnsOf(ownerView).map((column) => <col key={column.key} style={column.grows ? undefined : { width: column.key === "name" ? "var(--sheet-name)" : column.width }} />)}
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className={cx(headCell, "left-0 z-20 text-center")}><span className="sr-only">Дугаар</span>№</th>
          {columnsOf(ownerView).map((column, index) => (
            <th key={column.key} scope="col" title={column.full ?? column.name} className={cx(headCell, column.right && "text-right", column.center && "text-center", index === 0 && "left-[38px] z-20")}>{column.name}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {groups.map((group) => (
          <Fragment key={group.day}>
            <Band day={group.day} today={today} rows={group.rows} leaving={leavingOn.get(group.day) ?? []} ownerView={ownerView} busy={downloading} onPeople={onPeople} onInsure={onInsure} />
            {group.rows.map(({ booking, money }, index) => <SheetRow key={booking.id} booking={booking} sums={money} number={group.from + index + 1} selected={openId === booking.id} tabbable={tabStop === booking.id} unsaved={unsavedOf(booking.id)} editing={edit?.id === booking.id ? edit.col : null} ownerView={ownerView} shots={shotsOf.get(booking.id)?.length ?? 0} />)}
          </Fragment>
        ))}
      </tbody>
    </table>
    {edit && edited && (
      <RegisterCell key={`${edit.id}:${edit.col}`} booking={edited.booking} money={edited.money} bookings={all.map((row) => row.booking)} column={edit.col} text={edit.text} today={today} rate={rate} companies={companies} busy={busy} onAdd={onAdd} onChange={onChange}
        onDone={() => { setEdit(null); step(edit.id, edit.col, 1); }}
        onClose={(to) => {
          setEdit(null);
          const columns = columnsOf(ownerView), col = to === null ? undefined : columns[columns.findIndex((column) => column.key === edit.col) + to] ?? columns.find((column) => column.key === edit.col);
          if (col) select(cellOf(lines().find((line) => line.dataset.id === edit.id), col.key));
        }} />
    )}
    </>
  );
}
