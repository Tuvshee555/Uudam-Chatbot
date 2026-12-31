/**
 * The company's numbers as buttons (owner, 2026-12-31: Instagram turns a number in a message into a WhatsApp card, and
 * «call» is what he wants there). Messenger has a real call button. Instagram has none, only links, so its button opens the
 * website's contact page, where every number is one tap to call.
 */
import { BOOKING_WEBSITE_URL } from "./bookingWebsite";
import { isCompanyPhone } from "./brand";
import { sendButtons as sendInstagramButtons } from "./instagram";
import { sendButtons as sendMessengerButtons, type UpstreamTraceOptions } from "./messenger";

/** Meta's limits: three buttons, 640 characters above them. */
const MAX_BUTTONS = 3;
export const MAX_BUTTON_TEXT = 640;
export const CONTACT_PAGE_URL = `${BOOKING_WEBSITE_URL}/mn/contact`;

/** Our own numbers in the text, in order: never a customer's. */
export function companyPhonesIn(text: string): string[] {
  const phones: string[] = [];
  for (const [found] of text.matchAll(/(?<!\d)\d{4}[\s-]?\d{4}(?!\d)/g)) {
    const phone = found.replace(/\D/g, "");
    if (isCompanyPhone(phone) && !phones.includes(phone)) phones.push(phone);
  }
  return phones;
}

/** True when the text went with its call buttons; false when it has no number of ours or is too long, and nothing was sent. */
export async function sendWithCallButtons(input: {
  platform: "facebook" | "instagram"; senderId: string; text: string; token: string; igUserId?: string | null; trace?: UpstreamTraceOptions;
}): Promise<boolean> {
  const phones = companyPhonesIn(input.text);
  if (!phones.length || input.text.length > MAX_BUTTON_TEXT) return false;
  if (input.platform === "facebook") {
    await sendMessengerButtons(input.senderId, input.text, phones.slice(0, MAX_BUTTONS).map((phone) =>
      ({ type: "phone_number", title: `📞 ${phone.slice(0, 4)}-${phone.slice(4)}`, payload: `+976${phone}` })), input.token, input.trace);
    return true;
  }
  if (!input.igUserId) return false;
  await sendInstagramButtons(input.igUserId, input.senderId, input.text, [{ type: "web_url", title: "📞 Залгах", url: CONTACT_PAGE_URL }], input.token, input.trace);
  return true;
}
