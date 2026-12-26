/**
 * One thing a customer sent, as a card in admin «Ирсэн зургууд».
 *
 * A paper (passport, receipt, booking code, travel document) is a row: the photo on the left, and on the
 * right what staff copy from it into their own sheet, each line copied with one click. For a passport
 * that is surname, given name, register number and passport number. A picture (a trip poster, any other
 * photo) keeps the photo on top, shown whole, with its read fields under it; those copy the same way.
 * The long «Товч» sentence that repeated the fields is gone from the passport card.
 */
import { useState, type ReactNode } from "react";
import { Badge, Button, Card, Icons, Spinner, cx } from "@/components/ui";
import type { CustomerDocument, CustomerDocumentCategory } from "@/lib/adminTypes";
import { formatTime } from "@/lib/adminUtils";
import { passportCopyLine, passportExpiry, passportFields, passportNeedsReread, type PassportFields } from "@/lib/passportFields";
import { DocumentPreview, documentKind } from "./CustomerDocumentPreview";

export const DOCUMENT_CATEGORY_LABELS: Record<CustomerDocumentCategory, string> = {
  payment_screenshot: "Төлбөрийн баримт",
  passport: "Паспорт",
  booking_code: "Захиалгын код",
  trip_screenshot: "Аяллын screenshot",
  travel_document: "Бичиг баримт",
  other: "Бусад",
};

export const DOCUMENT_CATEGORY_SHORT_LABELS: Record<CustomerDocumentCategory, string> = {
  payment_screenshot: "Төлбөр",
  passport: "Паспорт",
  booking_code: "Код",
  trip_screenshot: "Аялал",
  travel_document: "Баримт",
  other: "Бусад",
};

export const DOCUMENT_CATEGORY_ICONS: Record<CustomerDocumentCategory, string> = {
  payment_screenshot: "💰",
  passport: "🛂",
  booking_code: "🔑",
  trip_screenshot: "🧭",
  travel_document: "📄",
  other: "📎",
};

export const DOCUMENT_CATEGORY_ORDER: CustomerDocumentCategory[] = [
  "payment_screenshot",
  "passport",
  "booking_code",
  "trip_screenshot",
  "travel_document",
  "other",
];

/** Kinds whose read fields matter more than the picture: their card has the photo at the side. */
const PAPER_KINDS: CustomerDocumentCategory[] = ["passport", "payment_screenshot", "booking_code", "travel_document"];
export const isPaperKind = (category: CustomerDocumentCategory) => PAPER_KINDS.includes(category);

export function documentCategory(category: CustomerDocumentCategory): CustomerDocumentCategory {
  return DOCUMENT_CATEGORY_ORDER.includes(category) ? category : "other";
}

export function compactValue(value: unknown): string {
  if (value == null) return "";
  if (Array.isArray(value)) {
    return value.map(compactValue).filter(Boolean).join(", ");
  }
  if (typeof value === "object") return "";
  return String(value).trim();
}

/** "11860000.00 MNT" → "11,860,000₮"; non-MNT currencies keep their code. */
function formatAmount(amount: unknown, currency?: unknown): string {
  const raw = compactValue(amount);
  if (!raw) return "";
  const cur = compactValue(currency).toUpperCase();
  const n = parseFloat(raw.replace(/[\s,]/g, ""));
  if (!Number.isFinite(n)) return [raw, cur].filter(Boolean).join(" ");
  const formatted = n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (!cur || cur === "MNT" || cur === "₮") return `${formatted}₮`;
  return `${formatted} ${cur}`;
}

function tripMatchName(doc: CustomerDocument): string {
  const match = doc.extracted_json?.trip_match;
  if (!match || typeof match !== "object") return "";
  return compactValue((match as Record<string, unknown>).route_name);
}

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/** The one fact the agency cares about first, per document kind. */
function documentTitle(doc: CustomerDocument): string {
  const data = doc.extracted_json || {};
  const category = documentCategory(doc.category);
  if (category === "payment_screenshot") {
    const payment = record(data.payment);
    return formatAmount(payment.amount, payment.currency) || compactValue(data.summary) || "Төлбөрийн баримт";
  }
  if (category === "passport") return passportFields(data).fullName || "Паспортын зураг";
  if (category === "booking_code") {
    const booking = record(data.booking);
    return compactValue(booking.code) || compactValue(booking.trip_name) || "Захиалгын код";
  }
  if (category === "trip_screenshot") {
    const trip = record(data.trip);
    return tripMatchName(doc) || compactValue(trip.title) || compactValue(trip.destination) || "Аяллын screenshot";
  }
  if (category === "travel_document") {
    return compactValue(data.summary) || compactValue(data.visible_text) || "Бичиг баримт";
  }
  return compactValue(data.summary) || compactValue(record(data.booking).trip_name) || "Зураг";
}

/** `extra`: the reader's own sentence and raw page text, shown only when the card is opened. */
type Row = { label: string; value: string; mono?: boolean; extra?: boolean };

/** The read fields of every kind except a passport; the field already used as the title is left out. */
function extractedRows(doc: CustomerDocument, title: string): Row[] {
  const data = doc.extracted_json || {};
  const category = documentCategory(doc.category);
  const rows: Row[] = [];
  const add = (label: string, value: unknown, mono = false) => {
    const text = compactValue(value);
    if (text && text !== title) rows.push({ label, value: text, mono });
  };
  const passport = passportFields(data);
  add("Нэр", passport.fullName);
  add("Паспорт №", passport.passportNumber, true);
  add("Төрсөн огноо", passport.birthDate);
  add("Дуусах огноо", passport.expiryDate);
  const trip = record(data.trip);
  add("Аялал", trip.title);
  add("Чиглэл", trip.destination);
  add("Огноо", trip.departure_dates);
  add("Үнэ", trip.price_text);
  const payment = record(data.payment);
  if (category !== "payment_screenshot") add("Дүн", formatAmount(payment.amount, payment.currency));
  add("Илгээгч", payment.sender_name);
  add("Утас (гүйлгээ)", payment.phone, true);
  add("Гүйлгээний утга", payment.description);
  add("Журнал №", payment.reference, true);
  add("Төлсөн огноо", payment.date);
  const booking = record(data.booking);
  add("Код", booking.code, true);
  add("Аяллын нэр", booking.trip_name);
  add("Зорчигч", booking.traveler_name);
  add("Утас", booking.phone, true);
  add("Тэмдэглэл", booking.notes);
  const facts = rows.length;
  add("Товч", data.summary);
  add("Уншигдсан текст", data.visible_text);
  return rows.map((row, index) => ({ ...row, extra: facts > 0 && index >= facts }));
}

const PAYMENT_STATUS_LABELS = {
  pending: "Хүлээгдэж байна",
  paid: "Төлсөн",
  expired: "Хугацаа дууссан",
  cancelled: "Цуцлагдсан",
} as const;

const PAYMENT_STATUS_TONE = {
  pending: "warning",
  paid: "success",
  expired: "neutral",
  cancelled: "danger",
} as const;

/** Clipboard write that also works where the page is not allowed the modern call (an old browser, http). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const done = document.execCommand("copy");
      area.remove();
      return done;
    } catch {
      return false;
    }
  }
}

/**
 * A read field: the whole line is the copy button, and the mark at its end turns into a tick once copied.
 * The value is shown in full, on a second line when it needs one; `stacked` puts the label above it (long
 * texts of a receipt in a narrow card), and `clamp` shortens those until the card is opened.
 */
export function CopyRow({ label, value, mono = false, stacked = false, clamp = false }: {
  label: string; value: string; mono?: boolean; stacked?: boolean; clamp?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const labelClass = cx("shrink-0 text-xs text-ink-muted", stacked ? "leading-4" : "w-16 leading-5");
  if (!value) {
    return (
      <div className="flex gap-1.5 px-1.5 py-1">
        <span className={labelClass}>{label}</span>
        <span className="text-sm leading-5 text-ink-muted" title="Зурагнаас уншигдаагүй. «Засах» дээр дарж гараар бичиж болно.">—</span>
      </div>
    );
  }
  const copy = async () => {
    if (!(await copyText(value))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };
  return (
    <button
      type="button"
      onClick={() => void copy()}
      title={`${label} хуулах`}
      className="group flex w-full items-start gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-surface-sunken"
    >
      <span className={cx("flex min-w-0 flex-1", stacked ? "flex-col" : "gap-1.5")}>
        <span className={labelClass}>{label}</span>
        <span className={cx("min-w-0 flex-1 wrap-break-word text-sm font-semibold leading-5 text-ink", mono && "font-mono tracking-tight", clamp && "line-clamp-3")}>
          {value}
        </span>
      </span>
      <span className={cx("mt-0.5 shrink-0", copied ? "text-success" : "text-ink-subtle group-hover:text-brand")}>
        {copied ? <Icons.check size={14} /> : <Icons.copy size={14} />}
      </span>
    </button>
  );
}

/** Surname, name, register and passport number copied together as one line; says which of them is missing. */
function CopyPassportLine({ fields }: { fields: PassportFields }) {
  const [copied, setCopied] = useState(false);
  const line = passportCopyLine(fields);
  if (!line) return null;
  const missing = [!fields.fullName && "нэр", !fields.registerNumber && "регистр", !fields.passportNumber && "паспорт №"].filter(Boolean);
  const copy = async () => {
    if (!(await copyText(line))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };
  return (
    <button
      type="button"
      onClick={() => void copy()}
      title={line}
      className="mx-1.5 my-1 inline-flex items-center gap-1.5 self-start rounded-md bg-brand-soft px-2.5 py-1.5 text-left text-xs font-semibold text-brand transition-colors hover:text-brand-hover active:scale-95"
    >
      {copied ? <Icons.check size={14} /> : <Icons.copy size={14} />}
      {copied ? "Хуулагдлаа" : `Нэг мөрөөр хуулах${missing.length ? ` (${missing.join(", ")} дутуу)` : ""}`}
    </button>
  );
}

function CardAction({ label, onClick, danger = false, children }: { label: string; onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cx(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors active:scale-95",
        danger ? "hover:bg-danger-soft hover:text-danger" : "hover:bg-surface-sunken hover:text-brand",
      )}
    >
      {children}
    </button>
  );
}

/**
 * A passport must outlast the trip by six months at most borders: say so when it will not. A date that was
 * only read by eye is not called expired (old reads took a wrong year): staff are asked to check the photo.
 */
function expiryNote(fields: PassportFields): { tone: "danger" | "warning"; text: string } | null {
  const state = passportExpiry(fields);
  if (!state) return null;
  if (!fields.expiryVerified) return { tone: "warning", text: "Дуусах огноог шалгах" };
  return state === "expired" ? { tone: "danger", text: "Хугацаа дууссан" } : { tone: "warning", text: "6 сараас бага хүчинтэй" };
}

const VISIBLE_DETAIL_ROWS = 5;

export function DocumentCard({
  doc,
  busyId,
  onEdit,
  onDelete,
  onRestore,
  onPurge,
  onRetry,
  onReread,
  onOpenPerson,
  onZoom,
  senderLabel,
  showSender,
  showDeleted,
}: {
  doc: CustomerDocument;
  onZoom: (url: string) => void;
  busyId: number | null;
  onEdit: (doc: CustomerDocument) => void;
  onDelete: (doc: CustomerDocument) => void;
  onRestore: (doc: CustomerDocument) => void;
  onPurge: (doc: CustomerDocument) => void;
  onRetry: (doc: CustomerDocument) => void;
  /** Reads the photo once more for a passport's missing fields (one model call, once per passport). */
  onReread?: (doc: CustomerDocument) => void;
  onOpenPerson?: (senderId: string) => void;
  senderLabel?: string;
  showSender: boolean;
  showDeleted: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const category = documentCategory(doc.category);
  const title = documentTitle(doc);
  const passport = category === "passport" ? passportFields(doc.extracted_json) : null;
  const rows = passport ? [] : extractedRows(doc, title);
  const visibleRows = expanded ? rows : rows.filter((row) => !row.extra).slice(0, VISIBLE_DETAIL_ROWS);
  const hiddenRowCount = rows.length - visibleRows.length;
  const matchedTrip = tripMatchName(doc);
  const busy = busyId === doc.id;
  const side = isPaperKind(category) && documentKind(doc) === "image";
  const expiry = passport ? expiryNote(passport) : null;
  // Offered while a copy field is empty and the photo has not been re-read yet.
  const canReread = Boolean(passport && onReread && !showDeleted && !busy && documentKind(doc) === "image" && doc.stored_url
    && passportNeedsReread(doc.extracted_json));

  const actions = busy ? (
    <Spinner className="mx-2 h-4 w-4 text-brand" />
  ) : showDeleted && doc.purged_at ? (
    <span className="px-1.5 text-xs text-ink-muted">Файл бүр мөсөн устгагдсан</span>
  ) : showDeleted ? (
    <>
      <Button size="sm" variant="success" onClick={() => onRestore(doc)}>
        <Icons.refresh size={14} />
        Сэргээх
      </Button>
      <CardAction
        danger
        label={doc.storage_delete_status === "failed" ? "Файлыг устгаж чадаагүй — дахин оролдох" : "Бүр мөсөн устгах (сэргээх боломжгүй)"}
        onClick={() => onPurge(doc)}
      >
        <Icons.trash size={15} />
      </CardAction>
    </>
  ) : (
    <>
      <CardAction label="Засах" onClick={() => onEdit(doc)}>
        <Icons.edit size={15} />
      </CardAction>
      <CardAction danger label="Устгах (сэргээх боломжтой)" onClick={() => onDelete(doc)}>
        <Icons.trash size={15} />
      </CardAction>
    </>
  );

  const body = (
    <div className="flex min-w-0 flex-1 flex-col p-2.5">
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0 pl-1.5 pt-1">
          {/* A passport's name is its first copy lines below; every other kind has its one fact as the title. */}
          {!passport && (
            <p className={cx("wrap-break-word line-clamp-2 text-[15px] font-bold leading-5 text-ink", category === "payment_screenshot" && "font-mono tracking-tight")} title={title}>
              {title}
            </p>
          )}
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted">
            <span>
              {DOCUMENT_CATEGORY_ICONS[category]} {DOCUMENT_CATEGORY_LABELS[category]}
            </span>
            <span aria-hidden="true">·</span>
            <span>{formatTime(doc.received_at || doc.created_at)}</span>
            {doc.retention_hidden_at && (
              <>
                <span aria-hidden="true">·</span>
                <span>Архивласан</span>
              </>
            )}
            {doc.matched_payment_id && (
              <>
                <span aria-hidden="true">·</span>
                <span>Төлбөр #{doc.matched_payment_id}</span>
              </>
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center">{actions}</div>
      </div>

      {doc.ingest_status === "failed" && !showDeleted && (
        <div className="mt-2 pl-1.5">
          <Button size="sm" variant="secondary" onClick={() => onRetry(doc)}>
            <Icons.refresh size={14} /> Дахин татах
          </Button>
        </div>
      )}

      {(doc.matched_payment_status || matchedTrip || expiry || Boolean(passport?.doubts.length)) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-1.5">
          {doc.matched_payment_status && (
            <Badge tone={PAYMENT_STATUS_TONE[doc.matched_payment_status]}>
              {PAYMENT_STATUS_LABELS[doc.matched_payment_status]}
              {typeof doc.matched_payment_amount === "number" && `${doc.matched_payment_amount.toLocaleString("en-US")}₮` !== title ? ` · ${doc.matched_payment_amount.toLocaleString("en-US")}₮` : ""}
            </Badge>
          )}
          {matchedTrip && <Badge tone="success">✈️ {matchedTrip}</Badge>}
          {expiry && <Badge tone={expiry.tone}>{expiry.text}</Badge>}
          {passport?.doubts.includes("register") && <Badge tone="warning">Регистрийг зургаас шалгах</Badge>}
          {passport?.doubts.includes("number") && <Badge tone="warning">Паспорт №-ыг зургаас шалгах</Badge>}
        </div>
      )}

      <div className="mt-1.5">
        {passport ? (
          <>
            {passport.surname && passport.givenName ? (
              <>
                <CopyRow label="Овог" value={passport.surname} />
                <CopyRow label="Нэр" value={passport.givenName} />
              </>
            ) : (
              <CopyRow label="Овог нэр" value={passport.fullName} />
            )}
            <CopyRow label="Регистр" value={passport.registerNumber} mono />
            <CopyRow label="Паспорт №" value={passport.passportNumber} mono />
            <CopyPassportLine fields={passport} />
            {passport.birthDate && <CopyRow label="Төрсөн" value={passport.birthDate} />}
            {passport.expiryDate && <CopyRow label="Дуусах" value={passport.expiryDate} />}
            {canReread && (
              <button
                type="button"
                onClick={() => onReread?.(doc)}
                title="Зургийг AI-аар дахин уншуулж овог, нэр, регистрийг нөхнө. Нэг паспортыг нэг л удаа."
                className="ml-1.5 mt-1 inline-flex items-center gap-1.5 rounded text-xs font-semibold text-brand hover:text-brand-hover"
              >
                <Icons.refresh size={13} /> Зургаас дахин унших
              </button>
            )}
          </>
        ) : rows.length === 0 ? (
          <p className="mx-2 rounded-md bg-surface-sunken px-2.5 py-2 text-xs text-ink-muted">
            Уншигдсан талбар алга — «Засах» дээр дараад гараар нөхөж болно.
          </p>
        ) : (
          <>
            {visibleRows.map((row) => (
              <CopyRow key={row.label} label={row.label} value={row.value} mono={row.mono} stacked clamp={!expanded} />
            ))}
            {hiddenRowCount > 0 && (
              <button type="button" onClick={() => setExpanded(true)} className="ml-1.5 rounded text-xs font-medium text-brand hover:text-brand-hover">
                Дэлгэрэнгүй · {hiddenRowCount}
              </button>
            )}
            {expanded && (
              <button type="button" onClick={() => setExpanded(false)} className="ml-1.5 rounded text-xs font-medium text-ink-muted hover:text-ink">
                Хураах
              </button>
            )}
          </>
        )}
      </div>

      {showSender && (
        <button
          type="button"
          onClick={() => onOpenPerson?.(doc.sender_id)}
          className="mt-2 self-start rounded pl-1.5 text-xs font-medium text-brand hover:text-brand-hover"
        >
          {senderLabel || "Нэргүй хэрэглэгч"} — бүх зураг →
        </button>
      )}
    </div>
  );

  // A voice message has nothing to read or copy: the player, when it came, and the bin, in one row.
  if (documentKind(doc) === "audio") {
    return (
      <Card className="px-2 py-1.5">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1"><DocumentPreview doc={doc} onZoom={onZoom} /></div>
          <span className="shrink-0 text-xs text-ink">{formatTime(doc.received_at || doc.created_at)}</span>
          <div className="flex shrink-0 items-center">
            {busy || showDeleted ? actions : <CardAction danger label="Устгах (сэргээх боломжтой)" onClick={() => onDelete(doc)}><Icons.trash size={15} /></CardAction>}
          </div>
        </div>
        {showSender && (
          <button type="button" onClick={() => onOpenPerson?.(doc.sender_id)} className="rounded pl-1.5 text-xs font-medium text-brand hover:text-brand-hover">
            🎤 {senderLabel || "Нэргүй хэрэглэгч"} — бүх зураг →
          </button>
        )}
      </Card>
    );
  }
  if (side) {
    return (
      <Card className="flex flex-col overflow-hidden p-0 sm:flex-row">
        <div className="h-44 w-full shrink-0 sm:h-auto sm:w-32">
          <DocumentPreview doc={doc} onZoom={onZoom} side />
        </div>
        {body}
      </Card>
    );
  }
  return (
    <Card className="flex flex-col overflow-hidden p-0">
      <DocumentPreview doc={doc} onZoom={onZoom} />
      {body}
    </Card>
  );
}
