import type { NextApiRequest, NextApiResponse } from "next";
import { readAdminSession, requireAdminAccess } from "../../../lib/adminAccess";
import { loadCallCatalogue, loadEndedTrips } from "../../../lib/callAssist/catalogue";
import { tripPrograms } from "../../../lib/contracts/fares";
import { todayParts } from "../../../lib/contracts/form";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";
import { getClientKey, rateLimitAsync } from "../../../lib/rateLimit";
import { ARRIVAL_MARKS, arrivalMarks, setArrivalMark } from "../../../lib/register/arrivalMarks";
import { arrivalCards } from "../../../lib/register/arrivalPack";
import { provenDocuments, readForArrival } from "../../../lib/register/arrivalRead";
import { recoverChatPhotos } from "../../../lib/chatPhotos";
import { MAX_PICTURE_BYTES, chatForBooking, sendArrivalPicture, withChats } from "../../../lib/register/arrivalSend";
import { lookAtPassport, uploadPassport } from "../../../lib/register/arrivalUpload";
import { RegisterRefusal } from "../../../lib/register/base";
import { dayFrom } from "../../../lib/register/money";
import { readBookings } from "../../../lib/register/store";

export const config = { api: { bodyParser: { sizeLimit: "4mb" } }, maxDuration: 60 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MINUTES = 10 * 60 * 1000;

/**
 * For the arrival-card panel (the company's Chrome extension). Staff sign-in only.
 * GET                                                       everybody who still has to enter China, with passport photos and the trip's days
 * POST { action: "read", document }                         one more reading of a passport photo (arrivalRead.ts, paid and limited)
 * POST { action: "send", booking, person, picture, intro }  one QR picture into the family's own Messenger chat (arrivalSend.ts)
 * POST { action: "mark", booking, day, mark }                «filed», «sent», «own», or "" to take it back (arrivalMarks.ts)
 * POST { action: "chat", booking, auto }                    photos in their Facebook chat that never reached us (chatPhotos.ts, paid and limited)
 * POST { action: "look", picture }                          a passport of somebody in no booking, read and not kept (arrivalUpload.ts, paid and limited)
 * POST { action: "upload", booking, picture }               a passport photo staff have, put on the booking (arrivalUpload.ts, paid and limited)
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.arrival_cards", method: req.method, url: req.url });
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!(await requireAdminAccess(req, res, "api.admin.arrival_cards"))) return;
    if (req.method === "POST") return await act(req, res);
    if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });
    const { year, month, day } = todayParts();
    const [bookings, open, ended] = await Promise.all([
      readBookings(false),
      // Without the trips' days the people are still listed, and staff type the days.
      loadCallCatalogue().then(({ trips }) => trips).catch((error) => { logError("arrival_cards.trips_failed", { message: error instanceof Error ? error.message : String(error) }); return []; }),
      // A trip leaving tomorrow may be off sale already.
      loadEndedTrips().catch(() => []),
    ]);
    const programs = tripPrograms([...open, ...ended.filter((trip) => !open.some((other) => other.id === trip.id))]);
    const cards = arrivalCards(bookings, programs, `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`);
    const [known, proven, marks] = await Promise.all([
      withChats(cards, bookings).catch((error) => { logError("arrival_cards.chats_failed", { message: error instanceof Error ? error.message : String(error) }); return cards; }),
      provenDocuments(cards.families.flatMap((family) => family.people.flatMap((person) => person.document ?? []))).catch(() => new Set<number>()),
      arrivalMarks(cards.families.map((family) => family.id)).catch(() => new Map<string, string>()),
    ]);
    return res.status(200).json({ ...known, families: known.families.map((family) => ({ ...family, mark: marks.get(`${family.id} ${family.start}`) ?? "", people: family.people.map((person) => ({ ...person, proven: person.document !== null && proven.has(person.document) })) })) });
  } catch (error) {
    if (error instanceof RegisterRefusal) return res.status(error.status).json({ error: error.message });
    logError("arrival_cards.failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(503).json({ error: req.method === "POST" ? "Түр болсонгүй. Дахин дарна уу." : "Бүртгэл түр уншигдсангүй. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}

async function act(req: NextApiRequest, res: NextApiResponse) {
  const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
  const me = readAdminSession(req)?.email.toLowerCase() ?? "";
  if (body.action === "read") {
    const document = Number(body.document);
    if (!Number.isSafeInteger(document) || document <= 0) return res.status(400).json({ error: "Зураг олдсонгүй." });
    return res.status(200).json(await readForArrival(document));
  }
  if (body.action === "mark") {
    const mark = ARRIVAL_MARKS.find((one) => one === body.mark) ?? null, day = dayFrom(body.day);
    if (typeof body.booking !== "string" || !UUID.test(body.booking) || !day || (!mark && body.mark !== "")) return res.status(400).json({ error: "bad_request" });
    if (!(await setArrivalMark(body.booking, day, mark, me))) throw new Error("no_database");
    return res.status(200).json({ mark: mark ?? "" });
  }
  if (body.action === "chat") {
    if (typeof body.booking !== "string" || !UUID.test(body.booking)) return res.status(400).json({ error: "bad_request" });
    if (!(await rateLimitAsync(`arrival-chat:${getClientKey(req)}`, 90, MINUTES)).allowed) return res.status(429).json({ error: "Хэдэн минутын дараа дахин оролдоно уу." });
    const chat = await chatForBooking(body.booking);
    if (!chat) return res.status(404).json({ error: "Энэ айлын чат холбогдоогүй байна." });
    try { return res.status(200).json(await recoverChatPhotos(chat, body.auto === true)); }
    catch (error) {
      logError("arrival_cards.chat_failed", { message: error instanceof Error ? error.message.slice(0, 80) : "unknown" });
      return res.status(502).json({ error: "Facebook чатыг уншуулсангүй. Дараа дахин оролдоно уу." });
    }
  }
  if (body.action === "look") {
    if (typeof body.picture !== "string" || body.picture.length > MAX_PICTURE_BYTES * 1.4) return res.status(400).json({ error: "Зураг буруу байна." });
    if (!(await rateLimitAsync(`arrival-look:${getClientKey(req)}`, 60, MINUTES)).allowed) return res.status(429).json({ error: "Хэт олон зураг орууллаа. Хэдэн минутын дараа дахин оролдоно уу." });
    return res.status(200).json({ people: await lookAtPassport(Buffer.from(body.picture, "base64"), me) });
  }
  if (body.action === "upload") {
    if (typeof body.booking !== "string" || !UUID.test(body.booking) || typeof body.picture !== "string" || body.picture.length > MAX_PICTURE_BYTES * 1.4) return res.status(400).json({ error: "Зураг буруу байна." });
    if (!(await rateLimitAsync(`arrival-upload:${getClientKey(req)}`, 30, MINUTES)).allowed) return res.status(429).json({ error: "Хэт олон зураг орууллаа. Хэдэн минутын дараа дахин оролдоно уу." });
    return res.status(200).json({ people: await uploadPassport(body.booking, Buffer.from(body.picture, "base64"), me) });
  }
  if (body.action !== "send") return res.status(400).json({ error: "bad_request" });
  if (typeof body.booking !== "string" || !UUID.test(body.booking) || typeof body.picture !== "string" || body.picture.length > MAX_PICTURE_BYTES * 1.4) return res.status(400).json({ error: "Зураг буруу байна." });
  const limit = await rateLimitAsync(`arrival-send:${getClientKey(req)}`, 150, MINUTES);
  if (!limit.allowed) return res.status(429).json({ error: "Хэт олон зураг илгээлээ. Хэдэн минутын дараа дахин дарна уу.", stop: true });
  const person = typeof body.person === "string" ? body.person.replace(/\s+/g, "").toUpperCase().slice(0, 20) : "";
  const result = await sendArrivalPicture({ bookingId: body.booking, person, picture: Buffer.from(body.picture, "base64"), intro: body.intro === true });
  return result.ok ? res.status(200).json({ status: result.status }) : res.status(result.code).json({ error: result.error, stop: result.stop });
}
