import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Icons, cx } from "@/components/ui";
import { EMPTY_CALL_STATE, type CallAssistResult, type CallState, type DateStatus } from "@/lib/callAssist/types";
import { CoachBox, CopyButton, DateTile, FareGrid, OtherTrips, TripRow, WebLink } from "./CallAssistParts";

type Chip = "trip" | "date" | "party" | "hotel" | "package";
const CHIP_LABEL: Record<Chip, string> = { trip: "Аялал", date: "Огноо", party: "Хүн", hotel: "Буудал", package: "Багц" };

const OPEN = "border-success bg-success-soft text-success";
const WARN = "border-warning bg-warning-soft text-warning";
const SHUT = "border-danger bg-danger-soft text-danger";
const STATUS_STYLE: Record<DateStatus, string> = {
  open: OPEN, low: WARN, full: SHUT, paused: SHUT, cancelled: SHUT, past: SHUT, not_scheduled: SHUT, not_enough_seats: WARN, unavailable: SHUT,
};

/** What each chip clears from the call when its × is pressed. */
function without(state: CallState, chip: Chip): CallState {
  if (chip === "trip") return { ...state, tripId: null, candidateIds: [], hotel: null, package: null };
  if (chip === "date") return { ...state, date: null, window: null };
  if (chip === "party") return { ...state, passengers: [], groupSize: null };
  return { ...state, [chip]: null };
}

const EXAMPLES: Array<[string, string]> = [["12/30 <чиглэл>", "өдөр, чиглэл"], ["2+1", "2 том, 1 хүүхэд"], ["хүүхэд 5 настай", "нас"], ["3 сард", "сарын өдрүүд"], ["2", "жагсаалтын 2 дахь"]];

export function CallAssistTab() {
  const [state, setState] = useState<CallState>(EMPTY_CALL_STATE);
  const [result, setResult] = useState<CallAssistResult | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  // The call state lives in a ref too: every line is sent with the state the LAST answer left, even when the caller types
  // the next line before the previous answer is back. Lines are sent one after another; «Шинэ дуудлага» drops what waits.
  const stateRef = useRef<CallState>(EMPTY_CALL_STATE);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  const epoch = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const run = useCallback((make: (current: CallState) => { text?: string; state: CallState; pickTripId?: string; fresh?: boolean }) => {
    const mine = epoch.current;
    waiting.current += 1;
    setBusy(true);
    setError("");
    queue.current = queue.current.then(async () => {
      if (mine !== epoch.current) return;
      try {
        const response = await fetch("/api/admin/call-assist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(make(stateRef.current)) });
        const data = await response.json().catch(() => ({}));
        if (mine !== epoch.current) return;
        if (response.status === 401) setError("Нэвтрэлт дууссан байна. Хуудсыг дахин ачаалж нэвтэрнэ үү.");
        else if (!response.ok || !data.result) setError(response.status === 503 ? "Аяллын мэдээлэл түр уншигдсангүй. Дахин оролдоно уу." : "Алдаа гарлаа. Дахин оролдоно уу.");
        else {
          const next = data.result as CallAssistResult;
          stateRef.current = next.state;
          setResult(next);
          setState(next.state);
          if (typeof data.loadedAt === "number") setLoadedAt(data.loadedAt);
        }
      } catch {
        if (mine === epoch.current) setError("Холболт тасарлаа. Дахин оролдоно уу.");
      }
    }).finally(() => {
      waiting.current -= 1;
      if (waiting.current === 0) setBusy(false);
    });
  }, []);

  // Opening the tab reads the catalogue once (an empty line changes nothing), so the first typed line is as quick as the rest.
  useEffect(() => {
    let live = true;
    fetch("/api/admin/call-assist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "", state: EMPTY_CALL_STATE }) })
      .then((response) => response.json())
      .then((data) => { if (live && typeof data?.loadedAt === "number") setLoadedAt(data.loadedAt); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
    // «/» jumps back to the line from anywhere on the page, the way a search box does.
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      if (event.key === "/" && !editing) { event.preventDefault(); inputRef.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput("");
    run((current) => ({ text, state: current }));
  }

  const newCall = () => {
    epoch.current += 1;
    stateRef.current = EMPTY_CALL_STATE;
    setState(EMPTY_CALL_STATE); setResult(null); setError(""); setInput(""); setBusy(false); setLoadedAt(null);
    inputRef.current?.focus();
  };
  const pickDate = (date: string) => run((current) => ({ state: { ...current, date, window: null } }));
  const pickTrip = (tripId: string, date: string | null) => run((current) => (date
    ? { state: { ...current, tripId, candidateIds: [], date, window: null, hotel: null, package: null } }
    : { state: current, pickTripId: tripId }));

  const chips = result?.chips ?? null;
  const chipList = chips ? (Object.keys(CHIP_LABEL) as Chip[]).filter((chip) => chips[chip]) : [];
  const time = loadedAt ? new Date(loadedAt).toLocaleTimeString("mn-MN", { hour: "2-digit", minute: "2-digit" }) : null;

  return (
    <div className="scroll-area min-h-0 flex-1 overflow-y-auto">
      <div className="sticky top-0 z-10 border-b border-line bg-canvas/95 backdrop-blur">
        <form onSubmit={submit} className="mx-auto flex w-full max-w-6xl items-center gap-2 px-4 py-3 sm:px-6" role="search" aria-label="Дуудлагын мөр">
          <div className="relative min-w-0 flex-1">
            <Icons.search size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-subtle" />
            <input ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} maxLength={400} autoComplete="off" spellCheck={false}
              onKeyDown={(event) => { if (event.key === "Escape") setInput(""); }}
              placeholder="12/30 <чиглэл> 2+1"
              aria-label="Үйлчлүүлэгчийн хэлснийг товчоор бичих"
              className="h-13 w-full rounded-xl border border-line-strong bg-surface pl-12 pr-4 text-[19px] text-ink shadow-xs placeholder:text-ink-subtle focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-soft" />
          </div>
          <button type="button" onClick={() => run((current) => ({ state: current, fresh: true }))} title={time ? `Суудал, үнэ шинэчлэх (${time} цагийнх)` : "Суудал, үнэ шинэчлэх"} aria-label="Мэдээлэл шинэчлэх"
            className="flex h-13 w-13 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-surface text-ink-muted transition-colors hover:text-ink">
            <Icons.refresh size={18} className={busy ? "animate-spin" : undefined} />
          </button>
          <button type="button" onClick={newCall} className="h-13 shrink-0 rounded-xl bg-ink px-4 text-[14.5px] font-semibold text-white transition-opacity hover:opacity-90">
            <span className="sm:hidden">Шинэ</span><span className="hidden sm:inline">Шинэ дуудлага</span>
          </button>
        </form>
        {(chipList.length > 0 || time) && (
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-1.5 px-4 pb-3 sm:px-6">
            {chipList.map((chip) => (
              <span key={chip} className="inline-flex max-w-full items-center gap-1 rounded-full bg-surface py-1 pl-3 pr-1 text-[13.5px] text-ink shadow-xs ring-1 ring-line">
                <span className="text-ink-subtle">{CHIP_LABEL[chip]}</span> <strong className="truncate font-semibold">{chips![chip]}</strong>
                <button type="button" aria-label={`${CHIP_LABEL[chip]} устгах`} onClick={() => run((current) => ({ state: without(current, chip) }))}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-subtle hover:bg-surface-sunken hover:text-ink"><Icons.close size={12} /></button>
              </span>
            ))}
            {time && <span className="ml-auto text-[12px] text-ink-subtle">Мэдээлэл {time}</span>}
          </div>
        )}
      </div>

      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6">
        {error && <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-[15px] text-danger">{error}</p>}

        {!result && !error && (
          <div className="py-10 text-center">
            <p className="text-[20px] font-semibold text-ink">Үйлчлүүлэгчийн хэлснийг товчоор бич</p>
            <p className="mt-1 text-[15px] text-ink-muted">Үнэ, суудал, өөр өдөр, өөр аялал шууд гарна.</p>
            <div className="mx-auto mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
              {EXAMPLES.map(([example, meaning]) => (
                <span key={example} className="rounded-xl bg-surface px-3 py-2 text-left shadow-xs ring-1 ring-line">
                  <code className="block text-[14.5px] font-semibold text-ink">{example}</code>
                  <span className="text-[12px] text-ink-subtle">{meaning}</span>
                </span>
              ))}
            </div>
          </div>
        )}

        {result && (
          <div className={cx("grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]", busy && "opacity-70 transition-opacity")} aria-live="polite" aria-busy={busy}>
            <div className="min-w-0 space-y-4">
              {result.noData && (
                <div role="status" className="flex items-start gap-2.5 rounded-xl border border-danger bg-danger-soft px-4 py-3 text-[15.5px] leading-6 text-danger">
                  <Icons.alert size={18} className="mt-0.5 shrink-0" />
                  <div><strong className="font-semibold">Өгөгдөл алга.</strong> {result.noData}</div>
                </div>
              )}

              {result.tripName ? (
                <section aria-label="Аялал" className="space-y-4 rounded-2xl bg-surface p-4 shadow-xs ring-1 ring-line sm:p-5">
                  <div className="flex items-start gap-2">
                    <h1 className="min-w-0 flex-1 text-[22px] font-bold leading-7 text-ink">{result.headline}</h1>
                    <WebLink url={result.tripUrl} name={result.headline} />
                    {result.note && <CopyButton text={result.note} label="Дуудлагын тэмдэглэл хуулах" />}
                  </div>

                  {result.status === "ended_trip" ? (
                    <div className="space-y-1 rounded-xl border border-danger bg-danger-soft px-4 py-3 text-[15px] leading-6 text-ink">
                      {result.say.map((line) => <p key={line.text}>{line.text}</p>)}
                    </div>
                  ) : result.date ? (
                    <div className={cx("flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border-l-4 px-4 py-2.5", STATUS_STYLE[result.date.status])}>
                      <span className="text-[19px] font-bold">{result.date.label}</span>
                      <span className="text-[16px] font-semibold">{result.date.statusText}</span>
                      {result.date.seatNote && <span className="text-[14px] text-ink-muted">{result.date.seatNote}</span>}
                    </div>
                  ) : (
                    <p className="rounded-xl bg-surface-sunken px-4 py-2.5 text-[15px] text-ink-muted">Өдөр сонгоогүй — доорх өдрөөс дар эсвэл огноо бич.</p>
                  )}

                  <FareGrid fares={result.fares} total={result.total} party={chips?.party ?? null} />

                  {result.info.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {result.info.map((fact) => <span key={fact} className="rounded-lg bg-surface-sunken px-2.5 py-1 text-[13.5px] text-ink">{fact}</span>)}
                    </div>
                  )}

                  {result.needs.length > 0 && (
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] text-ink">
                      <span className="rounded-md bg-warning-soft px-2 py-0.5 text-[12px] font-bold uppercase tracking-wide text-warning">Дутуу</span>
                      {result.needs.map((need) => need.question.replace(/[?.]+$/, "")).join(" · ")}
                    </p>
                  )}

                  {result.calendar.length > 0 && (
                    <div className="space-y-2 border-t border-line pt-4">
                      <h2 className="text-[12px] font-bold uppercase tracking-[0.06em] text-ink-muted">Гарах өдрүүд</h2>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                        {result.calendar.map((option) => <DateTile key={option.date} option={option} active={option.date === result.state.date} onPick={() => pickDate(option.date)} />)}
                      </div>
                    </div>
                  )}
                </section>
              ) : (
                <h1 className="text-[22px] font-bold leading-7 text-ink">
                  {result.headline}
                  {result.status === "pick_trip" && <span className="ml-2 text-[15px] font-normal text-ink-muted">дугаараа бич эсвэл дар</span>}
                </h1>
              )}

              {result.pick.length > 0 && (
                <section aria-label={result.pickTitle} className="space-y-2">
                  {result.status !== "pick_trip" && <h2 className="text-[12px] font-bold uppercase tracking-[0.06em] text-ink-muted">{result.pickTitle}</h2>}
                  {result.pick.map((option, index) => <TripRow key={option.tripId} option={option} number={result.status === "pick_trip" ? index + 1 : undefined} choose onPickTrip={pickTrip} />)}
                </section>
              )}
            </div>

            <aside className="min-w-0 space-y-4">
              <OtherTrips result={result} onPickTrip={pickTrip} />
              <CoachBox state={state} />
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
