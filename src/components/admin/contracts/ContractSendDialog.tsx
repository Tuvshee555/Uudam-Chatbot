import { useEffect, useState } from "react";
import { Button, Modal, Spinner } from "@/components/ui";
import type { ContractRecipient } from "@/lib/contracts/send";
import { sentFileName } from "@/lib/contracts/form";
import type { ContractRecord } from "@/lib/contracts/types";
import { CustomerPicker, type FillCustomer } from "./ContractFill";

type ApiFetch = (url: string, init?: RequestInit) => Promise<Response>;

const DAY_MS = 24 * 60 * 60 * 1000;
const when = (iso: string) => new Date(iso).toLocaleString("mn-MN", { timeZone: "Asia/Ulaanbaatar", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** Who gets the contract and what goes with it, then one press. A contract cannot be taken back once it is in somebody's chat. */
export function ContractSendDialog({ apiFetch, contract, note, unchecked, ageWarning, onClose, onSent, onChanged }: {
  apiFetch: ApiFetch;
  /** As saved: exactly this is sent. */
  contract: ContractRecord;
  /** The message that follows the PDF; empty when there is none. */
  note: string;
  /** Points of the chat reader nobody has ticked off yet. */
  unchecked: number;
  /** Somebody is on a line their age does not pay for, or a child's age is not known. */
  ageWarning: string;
  onClose: () => void;
  onSent: (text: string) => void;
  /** Something went out but not everything. */
  onChanged: () => void;
}) {
  const [customer, setCustomer] = useState<FillCustomer | null>(contract.senderId ? { senderId: contract.senderId, name: "" } : null);
  const [recipient, setRecipient] = useState<ContractRecipient | null>(null);
  const [openedAt] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [noteLeft, setNoteLeft] = useState(false);
  /** Pressed once already and told how it went: the next press means «send it again». */
  const [tried, setTried] = useState(false);
  const senderId = customer?.senderId ?? null;

  useEffect(() => {
    if (!senderId) return;
    let live = true;
    apiFetch(`/api/admin/contract-send?senderId=${encodeURIComponent(senderId)}`)
      .then(async (response) => {
        const json = (await response.json().catch(() => ({}))) as { recipient?: ContractRecipient; error?: string };
        if (!live) return;
        if (response.ok && json.recipient) return setRecipient(json.recipient);
        setError(json.error || "Хэрэглэгчийг ачаалж чадсангүй.");
        setCustomer(null);
      })
      .catch(() => { if (live) { setError("Холболт тасарлаа."); setCustomer(null); } });
    return () => { live = false; };
  }, [apiFetch, senderId]);

  const choose = (next: FillCustomer | null) => { setRecipient(null); setError(""); setNoteLeft(false); setTried(false); setCustomer(next); };
  const sentBefore = contract.sent;
  const partly = noteLeft || (sentBefore?.status === "file_only" && sentBefore.senderId === senderId);

  async function send(noteOnly: boolean) {
    if (!recipient || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/admin/contract-send", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contractId: contract.id, senderId: recipient.senderId, again: tried || Boolean(sentBefore), noteOnly }),
      });
      const json = (await response.json().catch(() => ({}))) as { status?: string; warning?: string; error?: string };
      if (response.ok && json.status === "sent") return onSent(`${recipient.name || "Хэрэглэгч"}-д ${noteOnly ? "мессежийг" : "гэрээг"} илгээлээ.`);
      setTried(true);
      if (response.ok) setNoteLeft(true);
      setError(json.warning || json.error || "Гэрээг илгээж чадсангүй. Дахин оролдоно уу.");
      onChanged();
    } catch {
      setTried(true);
      setError("Холболт тасарлаа. Дахин илгээхээс өмнө чатаа шалгана уу.");
      onChanged();
    }
    setBusy(false);
  }

  const quiet = recipient && (!recipient.lastWroteAt || openedAt - Date.parse(recipient.lastWroteAt) > DAY_MS);
  const name = recipient?.name || "Нэргүй хэрэглэгч";
  return (
    <Modal
      open
      onClose={() => { if (!busy) onClose(); }}
      title="Гэрээг чатаар илгээх"
      description={`№ ${contract.contractNumber} · ${contract.data.totalPrice ? `${contract.data.totalPrice}₮` : "нийт дүн хоосон"}`}
      footer={recipient && (
        <div className="flex w-full flex-wrap justify-end gap-2">
          {partly && note && <Button variant="secondary" disabled={busy} onClick={() => void send(true)}>Мессежийг илгээх</Button>}
          <Button loading={busy} onClick={() => void send(false)}>{busy ? "Илгээж байна…" : sentBefore || noteLeft ? "Гэрээг дахин илгээх" : "Илгээх"}</Button>
        </div>
      )}
    >
      <div className="space-y-3 text-sm text-ink">
        {error && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-danger">{error}</p>}
        {!customer ? (
          <>
            <p>Хэнд илгээхээ сонгоно уу.</p>
            <CustomerPicker apiFetch={apiFetch} chosen={null} onChoose={choose} />
          </>
        ) : !recipient ? <div className="flex justify-center py-6"><Spinner className="h-6 w-6 text-brand" /></div> : (
          <>
            <div className="flex items-center justify-between gap-3 rounded-lg border border-brand bg-brand-soft px-3 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-base font-bold">{name}</p>
                <p className="text-[13px]">{recipient.lastWroteAt ? `Сүүлд бичсэн: ${when(recipient.lastWroteAt)}` : "Бичсэн мессеж алга"}</p>
              </div>
              <button type="button" disabled={busy} className="shrink-0 font-semibold text-brand underline" onClick={() => choose(null)}>Өөр хүн</button>
            </div>
            {sentBefore && <p className="rounded-lg bg-warning-soft px-3 py-2">{sentBefore.status === "unknown" ? `${when(sentBefore.at)}-д илгээсэн ч очсон эсэх тодорхойгүй. Чатаа шалгана уу.` : `Энэ гэрээг ${when(sentBefore.at)}-д илгээсэн.${contract.updatedAt > sentBefore.at ? " Түүнээс хойш өөрчлөгдсөн." : ""}`}</p>}
            {ageWarning && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 font-semibold">{ageWarning}</p>}
            {unchecked > 0 && <p className="rounded-lg bg-warning-soft px-3 py-2">Шалгаагүй {unchecked} зүйл үлдсэн байна.</p>}
            {quiet && <p className="rounded-lg bg-warning-soft px-3 py-2">Сүүлийн 24 цагт бичээгүй тул Facebook илгээхийг зөвшөөрөхгүй байж магадгүй.</p>}
            <ol className="list-inside list-decimal space-y-1.5">
              <li>Файл: <strong className="break-words">{sentFileName(contract, recipient.name)}</strong></li>
              {note && <li>Мессеж: <span className="whitespace-pre-line">«{note}»</span></li>}
            </ol>
          </>
        )}
      </div>
    </Modal>
  );
}
