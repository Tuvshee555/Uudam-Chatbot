/**
 * The catalogue the call helper reads: the customer-visible trips (hidden ones out, customer wording applied), kept in
 * memory so each typed line does not read the whole database again.
 *
 * One difference from what the bot sends customers: the departure list is NOT thinned to open days. A full day has to
 * read "суудал дүүрсэн" on the card, not "гарахгүй"; if the closed day were dropped from the list the resolver would
 * call it a day the trip never leaves.
 */
import { isEndedTrip } from "../endedTrip";
import { sanitizeTripForCustomers, withoutHiddenTrips } from "../travelFastPathsSearch";
import { listTrips } from "../travelDb";
import type { TravelTrip } from "../travelTypes";

/** The customer's view of a trip with its own departure days and status kept (closed days stay known as closed). */
export function prepareCallTrip(raw: TravelTrip): TravelTrip {
  return { ...sanitizeTripForCustomers(raw), departure_dates: raw.departure_dates, status: raw.status };
}

// Within 20 s the catalogue in memory is used as it is. Up to 2 min old it is still served at once while one refresh
// reads the database in the background, so a typed line never waits for a read; older than that, or on the page's
// refresh button, the line waits for a fresh read. The page shows when the data was read.
const CATALOGUE_TTL_MS = 20_000;
const STALE_OK_MS = 2 * 60_000;
const ENDED_TTL_MS = 5 * 60_000;
export type CallCatalogue = { trips: TravelTrip[]; at: number };
type Cached = { at: number; trips: Promise<TravelTrip[]> };
let ended: Cached | null = null;

/** One catalogue held in memory; `read` and `clock` are injectable so the timing rules can be tested without a database. */
export function createCallCatalogue(read: () => Promise<TravelTrip[]>, clock: () => number = Date.now) {
  let current: CallCatalogue | null = null;
  let reading: Promise<CallCatalogue> | null = null;

  function readNow(): Promise<CallCatalogue> {
    if (!reading) {
      const started = read().then((trips): CallCatalogue => (current = { trips, at: clock() }));
      reading = started;
      // A failed read is not kept: the next line tries again.
      const clear = () => { if (reading === started) reading = null; };
      started.then(clear, clear);
    }
    return reading;
  }

  /** The open catalogue and when it was read; `fresh` skips the memory (the page's refresh button). */
  return function load(fresh = false): Promise<CallCatalogue> {
    const age = current ? clock() - current.at : Infinity;
    if (!fresh && current && age < CATALOGUE_TTL_MS) return Promise.resolve(current);
    if (!fresh && current && age < STALE_OK_MS) {
      readNow().catch(() => undefined);
      return Promise.resolve(current);
    }
    return readNow();
  };
}

export const loadCallCatalogue = createCallCatalogue(() => listTrips({ limit: 5000 }).then((rows) => withoutHiddenTrips(rows).map(prepareCallTrip)));

/** Archived trips whose dates ran out: read only when a line names a trip the open catalogue lacks. */
export function loadEndedTrips(now = Date.now()): Promise<TravelTrip[]> {
  if (ended && now - ended.at < ENDED_TTL_MS) return ended.trips;
  const trips = listTrips({ status: "archived", limit: 500 }).then((rows) => withoutHiddenTrips(rows).filter(isEndedTrip));
  ended = { at: now, trips };
  trips.catch(() => { if (ended?.trips === trips) ended = null; });
  return trips;
}
