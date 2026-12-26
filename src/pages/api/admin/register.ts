import type { NextApiRequest, NextApiResponse } from "next";
import { readAdminSession, requireAdminAccess } from "../../../lib/adminAccess";
import { todayParts } from "../../../lib/contracts/form";
import { customerImagePreviewUrl } from "../../../lib/customerImageAccess";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";
import { dayFrom, inOrder, listDay, matches, MAX_AMOUNT, moneyOf, type RegisterFilter } from "../../../lib/register/money";
import { readExpenses, saveExpense, setExpenseRemoved } from "../../../lib/register/expenseStore";
import { inPick, type Pick } from "../../../lib/register/overview";
import { linesOf, shownUnder } from "../../../lib/register/insurance";
import { markInsurance, removeMarks, saveReturnDay, setInsured } from "../../../lib/register/insuranceStore";
import { correctPassport, findPassports, notePerson, placePassport, savePerson, setPersonRemoved, settleWithMother } from "../../../lib/register/peopleStore";
import { addEntry, attachShot, factsFrom, landFrom, landMistake, mergeBookings, readBookings, readOwners, readShots, RegisterRefusal, saveDetails, saveFacts, saveLand, saveOwners, setEntryDay, setEntryRemoved, skipShot, unmergeBooking, unskipShot, uuidFrom } from "../../../lib/register/store";
import { ENTRY_KINDS, OWNER_KINDS, type EntryKind, type RegisterPayload } from "../../../lib/register/types";

const FILTERS: readonly RegisterFilter[] = ["active", "debt", "overdue", "soon", "people", "insure", "noland", "land", "fix", "gone", "cancelled", "all"];
const today = () => { const { year, month, day } = todayParts(); return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`; };
const need = (value: unknown): string => {
  const id = uuidFrom(value);
  if (!id) throw new RegisterRefusal("Хүсэлт буруу байна. Хуудсыг шинэчилнэ үү.");
  return id;
};
const note = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 200) : "");
const documentFrom = (value: unknown): number | null => (Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : null);
const idsFrom = (value: unknown): string[] => (Array.isArray(value) ? value.slice(0, 50).map(need) : []);
function documentsFrom(value: unknown): number[] {
  const ids = (Array.isArray(value) ? value : []).map(documentFrom);
  if (ids.length > 50 || ids.includes(null)) throw new RegisterRefusal("Хүсэлт буруу байна.");
  return [...new Set(ids as number[])];
}

function sendExcel(res: NextApiResponse, file: Buffer, latin: string, name: string) {
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${latin}.xlsx"; filename*=UTF-8''${encodeURIComponent(`${name}.xlsx`)}`);
  return res.status(200).send(file);
}

/**
 * GET                          every booking, with the transfer screenshots nobody has entered yet
 * GET ?excel=company|admin     the same as an Excel file (&q=, &filter=, and &by= &from= &to= for one bar of the overview); "admin" only for an owner
 * GET ?people=YYYY-MM-DD       everybody who leaves that day as an Excel list (&booking= for one booking)
 * GET ?passports=…             passport photos from any chat, by name or number
 * POST { action, … }           one change; answers with the fresh list, so the screen always shows what is saved
 *
 * What the land costs and what is earned are left out by the server for everybody who is not an owner.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.register", method: req.method, url: req.url });
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!(await requireAdminAccess(req, res, "api.admin.register"))) return;
    // A script with the read-only token is nobody in particular, so never an owner.
    const me = readAdminSession(req)?.email.toLowerCase() ?? "";
    const owners = await readOwners();
    const owner = me !== "" && owners.includes(me);

    const payload = async (ownerList = owners): Promise<RegisterPayload> => {
      const [bookings, expenses, shots] = await Promise.all([
        readBookings(owner),
        readExpenses(owner),
        // The register opens also when the pictures cannot be read.
        readShots(customerImagePreviewUrl).catch((error) => { logError("register.shots_failed", { message: error instanceof Error ? error.message : String(error) }); return []; }),
      ]);
      return { bookings, expenses, shots, owner, owners: owner ? ownerList : [], me, today: today() };
    };

    if (req.method === "GET" && req.query.excel) {
      const forOwner = req.query.excel === "admin";
      if (forOwner && !owner) throw new RegisterRefusal("Энэ файлыг зөвхөн эрхтэй хүн татна.", 403);
      const filter = FILTERS.find((item) => item === req.query.filter) ?? "all";
      const search = typeof req.query.q === "string" ? req.query.q.slice(0, 120) : "";
      const day = today();
      const by = (["due", "leave", "company"] as const).find((item) => item === req.query.by) ?? null;
      const pick: Pick | null = by && { by, from: by === "company" ? String(req.query.from ?? "").slice(0, 120) : dayFrom(req.query.from), to: dayFrom(req.query.to) };
      // An owner's company file has the same people as their screen, and nothing about land in it.
      const listed = inOrder((await readBookings(owner)).filter((booking) => { const money = moneyOf(booking, day); return matches(booking, search) && shownUnder(booking, money, filter) && (!pick || inPick({ booking, money }, pick)); }), filter === "gone");
      const bookings = forOwner ? listed : listed.map((booking) => ({ ...booking, land: null, entries: booking.entries.filter((entry) => !OWNER_KINDS.has(entry.kind)) }));
      const { registerWorkbook } = await import("../../../lib/register/excel");
      const file = await registerWorkbook(bookings, day, forOwner, forOwner ? { bookings: await readBookings(true), expenses: await readExpenses(true) } : undefined);
      return sendExcel(res, file, `Burtgel ${day}${forOwner ? " land ashig" : ""}`, `Бүртгэл ${day}${forOwner ? " (ланд, ашиг)" : ""}`);
    }
    if (req.method === "GET" && (req.query.people || req.query.booking)) {
      const day = dayFrom(req.query.people);
      const id = uuidFrom(req.query.booking);
      if (!day && !id) throw new RegisterRefusal("Явах өдрөө сонгоно уу.");
      const bookings = inOrder((await readBookings(false)).filter((booking) => (id ? booking.id === id : listDay(booking) === day && !booking.cancelled && !booking.contractDeleted)));
      const { peopleWorkbook } = await import("../../../lib/register/excel");
      if (!bookings.length) throw new RegisterRefusal("Энэ өдөр явах бүртгэл алга.", 404);
      const label = listDay(bookings[0]) || today();
      return sendExcel(res, await peopleWorkbook(bookings, label, today()), `Zorchigchid ${label}`, `Зорчигчид ${label}`);
    }
    if (req.method === "GET" && typeof req.query.passports === "string") return res.status(200).json({ found: await findPassports(req.query.passports.slice(0, 120), customerImagePreviewUrl) });
    if (req.method === "GET") return res.status(200).json(await payload());
    if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });

    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    switch (body.action) {
      case "entry": {
        const kind = ENTRY_KINDS.find((item): item is EntryKind => item === body.kind);
        const amount = Number(body.amount);
        const day = body.day === null || body.day === "" ? null : dayFrom(body.day);
        if (!kind || !Number.isSafeInteger(amount) || Math.abs(amount) > MAX_AMOUNT) throw new RegisterRefusal("Дүн буруу байна.");
        if (body.day && !day) throw new RegisterRefusal("Өдөр буруу байна.");
        await addEntry({ id: need(body.id), bookingId: need(body.bookingId), kind, amount, day, name: note(body.name), documentId: documentFrom(body.documentId), again: body.again === true }, me, owner);
        break;
      }
      case "removeEntry": await setEntryRemoved(need(body.id), true, me, owner); break;
      case "entryDay": {
        const day = dayFrom(body.day);
        if (!day) throw new RegisterRefusal("Өдөр буруу байна.");
        await setEntryDay(need(body.id), day, owner);
        break;
      }
      case "restoreEntry": await setEntryRemoved(need(body.id), false, me, owner); break;
      case "details": await saveDetails(need(body.bookingId), (body.patch && typeof body.patch === "object" ? body.patch : {}) as Record<string, unknown>, me); break;
      case "attachShot": {
        const id = documentFrom(body.documentId);
        if (!id) throw new RegisterRefusal("Хүсэлт буруу байна.");
        await attachShot(need(body.id), id, dayFrom(body.day));
        break;
      }
      case "land": {
        const mistake = owner && landMistake(body.land);
        if (mistake) throw new RegisterRefusal(mistake);
        await saveLand(need(body.bookingId), landFrom(body.land), me, owner);
        break;
      }
      case "passportPlace": {
        await placePassport(need(body.bookingId), documentsFrom(body.documentIds), idsFrom(body.personIds), body.away === true, me);
        break;
      }
      case "personNote": {
        const ids = documentsFrom(body.documentIds);
        await notePerson(need(body.bookingId), ids, idsFrom(body.personIds), note(body.note), me);
        break;
      }
      case "withMother": await settleWithMother(documentsFrom(body.documentIds), body.on === true, me); break;
      case "passportFix": {
        const id = documentFrom(body.documentId);
        if (!id) throw new RegisterRefusal("Хүсэлт буруу байна.");
        await correctPassport(id, body.person, me);
        break;
      }
      case "returnDay": await saveReturnDay(body.bookingIds, body.start, body.day, me); break;
      case "insuranceSent": await markInsurance(body.people, body.done === true, me); break;
      case "insuranceDone": await setInsured(body.ids, body.done === true, me); break;
      case "insuranceUndo": await removeMarks(body.ids, me); break;
      case "insuranceExcel": {
        // Changes nothing: a list of people is too long for an address.
        const wanted = (Array.isArray(body.people) ? body.people.slice(0, 400) : []).map((item: unknown) => { const { bookingId, key } = (item ?? {}) as Record<string, unknown>; return `${bookingId} ${key}`; });
        const lines = new Map((await readBookings(false)).filter((booking) => !booking.cancelled && !booking.contractDeleted).flatMap(linesOf).map((line) => [`${line.booking.id} ${line.person.key}`, line]));
        const picked = wanted.map((key) => lines.get(key));
        if (!picked.length) throw new RegisterRefusal("Хүнээ сонгоно уу.");
        // Fewer people than were ticked would go unnoticed.
        const ready = picked.filter((line) => line !== undefined && line.state !== "lack");
        if (ready.length !== picked.length) throw new RegisterRefusal("Жагсаалт өөрчлөгдсөн байна. Хуудсыг шинэчлээд дахин татна уу.", 409);
        const { insuranceWorkbook } = await import("../../../lib/register/excel");
        return sendExcel(res, await insuranceWorkbook(ready as Array<NonNullable<(typeof ready)[number]>>), `Daatgal ${ready[0]!.start}`, `Даатгал ${ready[0]!.start}`);
      }
      case "expense": await saveExpense(need(body.id), body.expense, me, owner); break;
      case "removeExpense": await setExpenseRemoved(need(body.id), true, me, owner); break;
      case "restoreExpense": await setExpenseRemoved(need(body.id), false, me, owner); break;
      case "person": await savePerson(need(body.id), need(body.bookingId), body.person, typeof body.note === "string" ? note(body.note) : null, typeof body.away === "boolean" ? body.away : null, me); break;
      case "removePerson": await setPersonRemoved(idsFrom(body.ids), true, me); break;
      case "restorePerson": await setPersonRemoved(idsFrom(body.ids), false, me); break;
      case "facts": {
        const id = await saveFacts(body.bookingId ? need(body.bookingId) : null, factsFrom(body.facts), me, body.newId ? need(body.newId) : undefined);
        return res.status(200).json({ ...(await payload()), savedId: id });
      }
      case "merge": await mergeBookings(need(body.from), need(body.into), me, body.again === true); break;
      case "unmerge": await unmergeBooking(need(body.from), me); break;
      case "skipShot":
      case "unskipShot": {
        const id = documentFrom(body.documentId);
        if (!id) throw new RegisterRefusal("Хүсэлт буруу байна.");
        await (body.action === "skipShot" ? skipShot(id, me) : unskipShot(id));
        break;
      }
      case "owners": return res.status(200).json(await payload(await saveOwners(body.owners, body.was, me)));
      default: throw new RegisterRefusal("Хүсэлт буруу байна.");
    }
    return res.status(200).json(await payload());
  } catch (error) {
    if (error instanceof RegisterRefusal) return res.status(error.status).json({ error: error.message, ...(error.code && { code: error.code }), ...error.more });
    logError("register.failed", { method: req.method, message: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "Бүртгэл түр ажиллахгүй байна. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
