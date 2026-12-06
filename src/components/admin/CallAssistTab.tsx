import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Icons, cx } from "@/components/ui";
import { EMPTY_CALL_STATE, type CallAssistResult, type CallState, type DateStatus } from "@/lib/callAssist/types";
import { CoachBox, CopyButton, OptionsPanel, TripRow } from "./CallAssistParts";

type Chip = "trip" | "date" | "party" | "hotel" | "package";
const CHIP_LABEL: Record<Chip, string> = { trip: "Аялал", date: "Огноо", party: "Хүн", hotel: "Буудал", package: "Багц" };
const MAX_LINES_SHOWN = 6;

const STATUS_STYLE: Record<DateStatus, string> = {
  open: "bg-success-soft text-success", low: "bg-warning-soft text-warning", full: "bg-danger-soft text-danger", paused: "bg-danger-soft text-danger",
  cancelled: "bg-danger-soft text-danger", past: "bg-danger-soft text-danger", not_scheduled: "bg-danger-soft text-danger",
  not_enough_seats: "bg-warning-soft text-warning", unavailable: "bg-danger-soft text-danger",
};

/** What each chip clears from the call when its × is pressed. */
function without(state: CallState, chip: Chip): CallState {
  if (chip === "trip") return { ...state, tripId: null, candidateIds: [], hotel: null, package: null };
  if (chip === "date") return { ...state, date: null, window: null };
  if (chip === "party") return { ...state, passengers: [], groupSize: null };
  return { ...state, [chip]: null };
}

const EXAMPLES = ["12/30 <чиглэл>", "2 том 1 хүүхэд", "2+1", "3 сард"];

export function CallAssistTab() {
  const [state, setState] = useState<CallState>(EMPTY_CALL_STATE);
  const [result, setResult] = useState<CallAssistResult | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState<string[]>([]);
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
    setTyped((previous) => [text, ...previous].slice(0, MAX_LINES_SHOWN));
    run((current) => ({ text, state: current }));
  }

  const newCall = () => {
    epoch.current += 1;
    stateRef.current = EMPTY_CALL_STATE;
    setState(EMPTY_CALL_STATE); setResult(null); setTyped([]); setError(""); setInput(""); setBusy(false); setLoadedAt(null);
    inputRef.current?.focus();
  };
  const pickDate = (date: string) => run((current) => ({ state: { ...current, date, window: null } }));
  const pickTrip = (tripId: string, date: string | null) => run((current) => (date
    ? { state: { ...current, tripId, candidateIds: [], date, window: null, hotel: null, package: null } }
    : { state: current, pickTripId: tripId }));

  const chips = result?.chips ?? null;
  const chipList = chips ? (Object.keys(CHIP_LABEL) as Chip[]).filter((chip) => chips[chip]) : [];

  return (
    <div className="scroll-area min-h-0 flex-1 overflow-y-auto">
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6">
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2" role="search" aria-label="Дуудлагын мөр">
        <div className="relative min-w-0 flex-1 basis-72">
          <input ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} maxLength={400} autoComplete="off" spellCheck={false}
            onKeyDown={(event) => { if (event.key === "Escape") setInput(""); }}
            placeholder="Жишээ: 12/30 <чиглэл> · 2+1 · 3 сард"
            aria-label="Үйлчлүүлэгчийн хэлснийг товчоор бичих"
            className="h-14 w-full rounded-2xl border-2 border-line-strong bg-surface pl-5 pr-14 text-[20px] text-ink shadow-xs placeholder:text-ink-subtle focus-visible:border-brand focus-visible:outline-none" />
          <button type="submit" aria-label="Илгээх" disabled={!input.trim()}
            className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl bg-brand text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-40">
            <Icons.send size={18} />
          </button>
        </div>
        <button type="button" onClick={() => run((current) => ({ state: current, fresh: true }))} title="Аяллын мэдээллийг шинэчлэх (суудал, үнэ)" aria-label="Мэдээлэл шинэчлэх"
          className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line-strong bg-surface text-ink-muted transition-colors hover:text-ink">
          <Icons.refresh size={18} className={busy ? "animate-spin" : undefined} />
        </button>
        <button type="button" onClick={newCall} className="h-14 rounded-2xl border border-line-strong bg-surface px-4 text-[15px] font-semibold text-ink transition-colors hover:border-brand hover:bg-brand-soft">
          Шинэ дуудлага
        </button>
      </form>

      {(typed.length > 0 || loadedAt) && (
        <div className="-mt-2 flex items-center justify-between gap-3 text-[12.5px] text-ink-subtle">
          <p className="min-w-0 truncate" aria-label="Энэ дуудлагын мөрүүд">{typed.join("  ·  ")}</p>
          {loadedAt && <span className="shrink-0" title="Суудал, үнийг шинэчлэх бол дугуй сумыг дарна">Мэдээлэл {new Date(loadedAt).toLocaleTimeString("mn-MN", { hour: "2-digit", minute: "2-digit" })} цагт уншсан</span>}
        </div>
      )}
      {error && <p role="alert" className="rounded-xl bg-danger-soft px-4 py-3 text-[15px] text-danger">{error}</p>}

      {!result && !error && (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-6 text-ink">
          <p className="text-[18px] font-semibold">Үйлчлүүлэгч юу хэлснийг товчоор бичээрэй.</p>
          <p className="mt-1 text-[15px] text-ink-muted">Чиглэл, өдөр, хүний тоог бичихэд хэлэх үг, үнэ, суудал, өөр сонголт шууд гарна. Мэдээлэл зөвхөн аяллын системээс.</p>
          <div className="mt-3 flex flex-wrap gap-2">{EXAMPLES.map((example) => <span key={example} className="rounded-full bg-surface-sunken px-3 py-1 text-[14px] text-ink-muted">{example}</span>)}</div>
          <p className="mt-3 text-[13px] text-ink-subtle">«/» дарвал бичих мөр рүү буцна · Esc мөрийг цэвэрлэнэ</p>
        </div>
      )}

      {result && (
        <div className={cx("grid min-h-0 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]", busy && "opacity-70 transition-opacity")} aria-live="polite" aria-busy={busy}>
          <div className="min-w-0 space-y-4">
            {chipList.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Дуудлагын мэдээлэл">
                {chipList.map((chip) => (
                  <span key={chip} className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-surface py-1 pl-3 pr-1 text-[14px] text-ink">
                    <span className="text-ink-muted">{CHIP_LABEL[chip]}:</span> <strong className="font-semibold">{chips![chip]}</strong>
                    <button type="button" aria-label={`${CHIP_LABEL[chip]} устгах`} onClick={() => run((current) => ({ state: without(current, chip) }))}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-ink-subtle hover:bg-surface-sunken hover:text-ink"><Icons.close size={12} /></button>
                  </span>
                ))}
              </div>
            )}

            {result.noData && (
              <div role="status" className="flex items-start gap-2.5 rounded-xl border border-danger bg-danger-soft px-4 py-3 text-[16px] leading-6 text-danger">
                <Icons.alert size={18} className="mt-0.5 shrink-0" />
                <div><strong className="font-semibold">Өгөгдөл алга.</strong> {result.noData}</div>
              </div>
            )}

            {result.tripName && (
              <section aria-label="Аялал" className="space-y-3 rounded-2xl border border-line bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <h1 className="min-w-0 text-[22px] font-bold leading-7 text-ink">{result.headline}</h1>
                  {result.tripUrl && (
                    <a href={result.tripUrl} target="_blank" rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-[14px] font-semibold text-brand transition-colors hover:border-brand hover:bg-brand-soft">
                      Вэбсайт ↗
                    </a>
                  )}
                </div>
                {result.date && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cx("rounded-full px-3 py-1 text-[14px] font-semibold", STATUS_STYLE[result.date.status])}>{result.date.label} · {result.date.statusText}</span>
                    {result.date.seatNote && <span className="text-[14px] font-medium text-ink-muted">{result.date.seatNote}</span>}
                  </div>
                )}
                {result.fares.length > 0 && (
                  <dl className="divide-y divide-line rounded-xl border border-line">
                    {result.fares.map((row) => (
                      <div key={`${row.who}-${row.amount}`} className="flex items-baseline justify-between gap-3 px-3 py-2 text-[16px]">
                        <dt className="text-ink-muted">{row.who}{row.note ? <span className="text-ink-subtle"> · {row.note}</span> : null}</dt>
                        <dd className="font-semibold tabular-nums text-ink">{row.regular && <s className="mr-2 font-normal text-ink-subtle">{row.regular}</s>}{row.amount}</dd>
                      </div>
                    ))}
                    {result.total && <div className="flex items-baseline justify-between gap-3 bg-brand-soft px-3 py-2.5 text-[20px]"><dt className="font-semibold text-ink">Нийт</dt><dd className="font-bold tabular-nums text-ink">{result.total}</dd></div>}
                  </dl>
                )}
                {result.info.length > 0 && <p className="text-[14.5px] leading-6 text-ink-muted">{result.info.join(" · ")}</p>}
                {result.needs.length > 0 && <p className="rounded-lg bg-warning-soft px-3 py-2 text-[14.5px] text-ink">Дутуу: {result.needs.map((need) => need.question.replace(/[?.]+$/, "")).join(" · ")}</p>}
              </section>
            )}

            {!result.tripName && (
              <h1 className="text-[22px] font-bold leading-7 text-ink">{result.headline}</h1>
            )}

            {result.pick.length > 0 && (
              <section aria-label={result.pickTitle} className="space-y-2">
                <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">{result.pickTitle}</h2>
                <div className="space-y-2">{result.pick.map((option) => <TripRow key={option.tripId} option={option} choose onPickTrip={pickTrip} />)}</div>
              </section>
            )}
          </div>

          <aside className="min-w-0 space-y-4">
            <OptionsPanel result={result} onPickDate={pickDate} onPickTrip={pickTrip} />
            <CoachBox state={state} />
            {result.note && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5">
                <span className="text-[13.5px] text-ink-muted">Дуудлагын тэмдэглэл хуулах</span>
                <CopyButton text={result.note} label="Тэмдэглэл хуулах" />
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
    </div>
  );
}
