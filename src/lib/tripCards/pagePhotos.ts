/**
 * Which photo each trip's page shows. A list goes out as an album of every trip's page (listPages.ts), and sister trips
 * share photos: until 2026-12-28 each page took its own trip's first photo without looking at the others, so five pairs
 * of trips had the same picture side by side (owner: "two trip had same photo").
 *
 * Every published trip gets a photo no other trip's page shows, as near the front of staff's order as possible; the
 * older trip keeps its first choice, so a new trip changes its own page and not the ones already drawn. Pure: the
 * list's cover check and the drawing (covers.ts, store.ts) come to the same answer from the same trips.
 */
import type { TravelTrip } from "../travelTypes";

type Pictured = Pick<TravelTrip, "id" | "photo_urls" | "extra" | "created_at">;

/** The most photos a page chooses from. */
export const MAX_PAGE_PHOTOS = 12;

/** A trip's photos in staff's order: the gallery, then the programme days' own. */
export function tripPagePhotos(trip: Pick<TravelTrip, "photo_urls" | "extra">): string[] {
  const days = Array.isArray(trip.extra?.itinerary_days) ? trip.extra.itinerary_days as unknown[] : [];
  const all = [...(trip.photo_urls || []), ...days.map((day) => (day as { photo?: unknown } | null)?.photo)];
  return [...new Set(all.filter((url): url is string => typeof url === "string" && url.startsWith("https://")))].slice(0, MAX_PAGE_PHOTOS);
}

/** photo -> the trip whose page shows it. A trip all of whose photos are needed elsewhere has none of its own. */
export function pagePhotoOwners(trips: Pictured[]): Map<string, string> {
  const ordered = [...trips].sort((a, b) => (a.created_at || "").localeCompare(b.created_at || "") || a.id.localeCompare(b.id));
  const photos = new Map(ordered.map((trip) => [trip.id, tripPagePhotos(trip)]));
  const owner = new Map<string, string>();
  const claim = (tripId: string, tried: Set<string>): boolean => {
    const own = photos.get(tripId)!.filter((url) => !tried.has(url));
    const free = own.find((url) => !owner.has(url));
    if (free) { owner.set(free, tripId); return true; }
    // Nothing free: an earlier trip gives one up when it has another to show.
    for (const url of own) {
      if (tried.has(url)) continue;
      tried.add(url);
      const holder = owner.get(url)!;
      if (claim(holder, tried)) { owner.set(url, tripId); return true; }
    }
    return false;
  };
  for (const trip of ordered) claim(trip.id, new Set());
  return owner;
}

/**
 * The photos in the order the drawing tries them (render.ts skips one too small for a page): the trip's own, then those
 * no page shows, then other trips'.
 */
export function pagePhotoOrder(tripId: string, photos: string[], owners: ReadonlyMap<string, string>): string[] {
  const rank = (url: string) => { const holder = owners.get(url); return holder === tripId ? 0 : holder === undefined ? 1 : 2; };
  return [...photos].sort((a, b) => rank(a) - rank(b));
}
