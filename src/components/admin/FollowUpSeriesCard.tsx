import { useCallback, useEffect, useState } from "react";
import { Card, cx, useToast } from "@/components/ui";
import type { TravelBotSettings } from "@/lib/adminTypes";
import { ensureOk } from "@/lib/adminUtils";
import { followUpSeriesMode, type SeriesMode } from "@/lib/followUpSeriesMode";
import type { SeriesReport } from "@/lib/followUpSeries";

/**
 * The follow-up series (followUpSeries.ts): its switch (off / dry run / on) and what it sent or would have sent in
 * the last seven days. A dry run sends nothing, so the wording and the reasons can be read before switching it on.
 */

const MODES: Array<{ mode: SeriesMode; label: string; hint: string }> = [
  { mode: "off", label: "Унтраалттай", hint: "Юу ч хийхгүй." },
  { mode: "dry_run", label: "Туршилт", hint: "Илгээхгүй, зөвхөн юу илгээх байснаа доор бичнэ." },
  { mode: "on", label: "Асаалттай", hint: "Хэрэглэгч рүү илгээнэ." },
];

const KINDS: Record<string, string> = {
  question: "1. Чатын асуулт", generic: "1. Мэдээлэл үзсэн үү", after_link: "1. Ажилтны линкийн дараа", after_call_us: "1. Хариулаагүй үлдсэн асуултын дараа", ask_again: "1. Аль аялал гэж дахин асуух", after_list: "1. Илгээсэн жагсаалтаас сонгуулах", staff_question: "1. Ажилтны асуултын дараа",
  phone: "2. Утас", final: "3. Сүүлийн",
};

const REASONS: Record<string, string> = {
  staff_unreadable: "Ажилтны бичсэнийг дүрэм уншиж чадаагүй", business_talk: "Худалдан авалтын яриа (төлбөр, гэрээ, хямдрал…)",
  phone_given: "Утасны дугаараа өгсөн", lead_in_progress: "Хүсэлт ажилтан дээр байгаа", customer_file: "Файл, зураг илгээсэн",
  customer_declined: "Татгалзсан", customer_need: "Ажилтанд очих асуулт", window_closed: "24 цаг өнгөрсөн", no_room: "Цаг багтаагүй",
  series_complete: "Гурвуулаа явсан", final_already_asked: "Ажилтан «сонгосон уу» гэж асуучихсан", paused: "Ажилтан хариулж байгаа", no_customer_in_thread: "Чат уншигдаагүй",
  before_send: "Илгээхийн өмнө өөрчлөгдсөн", takeover_blocked: "Ажилтан авсан", send_failed: "Илгээж чадаагүй",
};

const timeOf = (value: string) => new Date(value).toLocaleString("mn-MN", { timeZone: "Asia/Ulaanbaatar", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function FollowUpSeriesCard({
  settings,
  apiFetch,
  onSettingsChanged,
}: {
  settings: TravelBotSettings | null;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onSettingsChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<SeriesReport | null>(null);
  // The settings only: the server's own override (FOLLOW_UP_SERIES) is not known in the browser, the report's mode is.
  const mode = followUpSeriesMode((settings?.extra ?? {}) as Record<string, unknown>, {});

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/api/admin/follow-up-series?days=7");
      if (response.ok) setReport(((await response.json()) as { report: SeriesReport }).report);
    } catch {
      // The switch still works without the report.
    }
  }, [apiFetch]);
  useEffect(() => { void load(); }, [load]);

  async function choose(next: SeriesMode) {
    if (next === mode) return;
    if (next === "on" && !window.confirm("Дагалдах мессежийг хэрэглэгчид рүү илгээж эхлэх үү?")) return;
    setBusy(true);
    try {
      await ensureOk(await apiFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: { extra: { follow_up_series: next } } }),
      }), "Хадгалж чадсангүй.");
      onSettingsChanged();
      void load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Хадгалахад алдаа гарлаа.");
    } finally {
      setBusy(false);
    }
  }

  const messages = report?.messages ?? [];
  const total = messages.reduce((sum, row) => sum + row.count, 0);
  const answered = messages.reduce((sum, row) => sum + row.answered, 0);
  const afterStaff = messages.filter((row) => row.staff_chat).reduce((sum, row) => sum + row.count, 0);
  const stopped = report?.stopped ?? [];

  return (
    <Card className="p-4">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">Дуугүй болсон хэрэглэгчид дагалдах мессеж (3 хүртэл)</p>
        <p className="mt-0.5 text-xs text-ink-muted">
          Хэрэглэгч хариу авчихаад дуугүй болвол: 1 цагийн дараа чатынх нь тухай асуулт, дараа нь утасны дугаар, 23 цагийн
          үед «Та аяллаа сонгосон уу?». Хариу бичмэгц зогсоно. Ажилтан зөвхөн аяллын мэдээлэл өгсөн чатад л явна; төлбөр,
          гэрээ, хямдрал ярьсан, дугаараа өгсөн, «Би хариулна» дарсан чатад явахгүй. AI ашиглахгүй, зардалгүй.
        </p>
      </div>

      <div className="mt-3 inline-flex overflow-hidden rounded-lg border border-line-strong">
        {MODES.map((option) => (
          <button
            key={option.mode}
            type="button"
            disabled={busy}
            title={option.hint}
            onClick={() => void choose(option.mode)}
            className={cx(
              "px-3 py-1.5 text-xs font-medium disabled:opacity-50",
              option.mode === mode ? "bg-brand text-white" : "bg-surface text-ink hover:text-brand",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-xs text-ink-muted">{MODES.find((option) => option.mode === mode)?.hint}</p>

      {report && (
        <div className="mt-3 space-y-3 rounded-lg border border-line bg-surface-sunken p-3">
          <p className="text-xs text-ink">
            Сүүлийн {report.days} хоног: <span className="font-semibold">{total}</span> мессеж
            {report.mode === "dry_run" ? " (туршилт, илгээгээгүй)" : ""}, үүнээс ажилтны чатад {afterStaff}.
            {report.mode === "on" && total > 0 ? ` ${answered} хэрэглэгч 24 цагийн дотор хариу бичсэн.` : ""}
          </p>

          {messages.length > 0 && (
            <ul className="space-y-0.5 text-xs text-ink">
              {messages.map((row) => (
                <li key={`${row.outcome}-${row.kind}-${row.staff_chat}`}>
                  {KINDS[row.kind] ?? row.kind}{row.staff_chat ? " (ажилтны чат)" : ""}: {row.count}
                  {row.outcome === "sent" ? `, хариу ${row.answered}` : ""}
                </li>
              ))}
            </ul>
          )}

          {stopped.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-medium text-ink-muted">Мессеж яваагүй шалтгаан</p>
              <ul className="space-y-0.5 text-xs text-ink">
                {stopped.map((row) => (
                  <li key={`${row.reason}-${row.staff_chat}`}>
                    {REASONS[row.reason] ?? row.reason}{row.staff_chat ? " (ажилтны чат)" : ""}: {row.count}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.recent.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs font-medium text-ink-muted">Сүүлийн мессежүүд ({report.recent.length})</summary>
              <ul className="mt-2 space-y-2">
                {report.recent.map((row, index) => (
                  <li key={`${row.at}-${index}`} className="rounded-md border border-line bg-surface p-2 text-xs text-ink">
                    <p className="text-ink-muted">
                      {timeOf(row.at)} · {KINDS[row.kind] ?? row.kind}{row.staff_chat ? " · ажилтны чат" : ""}
                      {row.outcome === "dry_run" ? " · илгээгээгүй" : ""}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap">{row.text}</p>
                  </li>
                ))}
              </ul>
            </details>
          )}

          {total === 0 && stopped.length === 0 && <p className="text-xs text-ink-muted">Одоогоор бичлэг алга.</p>}
        </div>
      )}
    </Card>
  );
}
