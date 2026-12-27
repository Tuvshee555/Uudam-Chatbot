/** What of the boss's Excel is not in the register yet. Only adds what is proven; everything else is said, never written. Pure. */
import { formatMoney } from "../contracts/form";
import { landTotal, moneyOf } from "./money";
import { nameKey, type Block } from "./sheet";
import type { Booking, BookingFacts, EntryKind, Land, RegisterEntry, TransferShot } from "./types";

/** Who wrote a row: this sync, or the first import of the same Excel. What a person typed is never touched. */
export const SHEET_WRITER = "Drive";
const OURS = new Set([SHEET_WRITER, "Excel"]);
export type SheetBooking = Booking & { updatedBy: string };
export type Doubt = { row: number; name: string; text: string; bookingId: string | null };
export type NewMoney = { bookingId: string; kind: EntryKind; amount: number; name: string; day: string | null; documentId: number | null };
export type SheetPlan = {
  blocks: number;
  created: Array<{ key: string; facts: BookingFacts }>;
  facts: Array<{ id: string; facts: BookingFacts }>;
  money: NewMoney[];
  removed: Array<{ id: string; name: string; amount: number }>;
  land: Array<{ id: string; land: Land }>;
  merge: Array<{ from: string; into: string; name: string }>;
  doubts: Doubt[];
};

const DAY = 86_400_000;
const phonesIn = (text: string): string[] => text.match(/(?<!\d)[6-9]\d{7}(?!\d)/g) ?? [];
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const tug = (amount: number) => `${formatMoney(amount)}₮`;

/** A few of these numbers that make exactly this amount: one transfer sent in two parts. */
function partsOf<T extends { amount: number }>(items: T[], amount: number, most = 3): T[] | null {
  const one = items.find((item) => item.amount === amount);
  if (one) return [one];
  const search = (from: number, left: number, picked: T[]): T[] | null => {
    if (left === 0 && picked.length > 1) return picked;
    if (picked.length === most || left <= 0) return null;
    for (let at = from; at < items.length; at += 1) { const found = items[at].amount > 0 ? search(at + 1, left - items[at].amount, [...picked, items[at]]) : null; if (found) return found; }
    return null;
  };
  return search(0, amount, []);
}

/** The same day of the month, a year out: the year of the contract was typed wrong. */
const yearOut = (a: string, b: string) => a.slice(4) === b.slice(4) && a !== b;
/** The same contract made again: nothing in it differs. */
const twin = (a: Booking, b: Booking) => JSON.stringify([nameKey(a.facts.customer), a.facts.startDate, a.facts.total, a.facts.fares]) === JSON.stringify([nameKey(b.facts.customer), b.facts.startDate, b.facts.total, b.facts.fares]);
const gone = (booking: Booking) => booking.cancelled || booking.contractDeleted;
/** Bookings this block may be about, the surest first: the same person by phone or name, leaving about then. */
function matchesFor(block: Block, bookings: SheetBooking[]): Array<{ booking: SheetBooking; points: number }> {
  const names = new Set(block.names.map(nameKey).filter((key) => key.includes(" ") || key.length > 4));
  return bookings.map((booking) => {
    if (!booking.facts.startDate) return { booking, points: 0 };
    const known = [booking.facts.customer, booking.chatName, booking.note.match(/^FB: (.+)$/m)?.[1] ?? ""].map(nameKey).filter(Boolean);
    const phone = phonesIn(`${booking.facts.phone} ${booking.note}`).some((item) => block.phones.includes(item));
    const name = known.some((key) => names.has(key));
    const apart = yearOut(booking.facts.startDate, block.day) && booking.facts.total === block.total ? 0 : Math.abs(Date.parse(booking.facts.startDate) - Date.parse(block.day)) / DAY;
    if ((!phone && !name) || apart > 21) return { booking, points: 0 };
    return { booking, points: (phone ? 2 : 0) + (name ? 2 : 0) + (apart === 0 ? 3 : apart <= 3 ? 1 : 0) + (booking.facts.total === block.total ? 1 : 0) };
  }).filter((item) => item.points > 2).sort((a, b) => Number(gone(a.booking)) - Number(gone(b.booking)) || b.points - a.points || Number(Boolean(b.booking.contractId)) - Number(Boolean(a.booking.contractId)));
}

export function planSheet(blocks: Block[], bookings: SheetBooking[], shots: TransferShot[], today: string): SheetPlan {
  const plan: SheetPlan = { blocks: blocks.length, created: [], facts: [], money: [], removed: [], land: [], merge: [], doubts: [] };
  const taken = new Set<string>(), usedShots = new Set<number>();
  for (const block of blocks) {
    const name = block.names[0] ?? "Нэргүй";
    let bookingId: string | null = null;
    const doubt = (text: string) => { plan.doubts.push({ row: block.row, name, text, bookingId }); };
    const found = matchesFor(block, bookings).filter((item) => !taken.has(item.booking.id));
    const contracts = found.filter((item) => item.booking.contractId && !gone(item.booking));
    const best = contracts[0] ?? found[0];
    const [first, second] = contracts.map((item) => item.booking);
    if (second && contracts[0].points === contracts[1].points && twin(first, second)) {
      // The one made last, or the one that already has the money, stays.
      const [into, from] = second.entries.length > first.entries.length || (second.entries.length === first.entries.length && second.createdOn + second.contractNumber > first.createdOn + first.contractNumber) ? [second, first] : [first, second];
      taken.add(first.id).add(second.id);
      plan.merge.push({ from: from.id, into: into.id, name });
      continue;
    }
    if (second && contracts[0].points === contracts[1].points) { taken.add(first.id).add(second.id); doubt("Хоёр гэрээ таарч байна. Аль нь болохыг «Нэгтгэх» дээр шийднэ үү."); continue; }
    const facts: BookingFacts = { customer: name.slice(0, 80), phone: block.phones.slice(0, 2).join(", "), trip: block.trip, startDate: block.day, ...block.people, fares: block.fares.filter((fare) => fare.price > 0), adjustments: [], total: block.total };
    if (!best) {
      // Long gone, or nobody to write it under.
      if (block.day < today && Date.parse(today) - Date.parse(block.day) > 14 * DAY) continue;
      if (!block.names.length) { doubt("Нэр бичээгүй тул бүртгэлд оруулаагүй."); continue; }
      if (block.doubt) { doubt(block.doubt); continue; }
      plan.created.push({ key: `${nameKey(name)}|${block.day}`, facts });
      bookingId = `new:${plan.created.length - 1}`;
    } else {
      const { booking } = best;
      bookingId = booking.id;
      taken.add(booking.id);
      if (gone(booking)) { if (block.day >= today) doubt("Бүртгэлд цуцалсан, Excel-д байсаар байна."); continue; }
      // Written by hand first, the contract came later: one customer.
      for (const { booking: other } of found) if (other !== booking && !gone(other) && !other.contractId && booking.contractId && OURS.has(other.updatedBy) && other.facts.startDate === booking.facts.startDate) { taken.add(other.id); plan.merge.push({ from: other.id, into: booking.id, name }); }
      if (block.doubt) { doubt(block.doubt); continue; }
      if (yearOut(booking.facts.startDate!, block.day)) doubt(`Гэрээнд ${booking.facts.startDate} гэсэн байна, Excel-д ${block.day}. Гэрээний оныг засна уу.`);
      const ours = !booking.contractId && OURS.has(booking.updatedBy);
      if (ours) {
        // Her first import has notes and hand-made fares in it: only what the money depends on is brought up to date.
        const now = booking.facts, extra = sum(booking.entries.filter((entry) => entry.kind === "extra").map((entry) => entry.amount));
        const heads = (item: BookingFacts) => item.adults + item.children + item.infants;
        const changed = now.total === facts.total ? heads(now) !== heads(facts) : now.total + extra !== facts.total;
        if (changed || now.startDate !== facts.startDate) plan.facts.push({ id: booking.id, facts: { ...now, startDate: facts.startDate, phone: now.phone || facts.phone, ...(changed && { adults: facts.adults, children: facts.children, infants: facts.infants, fares: facts.fares, total: facts.total }) } });
      } else {
        const total = moneyOf(booking, today).total, whole = block.total + sum(block.extras.map((extra) => extra.amount));
        if (total !== block.total && total !== whole && total !== block.total + block.over) doubt(`Нийт дүн зөрж байна: бүртгэлд ${tug(total)}, Excel-д ${tug(block.total)}.`);
      }
    }
    const booking = best?.booking ?? null;
    const id = bookingId;
    const entries = booking?.entries ?? [];
    const of = (kind: EntryKind) => entries.filter((entry) => entry.kind === kind);

    // Transfers of this customer's own chat that nobody has entered.
    const own = shots.filter((shot) => shot.currency === "MNT" && shot.amount > 0 && !usedShots.has(shot.id) && ((booking?.senderId && shot.senderId === booking.senderId) || block.names.some((item) => nameKey(item).includes(" ") && nameKey(item) === nameKey(shot.senderName))));
    const wanted = [...block.paid];
    let left: RegisterEntry[] = [...of("payment")];
    const settled = sum(left.map((entry) => entry.amount));
    if (block.rest?.state === "paid" || (block.rest?.state === "unknown" && partsOf(own, block.rest.amount))) wanted.push(block.rest.amount);
    else if (block.rest?.state === "unknown" && settled < sum(wanted) + block.rest.amount) doubt(`Үлдэгдэл ${tug(block.rest.amount)} орсон эсэх нь өнгөнөөс харагдахгүй байна.`);
    if (settled !== sum(wanted)) {
      const missing: number[] = [];
      for (const amount of [...wanted].sort((a, b) => b - a)) {
        const parts = partsOf(left, amount);
        if (parts) left = left.filter((entry) => !parts.includes(entry)); else missing.push(amount);
      }
      // One transfer of theirs may be several of her lines: 2,000,000 for 1,000,000 twice.
      for (const entry of [...left]) { const parts = partsOf(missing.map((amount, at) => ({ amount, at })), entry.amount); if (parts) { left = left.filter((item) => item !== entry); parts.map((part) => part.at).sort((a, b) => b - a).forEach((at) => missing.splice(at, 1)); } }
      // What this sync wrote and she has corrected since is taken out; what a person or a picture brought stays.
      const stale = missing.length ? left.filter((entry) => entry.createdBy === SHEET_WRITER && entry.documentId === null) : [];
      const strange = left.filter((entry) => !stale.includes(entry));
      if (missing.length && strange.length) doubt(`Төлбөр зөрж байна: бүртгэлд ${strange.map((entry) => tug(entry.amount)).join(", ")}, Excel-д ${missing.map(tug).join(", ")}.`);
      else {
        for (const entry of stale) plan.removed.push({ id: entry.id, name, amount: entry.amount });
        for (const amount of missing) {
          const proof = partsOf(own.filter((shot) => !usedShots.has(shot.id)), amount);
          for (const shot of proof ?? []) { usedShots.add(shot.id); plan.money.push({ bookingId: id, kind: "payment", amount: shot.amount, name: "", day: shot.day, documentId: shot.id }); }
          if (!proof && block.unproven) doubt(`${tug(amount)} төлсөн гэж бичсэн ч үлдэгдэл бичээгүй, шилжүүлгийн зураг олдсонгүй.`);
          else if (!proof) plan.money.push({ bookingId: id, kind: "payment", amount, name: "", day: null, documentId: null });
        }
      }
    }
    if (booking) for (const extra of block.extras) if (!of("extra").some((entry) => entry.amount === extra.amount) && moneyOf(booking, today).total === block.total) plan.money.push({ bookingId: id, kind: "extra", amount: extra.amount, name: extra.name, day: null, documentId: null });

    for (const cost of block.costs) {
      const same = of("cost").filter((entry) => nameKey(entry.name) === nameKey(cost.name));
      if (same.some((entry) => entry.createdBy !== SHEET_WRITER) || sum(same.map((entry) => entry.amount)) === cost.amount) continue;
      for (const entry of same) plan.removed.push({ id: entry.id, name, amount: entry.amount });
      plan.money.push({ bookingId: id, kind: "cost", ...cost, day: null, documentId: null });
    }
    if (block.landDoubt && !booking?.land?.lines.length) doubt(block.landDoubt);
    if (block.land) {
      const land: Land = { company: booking?.land?.company ?? "", ...block.land, people: block.people.adults + block.people.children + block.people.infants };
      if (!booking?.land?.lines.length || (OURS.has(booking.updatedBy) && landTotal(booking.land) !== landTotal(land))) plan.land.push({ id, land });
    }
  }
  // Still to leave, and not in her file any more (or never was): moved, cancelled, or forgotten there.
  const lastDay = blocks.map((block) => block.day).sort().at(-1) ?? "";
  for (const booking of bookings) {
    const { startDate, customer } = booking.facts;
    if (taken.has(booking.id) || gone(booking) || !startDate || startDate < today || startDate > lastDay) continue;
    plan.doubts.push({ row: 0, name: customer, text: `Явах өдөр ${startDate}: Excel-д алга.`, bookingId: booking.id });
  }
  return plan;
}
