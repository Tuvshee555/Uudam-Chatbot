import { useRef, useState } from "react";
import { Button, cx, Icons, Input, Modal, useToast } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import { PAY_WAYS, type LeavingPayment, type LeavingRow } from "@/lib/register/leaving";
import { amountFrom } from "@/lib/register/money";
import { shortDay } from "./register/registerUi";

/**
 * «Төлсөн» written straight from «Явах өдрөөр». It is an ordinary payment of the register (the same route, the same
 * checks), so «Бүртгэл», its totals and the arrival card say the same. A mistake is taken out here too.
 */
export function LeavingPay({ row, today, apiFetch, onChanged, onClose }: {
  row: LeavingRow;
  today: string;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Reads the list again. */
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const toast = useToast();
  const left = row.owed ?? 0;
  const [way, setWay] = useState("");
  /** Null until typed: everything that is left, also after a payment was taken out here. */
  const [typed, setTyped] = useState<string | null>(null);
  const amount = typed ?? (left > 0 ? formatMoney(left) : "");
  const [day, setDay] = useState(today);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  /** The same amount is already written: asked once more before it is counted twice. */
  const [twice, setTwice] = useState(false);
  const [removed, setRemoved] = useState<LeavingPayment | null>(null);
  /** Pressed again after a cut connection it is the same payment, not a second one. */
  const sent = useRef<{ what: string; id: string } | null>(null);

  async function send(body: Record<string, unknown>): Promise<{ ok: boolean; code?: string; error?: string }> {
    setBusy(true);
    try {
      const response = await apiFetch("/api/admin/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = (await response.json().catch(() => ({}))) as { code?: string; error?: string };
      if (response.ok) await onChanged();
      return { ok: response.ok, code: json.code, error: json.error };
    } catch {
      return { ok: false, error: "Холболт тасарлаа. Дахин дарна уу." };
    } finally { setBusy(false); }
  }

  async function pay(again: boolean) {
    const read = amountFrom(amount, left);
    if ("error" in read) return setError(read.error);
    if (!day || day > today) return setError("Төлсөн өдрөө шалгана уу.");
    setError("");
    const what = `${read.amount} ${day} ${way}`;
    if (sent.current?.what !== what) sent.current = { what, id: crypto.randomUUID() };
    const { ok, code, error: refused } = await send({ action: "entry", id: sent.current.id, bookingId: row.id, kind: "payment", amount: read.amount, day, name: way, documentId: null, again });
    if (ok) { toast.success(`${row.name || row.chatName}: ${formatMoney(read.amount)}₮ төлсөн гэж бичлээ.`); return onClose(); }
    setTwice(code === "same_entry");
    setError(refused || "Хадгалж чадсангүй.");
  }
  async function change(action: "removeEntry" | "restoreEntry", payment: LeavingPayment) {
    setError("");
    const { ok, error: refused } = await send({ action, id: payment.id });
    if (ok) setRemoved(action === "removeEntry" ? payment : null); else setError(refused || "Хадгалж чадсангүй.");
  }
  const edit = (set: (text: string) => void) => (text: string) => { set(text); setError(""); setTwice(false); };

  return (
    <Modal open onClose={onClose} title={`${row.name || row.chatName || "Нэргүй"}: төлбөр`} description={row.trip}>
      <div className="space-y-4 text-sm text-ink">
        <p className="flex flex-wrap gap-x-5 gap-y-1 tabular-nums">
          {row.owed === null ? <span>Аяллын үнэ бичигдээгүй байна. Үнийг «Гэрээ» эсвэл «Бүртгэл» дээр бичнэ.</span> : <span>Нийт <strong>{formatMoney(row.total)}₮</strong></span>}
          <span>Төлсөн <strong>{formatMoney(row.paid)}₮</strong></span>
          {left > 0 && <span>Үлдэгдэл <strong>{formatMoney(left)}₮</strong></span>}
        </p>
        {row.payments.length > 0 && (
          <ul className="divide-y divide-line border-y border-line">
            {row.payments.map((payment) => (
              <li key={payment.id} className="flex min-h-9 items-center gap-3 text-[13px]">
                <span className="w-16 shrink-0 tabular-nums">{shortDay(payment.day)}</span>
                <span className="min-w-0 flex-1 break-words">{payment.name}</span>
                <strong className="shrink-0 tabular-nums">{formatMoney(payment.amount)}₮</strong>
                <button type="button" disabled={busy} aria-label={`Хасах: ${formatMoney(payment.amount)}₮`} title="Хасах" onClick={() => void change("removeEntry", payment)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm hover:bg-danger-soft hover:text-danger"><Icons.trash size={15} /></button>
              </li>
            ))}
          </ul>
        )}
        {removed && (
          <p className="flex items-center justify-between gap-2 rounded-sm bg-warning-soft px-2 py-1.5 text-[13px]">Хаслаа: {formatMoney(removed.amount)}₮
            <button type="button" disabled={busy} className="font-semibold text-brand underline" onClick={() => void change("restoreEntry", removed)}>Буцаах</button>
          </p>
        )}
        {row.owed !== null && left <= 0 ? <p className="font-semibold">Бүрэн төлсөн ✓</p> : (
          <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); if (!busy) void pay(twice); }}>
            <div role="group" aria-label="Яаж төлсөн" className="flex flex-wrap gap-2">
              {["", ...PAY_WAYS].map((item) => (
                <button key={item} type="button" aria-pressed={way === item} onClick={() => edit(setWay)(item)}
                  className={cx("h-9 rounded-md border px-3.5 text-[13px] font-semibold", way === item ? "border-brand bg-brand-soft text-brand" : "border-line-strong bg-surface text-ink hover:bg-surface-sunken")}>{item || "Дансаар"}</button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input label="Төлсөн дүн" inputMode="numeric" autoComplete="off" className="tabular-nums" value={amount} onChange={(event) => edit(setTyped)(event.target.value)} />
              <Input label="Төлсөн өдөр" type="date" max={today} value={day} onChange={(event) => edit(setDay)(event.target.value)} />
            </div>
            <Button type="submit" block loading={busy}>{twice ? "Тусдаа төлбөр, дахин нэмэх" : "Төлсөн гэж бичих"}</Button>
          </form>
        )}
        {error && <p role="alert" className="text-[13px] font-medium text-danger">{error}</p>}
      </div>
    </Modal>
  );
}
