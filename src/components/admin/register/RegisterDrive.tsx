import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Input, Modal, Spinner, useToast } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import type { SheetResult } from "@/lib/register/sheetStore";

type Status = { last: SheetResult | null; linked: boolean };
/** «12/27 15:08» in Ulaanbaatar. */
const when = (at: string) => new Date(Date.parse(at) + 8 * 3_600_000).toISOString().slice(5, 16).replace("-", "/").replace("T", " ");

/** Her Excel in Google Drive, brought into the register: from a file chosen here, or by itself through a script beside it. */
export function DriveDialog({ apiFetch, onDone, onOpen, onClose }: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onDone: () => void;
  onOpen: (bookingId: string) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState("");
  const [script, setScript] = useState("");
  const file = useRef<HTMLInputElement>(null);

  const call = useCallback(async <T,>(query = "", init?: RequestInit): Promise<T> => {
    const response = await apiFetch(`/api/admin/register-sheet${query}`, init);
    const json = (await response.json().catch(() => ({}))) as T & { error?: string };
    if (!response.ok) throw new Error(json.error || "Холболт тасарлаа. Дахин оролдоно уу.");
    return json;
  }, [apiFetch]);
  useEffect(() => { call<Status>().then(setStatus, (failure: Error) => setError(failure.message)); }, [call]);

  async function work(job: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await job(); } catch (failure) { setError(failure instanceof Error ? failure.message : "Дахин оролдоно уу."); } finally { setBusy(false); }
  }
  const upload = (chosen: File) => work(async () => {
    const { last } = await call<{ last: SheetResult }>("", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: chosen });
    setStatus((now) => ({ linked: now?.linked ?? false, last }));
    toast.success(last.payments ? `${last.payments} төлбөр нэмэгдлээ.` : "Шинэ төлбөр алга.");
    onDone();
  });
  const link = () => work(async () => {
    setScript((await call<{ script: string }>("?link=1", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }) })).script);
    setStatus((now) => ({ last: now?.last ?? null, linked: true }));
  });

  const last = status?.last;
  return (
    <Modal open onClose={onClose} title="Drive-ийн Excel-ээс шинэчлэх" description="Excel-ээс бүртгэл рүү л орно. Excel-ийг өөрчлөхгүй, ажилтны бичсэнийг дарж бичихгүй.">
      <div className="space-y-4 text-sm text-ink">
        <input ref={file} type="file" accept=".xlsx" className="hidden" aria-label="Excel файл" onChange={(event) => { const chosen = event.target.files?.[0]; event.target.value = ""; if (chosen) void upload(chosen); }} />
        <Button size="sm" loading={busy} onClick={() => file.current?.click()}>Excel файл сонгох</Button>
        {error && <p role="alert" className="rounded-sm bg-danger-soft px-3 py-2 font-medium">{error}</p>}
        {!status && !error && <Spinner className="h-5 w-5 text-brand" />}
        {last && (
          <section>
            <p><strong>Сүүлд {when(last.at)}</strong> ({last.by === "Drive" ? "өөрөө" : last.by}): {last.blocks} захиалга уншаад {last.payments} төлбөр{last.paid > 0 && ` (${formatMoney(last.paid)}₮)`}, {last.created} шинэ хүн нэмсэн.</p>
            {last.doubts.length > 0 && <>
              <p className="mt-3 font-semibold">Хүн шалгах {last.doubts.length} зүйл. Эдгээрийг бүртгэлд бичээгүй.</p>
              <ul className="scroll-area mt-1 max-h-72 divide-y divide-line overflow-y-auto rounded-sm border border-line">
                {last.doubts.map((doubt, index) => (
                  <li key={index} className="px-2.5 py-1.5">
                    {doubt.bookingId ? <button type="button" className="font-semibold text-brand underline" onClick={() => onOpen(doubt.bookingId!)}>{doubt.name}</button> : <strong>{doubt.name}</strong>}{doubt.row > 0 && ` (${doubt.row}-р мөр)`}: {doubt.text}
                  </li>
                ))}
              </ul>
            </>}
          </section>
        )}
        {status && (
          <section className="border-t border-line pt-3">
            <p className="font-semibold">Өөрөө шинэчлэгддэг болгох{status.linked && ": скрипт үүсгэсэн"}</p>
            <p className="mt-1">Excel өөрчлөгдсөнөөс хойш 15 минутын дотор бүртгэлд орно. Нэг удаа тохируулна.{status.linked && " Дахин холбовол өмнөх скрипт ажиллахаа болино."}</p>
            {script ? (
              <>
                <ol className="mt-2 list-decimal space-y-1 pl-5">
                  <li>Тэр Excel-ийг нээж чаддаг Google хаягаараа <a className="font-semibold text-brand underline" href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">script.google.com</a> нээнэ.</li>
                  <li>Тэнд байгаа бүх мөрийг арилгаад энэ скриптийг тавьж, хадгална.</li>
                  <li>Дээрээс нь «start» сонгож Run дараад зөвшөөрнө.</li>
                </ol>
                <textarea readOnly aria-label="Скрипт" value={script} rows={5} onFocus={(event) => event.target.select()} className="mt-2 w-full rounded-sm border border-line-strong bg-surface p-2 font-mono text-xs text-ink" />
                <Button size="xs" className="mt-1" onClick={() => void navigator.clipboard.writeText(script).then(() => toast.success("Хууллаа."), () => toast.error("Хуулж чадсангүй. Гараар сонгож хуулна уу."))}>Скрипт хуулах</Button>
                <p className="mt-1">Скриптэд нууц түлхүүр байгаа тул хэнд ч бүү явуулаарай. Цонхыг хаавал дахин харагдахгүй.</p>
              </>
            ) : (
              <div className="mt-2 flex items-end gap-2">
                <div className="min-w-0 flex-1"><Input label="Drive дэх Excel-ийн холбоос" placeholder="https://docs.google.com/spreadsheets/d/…" value={address} onChange={(event) => setAddress(event.target.value)} /></div>
                <Button size="sm" variant="secondary" disabled={!address.trim()} loading={busy} onClick={() => void link()}>Скрипт үүсгэх</Button>
              </div>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
}
