import { useEffect, useMemo, useState } from "react";
import { copyText } from "@/components/admin/CustomerDocumentCard";
import { PhotoCopy } from "@/components/admin/PhotoCopy";
import { Button, cx, Icons, Modal, useToast } from "@/components/ui";
import type { TripLength } from "@/lib/contracts/fares";
import { daysBetween, droppedOf, insuranceOf, insuranceText, insuredOn, linesOf, returnOffers, type InsuranceLine, type InsuranceState } from "@/lib/register/insurance";
import { addDays, inOrder, returnOf, returnTyped } from "@/lib/register/money";
import type { Booking } from "@/lib/register/types";
import { DayField } from "./RegisterDay";
import { bandDay, shortDay, toneClass, type Change } from "./registerUi";

const link = "font-semibold text-brand underline underline-offset-2 disabled:opacity-60";
const STATES: Record<InsuranceState, string> = { send: "Илгээх", lack: "Дутуу", sent: "Илгээсэн", done: "Даатгуулсан" };
const TONES: Record<InsuranceState, string> = { send: "", lack: toneClass("pink"), sent: toneClass("paleYellow"), done: toneClass("green") };
const keyOf = (line: InsuranceLine) => `${line.booking.id} ${line.person.key}`;
const nameOf = (line: InsuranceLine) => line.person.name || line.person.cyrillicName || "Нэр уншигдаагүй";

/** One trip of the day and the day it is back. Nothing is guessed: a day is offered, and staff press it. */
function ReturnDay({ bookings, day, options, typed, busy, onChange }: { bookings: Booking[]; day: string; options: TripLength[]; typed: Array<{ trip: string; day: string }>; busy: boolean; onChange: Change }) {
  const { trip } = bookings[0].facts;
  const back = returnOf(bookings[0])!;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const people = bookings.reduce((sum, booking) => sum + insuranceOf(booking).need, 0);
  const offers = useMemo(() => returnOffers(trip, day, options, typed), [trip, day, options, typed]);
  async function save(next: string | null) {
    if (!next) return setError(`Ирэх өдрийг ${shortDay(day)}-аас хойш, ${shortDay(addDays(day, 7))} гэж бичнэ үү.`);
    if (await onChange({ action: "returnDay", bookingIds: bookings.map((booking) => booking.id), start: day, day: next })) { setEditing(false); setText(""); }
  }
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1 px-1 py-1.5">
      <span className="min-w-0 flex-1 basis-60 break-words"><strong>{trip || "Аяллын нэр бичигдээгүй"}</strong> · {people} хүн{!back.known && <span className="block">{bookings.map((booking) => booking.facts.customer).join(", ")}</span>}</span>
      {back.known && <span className="tabular-nums">{shortDay(day)} – <strong>{bandDay(back.day, back.day)}</strong>, {daysBetween(day, back.day)} хоног <button type="button" className={cx(link, "ml-1.5")} onClick={() => setEditing(!editing)}>{editing ? "Болих" : "Өөрчлөх"}</button></span>}
      {(editing || !back.known) && (
        <div className={cx("flex flex-wrap items-start justify-end gap-1.5", back.known && "basis-full")}>
          {offers.filter((offer) => !back.known || offer.day !== back.day).map((offer) => (
            <button key={offer.day} type="button" disabled={busy} title={offer.from} onClick={() => void save(offer.day)} className="max-w-60 rounded-sm border border-line-strong bg-surface px-2 py-1 text-left leading-tight hover:border-brand disabled:opacity-60">
              <strong className="block tabular-nums">{bandDay(offer.day, offer.day)}, {offer.days} хоног</strong><span className="block truncate text-[12px]">{offer.from}</span>
            </button>
          ))}
          <form className="flex w-56 items-start gap-1.5" onSubmit={(event) => { event.preventDefault(); void save(returnTyped(text, day)); }}>
            <DayField label={`Ирэх өдөр: ${trip}`} field="return" example={shortDay(addDays(day, 7))} text={text} read={(value) => returnTyped(value, day)} error={error} onText={(value) => { setText(value); setError(""); }} />
            <Button size="xs" type="submit" variant="secondary" disabled={busy || !text.trim()}>Болно</Button>
          </form>
        </div>
      )}
    </li>
  );
}

/** «Даатгал»: everybody who leaves on one day, what the insurer needs about them, and who was sent already. Staff copy it into their own chat; nothing is sent from here. */
export function RegisterInsurance({ day, only, bookings, today, busy, downloading, apiFetch, onChange, onExcel, onOpen, onClose }: {
  day: string;
  /** Opened from one booking: only its people are ticked. */
  only: string | null;
  bookings: Booking[];
  today: string;
  busy: boolean;
  downloading: boolean;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onChange: Change;
  onExcel: (people: Array<{ bookingId: string; key: string }>) => Promise<boolean>;
  onOpen: (bookingId: string) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [options, setOptions] = useState<TripLength[]>([]);
  /** Ticked or unticked by hand; everybody else as `usual` says. */
  const [ticks, setTicks] = useState<Map<string, boolean>>(new Map());
  const [taken, setTaken] = useState(false);
  const [showDays, setShowDays] = useState(false);
  useEffect(() => {
    let live = true;
    // Without it a return day is typed instead of pressed.
    apiFetch("/api/admin/contract-trips?lengths=1").then((response) => response.json()).then((json: { lengths?: TripLength[] }) => { if (live && json.lengths) setOptions(json.lengths); }).catch(() => undefined);
    return () => { live = false; };
  }, [apiFetch]);

  const listed = useMemo(() => inOrder(insuredOn(bookings, day)), [bookings, day]);
  const groups = useMemo(() => listed.filter((booking) => !booking.cancelled && !booking.contractDeleted).map((booking) => ({ booking, lines: linesOf(booking), count: insuranceOf(booking) })), [listed]);
  const dropped = listed.flatMap((booking) => droppedOf(booking).map((mark) => ({ booking, mark })));
  const lines = groups.flatMap((group) => group.lines);
  const trips = useMemo(() => {
    const map = new Map<string, Booking[]>();
    for (const { booking } of groups) { const back = returnOf(booking)!, key = `${booking.facts.trip.toLowerCase().replace(/\s+/g, " ").trim()}|${back.known ? back.day : ""}`; map.set(key, [...(map.get(key) ?? []), booking]); }
    return [...map];
  }, [groups]);
  const typed = useMemo(() => groups.flatMap(({ booking }) => { const back = returnOf(booking)!; return back.known ? [{ trip: booking.facts.trip, day: back.day }] : []; }), [groups]);

  /** More passports than the contract has people: somebody would be insured who is not going, so staff tick those themselves. */
  const tooMany = new Set(groups.filter((group) => group.count.extra > 0).map(({ booking }) => booking.id));
  const usual = (line: InsuranceLine) => line.state === "send" && (only ? line.booking.id === only : !tooMany.has(line.booking.id));
  const ticked = (line: InsuranceLine) => line.state !== "lack" && (ticks.get(keyOf(line)) ?? usual(line));
  const chosen = lines.filter(ticked);
  const tick = (which: InsuranceLine[], on: boolean) => { setTaken(false); setTicks(new Map([...ticks, ...which.map((line) => [keyOf(line), on] as const)])); };
  const choose = (state: InsuranceState) => { setTaken(false); setTicks(new Map(lines.map((line) => [keyOf(line), line.state === state]))); };
  const count = (state: InsuranceState) => lines.filter((line) => line.state === state).length;
  const unnamed = groups.reduce((sum, group) => sum + group.count.unnamed, 0);
  const toSend = chosen.filter((line) => line.state === "send"), toFinish = chosen.filter((line) => line.state !== "done");

  const sentAs = (line: InsuranceLine) => ({ id: crypto.randomUUID(), bookingId: line.booking.id, key: line.person.key, name: line.person.name || line.person.cyrillicName, passport: line.person.passportNumber, birthDate: line.person.birthDate, start: line.start, back: line.back });
  async function mark(which: InsuranceLine[], done: boolean) {
    const [waiting, fresh] = [which.filter((line) => line.state === "sent"), which.filter((line) => line.state !== "sent")];
    if (fresh.length && !(await onChange({ action: "insuranceSent", people: fresh.map(sentAs), done }))) return;
    if (done && waiting.length && !(await onChange({ action: "insuranceDone", ids: waiting.flatMap((line) => line.marks.map((item) => item.id)), done: true }))) return;
    toast.success(`${which.length} хүн: ${done ? "даатгуулсан" : "илгээсэн"} гэж тэмдэглэлээ.`);
    setTicks(new Map());
    setTaken(false);
  }
  const undo = (line: InsuranceLine) => onChange(line.state === "done" && line.marks.some((item) => item.back) ? { action: "insuranceDone", ids: line.marks.map((item) => item.id), done: false } : { action: "insuranceUndo", ids: line.marks.map((item) => item.id) });

  const [open, settled] = [trips.filter(([key]) => key.endsWith("|")), trips.filter(([key]) => !key.endsWith("|"))];
  const cell = "px-2 py-1 align-top";
  return (
    <Modal open onClose={onClose} title={`Даатгал: ${bandDay(day, today)}, ${groups.reduce((sum, group) => sum + group.count.need, 0)} хүн`} panelClassName="max-w-5xl"
      footer={(
        <div className="flex w-full flex-wrap items-center gap-2 text-[13px] text-ink">
          <span className="min-w-0 flex-1 basis-56">{taken ? <strong>Viber-ээр илгээсний дараа «Илгээсэн» дарна уу.</strong> : <>Сонгосон <strong className="tabular-nums">{chosen.length}</strong> хүн</>}</span>
          <Button size="xs" variant="secondary" disabled={!chosen.length} onClick={() => void copyText(insuranceText(chosen)).then((done) => { if (done) { setTaken(true); toast.success(`${chosen.length} хүнийг хууллаа. Viber дээр буулгана уу.`); } else toast.error("Хуулж чадсангүй. Excel-ээр татна уу."); })}><Icons.copy size={14} /> Хуулах</Button>
          <Button size="xs" variant="secondary" disabled={!chosen.length} loading={downloading} onClick={() => void onExcel(chosen.map((line) => ({ bookingId: line.booking.id, key: line.person.key }))).then((done) => { if (done) setTaken(true); })}><Icons.download size={14} /> Excel</Button>
          <PhotoCopy photos={chosen.filter((line) => line.person.photoUrl).map((line) => ({ url: line.person.photoUrl, name: nameOf(line) }))} />
          <Button size="xs" variant={toSend.length ? "primary" : "secondary"} disabled={busy || !toSend.length} title="Даатгалд илгээсний дараа дарна" onClick={() => void mark(toSend, false)}>Илгээсэн{toSend.length > 0 && ` (${toSend.length})`}</Button>
          <Button size="xs" variant={!toSend.length && toFinish.length ? "primary" : "secondary"} disabled={busy || !toFinish.length} title="Даатгал нь гарсан, эсвэл өөрөөр даатгуулсан" onClick={() => void mark(toFinish, true)}>Даатгуулсан{toFinish.length > 0 && ` (${toFinish.length})`}</Button>
        </div>
      )}>
      <div className="space-y-3 text-[13px] text-ink">
        {dropped.length > 0 && (
          <section aria-label="Явахгүй болсон" className="rounded-sm bg-danger-soft px-2.5 py-1.5">
            <p className="font-bold">Даатгалд илгээсэн ч явахгүй болсон. Даатгалд хэлнэ үү:</p>
            <ul>{dropped.map(({ booking, mark: item }) => (
              <li key={item.id} className="flex flex-wrap items-baseline gap-x-3"><span className="min-w-0 flex-1 basis-60 break-words"><strong>{item.name}</strong>{item.passport && ` ${item.passport}`}, {booking.facts.customer}{item.start && `, ${[item.start, item.back].filter(Boolean).map(shortDay).join("–")}`}</span>
                <button type="button" className={link} disabled={busy} onClick={() => void onChange({ action: "insuranceUndo", ids: [item.id] }, `${item.name}: даатгалын жагсаалтаас хаслаа.`)}>Хэлсэн</button></li>
            ))}</ul>
          </section>
        )}
        {trips.length > 0 && (
          <section aria-label="Ирэх өдөр">
            <h3 className="mb-1 flex flex-wrap items-baseline gap-x-3 text-[14px] font-bold">{open.length > 0 ? <span>Ирэх өдрийг сонгоно уу <span className={cx("rounded px-1.5 tabular-nums", toneClass("pink"))}>{open.length}</span></span> : "Ирэх өдөр"}
              {settled.length > 0 && <button type="button" aria-expanded={showDays} className={cx(link, "text-[13px]")} onClick={() => setShowDays(!showDays)}>{showDays ? "Нуух" : `Ирэх өдөр нь бичигдсэн ${settled.length} аяллыг харах`}</button>}</h3>
            {(open.length > 0 || showDays) && <ul className="divide-y divide-line border-y border-line">{[...open, ...(showDays ? settled : [])].map(([key, list]) => <ReturnDay key={key} bookings={list} day={day} options={options} typed={typed} busy={busy} onChange={onChange} />)}</ul>}
          </section>
        )}
        <section aria-label="Хүмүүс">
          <div className="mb-1 flex flex-wrap items-center gap-1.5"><h3 className="mr-1 text-[14px] font-bold">Хэнийг</h3>
            {(["send", "sent", "done"] as const).filter((state) => count(state) > 0).map((state) => <button key={state} type="button" title="Зөвхөн эднийг сонгох" onClick={() => choose(state)} className={cx("h-7 rounded-sm border border-line-strong px-2 font-semibold hover:border-brand", TONES[state])}>{STATES[state]} <span className="tabular-nums">{count(state)}</span></button>)}
            {count("lack") + unnamed > 0 && <span className={cx("rounded-sm px-2 py-1 font-semibold", TONES.lack)}>{STATES.lack} <span className="tabular-nums">{count("lack") + unnamed}</span></span>}
          </div>
          {!groups.length ? <p>Энэ өдөр явах хүн алга.</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[46rem] border-y border-line">
              <thead><tr className="bg-[#dfe9f7] text-left [&>th]:px-2 [&>th]:py-1"><th scope="col" className="w-8"><span className="sr-only">Сонгох</span></th><th scope="col">Нэр</th><th scope="col">Паспорт №</th><th scope="col">Регистр</th><th scope="col">Төрсөн</th><th scope="col">Явах – ирэх</th><th scope="col">Төлөв</th></tr></thead>
              {groups.map((group) => {
                const { booking } = group, can = group.lines.filter((line) => line.state !== "lack"), open = can.filter((line) => line.state === "send"), scope = open.length ? open : can;
                const all = scope.length > 0 && scope.every(ticked);
                return (
                  <tbody key={booking.id} className="border-t border-line">
                    <tr className="bg-[#eaf1fb] font-bold">
                      <td className={cell}><input type="checkbox" aria-label={`${booking.facts.customer}: бүгдийг сонгох`} disabled={!scope.length} checked={all} onChange={() => tick(scope, !all)} /></td>
                      <td colSpan={6} className={cell}><button type="button" className="text-left hover:underline" title="Бүртгэлийг нээх" onClick={() => onOpen(booking.id)}>{booking.facts.customer}</button>
                        <span className="font-medium">{booking.chatName && booking.chatName !== booking.facts.customer && ` (Facebook: ${booking.chatName})`} · {booking.facts.trip} · {group.count.need} хүн</span>
                        {tooMany.has(booking.id) && <span className="block text-danger">Паспорт гэрээн дэх хүнээс {group.count.extra}-аар олон байна. Явах хүнээ өөрөө сонгоно уу.</span>}
                      </td>
                    </tr>
                    {group.lines.map((line) => (
                      <tr key={line.person.key} className="border-t border-line">
                        <td className={cell}><input type="checkbox" aria-label={nameOf(line)} disabled={line.state === "lack"} checked={ticked(line)} onChange={() => tick([line], !ticked(line))} /></td>
                        <td className={cx(cell, "font-semibold")}>{nameOf(line)}</td>
                        <td className={cx(cell, "tabular-nums")}>{line.person.passportNumber}</td>
                        <td className={cx(cell, "tabular-nums")}>{line.person.cyrillicRegister || line.person.register}</td>
                        <td className={cx(cell, "whitespace-nowrap tabular-nums")}>{line.person.birthDate}</td>
                        <td className={cx(cell, "whitespace-nowrap tabular-nums")}>{shortDay(line.start)} – {line.back ? shortDay(line.back) : "?"}</td>
                        <td className={cell}>
                          <span className={cx("inline-block rounded px-1.5 font-semibold", TONES[line.state])}>{STATES[line.state]}</span>
                          {(line.state === "sent" || line.state === "done") && <button type="button" className={cx(link, "ml-2")} disabled={busy} aria-label={`${nameOf(line)}: буцаах`} onClick={() => void undo(line)}>Буцаах</button>}
                          {line.state === "lack" && <><button type="button" className={cx(link, "ml-2")} onClick={() => onOpen(booking.id)}>Засах</button>{line.person.status === "going" && <button type="button" className={cx(link, "ml-2")} disabled={busy} title="Өөрөөр даатгуулсан бол" onClick={() => void mark([line], true)}>Даатгуулсан</button>}</>}
                          {line.why.map((text) => <span key={text} className={cx("block text-[12.5px] font-semibold", (line.state === "lack" || line.marks.length > 0) && "text-danger")}>{text}</span>)}
                        </td>
                      </tr>
                    ))}
                    {group.count.unnamed > 0 && <tr className={cx("border-t border-line", TONES.lack)}><td className={cell} /><td colSpan={6} className={cx(cell, "font-semibold")}>{group.count.unnamed} хүний паспорт ирээгүй</td></tr>}
                  </tbody>
                );
              })}
            </table></div>
          )}
        </section>
      </div>
    </Modal>
  );
}
