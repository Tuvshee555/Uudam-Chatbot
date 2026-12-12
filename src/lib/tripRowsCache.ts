/**
 * The trip table's rows, read again only when a trip changed. One customer message lists every trip
 * several times, 1.5 MB each time (2026-12-12, 84 trips). Before each use one tiny query asks for the
 * table's fingerprint — every row's version, kept by Postgres itself — so a saved trip is seen at once,
 * whoever saved it. The caller gets its own copy: changing it never changes the kept rows.
 */
import { queryNeon } from "./neonDb";
import { sharedMap } from "./processState";

type Row = Record<string, unknown>;
const kept = sharedMap<string, { version: string; rows: Row[] }>("trip_rows_cache.rows");
/** One entry per way of listing (active, archived, all, and their limits). */
const MAX_LISTS = 8;

async function tableVersion(): Promise<string | null> {
  const result = await queryNeon<{ version: unknown }>(
    `SELECT COUNT(*) || ':' || COALESCE(md5(string_agg(xmin::text || ctid::text, ',' ORDER BY id)), '') AS version FROM travel_trip_entries`,
  );
  const version = result?.rows[0]?.version;
  return typeof version === "string" && version ? version : null;
}

/** `load` runs when the rows for `list` are not kept or a trip changed since. Null from `load` is passed on. */
export async function cachedTripRows(list: string, load: () => Promise<Row[] | null>): Promise<Row[] | null> {
  // Read before the rows: a trip saved in between makes the next call read again.
  const version = await tableVersion().catch(() => null);
  const hit = kept.get(list);
  if (version && hit?.version === version) return structuredClone(hit.rows);
  const rows = await load();
  if (!rows || !version) return rows;
  if (!kept.has(list) && kept.size >= MAX_LISTS) kept.clear();
  kept.set(list, { version, rows: structuredClone(rows) });
  return rows;
}
