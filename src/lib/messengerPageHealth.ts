/**
 * Can this bot still receive and answer Messenger messages? Asked of Meta for each configured page:
 * is the page token accepted, and is the app subscribed to the page's messages.
 *
 * Written 2026-12-02: the Magnai page token had stopped working and nobody knew for ten days. A dead
 * token raises no error of its own (Meta simply stops calling the webhook), so it has to be asked.
 * Read-only, and never returns a token: page ids are shortened, Meta's own code and message are kept.
 */
import { GRAPH_API_BASE } from "./metaGraph";

export type MetaErrorInfo = { code: number | null; subcode: number | null; type: string; message: string };
/** `messagesSubscribed` null: Meta does not let this token read it. */
export type PageHealth = { page: string; ok: boolean; tokenAccepted: boolean; messagesSubscribed: boolean | null; error: MetaErrorInfo | null };

/** Meta's error body as code, subcode and message (anything shaped like a token removed); null when there is none. */
export function metaErrorOf(body: unknown): MetaErrorInfo | null {
  const error = (body as { error?: { code?: unknown; error_subcode?: unknown; type?: unknown; message?: unknown } } | null)?.error;
  if (!error || typeof error !== "object") return null;
  return {
    code: typeof error.code === "number" ? error.code : null,
    subcode: typeof error.error_subcode === "number" ? error.error_subcode : null,
    type: typeof error.type === "string" ? error.type : "",
    message: String(error.message ?? "").replace(/EAA[A-Za-z0-9]{20,}/g, "[token]").slice(0, 300),
  };
}

/** The app's own webhook (`/{app}/subscriptions`): which objects Meta calls us for, whether it is switched on, and where. */
export function appWebhookOf(body: unknown): Array<{ object: string; active: boolean; callback: string; fields: string[] }> {
  const data = (body as { data?: unknown } | null)?.data;
  return (Array.isArray(data) ? data : []).map((entry: { object?: unknown; active?: unknown; callback_url?: unknown; fields?: unknown }) => ({
    object: String(entry.object ?? ""),
    active: entry.active === true,
    callback: String(entry.callback_url ?? "").split("?")[0],
    fields: (Array.isArray(entry.fields) ? entry.fields : []).map((field) => String((field as { name?: unknown } | null)?.name ?? field)),
  }));
}

type InboxThread = { updated_time?: string; messages?: { data?: Array<{ from?: { id?: string }; created_time?: string }> } };

/**
 * What the page's own inbox holds since a moment, to tell "nobody wrote" from "Meta did not tell us":
 * threads with activity, and those whose last message is the customer's (nobody answered). Counts and
 * times only, no names, ids or text.
 */
export function inboxActivity(body: unknown, pageId: string, sinceIso: string): { newestActivity: string | null; threadsSince: number; waitingForAnswer: number; newestWaiting: string | null } {
  const data = (body as { data?: unknown } | null)?.data;
  const since = Date.parse(sinceIso);
  const threads = (Array.isArray(data) ? data as InboxThread[] : []).filter((thread) => Date.parse(thread.updated_time ?? "") >= since);
  const times = threads.map((thread) => thread.updated_time!).sort((a, b) => Date.parse(b) - Date.parse(a));
  const waiting = threads.filter((thread) => {
    const last = thread.messages?.data?.[0]?.from?.id;
    return Boolean(last) && last !== pageId;
  }).map((thread) => thread.updated_time!).sort((a, b) => Date.parse(b) - Date.parse(a));
  return { newestActivity: times[0] ?? null, threadsSince: threads.length, waitingForAnswer: waiting.length, newestWaiting: waiting[0] ?? null };
}

/**
 * «(#200) Requires pages_manage_metadata permission»: Meta knows the token and only refuses this one question. The page
 * still receives and answers. Read as a dead page it raised 348 false alarms in three weeks. A dead token is code 190.
 */
const mayNotRead = (error: MetaErrorInfo | null) => error?.code === 10 || (error?.code ?? 0) >= 200 && (error?.code ?? 0) < 300;

type Fetch = (url: string, init?: RequestInit) => Promise<Pick<Response, "status" | "json">>;

export async function checkMessengerPage(page: { pageId: string; token: string }, fetchImpl: Fetch = fetch): Promise<PageHealth> {
  const label = `…${page.pageId.slice(-4)}`;
  try {
    const response = await fetchImpl(`${GRAPH_API_BASE}/${page.pageId}/subscribed_apps`, {
      headers: { Authorization: `Bearer ${page.token}` }, signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json().catch(() => ({})) as { data?: Array<{ subscribed_fields?: string[] }> };
    const error = metaErrorOf(body);
    const unreadable = response.status !== 200 && mayNotRead(error);
    const tokenAccepted = response.status === 200 || unreadable;
    const messagesSubscribed = unreadable ? null : tokenAccepted && (body.data ?? []).some((app) => (app.subscribed_fields ?? []).includes("messages"));
    return { page: label, ok: tokenAccepted && messagesSubscribed !== false, tokenAccepted, messagesSubscribed, error };
  } catch (error) {
    return { page: label, ok: false, tokenAccepted: false, messagesSubscribed: false,
      error: { code: null, subcode: null, type: "network", message: error instanceof Error ? error.name : "request failed" } };
  }
}

/**
 * Every configured page, and whether the bot can work at all: at least one page is healthy. A roster
 * may keep an old unused page whose token is long dead; that alone is not an outage.
 */
export async function checkMessengerPages(pages: Array<{ pageId: string; token: string }>, fetchImpl: Fetch = fetch): Promise<{ ok: boolean; pages: PageHealth[] }> {
  const results = await Promise.all(pages.map((page) => checkMessengerPage(page, fetchImpl)));
  return { ok: results.some((page) => page.ok), pages: results };
}

/**
 * The Instagram account answered with the Page login the Ursgal hub lends (docs/ursgal-hub-instagram.md). When the person
 * who connected the Page changes their Facebook password, Meta refuses that login (code 190) and every Instagram customer
 * is met with silence: 2026-12-28, found only by reading the logs. Null while Meta or the hub gives no clear answer.
 */
export async function checkLentInstagram(lent: { instagramId: string; token: string; appsecretProof?: string | null } | null, fetchImpl: Fetch = fetch): Promise<PageHealth | null> {
  if (!lent) return null;
  try {
    const proof = lent.appsecretProof ? `&appsecret_proof=${encodeURIComponent(lent.appsecretProof)}` : "";
    const response = await fetchImpl(`${GRAPH_API_BASE}/${lent.instagramId}?fields=id${proof}`, {
      headers: { Authorization: `Bearer ${lent.token}` }, signal: AbortSignal.timeout(10_000),
    });
    const error = metaErrorOf(await response.json().catch(() => ({})));
    const page = `Instagram …${lent.instagramId.slice(-4)}`;
    if (response.status === 200) return { page, ok: true, tokenAccepted: true, messagesSubscribed: null, error: null };
    return error?.code === 190 ? { page, ok: false, tokenAccepted: false, messagesSubscribed: null, error } : null;
  } catch {
    return null;
  }
}
