/**
 * The small shared notepad (Upstash Redis over HTTPS) both bots and both websites use to know whether
 * the database has anything new. Neon bills every hour it is awake and any query keeps it awake five
 * more minutes, so "has anything changed?" must not be a query. The website's side of the same notes:
 * uudam-booking-web src/server/upstash.ts and siteState.ts.
 *
 * Every caller treats null ("not configured", "did not answer") as "use the database, as before":
 * the notepad saves money, it is never required.
 */
import { logWarn } from "./observability";

type Command = Array<string | number>;

const TIMEOUT_MS = 1500;
/** After a failure, go straight to the database for a while instead of waiting on each request. */
const REST_MS = 30_000;
let restUntil = 0;

/** A local run must never mark or clear the live notes. */
export const notePrefix = () => process.env.VERCEL_ENV === "production" ? "shared:" : "shared-dev:";

export const notesConfigured = () => Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);

/** Runs the commands in order, one result each; null when the notepad cannot answer. `force` ignores the rest after a failure. */
export async function notes(commands: Command[], options: { force?: boolean } = {}): Promise<unknown[] | null> {
  if (!notesConfigured() || !commands.length || (!options.force && Date.now() < restUntil)) return null;
  try {
    const response = await fetch(`${process.env.UPSTASH_REDIS_REST_URL!.replace(/\/+$/, "")}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.UPSTASH_REDIS_REST_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const rows = (await response.json()) as Array<{ result?: unknown; error?: string }>;
    const failed = rows.find((row) => row.error);
    if (failed) throw new Error(failed.error);
    restUntil = 0;
    return rows.map((row) => row.result ?? null);
  } catch (error) {
    restUntil = Date.now() + REST_MS;
    logWarn("shared_notes.unavailable", { message: error instanceof Error ? error.message.slice(0, 160) : "unknown" });
    return null;
  }
}

/** A value never used before, for a "something changed" note. */
export const newRevision = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
