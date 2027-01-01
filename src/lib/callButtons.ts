/**
 * The company's numbers as buttons: one tap, and the phone's own call screen opens with the number filled in (owner,
 * 2027-01-01). Messenger has a real call button. Instagram has only links, so each number's button opens our small page that
 * starts the call (pages/call).
 */
import { callPageUrl, companyPhonesIn, writtenPhone } from "./companyPhones";
import { sendButtons as sendInstagramButtons } from "./instagram";
import { sendButtons as sendMessengerButtons, type TemplateButton, type UpstreamTraceOptions } from "./messenger";

/** Meta's limits: three buttons, 640 characters above them. */
export const MAX_BUTTONS = 3;
export const MAX_BUTTON_TEXT = 640;

/** One number as the button its app can show. */
export const callButton = (platform: "facebook" | "instagram", phone: string): TemplateButton => (platform === "facebook"
  ? { type: "phone_number", title: `📞 ${writtenPhone(phone)}`, payload: `+976${phone}` }
  : { type: "web_url", title: `📞 ${writtenPhone(phone)}`, url: callPageUrl(phone) });

/** True when the text went with its call buttons; false when it has no number of ours or is too long, and nothing was sent. */
export async function sendWithCallButtons(input: {
  platform: "facebook" | "instagram"; senderId: string; text: string; token: string; igUserId?: string | null; trace?: UpstreamTraceOptions;
}): Promise<boolean> {
  const phones = companyPhonesIn(input.text);
  if (!phones.length || input.text.length > MAX_BUTTON_TEXT) return false;
  const buttons = phones.slice(0, MAX_BUTTONS).map((phone) => callButton(input.platform, phone));
  if (input.platform === "facebook") {
    await sendMessengerButtons(input.senderId, input.text, buttons, input.token, input.trace);
    return true;
  }
  if (!input.igUserId) return false;
  await sendInstagramButtons(input.igUserId, input.senderId, input.text, buttons, input.token, input.trace);
  return true;
}
