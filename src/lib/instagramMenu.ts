/**
 * What an Instagram customer sees before typing: four questions to tap (ice breakers) and the ≡ menu. Set once through the
 * token the hub lends, and only where the account has none of its own: what staff set in Meta Business Suite is never replaced.
 * A tap arrives as a postback whose title is the question, so it is answered like the same words typed.
 */
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import { HUMAN_REQUEST_LABEL, HUMAN_REQUEST_PAYLOAD } from "./contactLabels";
import { appsecretProofFor } from "./env";
import { GRAPH_API_BASE } from "./metaGraph";
import { isMetaOutboundDisabled } from "./metaOutboundKillSwitch";
import { logInfo, logWarn } from "./observability";

export const ICE_BREAKERS = ["Ямар аяллууд байна вэ?", "Утасны дугаар", "Оффис хаана байдаг вэ?", HUMAN_REQUEST_LABEL];
const payloadOf = (title: string) => (title === HUMAN_REQUEST_LABEL ? HUMAN_REQUEST_PAYLOAD : title);

export const INSTAGRAM_PROFILE = {
  ice_breakers: [{ locale: "default", call_to_actions: ICE_BREAKERS.map((question) => ({ question, payload: payloadOf(question) })) }],
  persistent_menu: [{ locale: "default", call_to_actions: [
    { type: "postback", title: ICE_BREAKERS[0], payload: ICE_BREAKERS[0] },
    { type: "web_url", title: "Бүх аялал, үнэ", url: BOOKING_WEBSITE_URL },
    { type: "postback", title: HUMAN_REQUEST_LABEL, payload: HUMAN_REQUEST_PAYLOAD },
  ] }],
};

const checked = new Set<string>();
export function resetInstagramMenuForTests() { checked.clear(); }

/** Once per warm instance and account. Never throws, never delays an answer. */
export async function ensureInstagramMenu(accountId: string, token: string): Promise<void> {
  if (checked.has(accountId) || isMetaOutboundDisabled()) return;
  checked.add(accountId);
  const address = (extra: Record<string, string>) => {
    const proof = appsecretProofFor(token);
    return `${GRAPH_API_BASE}/me/messenger_profile?${new URLSearchParams({ platform: "instagram", ...extra, access_token: token, ...(proof ? { appsecret_proof: proof } : {}) })}`;
  };
  try {
    const current = await fetch(address({ fields: "ice_breakers,persistent_menu" }), { signal: AbortSignal.timeout(5000) });
    if (!current.ok) throw new Error(`read_${current.status}`);
    const set = Object.assign({}, ...((await current.json() as { data?: object[] }).data ?? [])) as Record<string, unknown>;
    for (const field of ["ice_breakers", "persistent_menu"] as const) {
      if (Array.isArray(set[field]) && set[field].length) continue;
      const saved = await fetch(address({}), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: "instagram", [field]: INSTAGRAM_PROFILE[field] }), signal: AbortSignal.timeout(5000) });
      if (saved.ok) logInfo("webhook.instagram_menu_set", { field });
      else logWarn("webhook.instagram_menu_refused", { field, status: saved.status, message: (await saved.text()).replace(/access_token=[^&\s"]+/gu, "access_token=…").slice(0, 200) });
    }
  } catch (error) {
    logWarn("webhook.instagram_menu_failed", { message: error instanceof Error ? error.message : "unknown" });
  }
}
