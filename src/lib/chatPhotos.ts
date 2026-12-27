/**
 * Photos a customer sent that never reached us: while a page's token is refused, Facebook keeps the messages but does not
 * deliver them. The chat itself is read (our own page's conversation, nothing is sent), and what we do not have goes through
 * the ordinary photo queue (customerImageIngest.ts), so it is stored, read and shown like any other.
 *
 * Each page's token lives only in its own deployment. For a customer of the other page that deployment is asked, with the
 * read-only machine token: GET /api/admin/chat-photos.
 */
import { getBrand, MAGNAI_BOT_DEFAULT } from "./brand";
import { reserveCustomerImages, processReservedCustomerImages } from "./customerImageIngest";
import { appsecretProofFor, getEnv } from "./env";
import { GRAPH_API_BASE } from "./metaGraph";
import { queryNeon } from "./neonDb";
import { logInfo, logWarn } from "./observability";

export type ChatPhoto = { mid: string; index: number; at: string; url: string; attachmentId: string };
export type ChatPhotos = { pageId: string; photos: ChatPhoto[] };

/** How far back, how many pages of fifty messages, how many photos a call and a day. A call reads three photos at a time and has a minute. */
const DAYS_BACK = 60, PAGES = 8, PER_CALL = 9;
export const DAILY_CHAT_PHOTOS = 150;
const AGAIN_AFTER_HOURS = 6;
const DAY = 86_400_000;

type Attachment = { id?: string; mime_type?: string; image_data?: { url?: string } };
type Message = { id?: string; from?: { id?: string }; created_time?: string; attachments?: { data?: Attachment[] } };
type Page = { data?: Message[]; paging?: { next?: string } };
/** A thumbs-up is a picture for Facebook. */
const STICKER = /\/t39\.1997-/;

export function photosOf(messages: Message[], senderId: string, since: number): ChatPhoto[] {
  return messages.flatMap((message) => (message.id && message.from?.id === senderId && Date.parse(message.created_time ?? "") >= since ? (message.attachments?.data ?? []).flatMap((file, index) => {
    const url = file.image_data?.url ?? "";
    return url.startsWith("https://") && !STICKER.test(url) ? [{ mid: message.id!, index, at: new Date(message.created_time!).toISOString(), url, attachmentId: file.id ?? "" }] : [];
  }) : []));
}

const read = async (url: string): Promise<Record<string, unknown>> => {
  const response = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok || !body) throw new Error(`facebook_${response.status}_${(body?.error as { code?: number } | undefined)?.code ?? "-"}`);
  return body;
};

/** The photos this customer sent to a page of this deployment; null when no page of it has the chat. */
export async function photosInChat(senderId: string, now = Date.now()): Promise<ChatPhotos | null> {
  const env = getEnv(), since = now - DAYS_BACK * DAY;
  const pages = env.facebookPages.length ? env.facebookPages : env.tokenPage ? [{ pageId: env.facebookPageId, token: env.tokenPage }] : [];
  let refused: unknown = null;
  for (const { pageId, token } of pages) {
    const proof = appsecretProofFor(token);
    const fields = "messages.limit(50){id,from,created_time,attachments{id,mime_type,image_data}}";
    let page: Page | undefined;
    try {
      page = ((await read(`${GRAPH_API_BASE}/me/conversations?platform=messenger&user_id=${encodeURIComponent(senderId)}&fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}${proof ? `&appsecret_proof=${proof}` : ""}`)).data as Array<{ messages?: Page }> | undefined)?.[0]?.messages;
    } catch (error) { refused = error; continue; }
    if (!page?.data?.length) continue;
    const photos: ChatPhoto[] = [];
    for (let n = 1; page?.data?.length; n += 1) {
      photos.push(...photosOf(page.data, senderId, since));
      const next: string | undefined = page.paging?.next, oldest = Date.parse(page.data.at(-1)?.created_time ?? "");
      if (!next?.startsWith("https://graph.facebook.com/") || n >= PAGES || oldest < since) break;
      page = await read(next + (proof && !next.includes("appsecret_proof=") ? `&appsecret_proof=${proof}` : "")) as Page;
    }
    return { pageId, photos: photos.sort((a, b) => a.at.localeCompare(b.at) || a.index - b.index) };
  }
  if (refused) throw refused;
  return null;
}

async function photosAnywhere(senderId: string): Promise<ChatPhotos | null> {
  const brand = (await queryNeon<{ brand: string }>("SELECT brand FROM travel_senders WHERE sender_id = $1 AND platform = 'facebook'", [senderId]))?.rows[0]?.brand;
  if (brand === undefined) return null;
  if (brand === getBrand().storageKey) return photosInChat(senderId);
  const { adminApiToken } = getEnv();
  if (brand !== "magnai" || !adminApiToken) return null;
  const response = await fetch(`${MAGNAI_BOT_DEFAULT}/api/admin/chat-photos?sender_id=${encodeURIComponent(senderId)}`, { headers: { authorization: `Bearer ${adminApiToken}` }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`other_page_${response.status}`);
  return (await response.json() as { chat: ChatPhotos | null }).chat;
}
const deps = { photos: photosAnywhere, reserve: reserveCustomerImages, process: processReservedCustomerImages };
export const setChatPhotosDepsForTests = (next: Partial<typeof deps>) => Object.assign(deps, next);

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS travel_chat_looks (
    sender_id TEXT PRIMARY KEY, looked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), done BOOLEAN NOT NULL DEFAULT FALSE
  );
  CREATE TABLE IF NOT EXISTS travel_chat_photos_found (
    document_id BIGINT PRIMARY KEY, found_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );`;
let ready: Promise<unknown> | null = null;

/** `left`: photos still to be fetched, so the caller asks again. `skipped`: this chat was looked through a short while ago. */
export type Recovered = { found: number; left: number; skipped?: boolean; limit?: boolean };
/** Brings in the photos of this chat that we do not have. `auto`: nobody pressed, so a chat is not read again within six hours. */
export async function recoverChatPhotos(senderId: string, auto = false): Promise<Recovered> {
  await (ready ??= queryNeon(SCHEMA).catch((error) => { ready = null; throw error; }));
  if (auto) {
    const seen = await queryNeon("SELECT 1 FROM travel_chat_looks WHERE sender_id = $1 AND done AND looked_at > NOW() - make_interval(hours => $2)", [senderId, AGAIN_AFTER_HOURS]);
    if (!seen || seen.rows.length) return { found: 0, left: 0, skipped: true };
  }
  const chat = await deps.photos(senderId);
  // Also a photo staff deleted stays deleted: its row is still there. Older rows carry no message id, so the minute decides.
  const have = (await queryNeon<{ event_key: string; at: Date | string }>("SELECT event_key, received_at AS at FROM travel_customer_documents WHERE sender_id = $1", [senderId]))?.rows;
  if (!have) throw new Error("no_database");
  const keys = new Set(have.map((row) => row.event_key).filter(Boolean)), times = have.map((row) => new Date(row.at).getTime());
  const missing = (chat?.photos ?? []).filter((photo) => !keys.has(photo.mid) && !times.some((at) => Math.abs(at - Date.parse(photo.at)) < 60_000));
  const used = Number((await queryNeon<{ n: string }>("SELECT COUNT(*)::text AS n FROM travel_chat_photos_found WHERE found_at > NOW() - INTERVAL '24 hours'"))?.rows[0]?.n ?? DAILY_CHAT_PHOTOS);
  const room = Math.max(0, DAILY_CHAT_PHOTOS - used);
  // Whole messages: the photos of one message share its id, and a message begun is taken as had.
  const messages = [...Map.groupBy(missing, (photo) => photo.mid).values()], now: ChatPhoto[] = [];
  for (const photos of messages) { if (now.length && now.length + photos.length > PER_CALL) break; if (now.length + photos.length > room) break; now.push(...photos); }
  let rows: Array<{ id: number }> = [];
  for (const [mid, photos] of Map.groupBy(now, (photo) => photo.mid)) {
    rows = rows.concat(await deps.reserve({ platform: "facebook", senderId, pageId: chat!.pageId, eventKey: mid, timestamp: Date.parse(photos[0].at),
      attachments: photos.map((photo) => ({ type: "image", id: photo.attachmentId, payload: { url: photo.url } })) }));
  }
  if (rows.length) await queryNeon("INSERT INTO travel_chat_photos_found (document_id) SELECT unnest($1::bigint[]) ON CONFLICT DO NOTHING", [rows.map((row) => row.id)]);
  // A photo that could not be read now stays in the queue and is tried again later.
  if (rows.length) await deps.process(rows).catch((error) => { logWarn("chat_photos.process_failed", { message: error instanceof Error ? error.name : "unknown" }); return []; });
  const limit = now.length < missing.length && room < missing.length && room <= now.length, left = limit ? 0 : missing.length - now.length;
  await queryNeon("INSERT INTO travel_chat_looks (sender_id, done) VALUES ($1, $2) ON CONFLICT (sender_id) DO UPDATE SET looked_at = NOW(), done = EXCLUDED.done", [senderId, left === 0 && !limit]);
  if (now.length) logInfo("chat_photos.recovered", { photos: now.length, left });
  return { found: now.length, left, ...(limit && { limit: true }) };
}
