import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Menu } from "@/components/admin/Menu";
import { useStored } from "@/components/admin/useStored";
import { Button, cx, IconButton, Icons, Spinner, useToast } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { inOrder, matches, moneyOf, totalsOf, type RegisterFilter } from "@/lib/register/money";
import { shownUnder } from "@/lib/register/people";
import { awaitsPayment, bookingsForShot } from "@/lib/register/shots";
import type { BookingFacts, FoundPassport, RegisterEntry, RegisterPayload } from "@/lib/register/types";
import { BookingDialog, MergeDialog, OwnersDialog, SameEntryDialog, type SameAnswer } from "./RegisterDialogs";
import { RegisterDetail } from "./RegisterDetail";
import { RegisterMonths } from "./RegisterMonths";
import { RegisterSheet, sheetWidth, ZoomArea, type Row } from "./RegisterSheet";
import { RegisterShot } from "./RegisterShots";
import { DEFAULT_ZOOM, RegisterStatus, zoomFrom, zoomStep } from "./RegisterStatus";
import { type AddEntry, type Change, type SkipShot } from "./registerUi";

const FILTERS: Array<[RegisterFilter, string]> = [["active", "Явах"], ["debt", "Үлдэгдэлтэй"], ["overdue", "Хугацаа хэтэрсэн"], ["people", "Паспорт дутуу"], ["land", "Ланд төлөөгүй"], ["fix", "Засах"], ["gone", "Явсан"], ["cancelled", "Цуцалсан"], ["all", "Бүгд"]];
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
  const [view, setView] = useState<"list" | "shots" | "months">("list");
  /** The owner's columns can be put away while somebody else looks at the screen. */
  const [landChoice, setLandChoice] = useStored("admin.register.land", "1");
  const showLand = landChoice === "1";
  const [zoomChoice, setZoomChoice] = useStored("admin.register.zoom", String(DEFAULT_ZOOM));
  const zoom = zoomFrom(zoomChoice);
  const setZoom = (next: number) => setZoomChoice(String(next));
  const sheet = useRef<HTMLDivElement>(null);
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

  /** The list also comes back by itself: the last picture entered, or the owner's part put away. */
  const shownView = view === "months" && ownerView ? "months" : view === "shots" && data.shots.length > 0 ? "shots" : "list";
  const pressed = (on: boolean) => (on ? "!border-brand !bg-brand-soft !text-brand" : "");

  return (
    <div className="relative flex min-h-0 flex-1">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-line bg-surface">
          <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2">
            <label className="relative min-w-52 max-w-sm flex-1 max-md:min-w-36 max-md:basis-36">
              <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"><Icons.search size={15} /></span>
              <input type="search" aria-label="Бүртгэл хайх" placeholder="Нэр, утас, аялал, өдөр (12/27)" value={search} onChange={(event) => { setSearch(event.target.value); setView("list"); }}
                className="h-8 w-full rounded-sm border border-line-strong bg-surface pl-8 pr-2 text-[13px] text-ink placeholder:text-ink-subtle focus:border-brand focus:ring-3 focus:ring-brand/10 max-md:h-10" />
            </label>
            <Button size="xs" className="max-md:order-2" onClick={() => setDialog("new")}><Icons.plus size={15} /> Гэрээгүй хүн</Button>
            <span className="flex-1 max-md:hidden" />
            {data.shots.length > 0 && <Button size="xs" variant="secondary" aria-pressed={shownView === "shots"} className={cx("max-md:order-2", pressed(shownView === "shots"))} aria-label={`Шилжүүлгийн зураг ${data.shots.length}`} title="Чатаар ирсэн, бүртгээгүй шилжүүлгийн зураг" onClick={() => setView(shownView === "shots" ? "list" : "shots")}><Icons.image size={15} /> <span className="max-md:hidden">Шилжүүлгийн зураг</span><span className="md:hidden">Зураг</span> <span className="rounded-full bg-brand px-1.5 text-[11px] font-bold tabular-nums text-white">{data.shots.length}</span></Button>}
            {ownerView && <Button size="xs" variant="secondary" aria-pressed={shownView === "months"} className={cx("max-md:order-2", pressed(shownView === "months"))} aria-label="Сарын дүн" title="Сарын дүн" onClick={() => setView(shownView === "months" ? "list" : "months")}><Icons.chart size={15} /> Сарын дүн</Button>}
            {ownerView
              ? <Menu label="Excel татах" busy={downloading} items={[{ label: "Компанийн Excel", hint: "Ланд үнэ, ашиг аль нь ч орохгүй. Ажилтанд өгч болно.", onSelect: () => void download(false) }, { label: "Ланд, ашигтай Excel", hint: "Ланд үнэ, ашиг орсон. Зөвхөн танд.", onSelect: () => void download(true) }]}><Icons.download size={15} /> Excel</Menu>
              : <Button size="xs" variant="secondary" loading={downloading} onClick={() => void download(false)}><Icons.download size={15} /> Excel</Button>}
            {data.owner
              ? <Menu label="Бусад тохиргоо" items={[
                { label: showLand ? "Ланд, ашиг нуух" : "Ланд, ашиг харах", hint: showLand ? "Дэлгэцийг өөр хүнд үзүүлэхэд." : undefined, onSelect: () => { setLandChoice(showLand ? "0" : "1"); if (view === "months") setView("list"); } },
                { label: "Ланд үнэ, ашгийг хэн харах вэ", onSelect: () => setDialog("owners") },
                { label: "Шинэчлэх", onSelect: () => void load() },
              ]}><Icons.more size={16} /></Menu>
              : <IconButton size="xs" label="Шинэчлэх" onClick={() => void load()}><Icons.refresh size={15} /></IconButton>}
          </div>
          <div className="scroll-area flex overflow-x-auto px-1.5 pt-1" role="group" aria-label="Хэнийг харуулах">
            {FILTERS.filter(([key]) => (key !== "land" || ownerView) && (key !== "fix" || filter === "fix" || rows.some((row) => row.money.problem))).map(([key, name]) => {
              const on = filter === key && shownView === "list";
              return (
                <button key={key} type="button" aria-pressed={on} onClick={() => { setFilter(key); setView("list"); }}
                  className={cx("h-8 shrink-0 border-b-2 px-2 text-[13px] transition-colors max-md:h-10", on ? "border-brand font-bold text-brand" : "border-transparent font-medium text-ink hover:border-line-strong")}>
                  {name} <span className={cx("tabular-nums", key === "fix" && "font-bold text-danger")}>{found.filter((row) => shownUnder(row.booking, row.money, key)).length}</span>
                </button>
              );
            })}
          </div>
          {skipped && (
            <p className="flex items-center justify-between gap-2 bg-warning-soft px-3 py-1.5 text-[13px] text-ink">Зургийг хаслаа: {skipped.name}
              <button type="button" className="font-semibold text-brand underline" onClick={() => void change({ action: "unskipShot", documentId: skipped.id }).then((ok) => { if (ok) setSkipped(null); })}>Буцаах</button>
            </p>
          )}
          {loadError && <p role="alert" className="px-3 py-1.5 text-[13px] font-medium text-danger">{loadError}</p>}
        </div>

        <ZoomArea area={sheet} key={`${shownView}:${filter}`} onStep={(direction) => setZoom(zoomStep(zoom, direction))}>
          {shownView === "months" ? <RegisterMonths bookings={data.bookings} expenses={data.expenses} today={today} zoom={zoom} busy={busy} onChange={change} onOpen={setOpenId} /> : shownView === "shots" ? (
            <div className="grid content-start gap-2 px-3 py-3 xl:grid-cols-2">
              <p className="text-[13px] text-ink xl:col-span-2">Банкны дансаа шалгаад «Дансанд орсон» дарна. Дарах хүртэл юу ч бичигдэхгүй.</p>
              {data.shots.map((shot) => <RegisterShot key={shot.id} shot={shot} bookings={data.bookings} today={today} busy={busy} onAdd={addEntry} onSkip={skip} />)}
            </div>
          ) : (
            <>
              <RegisterSheet rows={shown} all={rows} today={today} openId={openId} ownerView={ownerView} zoom={zoom} busy={downloading} shotsOf={shotsOf} onOpen={setOpenId} onClose={() => setOpenId(null)} onPeople={(day) => void save({ people: day }, `Зорчигчид ${day}.xlsx`)} />
              {!shown.length && <p className="sticky left-0 py-12 text-center text-sm text-ink">
                {search && found.length > 0 ? <>Энэ хэсэгт алга. <button type="button" className="font-semibold text-brand underline" onClick={() => setFilter("all")}>Бусад хэсэгт {found.length} байна: харах</button></> : search ? "Олдсонгүй." : "Энд бүртгэл алга."}
              </p>}
            </>
          )}
        </ZoomArea>
        <RegisterStatus totals={shownView === "list" ? totals : null} cancelledOnly={filter === "cancelled"} ownerView={ownerView} zoom={shownView === "shots" ? null : zoom} onZoom={setZoom}
          onFit={shownView === "list" ? () => { if (sheet.current) setZoom(zoomFrom(String(Math.floor((sheet.current.clientWidth / sheetWidth(ownerView)) * 100)))); } : null} />
      </section>

      {open && (
        <RegisterDetail key={open.booking.id} booking={open.booking} money={open.money} today={today} shots={shotsOf.get(open.booking.id) ?? []} bookings={data.bookings} ownerView={ownerView} rate={rate} companies={companies} busy={busy}
          onAdd={addEntry} onChange={change} onSkip={skip} onOpenContract={onOpenContract} onOpenChat={onOpenChat} onEdit={() => setDialog("edit")} onMerge={() => setDialog("merge")} onFind={find} onReread={reread}
          onPeopleExcel={() => void save({ booking: open.booking.id }, `Зорчигчид ${open.booking.facts.customer}.xlsx`)} onClose={() => { document.querySelector<HTMLElement>(`[data-row="${open.booking.id}"]`)?.focus({ preventScroll: true }); setOpenId(null); }} />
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
