/**
 * Notes every committed write that someone else reads from a cache, so those readers can leave the
 * database asleep until something really changed (sharedNotes.ts):
 *
 * - "Trip" / "Departure" (the websites' tables) → `trips-rev`: both websites compare their pages again;
 * - travel_leads, and who owns a conversation in travel_senders → `<brand>:leads-rev`: the admin's
 *   "who needs a person" count is read again (leadSummaryCache.ts).
 *
 * Watched at the connection, not at each caller: a write added anywhere later is noted too. A write
 * inside a transaction is noted only after its COMMIT, and one that matched no row is not noted.
 */
import { waitUntil } from "@vercel/functions";
import type { Pool, PoolClient } from "pg";
import { getBrand } from "./brand";
import { writtenTables } from "./brandWriteGuard";
import { logWarn } from "./observability";
import { newRevision, notes, notesConfigured } from "./sharedNotes";

export type WatchedChange = "trips" | "leads";

/** What this statement changes that a cache elsewhere depends on. */
export function watchedChanges(sql: string): WatchedChange[] {
  if (!/\b(?:insert|update|delete|truncate|merge)\b/i.test(sql)) return [];
  const changes = new Set<WatchedChange>();
  for (const { command, table } of writtenTables(sql)) {
    if (table === "trip" || table === "departure") changes.add("trips");
    if (table === "travel_leads") changes.add("leads");
    // Every message updates its sender's row; only who owns the conversation changes the count.
    if (table === "travel_senders" && (command === "DELETE" || /\bpause_reason\b/i.test(sql))) changes.add("leads");
  }
  return [...changes];
}

const revisionKey = (change: WatchedChange) => change === "trips" ? "trips-rev" : `${getBrand().key}:leads-rev`;

const waiting = new Set<WatchedChange>();
let writing: Promise<void> | null = null;

async function writeNotes(): Promise<void> {
  while (waiting.size) {
    const changes = [...waiting];
    waiting.clear();
    // Both names: a script run by hand against the live database must reach the live readers too.
    // A note too many costs one comparison; a missing one would leave an old price on the website.
    const commands = changes.flatMap((change) => ["shared:", "shared-dev:"].map((prefix) => ["SET", prefix + revisionKey(change), newRevision()]));
    let written = false;
    for (let attempt = 0; attempt < 3 && !written; attempt++) {
      if (attempt) await new Promise((resolve) => setTimeout(resolve, attempt * 400));
      written = await notes(commands, { force: true }) !== null;
    }
    if (!written) logWarn("write_watch.note_failed", { changes: changes.join(",") });
  }
}

/** Notes the change in the background; writes made meanwhile share the next note. */
export function noteChanges(changes: Iterable<WatchedChange>): void {
  if (!notesConfigured()) return;
  for (const change of changes) waiting.add(change);
  if (!waiting.size) return;
  writing ||= writeNotes().catch(() => undefined).finally(() => { writing = null; });
  try { waitUntil(writing); } catch { /* not on Vercel: the promise runs on its own */ }
}

/** Test hook: resolves when every note so far is written. */
export const changesNoted = async () => { while (writing) await writing; };

type WatchedClient = PoolClient & { __writeWatch?: true };
type QueryCallback = (error: Error | null, result: unknown) => void;

function watchClient(client: WatchedClient, note: (changes: Iterable<WatchedChange>) => void = noteChanges): void {
  if (client.__writeWatch) return;
  client.__writeWatch = true;
  let inTransaction = false;
  let uncommitted = new Set<WatchedChange>();
  const done = (text: string, changes: WatchedChange[], result: unknown) => {
    const statement = text.trimStart();
    if (/^(?:BEGIN|START\s+TRANSACTION)\b/i.test(statement)) {
      inTransaction = true;
      uncommitted = new Set();
    }
    const matched = (result as { rowCount?: number | null } | undefined)?.rowCount;
    // A plain write that matched no row changed nothing. Behind a WITH the count is the outer statement's.
    if (changes.length && !(matched === 0 && /^(?:INSERT|UPDATE|DELETE|MERGE)\b/i.test(statement))) {
      for (const change of changes) uncommitted.add(change);
    }
    if (/^ROLLBACK\b(?!\s+(?:WORK\s+|TRANSACTION\s+)?TO\b)|^ABORT\b/i.test(statement)) {
      inTransaction = false;
      uncommitted = new Set();
    } else if (/^(?:COMMIT|END)\b|;\s*COMMIT\s*;?\s*$/i.test(statement)) {
      inTransaction = false;
    }
    if (!inTransaction && uncommitted.size) {
      const committed = uncommitted;
      uncommitted = new Set();
      note(committed);
    }
  };

  const original = client.query.bind(client) as (...args: unknown[]) => unknown;
  (client as unknown as { query: (...args: unknown[]) => unknown }).query = (...args: unknown[]) => {
    const config = args[0] as string | { text?: unknown; callback?: unknown } | undefined;
    const text = typeof config === "string" ? config : typeof config?.text === "string" ? config.text : null;
    if (text == null) return original(...args);
    const changes = watchedChanges(text);
    if (!changes.length && !/^\s*(?:BEGIN|START|COMMIT|END|ROLLBACK|ABORT)\b/i.test(text)) return original(...args);
    const callbackAt = args.findIndex((value) => typeof value === "function");
    if (callbackAt > 0) {
      const callback = args[callbackAt] as QueryCallback;
      const watched = [...args];
      watched[callbackAt] = (error: Error | null, result: unknown) => {
        if (!error) done(text, changes, result);
        callback(error, result);
      };
      return original(...watched);
    }
    const sent = original(...args) as Promise<unknown> | undefined;
    if (typeof sent?.then !== "function") return sent;
    return sent.then((result) => { done(text, changes, result); return result; });
  };
}

/** Watches every connection of this pool. */
export function installWriteWatch(pool: Pool): void {
  pool.on("connect", (client) => watchClient(client as WatchedClient));
}

/** Test hook: watch one client directly. */
export const __watchClientForTests = watchClient;
