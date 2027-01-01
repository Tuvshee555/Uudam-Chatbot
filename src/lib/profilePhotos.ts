/**
 * A customer's public profile picture for the admin's chat list (owner, 2027-01-01: «I don't see no profile»).
 *
 * Meta's link to the picture stops working after a few days and the admin never gets Meta's own links, so a small copy
 * (about 5 KB) is kept in `travel_senders.profile` and leaves through /api/admin/chat-photo. Read when the person writes
 * (senderNames.ts) and, for people who wrote before, when staff look at their line in the list. Nothing is ever sent to them.
 */
import { ownedBrandSql } from "./brand";
import { waitUntil } from "@vercel/functions";
import { appsecretProofFor, getEnv } from "./env";
import { GRAPH_API_BASE } from "./metaGraph";
import { queryNeon } from "./neonDb";
import { logInfo } from "./observability";
import { withRedis } from "./redisState";
import { instagramDisplayName, lookupInstagramProfile, type InstagramProfile } from "./senderNames";
import { dbMarkProfileChecked, dbStoreSenderProfile } from "./travelSessionDb";
import { hubInstagramToken, hubPageToken, ursgalHubConfig } from "./ursgalHub";

const SIZE = 160;
const MAX_BYTES = 6_000_000;
/** Names, followers and pictures change: read again after this long. */
export const PROFILE_FRESH_MS = 7 * 24 * 60 * 60 * 1000;
const META_PICTURE = /(?:^|\.)(?:fbcdn\.net|cdninstagram\.com|fbsbx\.com|facebook\.com)$/i;
const fromMeta = (address: string) => {
  try { const url = new URL(address); return url.protocol === "https:" && META_PICTURE.test(url.hostname); } catch { return false; }
};

/** The picture as a small data URI; null when it cannot be read. */
export async function smallPhoto(address: string | undefined): Promise<string | null> {
  if (!address || !fromMeta(address)) return null;
  try {
    const response = await fetch(address, { signal: AbortSignal.timeout(5000) });
    if (!response.ok || (response.url && !fromMeta(response.url)) || !/^image\//i.test(response.headers.get("content-type") || "")) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_BYTES) return null;
    const sharp = (await import("sharp")).default;
    const small = await sharp(bytes).rotate().resize({ width: SIZE, height: SIZE, fit: "cover" }).webp({ quality: 74 }).toBuffer();
    return `data:image/webp;base64,${small.toString("base64")}`;
  } catch {
    return null;
  }
}

/** When a profile counts as read: now, or so that it is asked for again tomorrow (no answer, or a picture that did not arrive). */
const readAt = (complete: boolean) => new Date(complete ? Date.now() : Date.now() - PROFILE_FRESH_MS + 24 * 60 * 60 * 1000);

/** The profile with its picture, as it is stored. A picture that did not arrive leaves the one we have. */
export async function keepInstagramProfile(senderId: string, profile: InstagramProfile & { pictureUrl?: string }, onlyExisting = false): Promise<boolean> {
  const { pictureUrl, ...shown } = profile;
  const photo = await smallPhoto(pictureUrl);
  const missed = Boolean(pictureUrl) && !photo;
  await dbStoreSenderProfile(senderId, "instagram", instagramDisplayName(profile), { ...shown, ...(photo ? { photo } : {}), checkedAt: readAt(!missed).toISOString() },
    { keepPhoto: missed, onlyExisting });
  return Boolean(photo);
}

const seen = new Set<string>();

/** When somebody writes on Instagram, unless it was read this week. Never delays or fails the answer. */
export function rememberInstagramProfile(senderId: string, token: string | undefined): void {
  if (!senderId || !token || seen.has(senderId)) return;
  seen.add(senderId);
  const work = (async () => {
    const stored = await queryNeon<{ username: string | null; checked_at: string | null }>(
      `SELECT profile->>'username' AS username, profile->>'checkedAt' AS checked_at FROM travel_senders WHERE sender_id = $1`, [senderId]);
    const row = stored?.rows[0];
    if (row?.username && Date.now() - Date.parse(row.checked_at ?? "") < PROFILE_FRESH_MS) return;
    const profile = await lookupInstagramProfile(senderId, token);
    if (profile) await keepInstagramProfile(senderId, profile);
  })().catch(() => {});
  try {
    waitUntil(work);
  } catch {
    // outside a Vercel request (tests, scripts): the promise still runs
  }
}

type MessengerAnswer = { name: string; pictureUrl: string } | "refused" | null;

/**
 * A Messenger person's name and picture. Meta shows them only to an app with «Business Asset User Profile Access»; without it
 * the answer is a refusal, or an object with nothing but the id.
 */
async function messengerProfile(senderId: string, token: string): Promise<MessengerAnswer> {
  const params = new URLSearchParams({ fields: "name,profile_pic", access_token: token });
  const proof = appsecretProofFor(token);
  if (proof) params.set("appsecret_proof", proof);
  try {
    const response = await fetch(`${GRAPH_API_BASE}/${encodeURIComponent(senderId)}?${params}`, { signal: AbortSignal.timeout(5000) });
    const data = await response.json() as { name?: string; profile_pic?: string; error?: { code?: number } };
    if (data.profile_pic) return { name: data.name?.trim() ?? "", pictureUrl: data.profile_pic };
    return response.ok || [3, 10, 200, 230].includes(data.error?.code ?? 0) ? "refused" : null;
  } catch {
    return null;
  }
}

const MESSENGER_OFF = "profile_photo:messenger_off";
const messengerRefused = async () => Boolean(await withRedis("profile_photo.off", (redis) => redis.get(MESSENGER_OFF)));
const rememberRefusal = () => withRedis("profile_photo.set_off", (redis) => redis.set(MESSENGER_OFF, "1", "EX", 24 * 60 * 60));

type Person = { sender_id: string; platform: string; page_token?: string };

/**
 * Reads the profiles of these people where none was read lately; the ids of those who now have a picture. One look per person
 * a week, or the next day when Meta gave no answer. When nobody of the first five on Messenger has a picture, Meta does not allow
 * it: asked again tomorrow.
 */
export async function fillProfiles(senderIds: string[]): Promise<string[]> {
  const found = await queryNeon<Person>(
    `SELECT sender_id, platform FROM travel_senders WHERE sender_id = ANY($1::text[]) AND ${ownedBrandSql()}
       AND (profile->>'checkedAt' IS NULL OR (profile->>'checkedAt')::timestamptz < $2::timestamptz)`,
    [senderIds.slice(0, 40), new Date(Date.now() - PROFILE_FRESH_MS).toISOString()]);
  const people = found?.rows ?? [];
  if (!people.length) return [];
  const env = getEnv();
  const hub = ursgalHubConfig(process.env, env.facebookPageId);
  const filled: string[] = [];

  const onInstagram = people.filter((person) => person.platform === "instagram");
  const instagramToken = onInstagram.length ? await hubInstagramToken(hub) : null;
  if (instagramToken) await Promise.all(onInstagram.map(async ({ sender_id: senderId }) => {
    const profile = await lookupInstagramProfile(senderId, instagramToken);
    if (!profile) await dbMarkProfileChecked(senderId, readAt(false));
    else if (await keepInstagramProfile(senderId, profile, true)) filled.push(senderId);
  }));

  const onMessenger = people.filter((person) => person.platform !== "instagram");
  if (onMessenger.length && !await messengerRefused()) {
    const page = env.facebookPages[0] ?? (env.tokenPage ? { pageId: env.facebookPageId, token: env.tokenPage } : null);
    // The UUDAM app first, then the hub's: each has the permissions Meta gave it.
    const tokens = [page?.token, page && hub ? await hubPageToken(page.pageId, hub) : null].filter((token): token is string => Boolean(token));
    const ask = async (senderId: string): Promise<MessengerAnswer> => {
      let answer: MessengerAnswer = null;
      for (const token of tokens) {
        const next = await messengerProfile(senderId, token);
        if (next && next !== "refused") return next;
        answer = next ?? answer;
      }
      return answer;
    };
    const keep = async (senderId: string, answer: MessengerAnswer) => {
      const photo = answer && answer !== "refused" ? await smallPhoto(answer.pictureUrl) : null;
      if (!photo || !answer || answer === "refused") return dbMarkProfileChecked(senderId, readAt(answer === "refused"));
      await dbStoreSenderProfile(senderId, "facebook", answer.name, { photo, checkedAt: readAt(true).toISOString() }, { onlyExisting: true });
      filled.push(senderId);
    };
    const first = await Promise.all(onMessenger.slice(0, 5).map(async (person) => ({ senderId: person.sender_id, answer: await ask(person.sender_id) })));
    const allowed = first.some(({ answer }) => answer && answer !== "refused");
    if (!allowed && first.length >= 3 && first.some(({ answer }) => answer === "refused")) await rememberRefusal();
    else {
      await Promise.all(first.map(({ senderId, answer }) => keep(senderId, answer)));
      await Promise.all(onMessenger.slice(5).map(async (person) => keep(person.sender_id, await ask(person.sender_id))));
    }
    logInfo("admin.messenger_profiles_read", { asked: onMessenger.length, allowed, pictures: filled.length });
  }
  return filled;
}

/** The stored picture, for the admin only; null when there is none. */
export async function storedPhoto(senderId: string): Promise<Buffer | null> {
  const found = await queryNeon<{ photo: string | null }>(`SELECT profile->>'photo' AS photo FROM travel_senders WHERE sender_id = $1 AND ${ownedBrandSql()}`, [senderId]);
  const data = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(found?.rows[0]?.photo ?? "");
  return data ? Buffer.from(data[1], "base64") : null;
}
