/**
 * What Instagram needs that Messenger already has (its events come through the Ursgal hub, ursgalHub.ts):
 *
 * - Nobody redelivers. The hub is answered before the work starts, so a message that fails once is gone. On 2026-12-27
 *   a slow Redis answer cost both of that day's customers their reply. The delivery is therefore tried again here, and
 *   it is kept in the chat's history and staff get a lead when it still fails.
 * - A consultant's reply carries no app id and no bot metadata, and the thread check reads Messenger only, so the bot
 *   could answer over staff. The echo is judged with the thread check's own rules (staffTakeover.ts).
 */
import type { EchoVerdict } from "./echoObserver";
import { hashIdentifier, logError, logWarn, recordCounter } from "./observability";

/** Waits before the second and the third try; all of it fits the webhook's 60 seconds. */
export const HUB_RETRY_DELAYS_MS = [1_500, 5_000];
/** The bot's own send is recorded, and the customer's message logged, a moment after the echo can arrive. */
export const INSTAGRAM_ECHO_SETTLE_MS = 2_500;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type HubPayload = { entry?: Array<{ messaging?: Array<{ sender?: { id?: unknown }; message?: { text?: unknown; is_echo?: unknown; attachments?: unknown } }> }> };

/** Runs the delivery up to three times: each message's claim (webhookDedup.ts) keeps an answered one from being answered again. */
export async function finishHubDelivery(process: () => Promise<void>, payload: HubPayload, trace: { requestId: string; correlationId: string }): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await process();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const delay = HUB_RETRY_DELAYS_MS[attempt - 1];
      if (delay !== undefined) {
        logWarn("webhook.hub_processing_retry", { ...trace, attempt, message });
        await wait(delay);
        continue;
      }
      logError("webhook.hub_processing_failed", { ...trace, attempt, message });
      recordCounter("webhook.hub_processing_failed_total", 1);
      await leaveForStaff(payload, message);
      return;
    }
  }
}

async function leaveForStaff(payload: HubPayload, reason: string): Promise<void> {
  const [{ ensureDurableLead }, { appendMessage }, { queryNeon }] = await Promise.all([import("./durableLead"), import("./conversation"), import("./neonDb")]);
  for (const event of (payload.entry ?? []).flatMap((entry) => entry.messaging ?? [])) {
    const senderId = String(event.sender?.id ?? "").trim();
    const attached = Array.isArray(event.message?.attachments) && event.message.attachments.length > 0;
    const text = (typeof event.message?.text === "string" ? event.message.text.trim() : "") || (attached ? "[Хэрэглэгч файл илгээсэн]" : "");
    if (!senderId || !text || event.message?.is_echo) continue;
    // A message is written to the history only after the checks that failed: on 2026-12-27 a whole chat was in no list of ours.
    try {
      const kept = await queryNeon<{ id: number }>(
        "/* hub_failed:kept */ SELECT id FROM travel_conversations WHERE sender_id = $1 AND role = 'user' AND text = $2 AND created_at > NOW() - INTERVAL '2 minutes' LIMIT 1", [senderId, text]);
      if (!kept?.rows.length) await appendMessage(senderId, "user", text);
    } catch (error) { logError("webhook.hub_history_failed", { senderHash: hashIdentifier(senderId), message: error instanceof Error ? error.message : String(error) }); }
    await ensureDurableLead({ platform: "instagram", senderId, customerMessage: text, kind: "handoff",
      context: `Бот Instagram-ын энэ мессежийг боловсруулж чадсангүй (${reason.split(":")[0]}); хэрэглэгчид хариу очоогүй байж магадгүй.` })
      .catch((error) => logError("webhook.hub_lead_failed", { senderHash: hashIdentifier(senderId), message: error instanceof Error ? error.message : String(error) }));
  }
}

/** Did a person send this Instagram message? Unsure is never a person: a wrong yes would silence the bot for good. */
export async function verifyInstagramEcho(input: { pageId: string; customerId: string; mid: string; text: string }): Promise<EchoVerdict> {
  if (!input.mid) return { verdict: "unverified", reason: "no_mid" };
  const at = Date.now();
  await wait(INSTAGRAM_ECHO_SETTLE_MS);
  const { queryNeon } = await import("./neonDb");
  const received = await queryNeon<{ at: string | Date | null }>(
    `/* instagram_echo:last_customer */ SELECT MAX(created_at) AS at FROM travel_error_logs
      WHERE event IN ('webhook.inbound_received', 'webhook.comment_received') AND sender_hash = $1 AND created_at > NOW() - INTERVAL '30 days'`,
    [hashIdentifier(input.customerId)],
  );
  const lastCustomerAt = received?.rows[0]?.at ? new Date(received.rows[0].at).getTime() : NaN;
  // Meta's greeting to a customer whose own message was not logged yet looks the same. A comment counts as well: Meta's own
  // comment reply comes seconds after it and had silenced the bot in that chat for good (live 2026-12-31).
  if (!Number.isFinite(lastCustomerAt)) return { verdict: "unverified", reason: "no_customer_message" };
  const { classifyPageMessage, takeoverContext } = await import("./staffTakeover");
  const message = { id: input.mid, from: { id: input.pageId }, message: input.text, created_time: new Date(at).toISOString(), tags: { data: [{ name: "source:web" }] } };
  const context = await takeoverContext({ messages: [message], pageId: input.pageId, senderId: input.customerId });
  const origin = classifyPageMessage(message, Math.min(lastCustomerAt, at), context);
  if (origin !== "staff_web" && origin !== "staff_mobile") return { verdict: origin, reason: origin };
  if (context.botReleasedAt != null && at <= context.botReleasedAt) return { verdict: "released", reason: "before_release" };
  return { verdict: "human", origin, at: new Date(at), text: input.text };
}
