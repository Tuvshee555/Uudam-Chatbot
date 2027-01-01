/** Our own phone numbers inside a text, and the page that calls one (pages/call). No sending code here: the page reads it. */
import { getBrand, isCompanyPhone } from "./brand";

/** Our own numbers in the text, in order: never a customer's. */
export function companyPhonesIn(text: string): string[] {
  const phones: string[] = [];
  for (const [found] of text.matchAll(/(?<!\d)\d{4}[\s-]?\d{4}(?!\d)/g)) {
    const phone = found.replace(/\D/g, "");
    if (isCompanyPhone(phone) && !phones.includes(phone)) phones.push(phone);
  }
  return phones;
}

/** «7700-1234». */
export const writtenPhone = (phone: string) => `${phone.slice(0, 4)}-${phone.slice(4)}`;

/** The page that opens the phone's call screen with this number; without one, every number of ours. */
export const callPageUrl = (phone = "") => `${getBrand().botUrl}/call${phone && `/${phone}`}`;
