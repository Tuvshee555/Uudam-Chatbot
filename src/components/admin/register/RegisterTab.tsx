import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Menu } from "@/components/admin/Menu";
import { useStored } from "@/components/admin/useStored";
import { Button, cx, IconButton, Icons, Spinner, useToast } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { inOrder, listDay, matches, moneyOf, totalsOf, type RegisterFilter } from "@/lib/register/money";
import { inPick } from "@/lib/register/overview";
import { shownUnder } from "@/lib/register/insurance";
import { awaitsPayment, bookingsForShot } from "@/lib/register/shots";
import type { Booking, BookingFacts, FoundPassport, RegisterEntry, RegisterPayload } from "@/lib/register/types";
import { BookingDialog, MergeDialog, OwnersDialog, SameEntryDialog, type SameAnswer } from "./RegisterDialogs";
import { RegisterDetail } from "./RegisterDetail";
import { DriveDialog } from "./RegisterDrive";
import { RegisterHome, type Shown } from "./RegisterHome";
import { RegisterInsurance } from "./RegisterInsurance";
import { RegisterMonths } from "./RegisterMonths";
import { RegisterSheet, sheetWidth, ZoomArea, type Row } from "./RegisterSheet";
import { RegisterShot } from "./RegisterShots";
import { DEFAULT_ZOOM, RegisterStatus, zoomFrom, zoomStep } from "./RegisterStatus";
import { bandDay, draftBookings, useDraftMarks, type AddEntry, type Change, type SkipShot } from "./registerUi";

const FILTERS: Array<[RegisterFilter, string]> = [["active", "Явах"], ["debt", "Үлдэгдэлтэй"], ["overdue", "Хугацаа хэтэрсэн"], ["soon", "7 хоногт төлөх"], ["people", "Паспорт дутуу"], ["insure", "Даатгал дутуу"], ["noland", "Ланд үнэ бичээгүй"], ["land", "Ланд төлөөгүй"], ["fix", "Засах"], ["gone", "Явсан"], ["cancelled", "Цуцалсан"], ["all", "Бүгд"]];
type View = "home" | "list" | "shots" | "months";
type Reply = Partial<RegisterPayload> & { error?: string; code?: string; savedId?: string; existing?: RegisterEntry };
type Ask = { customer: string; existing: RegisterEntry; fromPicture: boolean; answer: (answer: SameAnswer) => void };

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
  /** The first time it opens on what needs somebody; after that where each person left it. */
  const [viewChoice, setView] = useStored("admin.register.view", "home");
  const view = viewChoice as View;
  /** Only the customers behind one bar of «Самбар». */
  const [picked, setPicked] = useState<Shown | null>(null);
  /** The line whose cell is open for typing. */
  const [editing, setEditing] = useState<string | null>(null);
  useDraftMarks();
  const [hint, setHint] = useStored("admin.register.hint", "1");
  /** The owner's columns can be put away while somebody else looks at the screen. */
  const [landChoice, setLandChoice] = useStored("admin.register.land", "1");
  const showLand = landChoice === "1";
  const [zoomChoice, setZoomChoice] = useStored("admin.register.zoom", String(DEFAULT_ZOOM));
  const zoom = zoomFrom(zoomChoice);
  const setZoom = (next: number) => setZoomChoice(String(next));
  const sheet = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<"new" | "edit" | "merge" | "owners" | "drive" | null>(null);
  /** The departure whose insurance list is open, and the one booking it was opened from. */
  const [insuring, setInsuring] = useState<{ day: string; only: string | null } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  /** Two amounts typed quickly can both be asked about: one question after another. */
  const asking = useRef<Promise<unknown>>(Promise.resolve());
  /** Gone to another tab: a question nobody can answer is closed, and its amount waits as «Хадгалагдаагүй» for the way back. */
  const away = useRef(false);
  const answering = useRef<((answer: SameAnswer) => void) | null>(null);
  useEffect(() => { away.current = false; return () => { away.current = true; answering.current?.("cancel"); }; }, []);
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
      const asked = asking.current.then(() => new Promise<SameAnswer>((resolve) => {
        if (away.current) return resolve("cancel");
        answering.current = resolve;
        setAsk({ customer: booking.facts.customer, existing, fromPicture: Boolean(draft.documentId), answer: resolve });
      }));
      asking.current = asked;
      const answer = await asked;
      setAsk((now) => (now?.existing === existing ? null : now));
      if (answer === "cancel") { toast.info(`${booking.facts.customer}: ${formatMoney(draft.amount)}₮ бичигдээгүй.`); return false; }
      // Nothing is added: the picture goes to the payment it belongs to, or away when that one has its own.
      if (answer === "same" && !draft.documentId) return true;
      if (answer === "same" && existing.documentId !== null) return change({ action: "skipShot", documentId: draft.documentId });
      if (answer === "same") return change({ action: "attachShot", id: existing.id, documentId: draft.documentId, day: draft.day }, "Зургийг төлбөртэй нь холболоо.");
      ({ ok, json } = await send({ ...body, again: true }));
    }
    if (ok) toast.success(`${booking.facts.customer}: ${formatMoney(draft.amount)}₮ бичигдлээ.`);
    else toast.error(`${booking.facts.customer}, ${formatMoney(draft.amount)}₮: ${json.error || "Хадгалж чадсангүй."}`);
    return ok;
  }, [change, send, toast]);

  const skip: SkipShot = useCallback((shot) => {
    void change({ action: "skipShot", documentId: shot.id }).then((ok) => { if (ok) setSkipped({ id: shot.id, name: [shot.senderName, shot.amount ? `${formatMoney(shot.amount)}₮` : ""].filter(Boolean).join(", ") }); });
  }, [change]);

  const today = data?.today ?? "";
  const rows = useMemo<Row[]>(() => (data?.bookings ?? []).map((booking) => ({ booking, money: moneyOf(booking, today) })), [data, today]);
  const money = useMemo(() => new Map(rows.map((row) => [row.booking.id, row.money])), [rows]);
  const found = useMemo(() => rows.filter(({ booking }) => matches(booking, search)), [rows, search]);
  const shown = useMemo<Row[]>(() => inOrder(rows.filter((row) => row.booking.id === editing || (matches(row.booking, search) && shownUnder(row.booking, row.money, filter) && (!picked || inPick(row, picked)))).map((row) => row.booking), filter === "gone").map((booking) => ({ booking, money: money.get(booking.id)! })), [rows, search, filter, picked, editing, money]);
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

  /** The list also comes back by itself: the last picture entered, or the owner's part put away. */
  const shownView: View = view === "months" ? (ownerView ? "months" : "list") : view === "shots" ? (data?.shots.length ? "shots" : "list") : view === "home" ? "home" : "list";
  // It stays there: a new picture an hour later does not take the list away from somebody who is typing in it.
  useEffect(() => { if (data && view !== shownView) setView(shownView); }, [data, view, shownView, setView]);
  const listed = shownView === "list";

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
      const json = (await response.json().catch(() => ({}))) as { outcome?: string; added?: number };
      if (json.added) toast.success(`Нэг зураг дээр байсан өөр ${json.added} хүнийг тусад нь нэмлээ.`);
      else if (json.outcome === "updated") toast.success("Зургаас дахин уншлаа.");
      else if (response.ok) toast.info("Шинэ мэдээлэл олдсонгүй. «Засах» дээр гараар бичнэ үү.");
      else toast.error(json.outcome === "daily_limit" ? "Өнөөдрийн дахин унших тоо дууссан. Маргааш оролдоно уу." : json.outcome === "too_soon" ? "Нэг минутын дараа дахин оролдоно уу." : "Уншиж чадсангүй. «Засах» дээр гараар бичнэ үү.");
    } catch {
      toast.error("Холболт тасарлаа. Дахин оролдоно уу.");
    } finally {
      setBusy(false);
      void load();
    }
  }, [apiFetch, load, toast]);

  /** The name, trip, day and fare are the contract's: they are put right there. */
  const locked = (booking: Booking, worked: boolean) => {
    setOpenId(booking.id);
    if (worked) return toast.info("Энэ нүд өөрөө бодогдож гардаг. Мөнгийг «Төлсөн» нүдэнд бичихэд үлдэгдэл өөрчлөгдөнө.");
    if (booking.contractId) toast.info("Энэ нүд гэрээнээс гардаг. «Гэрээ» дээр дарж засна уу."); else setDialog("edit");
  };
  /** The file holds what the list shows; from the other pages, everybody. Its name says which. */
  const part = !listed ? "бүгд" : [picked?.name ?? FILTERS.find(([key]) => key === filter)![1], search].filter(Boolean).join(", ");
  const download = (land: boolean) => save({ excel: land ? "admin" : "company", ...(listed ? { filter, q: search, ...(picked && { by: picked.by, from: picked.from ?? "", to: picked.to ?? "" }) } : { filter: "all" }) }, `Бүртгэл ${today} (${part.replace(/[\\/:*?"<>|]+/g, "-")}${land ? "; ланд, ашиг" : ""}).xlsx`);
  async function save(query: Record<string, string>, name: string, body?: Record<string, unknown>) {
    setDownloading(true);
    try {
      const response = await apiFetch(`/api/admin/register?${new URLSearchParams(query)}`, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as Reply).error);
      const url = URL.createObjectURL(await response.blob());
      Object.assign(document.createElement("a"), { href: url, download: name }).click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return true;
    } catch (error) {
      toast.error((error instanceof Error && error.message) || "Excel татаж чадсангүй.");
      return false;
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

  const views: Array<[View, string, string]> = [["home", "Самбар", ""], ["list", "Жагсаалт", ""], ...(data.shots.length > 0 ? [["shots", "Шилжүүлгийн зураг", String(data.shots.length)] as [View, string, string]] : []), ...(ownerView ? [["months", "Сарын дүн", ""] as [View, string, string]] : [])];
  const show = (next: RegisterFilter, only: Shown | null = null) => { setFilter(next); setPicked(only); setSearch(""); setOpenId(null); setView("list"); };
  const go = (next: View) => { if (next === "home") setOpenId(null); setView(next); };
  /** Typed for somebody who is not on the screen now: said here, or it would be forgotten. */
  const waiting = [...draftBookings()].filter((id) => id !== openId && id !== editing && !(listed && shown.some((row) => row.booking.id === id))).map((id) => rows.find((row) => row.booking.id === id)?.booking).filter((booking) => booking !== undefined);

  return (
    <div className="relative flex min-h-0 flex-1">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-line bg-surface">
          <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2">
            <div role="group" aria-label="Бүртгэлийн хэсэг" className="scroll-area flex shrink-0 overflow-x-auto rounded-sm bg-surface-sunken p-0.5 max-md:w-full">
              {views.map(([key, name, count]) => (
                <button key={key} type="button" aria-pressed={shownView === key} aria-label={[name, count].filter(Boolean).join(" ")} title={key === "shots" ? "Чатаар ирсэн, бүртгээгүй шилжүүлгийн зураг" : undefined} onClick={() => go(key)}
                  className={cx("flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-semibold max-md:h-9", shownView === key ? "bg-surface text-brand shadow-xs" : "text-ink hover:bg-surface/60")}>{name}{count && <span className="rounded-full bg-brand px-1.5 text-[11px] font-bold tabular-nums text-white">{count}</span>}</button>
              ))}
            </div>
            <label className="relative min-w-28 max-w-sm flex-1 max-md:min-w-36 max-md:basis-36">
              <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"><Icons.search size={15} /></span>
              <input type="search" aria-label="Бүртгэл хайх" placeholder="Нэр, утас, аялал, өдөр (12/27)" value={search} onChange={(event) => { setSearch(event.target.value); setPicked(null); setView("list"); }}
                className="h-8 w-full rounded-sm border border-line-strong bg-surface pl-8 pr-2 text-[13px] text-ink placeholder:text-ink-subtle focus:border-brand focus:ring-3 focus:ring-brand/10 max-md:h-10" />
            </label>
            <Button size="xs" className="max-md:order-2" onClick={() => setDialog("new")}><Icons.plus size={15} /> Гэрээгүй хүн</Button>
            <span className="flex-1 max-md:hidden" />
            {ownerView
              ? <Menu label="Excel татах" busy={downloading} items={[{ label: "Компанийн Excel", hint: `${part}. Ланд үнэ, ашиг орохгүй.`, onSelect: () => void download(false) }, { label: "Ланд, ашигтай Excel", hint: `${part}. Ланд үнэ, ашиг орсон, зөвхөн танд.`, onSelect: () => void download(true) }]}><Icons.download size={15} /> Excel</Menu>
              : <Button size="xs" variant="secondary" loading={downloading} onClick={() => void download(false)}><Icons.download size={15} /> Excel</Button>}
            {data.owner
              ? <Menu label="Бусад тохиргоо" items={[
                { label: "Drive-ийн Excel-ээс шинэчлэх", hint: "Шинэ төлбөр, хүн, ланд үнэ орж ирнэ.", onSelect: () => setDialog("drive") },
                { label: showLand ? "Ланд, ашиг нуух" : "Ланд, ашиг харах", hint: showLand ? "Дэлгэцийг өөр хүнд үзүүлэхэд." : undefined, onSelect: () => { setLandChoice(showLand ? "0" : "1"); if (filter === "land" || filter === "noland") setFilter("active"); if (picked?.by === "company" || filter === "land" || filter === "noland") setPicked(null); } },
                { label: "Ланд үнэ, ашгийг хэн харах вэ", onSelect: () => setDialog("owners") },
                { label: "Шинэчлэх", onSelect: () => void load() },
              ]}><Icons.more size={16} /></Menu>
              : <IconButton size="xs" label="Шинэчлэх" onClick={() => void load()}><Icons.refresh size={15} /></IconButton>}
          </div>
          {shownView === "list" ? <div className="scroll-area flex overflow-x-auto px-1.5 pt-1" role="group" aria-label="Хэнийг харуулах">
            {FILTERS.filter(([key]) => ((key !== "land" && key !== "noland") || ownerView) && (key !== "fix" || filter === "fix" || rows.some((row) => row.money.problem))).map(([key, name]) => {
              const on = filter === key;
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => { setFilter(key); setPicked(null); }}
                  className={cx("h-8 shrink-0 border-b-2 px-2 text-[13px] transition-colors max-md:h-10", on ? "border-brand font-bold text-brand" : "border-transparent font-medium text-ink hover:border-line-strong")}>
                  {name} <span className={cx("tabular-nums", key === "fix" && "font-bold text-danger")}>{found.filter((row) => shownUnder(row.booking, row.money, key)).length}</span>
                </button>
              );
            })}
          </div> : <div className="h-2" />}
          {shownView === "list" && picked && (
            <p className="flex items-center gap-2 border-t border-line bg-brand-soft px-3 py-1 text-[13px] text-ink"><span>Зөвхөн <strong>{picked.name}</strong></span>
              <button type="button" className="font-semibold text-brand underline" onClick={() => setPicked(null)}>Бүгдийг харах</button><button type="button" className="font-semibold text-brand underline" onClick={() => { setPicked(null); go("home"); }}>Самбар руу буцах</button>
            </p>
          )}
          {shownView === "list" && hint === "1" && (
            <p className="flex items-start gap-3 border-t border-line bg-warning-soft px-3 py-1.5 text-[13px] text-ink max-lg:hidden"><span className="flex-1"><strong>Excel шиг шууд бичдэг боллоо:</strong> Төлсөн, Төлсөн өдөр, Төлөх өдөр, Батал., Тэмдэглэл{ownerView && ", Ланд, Зардал"} нүдийг сонгоод бичнэ. Enter хадгална, Esc болино. Нэр дээр дарвал бүх мэдээлэл нь нээгдэнэ.</span>
              <button type="button" className="shrink-0 font-semibold text-brand underline" onClick={() => setHint("0")}>Ойлголоо</button>
            </p>
          )}
          {skipped && (
            <p className="flex items-center justify-between gap-2 bg-warning-soft px-3 py-1.5 text-[13px] text-ink">Зургийг хаслаа: {skipped.name}
              <button type="button" className="font-semibold text-brand underline" onClick={() => void change({ action: "unskipShot", documentId: skipped.id }).then((ok) => { if (ok) setSkipped(null); })}>Буцаах</button>
            </p>
          )}
          {waiting.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-3 border-t border-line bg-danger-soft px-3 py-1.5 text-[13px] text-ink"><span><strong>Бичээд хадгалаагүй:</strong> {waiting.slice(0, 3).map((booking) => booking.facts.customer).join(", ")}{waiting.length > 3 && `, бусад ${waiting.length - 3}`}</span>
              <button type="button" className="font-semibold text-brand underline" onClick={() => { show("all"); setOpenId(waiting[0].id); }}>Нээж үзэх</button>
            </p>
          )}
          {loadError && <p role="alert" className="px-3 py-1.5 text-[13px] font-medium text-danger">{loadError}</p>}
        </div>

        {shownView === "home" ? <RegisterHome rows={rows} shots={data.shots.length} today={today} ownerView={ownerView} onFilter={show} onPick={show} onShots={() => go("shots")} onMonths={() => go("months")} onInsure={(day) => setInsuring({ day, only: null })} /> : <ZoomArea area={sheet} key={`${shownView}:${filter}`} onStep={(direction) => setZoom(zoomStep(zoom, direction))}>
          {shownView === "months" ? <RegisterMonths bookings={data.bookings} expenses={data.expenses} today={today} zoom={zoom} busy={busy} onChange={change} onOpen={setOpenId} /> : shownView === "shots" ? (
            <div className="grid content-start gap-2 px-3 py-3 xl:grid-cols-2">
              <p className="text-[13px] text-ink xl:col-span-2">Банкны дансаа шалгаад «Дансанд орсон» дарна. Дарах хүртэл юу ч бичигдэхгүй.</p>
              {data.shots.map((shot) => <RegisterShot key={shot.id} shot={shot} bookings={data.bookings} today={today} busy={busy} onAdd={addEntry} onSkip={skip} />)}
            </div>
          ) : (
            <>
              <RegisterSheet rows={shown} all={rows} today={today} openId={openId} ownerView={ownerView} zoom={zoom} downloading={downloading} busy={busy} rate={rate} companies={companies} onAdd={addEntry} onChange={change} onLocked={locked} onEditing={setEditing} shotsOf={shotsOf} onOpen={setOpenId} onClose={() => setOpenId(null)} onPeople={(day) => void save({ people: day }, `Зорчигчид ${day}.xlsx`)} onInsure={(day) => setInsuring({ day, only: null })} />
              {!shown.length && <p className="sticky left-0 py-12 text-center text-sm text-ink">
                {search && found.length > 0 ? <>Энэ хэсэгт алга. <button type="button" className="font-semibold text-brand underline" onClick={() => setFilter("all")}>Бусад хэсэгт {found.length} байна: харах</button></> : search ? "Олдсонгүй." : "Энд бүртгэл алга."}
              </p>}
            </>
          )}
        </ZoomArea>}
        {shownView !== "home" && <RegisterStatus totals={shownView === "list" ? totals : null} cancelledOnly={filter === "cancelled"} ownerView={ownerView} zoom={shownView === "shots" ? null : zoom} onZoom={setZoom}
          onFit={shownView === "list" ? () => { if (sheet.current) setZoom(zoomFrom(String(Math.floor((sheet.current.clientWidth / sheetWidth(ownerView)) * 100)))); } : null} />}
      </section>

      {open && (
        <RegisterDetail key={open.booking.id} booking={open.booking} money={open.money} today={today} shots={shotsOf.get(open.booking.id) ?? []} bookings={data.bookings} ownerView={ownerView} rate={rate} companies={companies} busy={busy}
          onAdd={addEntry} onChange={change} onSkip={skip} onOpenContract={onOpenContract} onOpenChat={onOpenChat} onEdit={() => setDialog("edit")} onMerge={() => setDialog("merge")} onFind={find} onReread={reread}
          onInsure={() => setInsuring({ day: listDay(open.booking), only: open.booking.id })} onPeopleExcel={() => void save({ booking: open.booking.id }, `Зорчигчид ${open.booking.facts.customer}.xlsx`)} onClose={() => { document.querySelector<HTMLElement>(`[data-row="${open.booking.id}"]`)?.focus({ preventScroll: true }); setOpenId(null); }} />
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
      {insuring && (
        <RegisterInsurance key={insuring.day} day={insuring.day} only={insuring.only} bookings={data.bookings} today={today} busy={busy} downloading={downloading} apiFetch={apiFetch} onChange={change} onClose={() => setInsuring(null)}
          onOpen={(id) => { setInsuring(null); if (!listed) show("all", { by: "leave", from: insuring.day, to: insuring.day, name: `Явах өдөр: ${bandDay(insuring.day, today)}` }); setOpenId(id); }}
          onExcel={(people) => save({}, `Даатгал ${insuring.day}.xlsx`, { action: "insuranceExcel", people })} />
      )}
      {dialog === "drive" && <DriveDialog apiFetch={apiFetch} onDone={() => void load()} onClose={() => setDialog(null)} onOpen={(id) => { setDialog(null); show("all"); setOpenId(id); }} />}
      {dialog === "owners" && <OwnersDialog owners={data.owners} me={data.me} busy={busy} onClose={() => setDialog(null)} onSave={(owners, was) => void change({ action: "owners", owners, was }, "Хадгалагдлаа.").then((ok) => { if (ok) setDialog(null); })} />}
      {/* Waits while an amount is being typed on another line: it would take the keyboard in the middle of it. */}
      {ask && !editing && <SameEntryDialog customer={ask.customer} existing={ask.existing} fromPicture={ask.fromPicture} onAnswer={ask.answer} />}
    </div>
  );
}
