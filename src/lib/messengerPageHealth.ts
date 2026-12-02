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
export type PageHealth = { page: string; ok: boolean; tokenAccepted: boolean; messagesSubscribed: boolean; error: MetaErrorInfo | null };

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

type Fetch = (url: string, init?: RequestInit) => Promise<Pick<Response, "status" | "json">>;

export async function checkMessengerPage(page: { pageId: string; token: string }, fetchImpl: Fetch = fetch): Promise<PageHealth> {
  const label = `…${page.pageId.slice(-4)}`;
  try {
    const response = await fetchImpl(`${GRAPH_API_BASE}/${page.pageId}/subscribed_apps`, {
      headers: { Authorization: `Bearer ${page.token}` }, signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json().catch(() => ({})) as { data?: Array<{ subscribed_fields?: string[] }> };
    const tokenAccepted = response.status === 200;
    const messagesSubscribed = tokenAccepted && (body.data ?? []).some((app) => (app.subscribed_fields ?? []).includes("messages"));
    return { page: label, ok: messagesSubscribed, tokenAccepted, messagesSubscribed, error: metaErrorOf(body) };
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
