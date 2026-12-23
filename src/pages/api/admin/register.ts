import type { NextApiRequest, NextApiResponse } from "next";
import { readAdminSession, requireAdminAccess } from "../../../lib/adminAccess";
import { todayParts } from "../../../lib/contracts/form";
import { customerImagePreviewUrl } from "../../../lib/customerImageAccess";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";
import { dayFrom, inFilter, inOrder, matches, MAX_AMOUNT, moneyOf, type RegisterFilter } from "../../../lib/register/money";
import { addEntry, attachShot, factsFrom, landFrom, landMistake, mergeBookings, readBookings, readOwners, readShots, RegisterRefusal, saveDetails, saveFacts, saveLand, saveOwners, setEntryRemoved, skipShot, unmergeBooking, unskipShot, uuidFrom } from "../../../lib/register/store";
import { ENTRY_KINDS, OWNER_KINDS, type EntryKind, type RegisterPayload } from "../../../lib/register/types";

const FILTERS: readonly RegisterFilter[] = ["active", "debt", "overdue", "land", "fix", "gone", "cancelled", "all"];
const today = () => { const { year, month, day } = todayParts(); return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`; };
const need = (value: unknown): string => {
  const id = uuidFrom(value);
  if (!id) throw new RegisterRefusal("Хүсэлт буруу байна. Хуудсыг шинэчилнэ үү.");
  return id;
};
const documentFrom = (value: unknown): number | null => (Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : null);

/**
 * GET                          every booking, with the transfer screenshots nobody has entered yet
 * GET ?excel=company|admin     the same as an Excel file (&q=, &filter=); "admin" only for an owner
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
      const [bookings, shots] = await Promise.all([
        readBookings(owner),
        // The register opens also when the pictures cannot be read.
        readShots(customerImagePreviewUrl).catch((error) => { logError("register.shots_failed", { message: error instanceof Error ? error.message : String(error) }); return []; }),
      ]);
      return { bookings, shots, owner, owners: owner ? ownerList : [], me, today: today() };
    };

    if (req.method === "GET" && req.query.excel) {
      const forOwner = req.query.excel === "admin";
      if (forOwner && !owner) throw new RegisterRefusal("Энэ файлыг зөвхөн эрхтэй хүн татна.", 403);
      const filter = FILTERS.find((item) => item === req.query.filter) ?? "all";
      const search = typeof req.query.q === "string" ? req.query.q.slice(0, 120) : "";
      const day = today();
      // An owner's company file has the same people as their screen, and nothing about land in it.
      const listed = inOrder((await readBookings(owner)).filter((booking) => matches(booking, search) && inFilter(moneyOf(booking, day), filter)), filter === "gone");
      const bookings = forOwner ? listed : listed.map((booking) => ({ ...booking, land: null, entries: booking.entries.filter((entry) => !OWNER_KINDS.has(entry.kind)) }));
      const { registerWorkbook } = await import("../../../lib/register/excel");
      const file = await registerWorkbook(bookings, day, forOwner);
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="Burtgel ${day}${forOwner ? " land ashig" : ""}.xlsx"; filename*=UTF-8''${encodeURIComponent(`Бүртгэл ${day}${forOwner ? " (ланд, ашиг)" : ""}.xlsx`)}`);
      return res.status(200).send(file);
    }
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
        await addEntry({ id: need(body.id), bookingId: need(body.bookingId), kind, amount, day, name: typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, 200) : "", documentId: documentFrom(body.documentId), again: body.again === true }, me, owner);
        break;
      }
      case "removeEntry": await setEntryRemoved(need(body.id), true, me, owner); break;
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
