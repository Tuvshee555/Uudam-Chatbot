import { useState } from "react";
import { Button, Input, Modal } from "@/components/ui";
import { formatMoney, TIERS, toCount, toNumber } from "@/lib/contracts/form";
import { faresTotal, matches, moneyOf, partyText } from "@/lib/register/money";
import type { Booking, BookingFacts, RegisterEntry } from "@/lib/register/types";
import { shortDay } from "./registerUi";

/** Somebody without a contract yet: typed once here. */
export function BookingDialog({ booking, busy, onSave, onClose }: {
  booking: Booking | null;
  busy: boolean;
  onSave: (facts: BookingFacts, newId: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const facts = booking?.facts;
  const [text, setText] = useState({ customer: facts?.customer ?? "", phone: facts?.phone ?? "", trip: facts?.trip ?? "", startDate: facts?.startDate ?? "" });
  // Sent again after a cut connection, the same form is the same customer.
  const [newId] = useState(() => crypto.randomUUID());
  // The four tiers, and whatever else the old Excel charged by the head.
  const was = facts?.fares ?? [];
  const labels = [...new Set([...TIERS.map((tier) => tier.label as string), ...was.map((fare) => fare.label)])];
  const [tiers, setTiers] = useState(labels.map((label) => {
    const fare = was.find((item) => item.label === label);
    return { label, count: fare ? String(fare.count) : "", price: fare ? formatMoney(fare.price) : "" };
  }));
  const [error, setError] = useState("");
  /** Only what changed here moves the headcount and the total: a booking may have its own that the lines do not explain. */
  const more = (index: number) => toCount(tiers[index].count) - (was.find((fare) => fare.label === labels[index])?.count ?? 0);
  const fares = tiers.map((tier) => ({ label: tier.label, count: toCount(tier.count), price: toNumber(tier.price) })).filter((fare) => fare.count > 0);
  const small = fares.find((fare) => fare.price > 0 && fare.price < 1000);

  const total = Math.max(0, (facts?.total ?? 0) + faresTotal(fares) - faresTotal(was));
  const uncounted = tiers.find((tier) => toNumber(tier.price) > 0 && toCount(tier.count) === 0);

  async function save() {
    if (!text.customer.trim()) return setError("Нэрээ бичнэ үү.");
    if (small) return setError(`${small.label} ${formatMoney(small.price)}₮ гэж уншлаа. Бүтэн төгрөгөөр бичнэ үү.`);
    if (uncounted) return setError(`${uncounted.label}: хүний тоог нь бичнэ үү.`);
    const people = (before: number, added: number) => Math.max(0, before + added);
    const failure = await onSave({ ...text, startDate: text.startDate || null, adults: people(facts?.adults ?? 0, more(0)), children: people(facts?.children ?? 0, more(1) + more(2)), infants: people(facts?.infants ?? 0, more(3)), fares, adjustments: [], total }, newId);
    if (failure) setError(failure);
  }

  return (
    <Modal open onClose={onClose} title={booking ? "Бүртгэл засах" : "Гэрээгүй хүн бүртгэх"} description="Гэрээтэй хүн бүртгэлд өөрөө орж ирдэг. Энд зөвхөн гэрээ хийгээгүй хүнийг бичнэ."
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Болих</Button><Button loading={busy} onClick={() => void save()}>Хадгалах</Button></div>}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Нэр (Facebook)" value={text.customer} onChange={(event) => setText({ ...text, customer: event.target.value })} />
          <Input label="Утас" inputMode="tel" value={text.phone} onChange={(event) => setText({ ...text, phone: event.target.value })} />
          <Input label="Аялал" value={text.trip} onChange={(event) => setText({ ...text, trip: event.target.value })} />
          <Input label="Явах өдөр" type="date" value={text.startDate} onChange={(event) => setText({ ...text, startDate: event.target.value })} />
        </div>
        {tiers.map((tier, index) => (
          <div key={tier.label} className="flex items-center gap-2 text-sm text-ink">
            <span className="w-28 shrink-0 font-semibold first-letter:uppercase">{tier.label}</span>
            <span className="w-16 shrink-0"><Input aria-label={`${tier.label}: тоо`} inputMode="numeric" placeholder="0" value={tier.count} onChange={(event) => setTiers((current) => current.map((item, at) => (at === index ? { ...item, count: event.target.value } : item)))} /></span>
            <span aria-hidden="true">×</span>
            <span className="min-w-0 flex-1"><Input aria-label={`${tier.label}: үнэ`} inputMode="numeric" placeholder="1,500,000" value={tier.price} onChange={(event) => setTiers((current) => current.map((item, at) => (at === index ? { ...item, price: event.target.value } : item)))} /></span>
          </div>
        ))}
        <p className="text-sm text-ink">Нийт: <strong className="tabular-nums">{formatMoney(total)}₮</strong></p>
        {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      </div>
    </Modal>
  );
}

/** One customer entered twice: choose the other one, look at both, then join them. */
export function MergeDialog({ booking, bookings, today, busy, onMerge, onClose }: {
  booking: Booking;
  bookings: Booking[];
  today: string;
  busy: boolean;
  /** What stopped it, or null once joined. */
  onMerge: (from: Booking, into: Booking, again: boolean) => Promise<{ error: string; sameMoney: boolean } | null>;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [other, setOther] = useState<Booking | null>(null);
  const [problem, setProblem] = useState<{ error: string; sameMoney: boolean } | null>(null);
  const digits = (item: Booking) => item.facts.phone.replace(/\D/g, "").slice(0, 8);
  const alike = (item: Booking) => (digits(booking).length === 8 && digits(item) === digits(booking)) || (booking.senderId !== null && item.senderId === booking.senderId) || matches(item, booking.facts.customer);
  const found = bookings.filter((item) => item.id !== booking.id && !item.cancelled && (search.trim() ? matches(item, search) : alike(item))).slice(0, 30);
  // The one with a contract stays, whichever was opened first.
  const swap = other !== null && booking.contractId !== null && !booking.contractDeleted && !other.contractId;
  const [from, into] = swap ? [other, booking] : [booking, other];
  const line = (item: Booking) => {
    const money = moneyOf(item, today);
    return [partyText(item.facts), `Нийт ${formatMoney(money.total)}₮`, `Төлсөн ${formatMoney(money.paid)}₮`, item.contractNumber || "Гэрээгүй"].filter(Boolean).join(" · ");
  };
  const person = (item: Booking) => <><strong>{item.facts.customer}</strong> · {shortDay(item.facts.startDate)} · {item.facts.trip}<span className="block text-[13px]">{line(item)}</span></>;
  const merge = async (again: boolean) => setProblem(into ? await onMerge(from, into, again) : null);

  return (
    <Modal open onClose={onClose} title="Нэг хүн хоёр удаа бүртгэгдсэн бол"
      footer={into ? <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => { setOther(null); setProblem(null); }}>Буцах</Button><Button loading={busy} onClick={() => void merge(problem?.sameMoney ?? false)}>{problem?.sameMoney ? "Өөр өөр төлбөр, нэгтгэх" : "Нэгтгэх"}</Button></div> : undefined}>
      {into ? (
        <div className="space-y-2 text-sm text-ink">
          <p className="font-semibold">Бүртгэлээс гарах:</p>
          <p className="rounded-lg border border-line-strong px-3 py-2">{person(from)}</p>
          <p className="font-semibold">Үлдэх, төлбөр тэмдэглэл нь энд орно:</p>
          <p className="rounded-lg border-2 border-brand px-3 py-2">{person(into)}</p>
          {problem && <p role="alert" className="font-medium text-danger">{problem.error}</p>}
          <p>Андуурсан бол үлдсэн бүртгэлийг нээгээд «Салгах» дарж буцаана.</p>
        </div>
      ) : (
        <div className="space-y-2">
          <Input aria-label="Нэгтгэх бүртгэл хайх" placeholder="Нэр, утас, өдрөөр хайх…" value={search} onChange={(event) => setSearch(event.target.value)} />
          {found.map((item) => <button key={item.id} type="button" onClick={() => setOther(item)} className="block w-full rounded-lg border border-line-strong px-3 py-2 text-left text-sm text-ink hover:border-brand">{person(item)}</button>)}
          {!found.length && <p className="py-4 text-center text-sm text-ink">{search.trim() ? "Олдсонгүй." : "Ижил нэр, утастай хүн алга. Дээр нэрээр нь хайна уу."}</p>}
        </div>
      )}
    </Modal>
  );
}

export type SameAnswer = "same" | "another" | "cancel";
/** The amount is already on this customer: only staff know whether it is the same transfer. */
export function SameEntryDialog({ customer, existing, fromPicture, onAnswer }: { customer: string; existing: RegisterEntry; fromPicture: boolean; onAnswer: (answer: SameAnswer) => void }) {
  return (
    <Modal open onClose={() => onAnswer("cancel")} title="Энэ төлбөр аль хэдийн бичигдсэн үү?"
      footer={<div className="flex flex-wrap justify-end gap-2"><Button variant="secondary" onClick={() => onAnswer("another")}>Өөр төлбөр, нэмж бичих</Button><Button onClick={() => onAnswer("same")}>Тийм, нэг төлбөр</Button></div>}>
      <p className="text-sm text-ink"><strong>{customer}</strong> дээр <strong>{formatMoney(existing.amount)}₮</strong> аль хэдийн бичигдсэн байна ({shortDay(existing.day)}{existing.createdBy && `, ${existing.createdBy}`}).</p>
      <p className="mt-2 text-sm text-ink">{fromPicture && existing.documentId === null ? "Нэг төлбөр бол зургийг түүнд холбоно. Дүн хоёр удаа орохгүй." : "Нэг төлбөр бол дахин бичихгүй."}</p>
    </Modal>
  );
}

/** Who sees land prices and profit. */
export function OwnersDialog({ owners, me, busy, onSave, onClose }: { owners: string[]; me: string; busy: boolean; onSave: (owners: string[], was: string[]) => void; onClose: () => void }) {
  // The list as it was when this opened: the server refuses if somebody changed it meanwhile.
  const [was] = useState(owners);
  const [text, setText] = useState(owners.filter((email) => email !== me).join("\n"));
  return (
    <Modal open onClose={onClose} title="Ланд үнэ, ашгийг хэн харах вэ" description="Энд байгаа хаягаар нэвтэрсэн хүн л ланд үнэ, бусад зардал, ашгийг харна. Бусдад сервер огт илгээхгүй."
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Болих</Button><Button loading={busy} onClick={() => onSave(text.split(/[\s,;]+/).filter(Boolean), was)}>Хадгалах</Button></div>}>
      <p className="mb-2 text-sm text-ink">Та өөрөө: <strong>{me}</strong></p>
      <label className="block text-sm font-semibold text-ink">Бусад хүн (нэг мөрөнд нэг Google хаяг)
        <textarea rows={4} value={text} onChange={(event) => setText(event.target.value)} className="mt-1 w-full rounded-md border border-line-strong bg-surface px-3 py-2 text-sm font-normal text-ink" />
      </label>
      <p className="mt-2 text-[13px] text-ink">Шинэ хүн эхлээд админд нэвтрэх эрхтэй байх ёстой.</p>
    </Modal>
  );
}
