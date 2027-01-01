/**
 * What an Instagram customer sees before typing: four questions to tap (ice breakers) and the ≡ menu. Set once through the
 * token the hub lends, and only where the account has none of its own: what staff set in Meta Business Suite is never replaced.
 * The one exception, once per account, is the menu this file set before «📞 Залгах» was added to it.
 * A tap arrives as a postback whose title is the question, so it is answered like the same words typed.
 */
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import { callPageUrl } from "./companyPhones";
import { HUMAN_REQUEST_LABEL, HUMAN_REQUEST_PAYLOAD } from "./contactLabels";
import { appsecretProofFor } from "./env";
import { GRAPH_API_BASE } from "./metaGraph";
import { isMetaOutboundDisabled } from "./metaOutboundKillSwitch";
import { logInfo, logWarn } from "./observability";
import { withRedis } from "./redisState";

export const ICE_BREAKERS = ["Ямар аяллууд байна вэ?", "Утасны дугаар", "Оффис хаана байдаг вэ?", HUMAN_REQUEST_LABEL];
const CALL_TITLE = "📞 Залгах";
const payloadOf = (title: string) => (title === HUMAN_REQUEST_LABEL ? HUMAN_REQUEST_PAYLOAD : title);

export const INSTAGRAM_PROFILE = {
  ice_breakers: [{ locale: "default", call_to_actions: ICE_BREAKERS.map((question) => ({ question, payload: payloadOf(question) })) }],
  persistent_menu: [{ locale: "default", call_to_actions: [
    { type: "postback", title: ICE_BREAKERS[0], payload: ICE_BREAKERS[0] },
    { type: "web_url", title: "Бүх аялал, үнэ", url: BOOKING_WEBSITE_URL },
    { type: "web_url", title: CALL_TITLE, url: callPageUrl() },
    { type: "postback", title: HUMAN_REQUEST_LABEL, payload: HUMAN_REQUEST_PAYLOAD },
  ] }],
};

type Menu = Array<{ call_to_actions?: Array<{ title?: string }> }>;
/** Our own earlier menu, title for title: today's without the call line. */
function isOurOldMenu(menu: unknown): boolean {
  const titles = (shown: Menu) => (shown[0]?.call_to_actions ?? []).map((item) => item.title ?? "").join("|");
  const before = (INSTAGRAM_PROFILE.persistent_menu[0].call_to_actions).filter((item) => item.title !== CALL_TITLE);
  return Array.isArray(menu) && menu.length === 1 && titles(menu as Menu) === titles([{ call_to_actions: before }]);
}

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
    // Renewed before: a menu without the call line is then somebody's choice.
    const renewedKey = `instagram_menu:call_line:${accountId}`;
    const ours = isOurOldMenu(set.persistent_menu) && !await withRedis("instagram_menu.renewed", (redis) => redis.get(renewedKey));
    for (const field of ["ice_breakers", "persistent_menu"] as const) {
      if (Array.isArray(set[field]) && set[field].length && !(field === "persistent_menu" && ours)) continue;
      const saved = await fetch(address({}), { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: "instagram", [field]: INSTAGRAM_PROFILE[field] }), signal: AbortSignal.timeout(5000) });
      if (saved.ok && field === "persistent_menu") await withRedis("instagram_menu.remember", (redis) => redis.set(renewedKey, "1"));
      if (saved.ok) logInfo("webhook.instagram_menu_set", { field });
      else logWarn("webhook.instagram_menu_refused", { field, status: saved.status, message: (await saved.text()).replace(/access_token=[^&\s"]+/gu, "access_token=…").slice(0, 200) });
    }
  } catch (error) {
    logWarn("webhook.instagram_menu_failed", { message: error instanceof Error ? error.message : "unknown" });
  }
}
