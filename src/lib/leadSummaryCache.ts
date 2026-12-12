/**
 * The admin's "who needs a person" count, asked every few seconds by every open dashboard, also in the
 * background. It is kept on the shared notepad with the revision it was counted at, and the database is
 * read again only after a lead or a takeover changed (writeWatch.ts), or when a lead's attention lapses
 * by itself. Without the notepad it is counted from the database each time, as before.
 */
import { getBrand } from "./brand";
import { ATTENTION_DAYS, leadAttention, summarizeLeadAttention, type LeadAttentionSummary } from "./leadAttention";
import { newRevision, notePrefix, notes } from "./sharedNotes";
import type { TravelLead } from "./travelTypes";

const KEEP_SECONDS = 24 * 3600;

type Kept = { rev: string; until: number; attention: LeadAttentionSummary };

function readKept(raw: unknown): Kept | null {
  if (typeof raw !== "string") return null;
  try {
    const kept = JSON.parse(raw) as Kept;
    return kept && typeof kept.rev === "string" && typeof kept.until === "number" && kept.attention ? kept : null;
  } catch {
    return null;
  }
}

/** When the first counted lead lapses without anybody writing anything. */
function countedUntil(leads: TravelLead[], now: Date): number {
  let until = now.getTime() + KEEP_SECONDS * 1000;
  for (const lead of leads) {
    const attention = leadAttention(lead, now);
    if (attention.needsAttention) until = Math.min(until, Date.parse(attention.lastActivityAt) + ATTENTION_DAYS * 86_400_000);
  }
  return until;
}

export async function leadAttentionSummary(loadLeads: () => Promise<TravelLead[]>, now = new Date()): Promise<LeadAttentionSummary> {
  const revKey = `${notePrefix()}${getBrand().key}:leads-rev`;
  const keptKey = `${notePrefix()}${getBrand().key}:leads-summary`;
  // The revision is read before the leads, so a lead written meanwhile is counted next time.
  const read = (await notes([["SET", revKey, newRevision(), "NX"], ["MGET", revKey, keptKey]]))?.[1];
  const [rev, raw] = Array.isArray(read) ? read : [];
  const kept = readKept(raw);
  if (typeof rev === "string" && kept?.rev === rev && kept.until > now.getTime()) return kept.attention;
  const leads = await loadLeads();
  const attention = summarizeLeadAttention(leads, now);
  if (typeof rev === "string") {
    await notes([["SET", keptKey, JSON.stringify({ rev, until: countedUntil(leads, now), attention } satisfies Kept), "EX", KEEP_SECONDS]]);
  }
  return attention;
}
