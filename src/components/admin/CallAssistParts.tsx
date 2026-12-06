import { useState } from "react";
import { Icons, cx } from "@/components/ui";
import type { CallAssistResult, DateOption, FareRow, TripOption } from "@/lib/callAssist/types";

/** Copy text to the clipboard; false when the browser refuses (insecure page, no permission). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyButton({ text, label = "Хуулах", className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          window.setTimeout(() => setDone(false), 1200);
        }
      }}
      className={cx("inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line text-ink-muted transition-colors hover:border-line-strong hover:text-ink focus-visible:outline-brand", className)}
    >
      {done ? <Icons.check size={15} /> : <Icons.file size={15} />}
    </button>
  );
}

/** The trip's page on the website, opened in a new tab. */
export function WebLink({ url, name, compact = false }: { url: string | null; name: string; compact?: boolean }) {
  if (!url) return null;
  return compact ? (
    <a href={url} target="_blank" rel="noreferrer" title="Вэбсайтаас харах" aria-label={`${name}: вэбсайт`}
      className="inline-flex h-7 shrink-0 items-center rounded-md px-2 text-[12.5px] font-semibold text-brand hover:bg-brand-soft">
      Вэб ↗
    </a>
  ) : (
    <a href={url} target="_blank" rel="noreferrer" aria-label={`${name}: вэбсайт`}
      className="inline-flex h-9 shrink-0 items-center rounded-lg border border-line-strong px-3 text-[14px] font-semibold text-brand transition-colors hover:border-brand hover:bg-brand-soft">
      Вэбсайт ↗
    </a>
  );
}

const lowSeats = (option: DateOption) => /цөөн|үлдсэн/u.test(option.seatNote);

/** One departure day: date, fare, seats. Tapping it makes it the call's day. */
export function DateTile({ option, active, onPick }: { option: DateOption; active: boolean; onPick: () => void }) {
  return (
    <button type="button" onClick={onPick} aria-pressed={active} aria-label={`Өдөр: ${option.label}`}
      className={cx("flex min-w-0 flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-brand",
        active ? "border-brand bg-brand-soft ring-1 ring-brand" : "border-line bg-surface hover:border-brand")}>
      <span className="text-[15px] font-semibold leading-5 text-ink">{option.label}</span>
      <span className="text-[14px] font-semibold tabular-nums text-ink-muted">{option.fare ? `${option.fare}${option.fareFrom ? "-аас" : ""}` : "үнэ —"}</span>
      {(option.seatNote || option.saleNote) && (
        <span className={cx("mt-0.5 text-[12px] leading-4", lowSeats(option) ? "font-semibold text-warning" : "text-ink-muted")}>
          {[option.seatNote, option.saleNote].filter(Boolean).join(" · ")}
        </span>
      )}
    </button>
  );
}

function FareTile({ row }: { row: FareRow }) {
  return (
    <div className="min-w-0 rounded-xl bg-surface-sunken px-3 py-2">
      <p className="truncate text-[12.5px] text-ink-muted" title={row.who}>{row.who}</p>
      <p className="text-[18px] font-bold tabular-nums leading-6 text-ink">{row.amount}</p>
      {(row.regular || row.note) && (
        <p className="text-[12px] text-ink-subtle">{row.regular && <s className="mr-1">{row.regular}</s>}{row.note}</p>
      )}
    </div>
  );
}

/** Fares as tiles, the total last and highlighted. */
export function FareGrid({ fares, total, party }: { fares: FareRow[]; total: string | null; party: string | null }) {
  if (!fares.length) return null;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {fares.map((row) => <FareTile key={`${row.who}-${row.amount}`} row={row} />)}
      {total && (
        <div className="col-span-2 flex items-center justify-between gap-3 rounded-xl bg-brand px-4 py-2.5 text-white sm:col-span-3">
          <span className="text-[13.5px] opacity-90">Нийт{party ? ` · ${party}` : ""}</span>
          <span className="text-[24px] font-bold tabular-nums">{total}</span>
        </div>
      )}
    </div>
  );
}

/**
 * One trip in a list: name, website link, and its days as small buttons. `number` shows the position a caller can type
 * ("2") when the list asks which trip; `choose` keeps the asked day when a day of it is tapped.
 */
export function TripRow({ option, onPickTrip, number, choose = false }: {
  option: TripOption;
  onPickTrip: (tripId: string, date: string | null) => void;
  number?: number;
  choose?: boolean;
}) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <div className="flex items-start gap-2">
        {number !== undefined && <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-[12.5px] font-bold text-white">{number}</span>}
        <button type="button" onClick={() => onPickTrip(option.tripId, null)} className="min-w-0 flex-1 text-left text-[14.5px] font-semibold leading-5 text-ink hover:text-brand">
          {option.name}
        </button>
        <WebLink url={option.url} name={option.name} compact />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {option.dates.map((date) => (
          <button key={date.date} type="button" onClick={() => onPickTrip(option.tripId, choose ? null : date.date)}
            title={[date.offsetText, date.seatNote, date.saleNote].filter(Boolean).join(" · ")}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[13px] text-ink transition-colors hover:border-brand hover:bg-brand-soft">
            {lowSeats(date) && <span className="h-1.5 w-1.5 rounded-full bg-warning" aria-hidden />}
            <span className="font-medium">{date.label}</span>
            {date.fare && <span className="tabular-nums text-ink-muted">{date.fare}{date.fareFrom ? "-аас" : ""}</span>}
          </button>
        ))}
        {!option.dates.length && <span className="text-[13px] text-ink-subtle">Нээлттэй өдөр алга</span>}
        {number === undefined && <span className="ml-auto text-[11.5px] text-ink-subtle">{option.why}</span>}
      </div>
    </div>
  );
}

/** Trips going the same way and trips leaving around the asked day. */
export function OtherTrips({ result, onPickTrip }: { result: CallAssistResult; onPickTrip: (tripId: string, date: string | null) => void }) {
  const { sameDirection, around } = result.options;
  if (!sameDirection.length && !around.length) return null;
  const section = (title: string, rows: TripOption[]) => rows.length > 0 && (
    <div className="space-y-2">
      <h3 className="text-[12px] font-bold uppercase tracking-[0.06em] text-ink-muted">{title}</h3>
      {rows.map((option) => <TripRow key={option.tripId} option={option} onPickTrip={onPickTrip} />)}
    </div>
  );
  return (
    <section aria-label="Өөр аялал" className="space-y-4">
      {section("Ижил чиглэл", sameDirection)}
      {section(result.tripName ? "Тэр үеэр гарах бусад аялал" : "Тэр үеэр гарах аялал", around)}
    </section>
  );
}

/** One click, one AI call, only the card's facts. Closed until asked for, so it never gets in the way. */
export function CoachBox({ state }: { state: CallAssistResult["state"] }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; warning: string | null } | null>(null);
  const [error, setError] = useState("");

  async function ask() {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setError("");
    setAnswer(null);
    try {
      const response = await fetch("/api/admin/call-coach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state, question: text }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) setError(typeof data.error === "string" ? data.error : "Туслах хариулсангүй.");
      else setAnswer({ text: String(data.answer ?? ""), warning: typeof data.warning === "string" ? data.warning : null });
    } catch {
      setError("Холболт тасарлаа. Дахин оролдоно уу.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13.5px] font-medium text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink">
        <Icons.ai size={15} /> AI-аас асуух
      </button>
    );
  }
  return (
    <section aria-label="Туслахаас асуух" className="space-y-2 rounded-2xl border border-line bg-surface p-3.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink"><Icons.ai size={15} /> AI-аас асуух</h3>
        <button type="button" aria-label="Хаах" onClick={() => setOpen(false)} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-subtle hover:bg-surface-sunken hover:text-ink"><Icons.close size={13} /></button>
      </div>
      <div className="flex gap-2">
        <input autoFocus value={question} maxLength={500} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void ask(); }}
          placeholder="Жишээ: найз нь хямдхан авсан гэж байна"
          className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 text-[15px] text-ink placeholder:text-ink-subtle focus-visible:outline-brand" />
        <button type="button" disabled={busy || !question.trim()} onClick={() => void ask()}
          className="h-10 shrink-0 rounded-lg bg-brand px-4 text-[14px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? "…" : "Асуух"}
        </button>
      </div>
      <p className="text-[11.5px] text-ink-subtle">Нэг асуулт = нэг AI дуудлага. Зөвхөн дэлгэц дээрх мэдээллээр хариулна.</p>
      {error && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[14px] text-danger">{error}</p>}
      {answer && (
        <div className="space-y-1.5" aria-live="polite">
          <p className="rounded-xl bg-brand-soft px-3.5 py-2.5 text-[16px] leading-6 text-ink">{answer.text}</p>
          {answer.warning && <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13.5px] text-warning">{answer.warning}</p>}
        </div>
      )}
    </section>
  );
}
