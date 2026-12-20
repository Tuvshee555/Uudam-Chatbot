import { useEffect, useState } from "react";
import { Button, cx, Icons, Input, Modal, Spinner } from "@/components/ui";
import type { FillDraft, FillFlag, FillTraveller, TierName } from "@/lib/contracts/draft";
import type { ContractCustomer } from "@/lib/contracts/store";

type ApiFetch = (url: string, init?: RequestInit) => Promise<Response>;
export type FillCustomer = { senderId: string; name: string };

const when = (iso: string) => new Date(iso).toLocaleDateString("mn-MN", { month: "numeric", day: "numeric", timeZone: "Asia/Ulaanbaatar" });

/** Messenger customers by name or phone; whoever sent a passport last comes first. */
export function CustomerPicker({ apiFetch, chosen, disabled = false, onChoose }: {
  apiFetch: ApiFetch;
  /** senderId */
  chosen: string | null;
  disabled?: boolean;
  onChoose: (customer: FillCustomer) => void;
}) {
  const [search, setSearch] = useState("");
  const [customers, setCustomers] = useState<ContractCustomer[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      apiFetch(`/api/admin/contract-fill?q=${encodeURIComponent(search.trim())}`)
        .then(async (response) => {
          const json = (await response.json().catch(() => ({}))) as { customers?: ContractCustomer[]; error?: string };
          if (!live) return;
          setError(response.ok ? "" : json.error || "Хэрэглэгчдийг ачаалж чадсангүй.");
          setCustomers(json.customers ?? []);
        })
        .catch(() => { if (live) { setError("Холболт тасарлаа."); setCustomers([]); } });
    }, search ? 300 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [apiFetch, search]);

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
      <Input aria-label="Хэрэглэгч хайх" placeholder="Нэр эсвэл утсаар хайх…" value={search} disabled={disabled} onChange={(event) => setSearch(event.target.value)} />
      {!customers ? <div className="flex justify-center py-6"><Spinner className="h-6 w-6 text-brand" /></div> : (
        <ul className="max-h-[46vh] space-y-1 overflow-y-auto">
          {customers.map((customer) => (
            <li key={customer.senderId}>
              <button type="button" disabled={disabled} aria-pressed={chosen === customer.senderId} onClick={() => onChoose({ senderId: customer.senderId, name: customer.name })}
                className={cx("flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-ink", chosen === customer.senderId ? "border-brand bg-brand-soft" : "border-line bg-surface hover:border-brand")}>
                <span className="min-w-0"><span className="block truncate text-sm font-semibold">{customer.name || "Нэргүй хэрэглэгч"}</span><span className="block text-[13px]">{[customer.phones[0], `сүүлд ${when(customer.lastSeen)}`].filter(Boolean).join(" · ")}</span></span>
                {customer.passports > 0 && <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[13px] font-semibold text-brand">{customer.passports} паспорт</span>}
              </button>
            </li>
          ))}
          {!customers.length && <li className="py-4 text-center text-sm text-ink">Хэрэглэгч олдсонгүй.</li>}
        </ul>
      )}
    </div>
  );
}

/** Choose a customer, press once, get a draft. Opening this window or searching in it costs nothing. */
export function ContractFillDialog({ apiFetch, preset, onClose, onDraft }: {
  apiFetch: ApiFetch;
  /** Opened from a customer's passports: already chosen. */
  preset: FillCustomer | null;
  onClose: () => void;
  onDraft: (draft: FillDraft, customer: FillCustomer) => void;
}) {
  const [chosen, setChosen] = useState<FillCustomer | null>(preset);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function read() {
    if (!chosen || busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await apiFetch("/api/admin/contract-fill", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ senderId: chosen.senderId }) });
      const json = (await response.json().catch(() => ({}))) as { draft?: FillDraft; error?: string };
      if (response.ok && json.draft) return onDraft(json.draft, chosen);
      setError(json.error || "Чатыг уншиж чадсангүй. Дахин оролдоно уу.");
    } catch {
      setError("Холболт тасарлаа. Дахин оролдоно уу.");
    }
    setBusy(false);
  }

  return (
    <Modal
      open
      onClose={() => { if (!busy) onClose(); }}
      title="Чатаас гэрээ бөглөх"
      description="Хэрэглэгчийн чат, паспортыг уншиж гэрээг бөглөнө. Хадгалахаас өмнө та шалгана. Хэрэглэгч рүү юу ч явахгүй."
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-[13px] text-ink">{chosen ? <>Сонгосон: <strong>{chosen.name || "Нэргүй хэрэглэгч"}</strong></> : "Хэрэглэгчээ сонгоно уу"}</span>
          <Button onClick={() => void read()} disabled={!chosen} loading={busy}>{busy ? "Чатыг уншиж байна…" : "Уншиж бөглөх"}</Button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
        <CustomerPicker apiFetch={apiFetch} chosen={chosen?.senderId ?? null} disabled={busy} onChoose={setChosen} />
      </div>
    </Modal>
  );
}

const TIER_LABEL: Record<TierName, string> = { adult: "Том хүн", child: "Том хүүхэд", smallChild: "Жижиг хүүхэд", infant: "Нярай" };

export type ReviewFlag = FillFlag & { done: boolean };
export type Review = { flags: ReviewFlag[]; travellers: FillTraveller[] };
export const openFlags = (review: Review | null): ReviewFlag[] => (review?.flags ?? []).filter((flag) => !flag.done);

/** What staff look through after a chat was read: each doubt ticked off, each person compared with the passport photo. */
export function ContractReview({ review, onFlags, onTravellers, onClose }: {
  review: Review;
  onFlags: (flags: ReviewFlag[]) => void;
  onTravellers: (travellers: FillTraveller[]) => void;
  onClose: () => void;
}) {
  const left = openFlags(review).length;
  const change = (index: number, patch: Partial<FillTraveller>) => onTravellers(review.travellers.map((person, at) => (at === index ? { ...person, ...patch } : person)));
  return (
    <section aria-label="Шалгах зүйлс" className="space-y-3 border-b border-line bg-warning-soft/40 px-4 py-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-ink">{left ? `Шалгах ${left} зүйл үлдлээ` : "Бүгдийг шалгалаа"}</h3>
        <button type="button" aria-label="Шалгах жагсаалтыг хаах" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md text-ink hover:bg-surface"><Icons.close size={14} /></button>
      </div>
      <p className="text-[13px] text-ink">Утсаар тохирсон хямдрал, нэмэлт зардал чатад байхгүй. Үнэ, нийт дүнгээ өөрөө нэг шалгаарай.</p>
      <ul className="space-y-1.5">
        {review.flags.map((flag, index) => (
          <li key={index}>
            <label className={cx("flex cursor-pointer items-start gap-2 rounded-lg border bg-surface px-3 py-2 text-[13px] text-ink", flag.done ? "border-line" : flag.level === "problem" ? "border-danger" : "border-warning")}>
              <input type="checkbox" checked={flag.done} onChange={() => onFlags(review.flags.map((item, at) => (at === index ? { ...item, done: !item.done } : item)))} className="mt-0.5 h-4 w-4 shrink-0 accent-brand" />
              <span className={cx("min-w-0", flag.done && "line-through")}>{flag.text}{flag.quote && <span className="mt-1 block break-words border-l-2 border-line-strong pl-2 italic">«{flag.quote}»</span>}</span>
            </label>
          </li>
        ))}
      </ul>
      {review.travellers.length > 0 && (
        <ul className="space-y-2">
          {review.travellers.map((person, index) => (
            <li key={`${person.documentId}-${index}`} className="space-y-2 rounded-lg border border-line bg-surface p-3 text-[13px] text-ink">
              <div className="flex items-start gap-3">
                {person.photoUrl && (
                  <a href={person.photoUrl} target="_blank" rel="noreferrer" title="Паспортыг томоор нээх" className="shrink-0">
                    {/* A private photo behind the admin sign-in: next/image cannot fetch it. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={person.photoUrl} alt={`Паспорт: ${person.latin || person.name}`} className="h-20 w-28 rounded-md border border-line object-cover" />
                  </a>
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="break-words font-semibold">{person.latin || "Паспортгүй"}</span>
                    <button type="button" aria-label={`${person.name} хасах`} title="Гэрээнээс хасах" onClick={() => onTravellers(review.travellers.filter((_, at) => at !== index))} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-danger-soft hover:text-danger"><Icons.trash size={14} /></button>
                  </div>
                  {person.birthDate && <p>Төрсөн: {person.birthDate}</p>}
                  <select aria-label="Ангилал" value={person.tier} onChange={(event) => change(index, { tier: event.target.value as TierName })} className="h-8 rounded-md border border-line-strong bg-surface px-2 text-[13px]">
                    {(Object.keys(TIER_LABEL) as TierName[]).map((tier) => <option key={tier} value={tier}>{TIER_LABEL[tier]}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-[1fr_8rem] gap-2">
                <input aria-label="Нэр (кирилл)" value={person.name} onChange={(event) => change(index, { name: event.target.value })} className="h-9 rounded-md border border-line-strong px-2" />
                <input aria-label="Регистр" value={person.register} onChange={(event) => change(index, { register: event.target.value })} className="h-9 rounded-md border border-line-strong px-2" />
              </div>
              {person.name.trim().split(/\s+/).length === 2 && (
                <button type="button" onClick={() => change(index, { name: person.name.trim().split(/\s+/).reverse().join(" ") })} className="font-semibold text-brand underline">Овог, нэрийг солих</button>
              )}
              {person.registerOptions.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span>Регистрийн үсэг:</span>
                  {person.registerOptions.map((option) => (
                    <button key={option} type="button" aria-pressed={person.register === option} onClick={() => change(index, { register: option })}
                      className={cx("rounded-md border px-2 py-0.5 font-semibold", person.register === option ? "border-brand bg-brand text-white" : "border-line-strong hover:border-brand")}>{option.slice(0, 2)}</button>
                  ))}
                </div>
              )}
              {person.warnings.map((warning) => <p key={warning} className="flex items-start gap-1.5 text-warning"><Icons.alert size={14} className="mt-0.5 shrink-0" />{warning}</p>)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
