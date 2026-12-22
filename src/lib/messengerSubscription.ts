/**
 * Keeps each configured page subscribed to the events the bot answers. The button on a trip card arrives as
 * `messaging_postbacks`; a page without that field shows the button and Meta tells nobody it was tapped. The second
 * brand's token may not READ its subscription (pages_manage_metadata), and not one tap had ever arrived there by
 * 2026-12-13, so the page is subscribed again, at most once a day, unless Meta says every field is already on.
 * The subscribe call is idempotent. Production only; never throws.
 */
import { getBrand } from "./brand";
import { getEnv } from "./env";
import { GRAPH_API_BASE } from "./metaGraph";
import { metaErrorOf } from "./messengerPageHealth";
import { logInfo, logWarn } from "./observability";
import { notePrefix, notes } from "./sharedNotes";

/** What the webhook reads. `message_reads` ("seen") keeps the AI cache warm (trafficSweep.ts). */
export const PAGE_FIELDS = ["messages", "messaging_postbacks", "message_echoes", "message_reads", "messaging_referrals"];
const ONCE_SECONDS = 24 * 60 * 60;

type Fetch = (url: string, init?: RequestInit) => Promise<Pick<Response, "status" | "json">>;

/** The fields to subscribe the page to, or null when nothing is missing. Fields already on are kept: the call replaces the list. */
export function missingPageFields(subscribed: string[] | null): string[] | null {
  if (subscribed && PAGE_FIELDS.filter((field) => field !== "message_reads").every((field) => subscribed.includes(field))) return null;
  return [...new Set([...(subscribed ?? []), ...PAGE_FIELDS])];
}

export async function ensurePageSubscriptions(fetchImpl: Fetch = fetch): Promise<void> {
  if (process.env.VERCEL_ENV !== "production") return;
  try {
    // Without the shared notepad nothing says it was done today: leave the subscription as it is.
    const claimed = await notes([["SET", `${notePrefix()}${getBrand().key}:page-subscription-v1`, Date.now(), "NX", "EX", ONCE_SECONDS]]);
    if (claimed?.[0] !== "OK") return;
    for (const page of getEnv().facebookPages) {
      const headers = { Authorization: `Bearer ${page.token}`, "Content-Type": "application/json" };
      const url = `${GRAPH_API_BASE}/${page.pageId}/subscribed_apps`;
      const read = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) });
      const body = await read.json().catch(() => null) as { data?: Array<{ subscribed_fields?: string[] }> } | null;
      // A token Meta refuses altogether is the health check's business (messengerPageHealth.ts).
      if (read.status !== 200 && metaErrorOf(body)?.code === 190) continue;
      const fields = missingPageFields(read.status === 200 ? (body?.data ?? []).flatMap((app) => app.subscribed_fields ?? []) : null);
      if (!fields) continue;
      const response = await fetchImpl(url, { method: "POST", headers, body: JSON.stringify({ subscribed_fields: fields.join(",") }), signal: AbortSignal.timeout(10_000) });
      const error = metaErrorOf(await response.json().catch(() => null));
      (response.status === 200 ? logInfo : logWarn)("messenger.page_subscription", { page: `…${page.pageId.slice(-4)}`, status: response.status, fields: fields.join(","), code: error?.code ?? null, message: error?.message ?? "" });
    }
  } catch (error) {
    logWarn("messenger.page_subscription_failed", { message: error instanceof Error ? error.name : "unknown" });
  }
}
