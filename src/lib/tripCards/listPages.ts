/**
 * A trip list as ONE album (owner, 2026-12-13): the one page of every listed trip (content.ts), each with its number in
 * the list, in one message, so everything about nine trips is nine pictures. Every trip of the list needs its page: a
 * list with a trip missing would be a wrong list, so then the swipeable cards go out (listCovers.ts).
 */
import { logInfo } from "../observability";
import { storedCoverVersionsInTime } from "./covers";
import { tripListCoverUrl, type ListCover } from "./listCovers";
import { prepareTripCards } from "./send";
import { warmTripCardsSoon } from "./warm";

/** Pages are drawn ahead (warm.ts). A trip edited a moment ago may lack its page: this many are drawn while the customer waits… */
const DRAW_NOW_MAX = 2;
/** … for this long. The line before the album is already on their screen. */
const DRAW_WAIT_MS = 12_000;

/**
 * The album's pictures, put on the CDN while the line before it is still on its way: Messenger takes the album only once it
 * has fetched every picture, and seven fetched cold took it 9.6 s (owner's own test, 2026-12-13).
 */
export function fetchAhead(urls: string[] | null): string[] | null {
  if (process.env.VERCEL === "1") for (const url of urls ?? []) fetch(url, { signal: AbortSignal.timeout(10_000) }).then((answer) => answer.arrayBuffer()).catch(() => {});
  return urls;
}

/** Every listed trip's page with its number on it, in the list's order; null when one has no current page in time. Never throws. */
export async function listPageUrls(covers: ListCover[], notAfter = Infinity): Promise<string[] | null> {
  try {
    const versions = await storedCoverVersionsInTime(covers.map((cover) => cover.tripId));
    const missing = covers.filter((cover) => !versions.has(cover.tripId)).map((cover) => cover.tripId);
    const waitMs = Math.min(DRAW_WAIT_MS, notAfter - Date.now());
    if (missing.length && missing.length <= DRAW_NOW_MAX && waitMs > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
      const drawn = await Promise.all(missing.map((id) => Promise.race([prepareTripCards(id).catch(() => null), late]))).finally(() => clearTimeout(timer));
      missing.forEach((id, index) => { const set = drawn[index]; if (set) versions.set(id, set.version); });
    }
    const lacking = covers.filter((cover) => !versions.has(cover.tripId)).map((cover) => cover.tripId);
    if (!lacking.length) return covers.map((cover) => tripListCoverUrl(cover.tripId, versions.get(cover.tripId)!, cover.number));
    logInfo("trip_cards.list_pages_missing", { asked: covers.length, missing: lacking.length, waited: missing.length <= DRAW_NOW_MAX });
    warmTripCardsSoon(lacking, { debounce: true });
    return null;
  } catch {
    return null;
  }
}
