import { useState, type ReactNode } from "react";
import { Icons, cx } from "@/components/ui";
import type { CallAssistResult, DateOption, ObjectionScript, SayLine, TripOption } from "@/lib/callAssist/types";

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
      className={cx("inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-subtle transition-colors hover:bg-surface-sunken hover:text-ink focus-visible:outline-brand", className)}
    >
      {done ? <Icons.check size={15} /> : <Icons.file size={15} />}
    </button>
  );
}

const KIND_STYLE: Record<SayLine["kind"], string> = {
  answer: "border-brand bg-brand-soft text-ink text-[19px] leading-8 font-semibold",
  detail: "border-line-strong bg-surface text-ink text-[17px] leading-7",
  offer: "border-line bg-surface text-ink-muted text-[16px] leading-7",
  ask: "border-warning bg-warning-soft text-ink text-[17px] leading-7 font-medium",
  close: "border-success bg-success-soft text-ink text-[17px] leading-7 font-medium",
};

/** The lines to say, in order, each copyable. */
export function SayCard({ lines }: { lines: SayLine[] }) {
  if (!lines.length) return null;
  return (
    <section aria-label="Хэлэх үг" className="space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">Хэлэх үг</h2>
        <CopyButton text={lines.map((line) => line.text).join("\n")} label="Бүх мөрийг хуулах" />
      </div>
      <ol className="space-y-2">
        {lines.map((line, index) => (
          <li key={`${index}-${line.text}`} className={cx("flex items-start gap-2 rounded-xl border-l-4 py-2.5 pl-4 pr-2", KIND_STYLE[line.kind])}>
            <span className="min-w-0 flex-1 break-words">{line.text}</span>
            <CopyButton text={line.text} className="mt-0.5" />
          </li>
        ))}
      </ol>
    </section>
  );
}

function DateRow({ option, onPick, action }: { option: DateOption; onPick: () => void; action: string }) {
  const notes = [option.offsetText, option.seatNote, option.saleNote].filter(Boolean).join(" · ");
  return (
    <button type="button" onClick={onPick} aria-label={`${action}: ${option.label}`}
      className="flex w-full items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-left transition-colors hover:border-brand hover:bg-brand-soft focus-visible:outline-brand">
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold text-ink">{option.label}</span>
        {notes && <span className="block truncate text-[12.5px] text-ink-muted">{notes}</span>}
      </span>
      <span className="shrink-0 text-[15px] font-semibold tabular-nums text-ink">{option.fare ? `${option.fare}${option.fareFrom ? "-аас" : ""}` : "—"}</span>
    </button>
  );
}

/** `choose`: the row is one of several trips to choose between, so tapping it keeps the asked day. */
export function TripRow({ option, onPickTrip, choose = false }: { option: TripOption; onPickTrip: (tripId: string, date: string | null) => void; choose?: boolean }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-2.5">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 text-[14px] font-semibold leading-5 text-ink">{option.name}</p>
        <span className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] font-medium text-ink-muted">{option.why}</span>
          {option.url && <a href={option.url} target="_blank" rel="noreferrer" title="Вэбсайтаас харах" aria-label={`${option.name}: вэбсайт`} className="flex h-6 w-6 items-center justify-center rounded-md text-brand hover:bg-brand-soft"><span aria-hidden className="text-[14px] font-bold">↗</span></a>}
        </span>
      </div>
      <div className="mt-1.5 space-y-1">
        {option.dates.length
          ? option.dates.map((date) => <DateRow key={date.date} option={date} action={option.name} onPick={() => onPickTrip(option.tripId, choose ? null : date.date)} />)
          : <button type="button" onClick={() => onPickTrip(option.tripId, null)} className="text-[13px] font-medium text-brand hover:underline">Энэ аяллыг сонгох</button>}
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">{title}</h3>
      {children}
    </div>
  );
}

/** Other days, trips going the same way and other trips around the day: every row is tappable. */
export function OptionsPanel({ result, onPickDate, onPickTrip }: {
  result: CallAssistResult;
  onPickDate: (date: string) => void;
  onPickTrip: (tripId: string, date: string | null) => void;
}) {
  const { days, options } = result;
  const own = result.state.date ? options.sameTrip : days;
  const empty = !own.length && !options.sameDirection.length && !options.around.length;
  if (empty) return null;
  return (
    <section aria-label="Өөр сонголт" className="space-y-4">
      {own.length > 0 && (
        <Section title={result.state.date ? "Энэ аяллын ойр өдрүүд" : "Энэ аяллын өдрүүд"}>
          {own.map((option) => <DateRow key={option.date} option={option} action="Өдөр сонгох" onPick={() => onPickDate(option.date)} />)}
        </Section>
      )}
      {options.sameDirection.length > 0 && (
        <Section title="Ижил чиглэлийн аялал">
          {options.sameDirection.map((option) => <TripRow key={option.tripId} option={option} onPickTrip={onPickTrip} />)}
        </Section>
      )}
      {options.around.length > 0 && (
        <Section title={result.state.date ? "Тэр үеэр гарах бусад аялал" : "Тэр үеийн аяллууд"}>
          {options.around.map((option) => <TripRow key={option.tripId} option={option} onPickTrip={onPickTrip} />)}
        </Section>
      )}
    </section>
  );
}

/** What to say when the customer pushes back: grounded lines, one chip each. */
export function ObjectionPanel({ objections }: { objections: ObjectionScript[] }) {
  const [open, setOpen] = useState<ObjectionScript["id"] | null>(null);
  const current = objections.find((objection) => objection.id === open) ?? null;
  return (
    <section aria-label="Хариу өгөх хэсэг" className="space-y-2">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.08em] text-ink-muted">Хэрэв хэлвэл…</h3>
      <div className="flex flex-wrap gap-2">
        {objections.map((objection) => (
          <button key={objection.id} type="button" aria-pressed={open === objection.id} onClick={() => setOpen(open === objection.id ? null : objection.id)}
            className={cx("rounded-full border px-3.5 py-1.5 text-[14px] font-medium transition-colors focus-visible:outline-brand",
              open === objection.id ? "border-brand bg-brand text-white" : "border-line-strong bg-surface text-ink hover:border-brand hover:bg-brand-soft")}>
            {objection.label}
          </button>
        ))}
      </div>
      {current && (
        <ul className="space-y-1.5 rounded-xl border border-line bg-surface p-3">
          {current.lines.map((line) => (
            <li key={line} className="flex items-start gap-2 text-[16px] leading-6 text-ink">
              <span className="min-w-0 flex-1">{line}</span>
              <CopyButton text={line} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** One click, one AI call, only the card's facts: for what the lines above do not cover. */
export function CoachBox({ state }: { state: CallAssistResult["state"] }) {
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

  return (
    <section aria-label="Туслахаас асуух" className="space-y-2 rounded-2xl border border-line bg-surface p-3.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink"><Icons.ai size={15} /> Туслахаас асуух</h3>
        <span className="text-[11.5px] text-ink-subtle">AI зардал гарна · картын мэдээллээр л хариулна</span>
      </div>
      <div className="flex gap-2">
        <input value={question} maxLength={500} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void ask(); }}
          placeholder="Жишээ: найз нь хямдхан авсан гэж байна, юу гэх вэ?"
          className="h-10 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-3 text-[15px] text-ink placeholder:text-ink-subtle focus-visible:outline-brand" />
        <button type="button" disabled={busy || !question.trim()} onClick={() => void ask()}
          className="h-10 shrink-0 rounded-lg bg-brand px-4 text-[14px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50">
          {busy ? "Бодож байна…" : "Асуух"}
        </button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[14px] text-danger">{error}</p>}
      {answer && (
        <div className="space-y-1.5" aria-live="polite">
          <div className="flex items-start gap-2 rounded-xl border-l-4 border-brand bg-brand-soft py-2.5 pl-4 pr-2 text-[17px] leading-7 text-ink">
            <span className="min-w-0 flex-1">{answer.text}</span>
            <CopyButton text={answer.text} />
          </div>
          {answer.warning && <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13.5px] text-warning">{answer.warning}</p>}
        </div>
      )}
    </section>
  );
}
