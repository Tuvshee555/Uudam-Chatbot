import { saveOtherPassports, takeApart } from "./passportSplit";
import { createHash, randomUUID } from "crypto";
import { askClaudeChatParts, claudeEnabled } from "./anthropicChat";
import { waitUntil } from "@vercel/functions";
import { askOpenAIParts, type OpenAIPart } from "./openaiProvider";
import { queryNeon } from "./neonDb";
import { fillSenderName } from "./senderNames";
import { phonesForSenders } from "./documentSenderPhones";
import {
  classifyError,
  hashIdentifier,
  logError,
  logInfo,
  logWarn,
  recordCounter,
} from "./observability";
import { ensureTravelSchema } from "./travelSchema";
import { uploadImageToCloudinary } from "./tripPhotoImport/upload";
import { storeCustomerImage } from "./customerImageStorage";
import { createPaymentRecord, listPayments } from "./travelPayments";
import { listTrips, type TravelTrip } from "./travelOps";
import { resolveTripFromUserMessage } from "./travelFastPathsSearch";
import type { Platform } from "./webhookDedup";

export type CustomerDocumentCategory =
  | "passport"
  | "travel_document"
  | "booking_code"
  | "trip_screenshot"
  | "payment_screenshot"
  | "other";

export type CustomerDocumentStatus =
  | "needs_review"
  | "verified"
  | "wrong_extraction"
  | "duplicate"
  | "attached_to_booking"
  | "reviewed"
  | "ignored";

export type CustomerDocument = {
  id: number;
  platform: Platform;
  sender_id: string;
  page_id: string;
  source_url: string;
  stored_url: string;
  image_sha256: string;
  content_sha256?: string;
  mime_type: string;
  category: CustomerDocumentCategory;
  extracted_json: Record<string, unknown>;
  matched_trip_id: string | null;
  matched_payment_id: number | null;
  matched_payment_status?: "pending" | "paid" | "expired" | "cancelled" | null;
  matched_payment_amount?: number | null;
  matched_payment_customer_name?: string | null;
  matched_payment_trip_name?: string | null;
  duplicate_of_id: number | null;
  confidence: number;
  auto_action: string;
  status: CustomerDocumentStatus;
  created_at: string;
  updated_at: string;
  reviewed_at?: string | null;
  retention_hidden_at?: string | null;
  event_key?: string;
  attachment_index?: number;
  attachment_id?: string;
  ingest_status?: "pending" | "processing" | "retry" | "stored" | "failed";
  ingest_attempts?: number;
  ingest_retry_at?: string | null;
  ingest_error?: string;
  received_at?: string | null;
  /** Permanent deletion (customerDocumentPurge.ts): "", "pending", "failed" or "deleted". */
  storage_delete_status?: string;
  storage_delete_error?: string;
  purged_at?: string | null;
};

export type ImageAttachmentInput = {
  platform: Platform;
  senderId: string;
  pageId: string;
  url: string;
  trace?: { requestId?: string; correlationId?: string };
};

const SENSITIVE_RETENTION_DAYS = 180;
const MAX_CUSTOMER_ATTACHMENT_BYTES = 12 * 1024 * 1024;

export type FileAttachmentInput = ImageAttachmentInput & {
  attachmentType?: string;
  fileName?: string;
  mimeType?: string;
};

type DownloadedImage = {
  buffer: Buffer;
  mimeType: string;
  hash: string;
};

type DownloadedFile = DownloadedImage & {
  fileName: string;
};

function normalizeCategory(value: unknown): CustomerDocumentCategory {
  const category = String(value || "").trim().toLowerCase();
  if (category === "passport") return "passport";
  if (category === "travel_document") return "travel_document";
  if (category === "booking_code") return "booking_code";
  if (category === "trip_screenshot") return "trip_screenshot";
  if (category === "payment_screenshot") return "payment_screenshot";
  return "other";
}

function parseJsonObject(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
  const candidate = fenced || trimmed;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
      } catch {
        return {};
      }
    }
    return {};
  }
}

function normalizeStatus(value: unknown): CustomerDocumentStatus {
  const status = String(value || "").trim().toLowerCase();
  if (status === "verified") return "verified";
  if (status === "wrong_extraction") return "wrong_extraction";
  if (status === "duplicate") return "duplicate";
  if (status === "attached_to_booking") return "attached_to_booking";
  if (status === "reviewed") return "reviewed";
  if (status === "ignored") return "ignored";
  return "needs_review";
}

function readNumber(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 0;
}

function fileNameFromUrl(url: string, fallback = "customer-attachment"): string {
  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split("/").filter(Boolean).pop() || "";
    const decoded = decodeURIComponent(last).replace(/[^\w.\-() ]+/g, "_").trim();
    return decoded || fallback;
  } catch {
    return fallback;
  }
}

function mimeFromFileName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  return "application/octet-stream";
}

function isImageMimeType(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith("image/");
}

function getResponseOutputText(data: unknown): string {
  const root = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  if (typeof root.output_text === "string") return root.output_text;
  const output = Array.isArray(root.output) ? root.output : [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = Array.isArray((item as Record<string, unknown>).content)
      ? ((item as Record<string, unknown>).content as unknown[])
      : [];
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const record = part as Record<string, unknown>;
      if (typeof record.text === "string") return record.text;
      if (typeof record.output_text === "string") return record.output_text;
    }
  }
  return "";
}

function parseAmount(value: unknown): number {
  const raw = compactValue(value);
  if (!raw) return 0;
  const normalized = raw.replace(/[^\d.]/g, "");
  const num = Number(normalized);
  return Number.isFinite(num) ? Math.max(0, Math.trunc(num)) : 0;
}

export async function writeDocumentAudit(input: {
  documentId: number;
  action: string;
  actor?: string;
  before?: unknown;
  after?: unknown;
}) {
  await queryNeon(
    `
      INSERT INTO travel_customer_document_audit (
        document_id, action, actor, before_json, after_json
      )
      VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
    `,
    [
      input.documentId,
      input.action,
      input.actor || "system",
      JSON.stringify(input.before || {}),
      JSON.stringify(input.after || {}),
    ],
  ).catch(() => {});
}

async function findDuplicateDocument(input: {
  senderId: string;
  imageSha256: string;
  excludeId?: number;
}): Promise<number | null> {
  if (!input.imageSha256) return null;
  const ready = await ensureTravelSchema();
  if (!ready) return null;
  const result = await queryNeon<{ id: number }>(
    `
      SELECT id
      FROM travel_customer_documents
      WHERE sender_id = $1 AND image_sha256 = $2 AND id <> $3
      ORDER BY created_at ASC
      LIMIT 1
    `,
    [input.senderId, input.imageSha256, input.excludeId || 0],
  );
  return result?.rows?.[0]?.id ? Number(result.rows[0].id) : null;
}

async function matchOrCreatePayment(input: {
  platform: Platform;
  senderId: string;
  imageSha256: string;
  extracted: Record<string, unknown>;
}): Promise<{ id: number | null; autoAction: string }> {
  if (normalizeCategory(input.extracted.category) !== "payment_screenshot") {
    return { id: null, autoAction: "" };
  }
  const payment = input.extracted.payment && typeof input.extracted.payment === "object"
    ? (input.extracted.payment as Record<string, unknown>)
    : {};
  const amount = parseAmount(payment.amount);
  if (amount <= 0) return { id: null, autoAction: "" };

  // Match ONLY this customer's own payment records. Trip prices are
  // standardized (many customers owe the identical amount), so the old
  // any-customer-by-amount fallback routinely attached customer B's receipt
  // to customer A's booking — staff would "verify" the wrong person's payment.
  const payments = await listPayments({ limit: 500 }).catch(() => []);
  const matched = payments.find(
    (item) =>
      item.sender_id === input.senderId &&
      item.amount === amount &&
      (item.status === "pending" || item.status === "paid"),
  );
  if (matched) {
    return { id: matched.id, autoAction: "matched_existing_payment" };
  }

  const created = await createPaymentRecord({
    invoiceId: `receipt:${input.imageSha256.slice(0, 24)}`,
    senderInvoiceNo: `receipt-${input.imageSha256.slice(0, 12)}`,
    platform: input.platform,
    senderId: input.senderId,
    customerName: compactValue(payment.sender_name),
    tripName: compactValue(payment.trip_name),
    amount,
    currency: compactValue(payment.currency) || "MNT",
    note: [
      "Customer sent payment receipt screenshot; verify manually before marking paid.",
      compactValue(payment.reference) ? `Reference: ${compactValue(payment.reference)}` : "",
      compactValue(payment.date) ? `Date: ${compactValue(payment.date)}` : "",
    ].filter(Boolean).join(" "),
  }).catch(() => null);
  return {
    id: created?.id ?? null,
    autoAction: created ? "created_pending_payment_from_receipt" : "",
  };
}

async function downloadImage(url: string): Promise<DownloadedImage> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    throw new Error(`image_download_failed:${res.status}`);
  }
  const contentType = res.headers.get("content-type") || "image/jpeg";
  const mimeType = contentType.split(";")[0]?.trim() || "image/jpeg";
  if (!mimeType.startsWith("image/")) {
    throw new Error(`unsupported_attachment_type:${mimeType}`);
  }
  const arrayBuffer = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length > 12 * 1024 * 1024) {
    throw new Error("image_too_large");
  }
  return {
    buffer,
    mimeType,
    hash: createHash("sha256").update(buffer).digest("hex"),
  };
}

/**
 * A shared reel or link arrives as a web page, so staff saw a file icon named after the
 * post. Keep what the page shows of itself: its cover image (stored, since Instagram's
 * image links expire), its title and the address to open it.
 */
function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

export function pageMeta(html: string): { image: string; title: string; url: string } {
  const meta = (name: string) => {
    const tag = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, "i"))?.[0] || "";
    return decodeEntities(tag.match(/content=["']([^"']*)["']/i)?.[1] || "").trim();
  };
  return { image: meta("og:image") || meta("twitter:image"), title: meta("og:title") || meta("twitter:title"), url: meta("og:url") };
}

/** Facebook wraps outside links as l.facebook.com/l.php?u=<real address>. */
export function unwrapFacebookLink(url: string): string {
  try {
    const parsed = new URL(url);
    if (/^l[m]?\.facebook\.com$/i.test(parsed.hostname)) return parsed.searchParams.get("u") || url;
  } catch {
    // not a URL
  }
  return url;
}

export async function linkPreview(html: string, sourceUrl: string): Promise<Record<string, string>> {
  const { image, title, url } = pageMeta(html);
  const out: Record<string, string> = { link_url: url || unwrapFacebookLink(sourceUrl) };
  if (title) out.link_title = title.slice(0, 300);
  if (!/^https:\/\//i.test(image)) return out;
  try {
    const res = await fetch(image, { signal: AbortSignal.timeout(10_000) });
    const type = (res.headers.get("content-type") || "").split(";")[0].trim();
    if (res.ok && type.startsWith("image/")) {
      out.preview_url = await uploadImageToCloudinary(Buffer.from(await res.arrayBuffer()), `link-preview-${Date.now()}`, type);
    }
  } catch {
    // the link and title still show
  }
  return out;
}

async function downloadFileAttachment(input: FileAttachmentInput): Promise<DownloadedFile> {
  const res = await fetch(input.url, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) {
    throw new Error(`file_download_failed:${res.status}`);
  }
  const headerType = res.headers.get("content-type") || "";
  const fileName = (input.fileName || fileNameFromUrl(input.url)).slice(0, 180);
  const mimeType =
    input.mimeType?.split(";")[0]?.trim() ||
    headerType.split(";")[0]?.trim() ||
    mimeFromFileName(fileName);
  const arrayBuffer = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  if (buffer.length > MAX_CUSTOMER_ATTACHMENT_BYTES) {
    throw new Error("file_too_large");
  }
  return {
    buffer,
    mimeType: mimeType || mimeFromFileName(fileName),
    hash: createHash("sha256").update(buffer).digest("hex"),
    fileName,
  };
}

// The retention sweep is an UPDATE over the whole table. It used to run on
// EVERY customer message (getCustomerMemoryText → listCustomerDocuments →
// sweep) — a pointless write on the reply hot path. A 6-hour throttle keeps
// the policy enforced without taxing every conversation turn.
//
// Privacy rule: passports, travel documents, and booking codes are sensitive
// even if staff never review them. Do not let a stuck needs_review item remain
// visible forever just because nobody clicked a status button.
let lastRetentionSweepAt = 0;
const RETENTION_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

async function applySensitiveRetentionPolicy() {
  const now = Date.now();
  if (now - lastRetentionSweepAt < RETENTION_SWEEP_INTERVAL_MS) return;
  lastRetentionSweepAt = now;
  const ready = await ensureTravelSchema();
  if (!ready) return;
  // A passport is still needed while its customer has a trip ahead, or one that ended within a month («Бүртгэл» shows
  // it): this chat's, one staff put it on, or one whose contract names their register number. A trip without a day yet
  // counts for a year. Compared as text: a mistyped year must not stop the whole sweep. The register's tables may not exist yet.
  const register = (await queryNeon<{ ready: boolean }>("SELECT to_regclass('travel_contracts') IS NOT NULL AND to_regclass('travel_register') IS NOT NULL AND to_regclass('travel_register_people') IS NOT NULL AS ready").catch(() => null))?.rows[0]?.ready;
  const needed = register ? `
        AND NOT (d.category = 'passport' AND EXISTS (
          SELECT 1 FROM travel_register r FULL JOIN travel_contracts c ON c.id = r.id
          WHERE c.deleted_at IS NULL
            AND (COALESCE(c.sender_id, r.sender_id) = d.sender_id OR COALESCE(c.id, r.id) IN (SELECT p.booking_id FROM travel_register_people p WHERE p.document_id = d.id AND p.away = FALSE AND p.removed_at IS NULL)
              OR EXISTS (SELECT 1 FROM regexp_matches(c.data->>'touristName', '[0-9]{8}', 'g') m WHERE strpos(d.extracted_json::text, m[1]) > 0))
            AND COALESCE(CASE WHEN c.data->>'tripYear' <> '' AND c.data->>'tripMonth' <> '' THEN (c.data->>'tripYear') || '-' || lpad(c.data->>'tripMonth', 2, '0') END,
              left(r.facts->>'startDate', 7), to_char(COALESCE(c.created_at, r.created_at) + INTERVAL '1 year', 'YYYY-MM')) >= to_char(NOW() - INTERVAL '1 month', 'YYYY-MM')))` : "";
  await queryNeon(
    `
      UPDATE travel_customer_documents d
      SET retention_hidden_at = NOW(), updated_at = NOW()
      WHERE d.retention_hidden_at IS NULL
        AND d.category IN ('passport', 'travel_document', 'booking_code')
        AND COALESCE(d.received_at,d.created_at) < NOW() - ($1::text || ' days')::interval${needed}
    `,
    [String(SENSITIVE_RETENTION_DAYS)],
  ).catch(() => {});
}

/**
 * The model that reads customer images (CUSTOMER_IMAGE_MODEL overrides). gpt-4.1-mini since 2026-11-12:
 * gpt-4o-mini bills every image as roughly 25-37k input tokens, about six times what this model
 * charges for the same picture, and it reads documents at least as well.
 */
export function customerImageModel(): string {
  return process.env.CUSTOMER_IMAGE_MODEL || "gpt-4.1-mini";
}

/** Staff copy these into their own sheet (admin «Ирсэн зургууд», passportFields.ts), so each is its own field. */
const PASSPORT_FIELD_RULES = [
  "Passport field rules:",
  "- surname and given_name: the 'Surname' and 'Given names' lines as printed. full_name: surname, then given name.",
  "- register_number: the 'Personal No.' (Регистрийн дугаар) exactly as printed, its letters and 8 digits with no spaces. Never change its letters to another alphabet. Empty if unreadable.",
  "- date_of_birth and expiry_date: YYYY-MM-DD. expiry_date is the 'Date of expiry' line, never the 'Date of issue'.",
  "- mrz: the two lines of capital letters, digits and < at the bottom of the page, character by character, joined with a space. Empty if not visible.",
];
/** A family often sends two booklets in one photo: everybody becomes a document of their own (passportSplit.ts). */
const SEVERAL_PASSPORTS_RULES = [
  "- Several passports in one image (two booklets together, a screenshot of several photos): passport is the first page from the top, and EVERY other person's page goes into more_passports with the same fields. Never leave a person out and never mix two people's fields. The same passport twice, a cover or a visa page is not another passport.",
  "- place: only when there are several passports, for each of them, the first one too: [left, top, right, bottom] of that person's page with its photo and mrz lines, as fractions of the image from 0 to 1. One passport: place and more_passports stay empty.",
];

export function buildExtractionParts(image: { buffer: Buffer; mimeType: string; hash: string }): OpenAIPart[] {
  return [
    {
      text: [
        "You classify and extract customer-sent travel chatbot images.",
        "Return JSON only. Do not invent unreadable data.",
        "Language: write summary, trip.title, trip.destination and booking.notes in Mongolian (Cyrillic) even when the image text is Russian, Chinese or English — staff read Mongolian. visible_text stays as written.",
        "Categories — classify by MEANING, not visual style:",
        "- passport: passport bio page/photo or official passport image.",
        "- travel_document: visa, ID, ticket, booking document, certificate, or other customer travel document.",
        "- booking_code: screenshot or message image containing a booking code, reservation number, passcode, confirmation code, or other code the agency needs later.",
        "- trip_screenshot: screenshot/photo of a trip poster, social post, itinerary, price list, or tour ad — usually the customer asking 'what is this trip / how much'.",
        "- payment_screenshot: ANY proof that money was transferred, in ANY visual style:",
        "  * mobile banking success screen (green checkmark, 'Гүйлгээ амжилттай', amount + date)",
        "  * bank transfer statement/printout ('Шилжүүлгийн мэдээлэл', Журналын №, Илгээгч/Хүлээн авагч table)",
        "  * email receipt of a transfer (bank email with the statement embedded)",
        "  * QR payment confirmation, transaction-list screenshot",
        "  If the image shows an amount of money moving to an account, it is payment_screenshot.",
        "- other: any unrelated or unclear image.",
        "",
        "JSON schema:",
        "{",
        '  "category": "passport|travel_document|booking_code|trip_screenshot|payment_screenshot|other",',
        '  "confidence": 0.0,',
        '  "summary": "short Mongolian summary for staff",',
        '  "passport": {',
        '    "surname": "", "given_name": "", "full_name": "", "register_number": "",',
        '    "passport_number": "", "date_of_birth": "", "expiry_date": "", "nationality": "", "sex": "", "mrz": "", "place": []',
        "  },",
        '  "more_passports": [],',
        '  "trip": {',
        '    "title": "", "destination": "", "departure_dates": [],',
        '    "price_text": "", "duration": "", "operator": ""',
        "  },",
        '  "payment": {',
        '    "amount": "", "currency": "", "reference": "", "date": "",',
        '    "sender_name": "", "description": "", "phone": ""',
        "  },",
        '  "booking": { "code": "", "trip_name": "", "traveler_name": "", "phone": "", "notes": "" },',
        '  "visible_text": "important readable text, short",',
        '  "needs_human_review": true,',
        '  "warnings": []',
        "}",
        "",
        "Payment field rules:",
        "- description: the transaction memo line ('Гүйлгээний утга') VERBATIM — it usually names the customer and trip.",
        "- phone: any 8-digit Mongolian mobile number visible in the memo or receipt (starts with 6, 8, or 9). Empty if none.",
        "- reference: journal/transaction number ('Журналын №', reference code).",
        "- sender_name: who sent the money ('Илгээгч' / 'Нэр').",
        "",
        ...PASSPORT_FIELD_RULES,
        ...SEVERAL_PASSPORTS_RULES,
        "",
        "For passports and documents, mark needs_human_review=true even if confident.",
      ].join("\n"),
    },
    {
      inlineData: {
        mimeType: image.mimeType,
        data: image.buffer.toString("base64"),
      },
    },
  ];
}

// Mongolian mobile numbers are 8 digits starting 6/8/9. A 7-prefix number is
// an Ulaanbaatar landline (often the agency's own) — never a customer phone.
const MONGOLIAN_MOBILE_RE = /(?<!\d)[689]\d{7}(?!\d)/;

/**
 * Deterministic fallback: staff match receipts to customers by the phone
 * number the payer writes into the transaction memo ("… аялалын төлбөр
 * 99183371"). If the vision model missed it, pull it from the memo/visible
 * text ourselves.
 */
export function extractMongolianPhone(text: string): string {
  const compact = (text || "").replace(/[\s\-()]/g, "");
  const match = compact.match(MONGOLIAN_MOBILE_RE);
  return match ? match[0] : "";
}

export type DocumentTripMatch = { id: string; route_name: string } | null;

/**
 * Resolve a document against the REAL trip catalog. A trip screenshot that
 * matches a catalog trip can be answered instantly (price/dates) instead of
 * waiting for staff; a payment memo naming a trip ("… 88112594 Dalyan") gives
 * staff the booking context without hunting.
 */
export function matchTripFromDocument(
  extracted: Record<string, unknown>,
  category: CustomerDocumentCategory,
  trips: Array<{ id: string; route_name: string } & Record<string, unknown>>,
  resolve: (
    text: string,
    trips: Array<{ id: string; route_name: string } & Record<string, unknown>>,
  ) =>
    | { status: "verified"; trip: { id: string; route_name: string } }
    | { status: string },
): DocumentTripMatch {
  if (trips.length === 0) return null;
  const trip = extracted.trip && typeof extracted.trip === "object"
    ? (extracted.trip as Record<string, unknown>)
    : {};
  const booking = extracted.booking && typeof extracted.booking === "object"
    ? (extracted.booking as Record<string, unknown>)
    : {};
  const payment = extracted.payment && typeof extracted.payment === "object"
    ? (extracted.payment as Record<string, unknown>)
    : {};
  const candidates =
    category === "trip_screenshot"
      ? [
          [compactValue(trip.title), compactValue(trip.destination)].filter(Boolean).join(" "),
          compactValue(trip.title),
          compactValue(trip.destination),
          compactValue(extracted.visible_text),
        ]
      : [
          compactValue(booking.trip_name),
          compactValue(payment.description),
        ];
  for (const candidate of candidates) {
    if (!candidate || candidate.length < 3) continue;
    const result = resolve(candidate, trips);
    if (result.status === "verified" && "trip" in result) {
      return { id: result.trip.id, route_name: result.trip.route_name };
    }
  }
  // The place fits several trips (a town on two routes): the price printed on the
  // screenshot picks the one trip that sells at it. The agency's own ad (a town name
  // plus one price) matched two trips and got no answer (2026-10-18).
  const amounts = category === "trip_screenshot" ? screenshotAmounts(compactValue(trip.price_text)) : [];
  if (amounts.length) {
    for (const candidate of candidates) {
      if (!candidate || candidate.length < 3) continue;
      const result = resolve(candidate, trips) as { status: string; candidates?: unknown };
      const pool = result.status === "ambiguous" && Array.isArray(result.candidates)
        ? (result.candidates as Array<{ id: string; route_name: string } & Record<string, unknown>>) : [];
      const priced = pool.filter((option) => tripFares(option).some((fare) => amounts.includes(fare)));
      if (priced.length === 1) return { id: priced[0].id, route_name: priced[0].route_name };
    }
  }
  return null;
}

/** Our own ad (either brand), not another company's programme. */
const OWN_AD = /уудам|uudam|магнай|magnai/iu;

/**
 * The trips an ad of ours fits when it is no single trip: those selling at the printed prices, else those its title names.
 * Another company's ad, or one whose title names no place of ours, gives none.
 */
export function tripsOnOwnAd(extracted: Record<string, unknown>, trips: TravelTrip[]): TravelTrip[] {
  const trip = extracted.trip && typeof extracted.trip === "object" ? (extracted.trip as Record<string, unknown>) : {};
  const title = compactValue(trip.title);
  if (title.length < 3 || !OWN_AD.test(compactValue(trip.operator))) return [];
  const namedBy = (words: string): TravelTrip[] => {
    const found = resolveTripFromUserMessage(words, trips, { allowLooseFallback: false });
    return found.status === "verified" && found.trip ? [found.trip] : found.status === "ambiguous" ? found.candidates : [];
  };
  const whole = namedBy(title);
  // «<A> – <B>, <A> – <C> аялал»: one poster, two trips, each named in its own part of the title.
  const named = [...new Map([title, ...title.split(/[,;]|\sболон\s/u)].flatMap(namedBy).map((option) => [option.id, option])).values()];
  const amounts = screenshotAmounts(compactValue(trip.price_text));
  const priced = named.filter((option) => tripFares(option as unknown as Record<string, unknown>).some((fare) => amounts.includes(fare)));
  return priced.length > 1 ? priced : whole.length > 1 ? whole : [];
}

/** "Аяллын үнэ 1.234.000₮" → [1234000]; small numbers (days, ages) are not prices. */
function screenshotAmounts(text: string): number[] {
  return (text.match(/\d{1,3}(?:[.,\s]\d{3})+|\d{6,}/g) || [])
    .map((value) => Number(value.replace(/[^\d]/g, "")))
    .filter((value) => value >= 100_000);
}

function tripFares(trip: Record<string, unknown>): number[] {
  const extra = trip.extra && typeof trip.extra === "object" ? (trip.extra as Record<string, unknown>) : {};
  const groups = Array.isArray(extra.price_groups) ? (extra.price_groups as Array<Record<string, unknown>>) : [];
  return [trip.adult_price, trip.child_price, ...groups.flatMap((group) => [group.adult_price, group.child_price])]
    .filter((value): value is number => typeof value === "number" && value > 0);
}

export async function extractImageData(
  image: DownloadedImage,
  trace?: { requestId?: string; correlationId?: string },
  source = "customer_documents.extract",
  model = customerImageModel(),
) {
  const result = await askOpenAIParts(buildExtractionParts(image), {
    source,
    openaiModel: model,
    requestId: trace?.requestId,
    correlationId: trace?.correlationId,
    jsonMode: true,
    timeoutMs: 25_000,
    maxRetries: 1,
    maxOutputTokens: 2600,
    temperature: 0,
    preferOpenAI: true,
  });
  const extracted = parseJsonObject(result.text);
  // Deterministic phone fallback over memo + visible text.
  const payment = extracted.payment && typeof extracted.payment === "object"
    ? (extracted.payment as Record<string, unknown>)
    : null;
  if (payment && !compactValue(payment.phone)) {
    const phone = extractMongolianPhone(
      [compactValue(payment.description), compactValue(extracted.visible_text)].join(" "),
    );
    if (phone) payment.phone = phone;
  }
  return {
    extracted,
    category: normalizeCategory(extracted.category),
  };
}

function buildCustomerFileExtractionPrompt(input: {
  fileName: string;
  mimeType: string;
  parsedText?: string;
}): string {
  return [
    "You classify and extract a customer-sent travel chatbot attachment.",
    "Return JSON only. Do not invent unreadable data.",
    "Classify by meaning, not file type.",
    "Language: write summary, trip.title, trip.destination and booking.notes in Mongolian (Cyrillic) even when the file or post is in Russian, Chinese or English — staff read Mongolian. visible_text stays as written.",
    "",
    "Categories:",
    "- passport: passport bio page/photo or official passport image.",
    "- travel_document: visa, ID, ticket, booking document, certificate, flight ticket, insurance, or other customer travel document.",
    "- booking_code: booking code, reservation number, passcode, confirmation code, or other code the agency needs later.",
    "- trip_screenshot: trip poster, social post, itinerary, price list, or tour ad.",
    "- payment_screenshot: bank transfer receipt, payment proof, statement, QR payment confirmation, transaction success screen, or any proof money moved to an account.",
    "- other: unrelated or unclear file.",
    "",
    "JSON schema:",
    "{",
    '  "category": "passport|travel_document|booking_code|trip_screenshot|payment_screenshot|other",',
    '  "confidence": 0.0,',
    '  "summary": "short Mongolian summary for staff",',
    '  "passport": { "surname": "", "given_name": "", "full_name": "", "register_number": "", "passport_number": "", "date_of_birth": "", "expiry_date": "", "nationality": "", "sex": "", "mrz": "" },',
    '  "trip": { "title": "", "destination": "", "departure_dates": [], "price_text": "", "duration": "", "operator": "" },',
    '  "payment": { "amount": "", "currency": "", "reference": "", "date": "", "sender_name": "", "description": "", "phone": "" },',
    '  "booking": { "code": "", "trip_name": "", "traveler_name": "", "phone": "", "notes": "" },',
    '  "visible_text": "important readable text, short",',
    '  "needs_human_review": true,',
    '  "warnings": []',
    "}",
    "",
    ...PASSPORT_FIELD_RULES,
    "",
    `File name: ${input.fileName}`,
    `MIME type: ${input.mimeType}`,
    input.parsedText
      ? `Parsed file text:\n${input.parsedText.slice(0, 16_000)}`
      : "No parsed text was available. Read the attached file visually if present.",
  ].join("\n");
}

async function extractTextFromFile(file: DownloadedFile): Promise<string> {
  if (isImageMimeType(file.mimeType)) return "";
  try {
    const { fileToText } = await import("@/lib/poster/parse");
    const text = await fileToText(file.buffer, file.fileName);
    return String(text || "").trim();
  } catch {
    if (file.mimeType.startsWith("text/")) {
      return file.buffer.toString("utf8").trim();
    }
    return "";
  }
}

async function extractFileDataWithOpenAIFile(
  file: DownloadedFile,
): Promise<Record<string, unknown> | null> {
  if (file.mimeType !== "application/pdf") return null;
  // On Claude (AI_PROVIDER=anthropic) the PDF goes as a document block through the shared call.
  if (claudeEnabled()) {
    const result = await askClaudeChatParts(
      [{ inlineData: { mimeType: "application/pdf", data: file.buffer.toString("base64") } },
        { text: buildCustomerFileExtractionPrompt({ fileName: file.fileName, mimeType: file.mimeType }) }],
      { source: "customer_documents.pdf_extract", model: process.env.OPENAI_VISION_MODEL || "gpt-4.1", jsonMode: true, maxOutputTokens: 2_200, timeoutMs: 45_000,
        systemText: "You are a strict customer document classifier for a travel agency. Return JSON only. Never invent missing data." },
    );
    return result && result.text !== "REFER" ? parseJsonObject(result.text) : null;
  }
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const model = process.env.OPENAI_VISION_MODEL || process.env.OPENAI_MODEL || "gpt-4.1";
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      max_output_tokens: 2200,
      input: [
        {
          role: "system",
          content:
            "You are a strict customer document classifier for a travel agency. Return JSON only. Never invent missing data.",
        },
        {
          role: "user",
          content: [
            {
              type: "input_file",
              filename: file.fileName,
              file_data: `data:${file.mimeType};base64,${file.buffer.toString("base64")}`,
            },
            {
              type: "input_text",
              text: buildCustomerFileExtractionPrompt({
                fileName: file.fileName,
                mimeType: file.mimeType,
              }),
            },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      `openai_file_extract_failed:${response.status}:${
        typeof (data as { error?: { message?: string } }).error?.message === "string"
          ? (data as { error?: { message?: string } }).error?.message
          : ""
      }`,
    );
  }
  const text = getResponseOutputText(data);
  return text ? parseJsonObject(text) : null;
}

async function extractFileData(
  file: DownloadedFile,
  trace?: { requestId?: string; correlationId?: string },
) {
  let extracted: Record<string, unknown> | null = null;
  try {
    extracted = await extractFileDataWithOpenAIFile(file);
  } catch (error) {
    logWarn("customer_documents.file_visual_extract_failed", {
      requestId: trace?.requestId,
      correlationId: trace?.correlationId,
      fileName: file.fileName,
      classification: classifyError(error),
      message: error instanceof Error ? error.message : String(error),
    });
  }

  // Nothing to read in a sound or a film: its bytes went to the model as text, and the answer was always «no text».
  const media = /^(audio|video)\//.test(file.mimeType);
  if (!extracted && !media) {
    const parsedText = await extractTextFromFile(file);
    if (parsedText) {
      const result = await askOpenAIParts(
        [{ text: buildCustomerFileExtractionPrompt({ fileName: file.fileName, mimeType: file.mimeType, parsedText }) }],
        {
          source: "customer_documents.file_extract",
          requestId: trace?.requestId,
          correlationId: trace?.correlationId,
          jsonMode: true,
          timeoutMs: 20_000,
          maxRetries: 1,
          maxOutputTokens: 1600,
          temperature: 0,
          preferOpenAI: true,
        },
      );
      extracted = parseJsonObject(result.text);
    }
  }

  if (!extracted) {
    extracted = {
      category: "other",
      confidence: 0.2,
      summary: media ? "Хэрэглэгч дуут эсвэл видео файл илгээсэн." : "Хэрэглэгч файл илгээсэн, автоматаар уншиж чадсангүй.",
      passport: {},
      trip: {},
      payment: {},
      booking: {},
      visible_text: file.fileName,
      needs_human_review: true,
      warnings: ["File could not be automatically read."],
    };
  }

  const payment = extracted.payment && typeof extracted.payment === "object"
    ? (extracted.payment as Record<string, unknown>)
    : null;
  if (payment && !compactValue(payment.phone)) {
    const phone = extractMongolianPhone(
      [compactValue(payment.description), compactValue(extracted.visible_text)].join(" "),
    );
    if (phone) payment.phone = phone;
  }
  return {
    extracted,
    category: normalizeCategory(extracted.category),
  };
}

async function insertCustomerDocument(input: {
  platform: Platform;
  senderId: string;
  pageId: string;
  sourceUrl: string;
  storedUrl: string;
  imageSha256: string;
  mimeType: string;
  category: CustomerDocumentCategory;
  extractedJson: Record<string, unknown>;
  confidence: number;
  matchedPaymentId: number | null;
  matchedTripId: string | null;
  duplicateOfId: number | null;
  autoAction: string;
}) {
  const ready = await ensureTravelSchema();
  if (!ready) return null;
  const result = await queryNeon<CustomerDocument>(
    `
      INSERT INTO travel_customer_documents (
        platform, sender_id, page_id, source_url, stored_url, image_sha256,
        mime_type, category, extracted_json, confidence, matched_payment_id,
        matched_trip_id, duplicate_of_id, auto_action, status, reviewed_at, updated_at
      )
      VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14,
        CASE WHEN $13::bigint IS NULL THEN 'needs_review' ELSE 'duplicate' END,
        CASE WHEN $13::bigint IS NULL THEN NULL ELSE NOW() END,
        NOW()
      )
      ON CONFLICT (sender_id, image_sha256)
      WHERE image_sha256 <> ''
      DO UPDATE SET
        source_url = EXCLUDED.source_url,
        stored_url = COALESCE(NULLIF(EXCLUDED.stored_url, ''), travel_customer_documents.stored_url),
        mime_type = EXCLUDED.mime_type,
        category = EXCLUDED.category,
        extracted_json = EXCLUDED.extracted_json,
        confidence = EXCLUDED.confidence,
        matched_payment_id = COALESCE(EXCLUDED.matched_payment_id, travel_customer_documents.matched_payment_id),
        matched_trip_id = COALESCE(EXCLUDED.matched_trip_id, travel_customer_documents.matched_trip_id),
        auto_action = COALESCE(NULLIF(EXCLUDED.auto_action, ''), travel_customer_documents.auto_action),
        updated_at = NOW()
      RETURNING *
    `,
    [
      input.platform,
      input.senderId,
      input.pageId,
      input.sourceUrl,
      input.storedUrl,
      input.imageSha256,
      input.mimeType,
      input.category,
      JSON.stringify(input.extractedJson),
      input.confidence,
      input.matchedPaymentId,
      input.matchedTripId,
      input.duplicateOfId,
      input.autoAction,
    ],
  );
  return result?.rows?.[0] ?? null;
}

export async function processCustomerImageAttachment(
  input: ImageAttachmentInput & { trips?: TravelTrip[]; documentId?: number },
) {
  try {
    const image = await downloadImage(input.url);
    const storedUrl = input.documentId
      ? await storeCustomerImage(image.buffer, image.mimeType, String(input.documentId))
      : await storeCustomerImage(image.buffer, image.mimeType, randomUUID());
    // Store bytes before AI extraction. A model failure must not lose the photo.
    if (input.documentId) {
      await queryNeon(
        `UPDATE travel_customer_documents SET stored_url=$2, content_sha256=$3,
          mime_type=$4, ingest_status='stored', ingest_retry_at=NULL, ingest_error='', updated_at=NOW()
         WHERE id=$1 AND sender_id=$5`,
        [input.documentId, storedUrl, image.hash, image.mimeType, input.senderId],
      );
    }

    const { extracted, category } = await extractImageData(image, input.trace);
    const [mine, ...others] = category === "passport" ? takeApart(extracted) : [];
    if (mine) { extracted.passport = mine.passport; if (mine.cut) extracted.photo_cut = mine.cut; }
    delete extracted.more_passports;
    const confidence = readNumber(extracted.confidence);
    // Resolve against the live catalog: a matched trip screenshot can be
    // answered instantly, and a payment memo naming a trip gives staff
    // booking context. Stamped into extracted_json so UI/memory can show the
    // name without a join.
    const tripMatch = matchTripFromDocument(
      extracted,
      category,
      input.trips || [],
      (text, candidateTrips) =>
        resolveTripFromUserMessage(text, candidateTrips as TravelTrip[], {
          allowLooseFallback: false,
        }),
    );
    if (tripMatch) {
      extracted.trip_match = { id: tripMatch.id, route_name: tripMatch.route_name };
    }
    let duplicateOfId = await findDuplicateDocument({
      senderId: input.senderId,
      imageSha256: image.hash,
      excludeId: input.documentId,
    });
    const paymentMatch = await matchOrCreatePayment({
      platform: input.platform,
      senderId: input.senderId,
      imageSha256: image.hash,
      extracted,
    });
    const documentFields = {
      platform: input.platform,
      senderId: input.senderId,
      pageId: input.pageId,
      sourceUrl: input.url,
      storedUrl,
      imageSha256: image.hash,
      mimeType: image.mimeType,
      category,
      extractedJson: extracted,
      confidence,
      matchedPaymentId: paymentMatch.id,
      matchedTripId: tripMatch?.id ?? null,
      duplicateOfId,
      autoAction: paymentMatch.autoAction,
    };
    const saveQueued = async (duplicateId: number | null) => (await queryNeon<CustomerDocument>(
          `UPDATE travel_customer_documents SET category=$2, extracted_json=$3::jsonb,
             confidence=$4, matched_payment_id=$5, matched_trip_id=$6,
             duplicate_of_id=$7, auto_action=$8,
             image_sha256=CASE WHEN $7::bigint IS NULL THEN $9 ELSE '' END,
             status=CASE WHEN status='needs_review' AND $7::bigint IS NOT NULL
               THEN 'duplicate' ELSE status END,
             reviewed_at=CASE WHEN status='needs_review' AND $7::bigint IS NOT NULL
               THEN NOW() ELSE reviewed_at END,
             updated_at=NOW() WHERE id=$1 RETURNING *`,
          [input.documentId, category, JSON.stringify(extracted), confidence,
            paymentMatch.id, tripMatch?.id ?? null, duplicateId, paymentMatch.autoAction, image.hash],
        ))?.rows?.[0] ?? null;
    let row: CustomerDocument | null;
    if (input.documentId) {
      try {
        row = await saveQueued(duplicateOfId);
      } catch (error) {
        // Two identical images in one album may finish extraction together.
        if ((error as { code?: string })?.code !== "23505") throw error;
        duplicateOfId = await findDuplicateDocument({ senderId: input.senderId,
          imageSha256: image.hash, excludeId: input.documentId });
        if (!duplicateOfId) throw error;
        row = await saveQueued(duplicateOfId);
      }
    } else row = await insertCustomerDocument(documentFields);
    if (row?.id) {
      await writeDocumentAudit({
        documentId: row.id,
        action: duplicateOfId ? "duplicate_detected" : "created",
        after: row,
      });
      if (paymentMatch.id) {
        await writeDocumentAudit({
          documentId: row.id,
          action: paymentMatch.autoAction || "payment_matched",
          after: { matched_payment_id: paymentMatch.id },
        });
      }
    }

    if (!row) throw new Error("customer_document_write_failed");
    if (others.length && !duplicateOfId) await saveOtherPassports(row, image.buffer, others);
    recordCounter("customer_documents.processed_total", 1, {
      platform: input.platform,
      category,
    });
    logInfo("customer_documents.processed", {
      requestId: input.trace?.requestId,
      correlationId: input.trace?.correlationId,
      senderHash: hashIdentifier(input.senderId),
      category,
      documentId: row?.id,
    });
    return row;
  } catch (error) {
    recordCounter("customer_documents.failed_total", 1, {
      platform: input.platform,
    });
    logWarn("customer_documents.process_failed", {
      requestId: input.trace?.requestId,
      correlationId: input.trace?.correlationId,
      senderHash: hashIdentifier(input.senderId),
      classification: classifyError(error),
      message: error instanceof Error ? error.message : String(error),
    });
    if (input.documentId) throw error;
    return null;
  }
}

export async function processCustomerFileAttachment(
  input: FileAttachmentInput & { trips?: TravelTrip[] },
) {
  try {
    const file = await downloadFileAttachment(input);
    if (isImageMimeType(file.mimeType)) {
      return processCustomerImageAttachment({ ...input, url: input.url, trips: input.trips });
    }

    // Customer files (PDF passports, payment slips, bookings) go to the private store like
    // images, never to public Cloudinary. If it fails the record keeps only the temporary
    // Messenger link and staff see an error; nothing is published as a fallback.
    let storedUrl = input.url;
    try {
      storedUrl = await storeCustomerImage(file.buffer, file.mimeType, `files/${randomUUID()}`);
    } catch (error) {
      logError("customer_documents.private_storage_failed", {
        requestId: input.trace?.requestId,
        correlationId: input.trace?.correlationId,
        senderHash: hashIdentifier(input.senderId),
        kind: "file",
        error: error instanceof Error && error.message === "private_blob_not_configured" ? error.message : error instanceof Error ? error.name : "storage_error",
      });
    }

    const { extracted, category } = await extractFileData(file, input.trace);
    const confidence = readNumber(extracted.confidence);
    const tripMatch = matchTripFromDocument(
      extracted,
      category,
      input.trips || [],
      (text, candidateTrips) =>
        resolveTripFromUserMessage(text, candidateTrips as TravelTrip[], {
          allowLooseFallback: false,
        }),
    );
    if (tripMatch) {
      extracted.trip_match = { id: tripMatch.id, route_name: tripMatch.route_name };
    }
    extracted.file = {
      name: file.fileName,
      mime_type: file.mimeType,
      attachment_type: input.attachmentType || "file",
      ...(file.mimeType === "text/html" ? await linkPreview(file.buffer.toString("utf8"), input.url) : {}),
    };

    const duplicateOfId = await findDuplicateDocument({
      senderId: input.senderId,
      imageSha256: file.hash,
    });
    const paymentMatch = await matchOrCreatePayment({
      platform: input.platform,
      senderId: input.senderId,
      imageSha256: file.hash,
      extracted,
    });
    const row = await insertCustomerDocument({
      platform: input.platform,
      senderId: input.senderId,
      pageId: input.pageId,
      sourceUrl: input.url,
      storedUrl,
      imageSha256: file.hash,
      mimeType: file.mimeType,
      category,
      extractedJson: extracted,
      confidence,
      matchedPaymentId: paymentMatch.id,
      matchedTripId: tripMatch?.id ?? null,
      duplicateOfId,
      autoAction: paymentMatch.autoAction,
    });
    if (row?.id) {
      await writeDocumentAudit({
        documentId: row.id,
        action: duplicateOfId ? "duplicate_detected" : "created_from_file",
        after: row,
      });
      if (paymentMatch.id) {
        await writeDocumentAudit({
          documentId: row.id,
          action: paymentMatch.autoAction || "payment_matched",
          after: { matched_payment_id: paymentMatch.id },
        });
      }
    }

    recordCounter("customer_documents.processed_total", 1, {
      platform: input.platform,
      category,
      attachment_type: input.attachmentType || "file",
    });
    logInfo("customer_documents.file_processed", {
      requestId: input.trace?.requestId,
      correlationId: input.trace?.correlationId,
      senderHash: hashIdentifier(input.senderId),
      category,
      documentId: row?.id,
      fileName: file.fileName,
    });
    return row;
  } catch (error) {
    recordCounter("customer_documents.failed_total", 1, {
      platform: input.platform,
      attachment_type: input.attachmentType || "file",
    });
    logWarn("customer_documents.file_process_failed", {
      requestId: input.trace?.requestId,
      correlationId: input.trace?.correlationId,
      senderHash: hashIdentifier(input.senderId),
      classification: classifyError(error),
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export async function processCustomerImageAttachments(input: {
  platform: Platform;
  senderId: string;
  pageId: string;
  urls: string[];
  trace?: { requestId?: string; correlationId?: string };
}) {
  const urls = Array.from(
    new Set(input.urls.map((url) => url.trim()).filter((url) => url.startsWith("http"))),
  );
  if (urls.length === 0) return [];
  // One catalog fetch per batch — used to resolve trip screenshots and
  // payment memos against real trips.
  const trips = await listTrips({ limit: 5000 }).catch(() => [] as TravelTrip[]);
  const rows = await Promise.all(
    urls.map((url) => processCustomerImageAttachment({ ...input, url, trips })),
  );
  return rows.filter((row): row is CustomerDocument => Boolean(row));
}

export async function processCustomerFileAttachments(input: {
  platform: Platform;
  senderId: string;
  pageId: string;
  files: FileAttachmentInput[];
  trace?: { requestId?: string; correlationId?: string };
}) {
  const files = input.files
    .filter((file) => file.url.trim().startsWith("http"))
    .slice(0, 5);
  if (files.length === 0) return [];
  const trips = await listTrips({ limit: 5000 }).catch(() => [] as TravelTrip[]);
  const rows = await Promise.all(
    files.map((file) =>
      processCustomerFileAttachment({
        ...file,
        platform: input.platform,
        senderId: input.senderId,
        pageId: input.pageId,
        trace: input.trace,
        trips,
      }),
    ),
  );
  return rows.filter((row): row is CustomerDocument => Boolean(row));
}

/**
 * Runs the vision pipeline WITHOUT blocking the reply path. Per image this
 * pipeline can take download (≤15s) + Cloudinary upload + extraction (≤25s,
 * with retry) — awaiting it inline meant a customer sending text+photo waited
 * for the whole thing before their text was even answered, and a multi-image
 * album could blow straight past the webhook's maxDuration (killed function,
 * no reply at all).
 *
 * `onProcessed` fires after classification with the created/updated rows —
 * used to send the customer a category-aware confirmation ("төлбөрийн баримт
 * хүлээн авлаа") once the system actually knows what arrived.
 */
export function scheduleCustomerImageProcessing(input: {
  platform: Platform;
  senderId: string;
  pageId: string;
  urls: string[];
  trace?: { requestId?: string; correlationId?: string };
  onProcessed?: (docs: CustomerDocument[]) => Promise<void>;
}): void {
  const work = (async () => {
    const docs = await processCustomerImageAttachments(input);
    if (docs.length > 0 && input.onProcessed) {
      await input.onProcessed(docs);
    }
  })().catch((error) => {
    logWarn("customer_documents.scheduled_processing_failed", {
      requestId: input.trace?.requestId,
      correlationId: input.trace?.correlationId,
      senderHash: hashIdentifier(input.senderId),
      classification: classifyError(error),
      message: error instanceof Error ? error.message : String(error),
    });
  });
  try {
    waitUntil(work);
  } catch {
    // Not running on Vercel (tests, local node) — detached execution is fine.
    void work;
  }
}

export function scheduleCustomerAttachmentProcessing(input: {
  platform: Platform;
  senderId: string;
  pageId: string;
  imageUrls: string[];
  files: FileAttachmentInput[];
  trace?: { requestId?: string; correlationId?: string };
  onProcessed?: (docs: CustomerDocument[]) => Promise<void>;
}): void {
  const work = (async () => {
    const [imageDocs, fileDocs] = await Promise.all([
      processCustomerImageAttachments({
        platform: input.platform,
        senderId: input.senderId,
        pageId: input.pageId,
        urls: input.imageUrls,
        trace: input.trace,
      }),
      processCustomerFileAttachments({
        platform: input.platform,
        senderId: input.senderId,
        pageId: input.pageId,
        files: input.files,
        trace: input.trace,
      }),
    ]);
    const docs = [...imageDocs, ...fileDocs];
    if (docs.length > 0 && input.onProcessed) {
      await input.onProcessed(docs);
    }
  })().catch((error) => {
    logWarn("customer_documents.scheduled_attachment_processing_failed", {
      requestId: input.trace?.requestId,
      correlationId: input.trace?.correlationId,
      senderHash: hashIdentifier(input.senderId),
      classification: classifyError(error),
      message: error instanceof Error ? error.message : String(error),
    });
  });
  try {
    waitUntil(work);
  } catch {
    void work;
  }
}

export async function listCustomerDocuments(options?: {
  senderId?: string;
  status?: CustomerDocumentStatus | "all";
  category?: CustomerDocumentCategory | "all";
  dateFrom?: string;
  dateTo?: string;
  deleted?: boolean;
  limit?: number;
  offset?: number;
  search?: string;
}) {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  await applySensitiveRetentionPolicy();
  const where: string[] = [];
  const values: unknown[] = [];
  where.push(options?.deleted ? `retention_hidden_at IS NOT NULL` : `retention_hidden_at IS NULL`);
  if (options?.senderId?.trim()) {
    values.push(options.senderId.trim());
    where.push(`d.sender_id = $${values.length}`);
  }
  if (options?.status && options.status !== "all") {
    values.push(normalizeStatus(options.status));
    where.push(`d.status = $${values.length}`);
  }
  if (options?.category && options.category !== "all") {
    values.push(options.category);
    where.push(`d.category = $${values.length}`);
  }
  if (options?.dateFrom?.trim()) {
    values.push(options.dateFrom.trim());
    where.push(`COALESCE(d.received_at,d.created_at) >= $${values.length}::date`);
  }
  if (options?.dateTo?.trim()) {
    values.push(options.dateTo.trim());
    where.push(`COALESCE(d.received_at,d.created_at) < ($${values.length}::date + INTERVAL '1 day')`);
  }
  if (options?.search?.trim()) {
    values.push(`%${options.search.trim().slice(0, 120)}%`);
    where.push(`(d.sender_id ILIKE $${values.length} OR s.display_name ILIKE $${values.length}
      OR d.extracted_json::text ILIKE $${values.length} OR d.category ILIKE $${values.length}
      OR d.matched_trip_id ILIKE $${values.length} OR p.customer_name ILIKE $${values.length}
      OR p.trip_name ILIKE $${values.length} OR p.amount::text ILIKE $${values.length})`);
  }
  const limit = Math.min(Math.max(Math.trunc(options?.limit || 100), 1), 300);
  const offset = Math.max(Math.trunc(options?.offset || 0), 0);
  values.push(limit);
  values.push(offset);
  const result = await queryNeon<CustomerDocument>(
    `
      SELECT
        d.*,
        p.status AS matched_payment_status,
        p.amount AS matched_payment_amount,
        p.customer_name AS matched_payment_customer_name,
        p.trip_name AS matched_payment_trip_name
      FROM travel_customer_documents d
      LEFT JOIN travel_payments p ON p.id = d.matched_payment_id
      LEFT JOIN travel_senders s ON s.sender_id = d.sender_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY COALESCE(d.received_at,d.created_at) DESC, d.id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}
    `,
    values,
  );
  return result?.rows || [];
}

export async function deleteCustomerDocument(id: number, actor = "admin") {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  const before = await queryNeon<CustomerDocument>(
    `SELECT * FROM travel_customer_documents WHERE id = $1 LIMIT 1`,
    [id],
  );
  const current = before?.rows?.[0];
  if (!current) return false;
  const result = await queryNeon(
    `
      UPDATE travel_customer_documents
      SET
        status = 'ignored',
        retention_hidden_at = NOW(),
        reviewed_at = COALESCE(reviewed_at, NOW()),
        updated_at = NOW()
      WHERE id = $1
    `,
    [id],
  );
  const ok = (result?.rowCount ?? 0) > 0;
  if (ok) {
    await writeDocumentAudit({
      documentId: id,
      action: "deleted_from_inbox",
      actor,
      before: current,
      after: { retention_hidden_at: "now", status: "ignored" },
    });
  }
  return ok;
}

export async function restoreCustomerDocument(id: number, actor = "admin") {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  const before = await queryNeon<CustomerDocument>(
    `SELECT * FROM travel_customer_documents WHERE id = $1 LIMIT 1`,
    [id],
  );
  const current = before?.rows?.[0];
  if (!current) return false;
  const result = await queryNeon(
    `
      UPDATE travel_customer_documents
      SET
        retention_hidden_at = NULL,
        status = CASE WHEN status = 'ignored' THEN 'needs_review' ELSE status END,
        updated_at = NOW()
      WHERE id = $1 AND purged_at IS NULL AND storage_delete_status <> 'pending'
    `,
    [id],
  );
  const ok = (result?.rowCount ?? 0) > 0;
  if (ok) {
    await writeDocumentAudit({
      documentId: id,
      action: "restored_to_inbox",
      actor,
      before: current,
      after: { retention_hidden_at: null },
    });
  }
  return ok;
}

export async function updateCustomerDocumentStatus(
  id: number,
  status: CustomerDocumentStatus,
  actor = "admin",
) {
  const ready = await ensureTravelSchema();
  if (!ready) return false;
  const before = await queryNeon<CustomerDocument>(
    `SELECT * FROM travel_customer_documents WHERE id = $1 LIMIT 1`,
    [id],
  );
  const nextStatus = normalizeStatus(status);
  const result = await queryNeon(
    `
      UPDATE travel_customer_documents
      SET
        status = $2,
        reviewed_at = CASE WHEN $2 IN ('verified', 'reviewed', 'ignored', 'duplicate', 'attached_to_booking') THEN NOW() ELSE reviewed_at END,
        updated_at = NOW()
      WHERE id = $1
    `,
    [id, nextStatus],
  );
  const ok = (result?.rowCount ?? 0) > 0;
  if (ok) {
    await writeDocumentAudit({
      documentId: id,
      action: "status_changed",
      actor,
      before: before?.rows?.[0] || {},
      after: { status: nextStatus },
    });
  }
  return ok;
}

export async function updateCustomerDocument(input: {
  id: number;
  status?: CustomerDocumentStatus;
  extractedJson?: Record<string, unknown>;
  matchedTripId?: string | null;
  matchedPaymentId?: number | null;
  actor?: string;
}) {
  const ready = await ensureTravelSchema();
  if (!ready) return null;
  const before = await queryNeon<CustomerDocument>(
    `SELECT * FROM travel_customer_documents WHERE id = $1 LIMIT 1`,
    [input.id],
  );
  const current = before?.rows?.[0];
  if (!current) return null;
  const nextStatus = input.status ? normalizeStatus(input.status) : current.status;
  const nextExtracted = input.extractedJson || current.extracted_json || {};
  const confidence = readNumber(nextExtracted.confidence ?? current.confidence);
  const result = await queryNeon<CustomerDocument>(
    `
      UPDATE travel_customer_documents
      SET
        status = $2,
        extracted_json = $3::jsonb,
        confidence = $4,
        matched_trip_id = $5,
        matched_payment_id = $6,
        reviewed_at = CASE WHEN $2 IN ('verified', 'reviewed', 'ignored', 'duplicate', 'attached_to_booking') THEN NOW() ELSE reviewed_at END,
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `,
    [
      input.id,
      nextStatus,
      JSON.stringify(nextExtracted),
      confidence,
      input.matchedTripId === undefined ? current.matched_trip_id : input.matchedTripId,
      input.matchedPaymentId === undefined ? current.matched_payment_id : input.matchedPaymentId,
    ],
  );
  const updated = result?.rows?.[0] ?? null;
  if (updated) {
    await writeDocumentAudit({
      documentId: input.id,
      action: "document_updated",
      actor: input.actor || "admin",
      before: current,
      after: updated,
    });
  }
  return updated;
}

export async function getCustomerDocumentStats() {
  const ready = await ensureTravelSchema();
  if (!ready) {
    return { unreviewed_count: 0, by_category: [] as Array<{ category: string; count: number }> };
  }
  await applySensitiveRetentionPolicy();
  const [unreviewed, byCategory] = await Promise.all([
    queryNeon<{ count: string }>(
      `
        SELECT COUNT(*)::text AS count
        FROM travel_customer_documents
        WHERE status = 'needs_review'
          AND retention_hidden_at IS NULL
      `,
    ),
    queryNeon<{ category: string; count: string }>(
      `
        SELECT category, COUNT(*)::text AS count
        FROM travel_customer_documents
        WHERE status = 'needs_review'
          AND retention_hidden_at IS NULL
        GROUP BY category
        ORDER BY count DESC
      `,
    ),
  ]);
  return {
    unreviewed_count: Number(unreviewed?.rows?.[0]?.count || 0),
    by_category: (byCategory?.rows || []).map((row) => ({
      category: row.category,
      count: Number(row.count || 0),
    })),
  };
}

function compactValue(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) return value.map(compactValue).filter(Boolean).join(", ");
  if (typeof value === "object") return "";
  return String(value).trim();
}

export function summarizeCustomerDocumentForMemory(doc: CustomerDocument): string {
  const data = doc.extracted_json || {};
  const payment = data.payment && typeof data.payment === "object"
    ? (data.payment as Record<string, unknown>)
    : {};
  const booking = data.booking && typeof data.booking === "object"
    ? (data.booking as Record<string, unknown>)
    : {};
  const trip = data.trip && typeof data.trip === "object"
    ? (data.trip as Record<string, unknown>)
    : {};
  if (doc.category === "payment_screenshot") {
    const amount = [compactValue(payment.amount), compactValue(payment.currency)]
      .filter(Boolean)
      .join(" ");
    const date = compactValue(payment.date);
    const phone = compactValue(payment.phone);
    const matchedTrip = data.trip_match && typeof data.trip_match === "object"
      ? compactValue((data.trip_match as Record<string, unknown>).route_name)
      : "";
    return [
      "payment receipt sent",
      amount,
      date,
      phone ? `phone ${phone}` : "",
      matchedTrip ? `trip: ${matchedTrip}` : "",
    ]
      .filter(Boolean)
      .join(" - ");
  }
  if (doc.category === "booking_code") {
    // The memory summary is injected into EVERY AI prompt — a raw code there
    // can be echoed back to anyone in the chat. The bot only needs to know a
    // code exists (staff see the full value in the admin tab); a masked
    // suffix is enough to disambiguate "which code" in conversation.
    const code = compactValue(booking.code);
    const maskedCode = code.length > 3 ? `•••${code.slice(-3)}` : code ? "•••" : "";
    const tripName = compactValue(booking.trip_name);
    return [
      "booking/passcode image sent",
      maskedCode ? `code ending ${maskedCode}` : "",
      tripName,
    ]
      .filter(Boolean)
      .join(" - ");
  }
  if (doc.category === "passport") {
    return "passport image sent - staff review required";
  }
  if (doc.category === "travel_document") {
    return "travel document image sent - staff review required";
  }
  if (doc.category === "trip_screenshot") {
    const matchedTrip = data.trip_match && typeof data.trip_match === "object"
      ? compactValue((data.trip_match as Record<string, unknown>).route_name)
      : "";
    const title = compactValue(trip.title);
    const destination = compactValue(trip.destination);
    const summary = compactValue(data.summary);
    return [
      "trip screenshot sent",
      matchedTrip ? `matched our trip: ${matchedTrip}` : title || destination || summary,
    ]
      .filter(Boolean)
      .join(" - ");
  }
  return compactValue(data.summary) || "image attachment sent";
}

export type DocumentSenderSummary = {
  sender_id: string;
  platform: string;
  display_name: string;
  total: number;
  needs_review: number;
  last_at: string;
  by_category: Record<CustomerDocumentCategory, number>;
  /** Numbers the customer left (documentSenderPhones.ts); empty when they left none. */
  phones: string[];
};

/**
 * Person-first view: who has sent documents, what kinds, and how many still
 * need review — so staff browse by customer instead of scrolling a flat feed.
 */
export async function listDocumentSenders(options?: {
  dateFrom?: string;
  dateTo?: string;
  deleted?: boolean;
  limit?: number;
  offset?: number;
  search?: string;
}): Promise<DocumentSenderSummary[]> {
  const ready = await ensureTravelSchema();
  if (!ready) return [];
  await applySensitiveRetentionPolicy();
  const where: string[] = [options?.deleted ? `d.retention_hidden_at IS NOT NULL` : `d.retention_hidden_at IS NULL`];
  const values: unknown[] = [];
  if (options?.dateFrom?.trim()) {
    values.push(options.dateFrom.trim());
    where.push(`COALESCE(d.received_at,d.created_at) >= $${values.length}::date`);
  }
  if (options?.dateTo?.trim()) {
    values.push(options.dateTo.trim());
    where.push(`COALESCE(d.received_at,d.created_at) < ($${values.length}::date + INTERVAL '1 day')`);
  }
  if (options?.search?.trim()) {
    values.push(`%${options.search.trim().slice(0, 120)}%`);
    where.push(`(d.sender_id ILIKE $${values.length} OR s.display_name ILIKE $${values.length})`);
  }
  const limit = Math.min(Math.max(Math.trunc(options?.limit || 101), 1), 300);
  const offset = Math.max(Math.trunc(options?.offset || 0), 0);
  values.push(limit, offset);
  const result = await queryNeon<{
    sender_id: string;
    platform: string;
    display_name: string | null;
    total: string;
    needs_review: string;
    last_at: string;
    passports: string;
    travel_docs: string;
    booking_codes: string;
    trip_screenshots: string;
    payments: string;
    others: string;
  }>(
    `
      SELECT
        d.sender_id,
        MAX(d.platform) AS platform,
        COALESCE(MAX(NULLIF(s.display_name, '')), MAX(d.extracted_json->>'booked_as'), '') AS display_name,
        COUNT(*)::text AS total,
        COUNT(*) FILTER (WHERE d.status = 'needs_review')::text AS needs_review,
        MAX(COALESCE(d.received_at,d.created_at))::text AS last_at,
        COUNT(*) FILTER (WHERE d.category = 'passport')::text AS passports,
        COUNT(*) FILTER (WHERE d.category = 'travel_document')::text AS travel_docs,
        COUNT(*) FILTER (WHERE d.category = 'booking_code')::text AS booking_codes,
        COUNT(*) FILTER (WHERE d.category = 'trip_screenshot')::text AS trip_screenshots,
        COUNT(*) FILTER (WHERE d.category = 'payment_screenshot')::text AS payments,
        COUNT(*) FILTER (WHERE d.category = 'other')::text AS others
      FROM travel_customer_documents d
      LEFT JOIN travel_senders s ON s.sender_id = d.sender_id
      WHERE ${where.join(" AND ")}
      GROUP BY d.sender_id
      ORDER BY MAX(COALESCE(d.received_at,d.created_at)) DESC, d.sender_id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}
    `,
    values,
  );
  // Customers who only sent photos or voice notes never had their name looked up;
  // fill the missing ones now (stored, so each is asked once), within a few seconds.
  const rows = result?.rows || [];
  const nameless = rows.filter((row) => !row.display_name && (row.platform || "facebook") === "facebook").slice(0, 20);
  if (nameless.length) {
    await Promise.race([
      Promise.all(nameless.map(async (row) => { row.display_name = await fillSenderName(row.sender_id).catch(() => ""); })),
      new Promise((resolve) => setTimeout(resolve, 6000)),
    ]);
  }
  const phones = await phonesForSenders(rows.map((row) => row.sender_id)).catch(() => new Map<string, string[]>());
  return rows.map((row) => ({
    sender_id: row.sender_id,
    platform: row.platform || "facebook",
    display_name: row.display_name || "",
    phones: phones.get(row.sender_id) || [],
    total: Number(row.total || 0),
    needs_review: Number(row.needs_review || 0),
    last_at: row.last_at,
    by_category: {
      passport: Number(row.passports || 0),
      travel_document: Number(row.travel_docs || 0),
      booking_code: Number(row.booking_codes || 0),
      trip_screenshot: Number(row.trip_screenshots || 0),
      payment_screenshot: Number(row.payments || 0),
      other: Number(row.others || 0),
    },
  }));
}

export async function getCustomerDocumentMemoryText(senderId: string): Promise<string> {
  const docs = await listCustomerDocuments({ senderId, status: "all", limit: 10 });
  const important = docs
    .filter((doc) => doc.status !== "ignored")
    .map((doc) => summarizeCustomerDocumentForMemory(doc))
    .filter(Boolean);
  if (important.length === 0) return "";
  return [
    "Important customer attachments:",
    ...Array.from(new Set(important)).slice(0, 8).map((line) => `- ${line}`),
  ].join("\n");
}
