/**
 * The phone numbers a customer left, shown beside their name in admin «Ирсэн зургууд» so staff can call
 * the person whose passport or receipt they are looking at.
 *
 * Read from what is already stored, newest first: the number on their staff lead, a number they typed in
 * the chat, a number on a receipt or booking photo they sent. A number of ours is never one of them (a
 * customer repeats it: «… руу залгасан»), nor are the numbers inside a post of ours they shared.
 */
import { isCompanyPhone } from "./brand";
import { queryNeon } from "./neonDb";
import { isSharedTripPost } from "./sharedTripPost";

const MOBILE = /(?<!\d)[689]\d{3}[\s-]?\d{4}(?!\d)/g;
const MAX_PHONES = 3;
/** «АБ90010112», «RN 90010112»: a register number, whose digits are a birthday (20 added to the month from 2000). «ут 99…» is a phone. */
const REGISTER_LETTERS = /(?<!\p{L})(?!(?:ут|ut|yt|tel|dug|gar)\s?$)(?:\p{L}{2}|[a-z]{3,4})\s?$/iu;
const isRegister = (before: string, digits: string): boolean => {
  const [month, day] = [Number(digits.slice(2, 4)), Number(digits.slice(4, 6))];
  return REGISTER_LETTERS.test(before) && ((month >= 1 && month <= 12) || (month >= 21 && month <= 32)) && day >= 1 && day <= 31;
};

/** Mongolian mobile numbers in one text, in the order written; ours left out. */
export function customerPhonesIn(text: string): string[] {
  if (!text || isSharedTripPost(text)) return [];
  const found: string[] = [];
  for (const match of text.matchAll(MOBILE)) {
    const phone = match[0].replace(/\D/g, "");
    if (isRegister(text.slice(Math.max(0, match.index - 8), match.index), phone)) continue;
    if (!isCompanyPhone(phone) && !found.includes(phone)) found.push(phone);
  }
  return found;
}

export type SenderPhoneSources = {
  /** Texts that may hold a number, each list newest first. */
  leads: string[];
  messages: string[];
  documents: string[];
};

/** Lead numbers first, then typed ones, then those on photos: at most three, none twice. */
export function pickSenderPhones(sources: SenderPhoneSources): string[] {
  const phones: string[] = [];
  for (const text of [...sources.leads, ...sources.messages, ...sources.documents]) {
    for (const phone of customerPhonesIn(text)) if (!phones.includes(phone)) phones.push(phone);
  }
  return phones.slice(0, MAX_PHONES);
}

export async function phonesForSenders(senderIds: string[]): Promise<Map<string, string[]>> {
  const ids = [...new Set(senderIds.filter(Boolean))];
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  type Row = { sender_id: string; text: string | null };
  const [leads, messages, documents] = await Promise.all([
    queryNeon<Row>(
      `SELECT sender_id, contact_phone AS text FROM travel_leads
       WHERE sender_id = ANY($1::text[]) AND contact_phone <> '' ORDER BY created_at DESC LIMIT 600`,
      [ids],
    ),
    queryNeon<Row>(
      `SELECT sender_id, text FROM travel_conversations
       WHERE sender_id = ANY($1::text[]) AND role = 'user' AND text ~ '[689][0-9]{3}[ -]?[0-9]{4}'
       ORDER BY created_at DESC LIMIT 1500`,
      [ids],
    ),
    queryNeon<Row>(
      `SELECT sender_id, CONCAT_WS(' ', extracted_json->'payment'->>'phone', extracted_json->'booking'->>'phone') AS text
       FROM travel_customer_documents
       WHERE sender_id = ANY($1::text[]) AND retention_hidden_at IS NULL
         AND category IN ('payment_screenshot', 'booking_code')
       ORDER BY COALESCE(received_at, created_at) DESC LIMIT 600`,
      [ids],
    ),
  ]);
  const bySender = new Map<string, SenderPhoneSources>();
  const add = (kind: keyof SenderPhoneSources, rows: Row[] | undefined) => {
    for (const row of rows || []) {
      if (!row.text) continue;
      const sources = bySender.get(row.sender_id) || { leads: [], messages: [], documents: [] };
      sources[kind].push(row.text);
      bySender.set(row.sender_id, sources);
    }
  };
  add("leads", leads?.rows);
  add("messages", messages?.rows);
  add("documents", documents?.rows);
  for (const [senderId, sources] of bySender) {
    const phones = pickSenderPhones(sources);
    if (phones.length) out.set(senderId, phones);
  }
  return out;
}
