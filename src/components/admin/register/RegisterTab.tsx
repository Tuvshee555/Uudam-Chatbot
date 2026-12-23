import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, cx, IconButton, Icons, Input, Spinner, useToast } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { inFilter, inOrder, landPeopleChanged, listDay, matches, moneyOf, partyText, peopleOf, stateText, tonesOf, totalsOf, type BookingMoney, type RegisterFilter } from "@/lib/register/money";
import { peopleState, shownUnder } from "@/lib/register/people";
import { awaitsPayment, bookingsForShot } from "@/lib/register/shots";
import type { Booking, BookingFacts, FoundPassport, RegisterEntry, RegisterPayload } from "@/lib/register/types";
import { BookingDialog, MergeDialog, OwnersDialog, SameEntryDialog, type SameAnswer } from "./RegisterDialogs";
import { RegisterDetail } from "./RegisterDetail";
import { RegisterMonths } from "./RegisterMonths";
import { RegisterShot } from "./RegisterShots";
import { hasDraft, longDay, shortDay, toneClass, type AddEntry, type Change, type SkipShot } from "./registerUi";

const FILTERS: Array<[RegisterFilter, string]> = [["active", "Явах"], ["debt", "Үлдэгдэлтэй"], ["overdue", "Хугацаа хэтэрсэн"], ["people", "Паспорт дутуу"], ["land", "Ланд төлөөгүй"], ["fix", "Засах"], ["gone", "Явсан"], ["cancelled", "Цуцалсан"], ["all", "Бүгд"]];
type Row = { booking: Booking; money: BookingMoney };
type Reply = Partial<RegisterPayload> & { error?: string; code?: string; savedId?: string; existing?: RegisterEntry };
type Ask = { customer: string; existing: RegisterEntry; fromPicture: boolean; answer: (answer: SameAnswer) => void };

/** «Зенора 14, Орвена 10»: which trips leave on the day, when it is more than one. */
function tripsOf(bookings: Booking[]): string {
  const trips = new Map<string, { name: string; people: number }>();
  for (const { facts } of bookings) {
    const key = facts.trip.toLowerCase();
    trips.set(key, { name: trips.get(key)?.name ?? (facts.trip || "Нэргүй аялал"), people: (trips.get(key)?.people ?? 0) + peopleOf(facts) });
  }
  return trips.size > 1 ? [...trips.values()].map((trip) => `${trip.name} ${trip.people}`).join(", ") : "";
}

/** «Бүртгэл»: every customer in one table, as in the boss's Excel, filled from the contracts. */
export function RegisterTab({ apiFetch, onOpenContract, onOpenChat }: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onOpenContract: (contractId: string) => void;
  onOpenChat: (senderId: string) => void;
}) {
  const toast = useToast();
  const [data, setData] = useState<RegisterPayload | null>(null);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<RegisterFilter>("active");
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showShots, setShowShots] = useState(false);
  /** The owner's columns can be put away while somebody else looks at the screen. */
  const [showLand, setShowLand] = useState(true);
  const [showMonths, setShowMonths] = useState(false);
  const [dialog, setDialog] = useState<"new" | "edit" | "merge" | "owners" | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [skipped, setSkipped] = useState<{ id: number; name: string } | null>(null);
  /** Requests go one after another: an older answer never replaces a newer one on the screen. */
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const loadedAt = useRef(0);

  const load = useCallback(() => (queue.current = queue.current.then(async () => {
    try {
      const response = await apiFetch("/api/admin/register");
      const json = (await response.json().catch(() => ({}))) as Reply;
      if (!response.ok || !json.bookings) throw new Error(json.error);
      loadedAt.current = Date.now();
      setData(json as RegisterPayload);
      setLoadError("");
    } catch (error) {
      setLoadError((error instanceof Error && error.message) || "Бүртгэлийг ачаалж чадсангүй.");
    }
  })), [apiFetch]);
  useEffect(() => { void load(); }, [load]);
  // Back at a screen left open: colleagues' payments, and today's date, are a day old by the morning.
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible" && Date.now() - loadedAt.current > 120_000) void load(); };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => { document.removeEventListener("visibilitychange", again); window.removeEventListener("focus", again); };
  }, [load]);

  /** Sends one change at a time; the answer is the whole register as it is saved now. */
  const send = useCallback((body: Record<string, unknown>, quiet = false): Promise<{ ok: boolean; json: Reply }> => {
    if (!quiet) setBusy(true);
    const sent = queue.current.then(async () => { try {
      const response = await apiFetch("/api/admin/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = (await response.json().catch(() => ({}))) as Reply;
      if (response.ok && json.bookings) { loadedAt.current = Date.now(); setData(json as RegisterPayload); }
      // Somebody else changed it meanwhile: show how it is now.
      else if (response.status === 409 && !json.code?.startsWith("same_")) window.setTimeout(() => void load(), 0);
      // It may have been saved all the same: show how it is.
      else if (response.status >= 500) window.setTimeout(() => void load(), 0);
      return { ok: response.ok, json };
    } catch {
      window.setTimeout(() => void load(), 0);
      return { ok: false, json: { error: "Холболт тасарлаа. Хадгалагдсан эсэхийг шалгаад дахин оролдоно уу." } };
    } finally {
      if (!quiet) setBusy(false);
    } });
    queue.current = sent;
    return sent;
  }, [apiFetch, load]);

  const change: Change = useCallback(async (body, done, quiet) => {
    const { ok, json } = await send(body, quiet);
    if (ok) { if (done) toast.success(done); } else toast.error(json.error || "Хадгалж чадсангүй.");
    return ok;
  }, [send, toast]);

  const addEntry: AddEntry = useCallback(async (booking, draft) => {
    // Pressed again after a cut connection, the server finds the same amount already there and asks (same_entry).
    const body = { action: "entry", id: crypto.randomUUID(), bookingId: booking.id, documentId: null, ...draft };
    let { ok, json } = await send(body);
    if (!ok && json.code === "same_entry" && json.existing) {
      const { existing } = json;
      const answer = await new Promise<SameAnswer>((resolve) => setAsk({ customer: booking.facts.customer, existing, fromPicture: Boolean(draft.documentId), answer: resolve }));
      setAsk(null);
      if (answer === "cancel") return false;
      // Nothing is added: the picture goes to the payment it belongs to, or away when that one has its own.
      if (answer === "same" && !draft.documentId) return true;
      if (answer === "same" && existing.documentId !== null) return change({ action: "skipShot", documentId: draft.documentId });
      if (answer === "same") return change({ action: "attachShot", id: existing.id, documentId: draft.documentId, day: draft.day }, "Зургийг төлбөртэй нь холболоо.");
      ({ ok, json } = await send({ ...body, again: true }));
    }
    if (ok) toast.success(`${booking.facts.customer}: ${formatMoney(draft.amount)}₮ бичигдлээ.`);
    else toast.error(json.error || "Хадгалж чадсангүй.");
    return ok;
  }, [change, send, toast]);

  const skip: SkipShot = useCallback((shot) => {
    void change({ action: "skipShot", documentId: shot.id }).then((ok) => { if (ok) setSkipped({ id: shot.id, name: [shot.senderName, shot.amount ? `${formatMoney(shot.amount)}₮` : ""].filter(Boolean).join(", ") }); });
  }, [change]);

  const today = data?.today ?? "";
  const rows = useMemo<Row[]>(() => (data?.bookings ?? []).map((booking) => ({ booking, money: moneyOf(booking, today) })), [data, today]);
  const money = useMemo(() => new Map(rows.map((row) => [row.booking.id, row.money])), [rows]);
  const found = useMemo(() => rows.filter(({ booking }) => matches(booking, search)), [rows, search]);
  const shown = useMemo<Row[]>(() => inOrder(found.filter((row) => shownUnder(row.booking, row.money, filter)).map((row) => row.booking), filter === "gone").map((booking) => ({ booking, money: money.get(booking.id)! })), [found, filter, money]);
  const totals = useMemo(() => totalsOf(shown), [shown]);
  const shotsOf = useMemo(() => {
    const map = new Map<string, RegisterPayload["shots"]>();
    for (const shot of data?.shots ?? []) for (const booking of bookingsForShot(shot, data?.bookings ?? []).filter((item) => awaitsPayment(item, data!.today)).slice(0, 2)) map.set(booking.id, [...(map.get(booking.id) ?? []), shot]);
    return map;
  }, [data]);

  const open = rows.find((row) => row.booking.id === openId) ?? null;
  const ownerView = Boolean(data?.owner) && showLand;
  const companies = useMemo(() => [...new Set((data?.bookings ?? []).map((booking) => booking.land?.company ?? "").filter(Boolean))].sort(), [data]);
  const rate = useMemo(() => [...(data?.bookings ?? [])].sort((a, b) => b.createdOn.localeCompare(a.createdOn)).find((booking) => booking.land?.rate)?.land?.rate ?? 0, [data]);

  async function saveFacts(facts: BookingFacts, newId: string): Promise<string | null> {
    const { ok, json } = await send({ action: "facts", facts, ...(dialog === "edit" ? { bookingId: openId } : { newId }) });
    if (!ok) return json.error || "Хадгалж чадсангүй.";
    setDialog(null);
    if (json.savedId) setOpenId(json.savedId);
    return null;
  }

  const find = useCallback(async (words: string): Promise<FoundPassport[] | null> => {
    try {
      const response = await apiFetch(`/api/admin/register?${new URLSearchParams({ passports: words })}`);
      const json = (await response.json()) as { found?: FoundPassport[]; error?: string };
      if (!response.ok || !json.found) throw new Error(json.error);
      return json.found;
    } catch (error) {
      toast.error((error instanceof Error && error.message) || "Хайж чадсангүй.");
      return null;
    }
  }, [apiFetch, toast]);

  /** One paid reading of one photo, once per passport: the limits are the server's (passportReread.ts). */
  const reread = useCallback(async (documentId: number) => {
    setBusy(true);
    try {
      const response = await apiFetch("/api/admin/customer-documents", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: documentId, reread: true }) });
      const json = (await response.json().catch(() => ({}))) as { outcome?: string };
      if (json.outcome === "updated") toast.success("Зургаас дахин уншлаа.");
      else if (response.ok) toast.info("Шинэ мэдээлэл олдсонгүй. «Засах» дээр гараар бичнэ үү.");
      else toast.error(json.outcome === "daily_limit" ? "Өнөөдрийн дахин унших тоо дууссан. Маргааш оролдоно уу." : json.outcome === "too_soon" ? "Нэг минутын дараа дахин оролдоно уу." : "Уншиж чадсангүй. «Засах» дээр гараар бичнэ үү.");
    } catch {
      toast.error("Холболт тасарлаа. Дахин оролдоно уу.");
    } finally {
      setBusy(false);
      void load();
    }
  }, [apiFetch, load, toast]);

  const download = (land: boolean) => save({ excel: land ? "admin" : "company", filter, q: search }, `Бүртгэл ${today}${land ? " (ланд, ашиг)" : ""}.xlsx`);
  async function save(query: Record<string, string>, name: string) {
    setDownloading(true);
    try {
      const response = await apiFetch(`/api/admin/register?${new URLSearchParams(query)}`);
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as Reply).error);
      const url = URL.createObjectURL(await response.blob());
      Object.assign(document.createElement("a"), { href: url, download: name }).click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      toast.error((error instanceof Error && error.message) || "Excel татаж чадсангүй.");
    } finally {
      setDownloading(false);
    }
  }

  if (!data) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        {loadError ? <p role="alert" className="rounded-lg bg-danger-soft px-4 py-3 text-sm text-ink">{loadError} <button type="button" className="font-semibold text-brand underline" onClick={() => void load()}>Дахин</button></p> : <Spinner className="h-7 w-7 text-brand" />}
      </div>
    );
  }

  const cell = "border-b border-r border-line-strong px-2.5 py-2 align-top";
  const amount = cx(cell, "whitespace-nowrap text-right tabular-nums");
  const head = "sticky top-0 z-10 border-b border-r border-line-strong bg-[#dce9f9] px-2.5 py-2 text-left text-[13px] font-bold";
  const columns = ownerView ? 16 : 11;
  const shotsOpen = showShots && data.shots.length > 0;

  return (
    <div className="relative flex min-h-0 flex-1">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="space-y-2.5 border-b border-line bg-surface px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-56 flex-1"><Input aria-label="Бүртгэл хайх" placeholder="Нэр, утас, аялал, өдрөөр хайх (12/27)…" value={search} onChange={(event) => { setSearch(event.target.value); setShowShots(false); setShowMonths(false); }} /></span>
            <Button size="sm" onClick={() => setDialog("new")}><Icons.plus size={15} /> Гэрээгүй хүн</Button>
            <Button size="sm" variant="secondary" loading={downloading} onClick={() => void download(false)}><Icons.download size={15} /> {ownerView ? "Компанийн Excel" : "Excel"}</Button>
            {ownerView && <Button size="sm" variant="secondary" loading={downloading} onClick={() => void download(true)}><Icons.download size={15} /> Ланд, ашигтай Excel</Button>}
            {ownerView && <Button size="sm" variant={showMonths ? "primary" : "secondary"} aria-pressed={showMonths} onClick={() => { setShowMonths(!showMonths); setShowShots(false); }}><Icons.chart size={15} /> Сарын дүн</Button>}
            {data.owner && <Button size="sm" variant="secondary" onClick={() => setShowLand(!showLand)}>{showLand ? "Ланд, ашиг нуух" : "Ланд, ашиг харах"}</Button>}
            {data.owner && <IconButton label="Ланд үнэ, ашгийг хэн харах вэ" onClick={() => setDialog("owners")}><Icons.settings size={17} /></IconButton>}
            <IconButton label="Шинэчлэх" onClick={() => void load()}><Icons.refresh size={17} /></IconButton>
          </div>
          <div className="scroll-area flex gap-1.5 overflow-x-auto max-lg:pb-1 lg:flex-wrap">
            {FILTERS.filter(([key]) => (key !== "land" || ownerView) && (key !== "fix" || filter === "fix" || rows.some((row) => row.money.problem))).map(([key, name]) => (
              <button key={key} type="button" aria-pressed={filter === key} onClick={() => { setFilter(key); setShowShots(false); setShowMonths(false); }}
                className={cx("shrink-0 rounded-full border px-3 py-1 text-[13px] font-semibold", filter === key ? "border-brand bg-brand text-white" : key === "fix" ? "border-danger bg-surface text-danger" : "border-line-strong bg-surface text-ink hover:border-brand")}>
                {name} {found.filter((row) => shownUnder(row.booking, row.money, key)).length}
              </button>
            ))}
          </div>
          <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink">
            {filter !== "cancelled" && <span>{totals.bookings} бүртгэл, {totals.people} хүн</span>}
            {totals.cancelled > 0 && <span>Цуцалсан {totals.cancelled}{totals.cancelledPaid !== 0 && <>, тэднээс авсан <strong className="tabular-nums">{formatMoney(totals.cancelledPaid)}₮</strong></>}</span>}
            {filter !== "cancelled" && <><span>Төлсөн <strong className="tabular-nums">{formatMoney(totals.paid)}₮</strong></span>
            <span>Авах үлдэгдэл <strong className="tabular-nums">{formatMoney(totals.owed)}₮</strong></span></>}
            {totals.overdueCount > 0 && <span className="font-semibold text-danger">Хугацаа хэтэрсэн {totals.overdueCount}: {formatMoney(totals.overdue)}₮</span>}
            {ownerView && filter !== "cancelled" && <span>Ландад төлөх <strong className="tabular-nums">{formatMoney(totals.landLeft)}₮</strong></span>}
            {ownerView && filter !== "cancelled" && <span>Ашиг <strong className="tabular-nums">{formatMoney(totals.profit)}₮</strong>{totals.noLand > 0 && ` (${totals.noLand} бүртгэлд ланд үнэ бичээгүй)`}</span>}
          </p>
          {data.shots.length > 0 && (
            <button type="button" aria-expanded={showShots} onClick={() => { setShowShots(!showShots); setShowMonths(false); }} className="flex w-full items-center justify-between rounded-lg bg-[#c9e4bc] px-3 py-2 text-left text-sm font-semibold text-ink">
              <span>Бүртгээгүй шилжүүлгийн зураг: {data.shots.length}</span><span className="underline">{showShots ? "Хаах" : "Харах"}</span>
            </button>
          )}
          {skipped && (
            <p className="flex items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm text-ink">Зургийг хаслаа: {skipped.name}
              <button type="button" className="font-semibold text-brand underline" onClick={() => void change({ action: "unskipShot", documentId: skipped.id }).then((ok) => { if (ok) setSkipped(null); })}>Буцаах</button>
            </p>
          )}
          {loadError && <p role="alert" className="text-sm font-medium text-danger">{loadError}</p>}
        </div>

        {ownerView && showMonths ? <RegisterMonths bookings={data.bookings} expenses={data.expenses} today={today} busy={busy} onChange={change} onOpen={setOpenId} /> : shotsOpen ? (
          <div className="scroll-area grid min-h-0 flex-1 content-start gap-2 overflow-y-auto bg-surface px-4 py-3 xl:grid-cols-2">
            <p className="text-[13px] text-ink xl:col-span-2">Банкны дансаа шалгаад «Дансанд орсон» дарна. Дарах хүртэл юу ч бичигдэхгүй.</p>
            {data.shots.map((shot) => <RegisterShot key={shot.id} shot={shot} bookings={data.bookings} today={today} busy={busy} onAdd={addEntry} onSkip={skip} />)}
          </div>
        ) : <div className="scroll-area min-h-0 flex-1 overflow-auto bg-surface">
          <table className="w-full border-separate border-spacing-0 text-[13.5px] text-ink">
            <thead>
              <tr>
                {["Нэр", "Аялал", "Хүн", "Паспорт", "Тариф", "Нийт", "Төлсөн", "Үлдэгдэл", "Төлөх өдөр", "Батал\u00ADгаажсан", "Тэмдэглэл", ...(ownerView ? ["Ланд компани", "Ланд үнэ", "Ланд төлсөн", "Бусад зардал", "Ашиг"] : [])].map((name, index) => (
                  <th key={index} scope="col" className={cx(head, index === 0 && "left-0 z-20")}>{name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ booking, money: sums }, index) => {
                const before = shown[index - 1]?.booking;
                const day = listDay(booking);
                const newDay = !before || listDay(before) !== day;
                const tones = tonesOf(sums);
                const rowTone = toneClass(tones.row);
                const costs = booking.entries.filter((entry) => entry.kind === "cost");
                const extras = booking.entries.filter((entry) => entry.kind === "extra");
                const people = peopleState(booking);
                const awaited = inFilter(sums, "people");
                const passportTone = !awaited ? "" : toneClass(people.missing ? "pink" : people.complete ? "green" : "paleYellow");
                const shots = shotsOf.get(booking.id)?.length ?? 0;
                // Everybody who leaves that day, whatever the search or filter shows.
                const leaving = newDay ? rows.filter((row) => listDay(row.booking) === day && !row.booking.cancelled && !row.booking.contractDeleted).map((row) => row.booking) : [];
                const trips = day ? tripsOf(leaving) : "";
                const state = sums.phase === "gone" || sums.phase === "history" ? "" : stateText(sums);
                return (
                  <Fragment key={booking.id}>
                    {newDay && (
                      <tr>
                        <th scope="rowgroup" colSpan={columns} className="border-b border-line-strong bg-surface-sunken px-2.5 py-1.5 text-left text-[13px] font-bold">
                          <span className="sticky left-2.5">{day ? <>{longDay(day)} · {leaving.reduce((sum, item) => sum + peopleOf(item.facts), 0)} хүн</> : "Явах өдрийг шалгах"}{trips && <span className="font-medium">: {trips}</span>}
                            {day !== "" && leaving.some((item) => item.people.length) && <button type="button" disabled={downloading} className="ml-3 font-semibold text-brand underline" onClick={() => void save({ people: day }, `Зорчигчид ${day}.xlsx`)}>Зорчигчдын Excel</button>}
                          </span>
                        </th>
                      </tr>
                    )}
                    <tr onClick={() => setOpenId(booking.id)} className={cx("cursor-pointer", rowTone || "hover:bg-brand-soft", booking.cancelled && "line-through", openId === booking.id && "outline-2 -outline-offset-2 outline-brand")}>
                      <th scope="row" className={cx(cell, "sticky left-0 w-44 min-w-40 text-left font-semibold", rowTone || "bg-surface")}>
                        <button type="button" className="break-words text-left font-semibold" onClick={(event) => { event.stopPropagation(); setOpenId(booking.id); }}>{booking.facts.customer}</button>
                        <span className="block font-normal">{[booking.facts.phone, booking.channel].filter(Boolean).join(" · ")}</span>
                        {(state || sums.away) && <span className="mr-1 mt-0.5 inline-block rounded border border-line-strong bg-surface px-1.5 text-[12px] font-semibold">{state || stateText(sums)}</span>}
                        {shots > 0 && <span className="mt-0.5 inline-block rounded bg-brand px-1.5 text-[12px] font-semibold text-white">Шилжүүлгийн зураг {shots}</span>}
                      </th>
                      <td className={cx(cell, "w-48 min-w-40 break-words")}>{booking.facts.trip}</td>
                      <td className={cx(cell, "w-20 min-w-20")}>{partyText(booking.facts)}</td>
                      <td className={cx(cell, "whitespace-nowrap text-center tabular-nums", passportTone)}>{people.need > 0 && (awaited || booking.people.length > 0) && <strong>{people.passports} / {people.need}</strong>}{awaited && people.grave > 0 && <span className="block text-[12px] font-semibold text-danger">Шалгах {people.grave}</span>}{awaited && (people.ask > 0 || people.extra > 0) && <span className="block text-[12px] font-semibold">{people.ask > 0 ? "Сонгох" : `${people.extra} илүү`}</span>}</td>
                      <td className={cx(cell, "whitespace-nowrap")}>{booking.facts.fares.map((fare, index) => <span key={index} className="block tabular-nums">{fare.count} × {formatMoney(fare.price)}</span>)}</td>
                      <td className={amount}><strong>{sums.problem === "no_price" ? "—" : formatMoney(sums.total)}</strong>{booking.facts.adjustments.map((extra, index) => <span key={index} title="Гэрээнд орсон" className="block max-w-36 whitespace-normal text-[13px]">({extra.amount > 0 ? "+" : "−"}{formatMoney(Math.abs(extra.amount))} {extra.name})</span>)}{extras.map((entry) => <span key={entry.id} className="block max-w-36 whitespace-normal text-[13px]">{entry.amount > 0 ? "+" : "−"}{formatMoney(Math.abs(entry.amount))} {entry.name}</span>)}</td>
                      <td className={cx(amount, toneClass(tones.paid))}><strong>{formatMoney(sums.paid)}</strong>{booking.entries.filter((entry) => entry.kind === "payment").map((entry) => <span key={entry.id} className="block text-[13px]">{shortDay(entry.day)}: {formatMoney(entry.amount)}</span>)}</td>
                      <td className={cx(amount, "font-bold", toneClass(tones.balance))}>{sums.problem || sums.phase === "cancelled" || (sums.phase === "history" && sums.balance > 0) ? "—" : sums.balance < 0 ? `Илүү ${formatMoney(-sums.balance)}` : formatMoney(sums.balance)}</td>
                      <td className={cx(cell, "whitespace-nowrap", sums.overdue && "font-bold text-danger")}>{sums.owed > 0 && sums.due ? shortDay(sums.due) : ""}{sums.overdue && " хэтэрсэн"}</td>
                      <td className={cx(cell, "text-center", toneClass(tones.confirmed))}>{sums.confirmed ? "✓" : ""}</td>
                      <td className={cx(cell, "min-w-56 whitespace-pre-line break-words")}>{booking.note}</td>
                      {ownerView && (
                        <>
                          <td className={cell}>{booking.land?.company}</td>
                          <td className={cx(amount, toneClass(tones.land))}>{sums.land ? formatMoney(sums.land) : ""}{hasDraft(`${booking.id}:land-price`) && <span className="block text-[12px] font-semibold text-danger">Хадгалаагүй</span>}</td>
                          <td className={cx(amount, toneClass(tones.land))}>{sums.landPaid ? formatMoney(sums.landPaid) : ""}</td>
                          <td className={cx(cell, "whitespace-nowrap")}>{costs.map((entry) => <span key={entry.id} className="block">{entry.name} {formatMoney(entry.amount)}</span>)}</td>
                          <td className={cx(amount, "font-bold", sums.profit !== null && sums.profit < 0 && "text-danger")}>{sums.profit === null ? "—" : formatMoney(sums.profit)}{landPeopleChanged(booking) && <span className="block text-[12px] font-semibold text-danger">Хүний тоо өөрчлөгдсөн</span>}</td>
                        </>
                      )}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {!shown.length && <p className="py-12 text-center text-sm text-ink">
            {search && found.length > 0 ? <>Энэ хэсэгт алга. <button type="button" className="font-semibold text-brand underline" onClick={() => setFilter("all")}>Бусад хэсэгт {found.length} байна: харах</button></> : search ? "Олдсонгүй." : "Энд бүртгэл алга."}
          </p>}
        </div>}
      </section>

      {open && (
        <RegisterDetail key={open.booking.id} booking={open.booking} money={open.money} today={today} shots={shotsOf.get(open.booking.id) ?? []} bookings={data.bookings} ownerView={ownerView} rate={rate} companies={companies} busy={busy}
          onAdd={addEntry} onChange={change} onSkip={skip} onOpenContract={onOpenContract} onOpenChat={onOpenChat} onEdit={() => setDialog("edit")} onMerge={() => setDialog("merge")} onFind={find} onReread={reread}
          onPeopleExcel={() => void save({ booking: open.booking.id }, `Зорчигчид ${open.booking.facts.customer}.xlsx`)} onClose={() => setOpenId(null)} />
      )}
      {(dialog === "new" || (dialog === "edit" && open)) && <BookingDialog booking={dialog === "edit" ? open!.booking : null} busy={busy} onSave={saveFacts} onClose={() => setDialog(null)} />}
      {dialog === "merge" && open && (
        <MergeDialog booking={open.booking} bookings={inOrder(data.bookings)} today={today} busy={busy} onClose={() => setDialog(null)}
          onMerge={async (from, into, again) => {
            const { ok, json } = await send({ action: "merge", from: from.id, into: into.id, again });
            if (!ok) return { error: json.error || "Хадгалж чадсангүй.", sameMoney: json.code === "same_money" };
            toast.success("Нэгтгэлээ.");
            setDialog(null);
            setOpenId(into.id);
            return null;
          }} />
      )}
      {dialog === "owners" && <OwnersDialog owners={data.owners} me={data.me} busy={busy} onClose={() => setDialog(null)} onSave={(owners, was) => void change({ action: "owners", owners, was }, "Хадгалагдлаа.").then((ok) => { if (ok) setDialog(null); })} />}
      {ask && <SameEntryDialog customer={ask.customer} existing={ask.existing} fromPicture={ask.fromPicture} onAnswer={ask.answer} />}
    </div>
  );
}
