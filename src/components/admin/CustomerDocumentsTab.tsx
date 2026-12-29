import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Card,
  EmptyState,
  IconButton,
  Icons,
  Input,
  Modal,
  Select,
  Spinner,
  cx,
  Textarea,
  useToast,
} from "@/components/ui";
import { TabHeader } from "./AdminShared";
import { ConsentAlarm, ConsentBadge } from "./ConsentAlarm";
import type {
  CustomerDocument,
  CustomerDocumentCategory,
  DocumentSenderSummary,
} from "@/lib/adminTypes";
import { formatTime } from "@/lib/adminUtils";
import { childrenWithoutFather } from "@/lib/guardianConsent";
import { passportCopyLines, passportFields, passportNeedsReread, passportSheetLine } from "@/lib/passportFields";
import { onePerPassport } from "@/lib/photoFiles";
import { documentKind, PhotoLightbox } from "./CustomerDocumentPreview";
import { LeavingList } from "./LeavingList";
import { PersonDelete, type PersonToDelete } from "./PersonDelete";
import { PhotoCopy } from "./PhotoCopy";
import { useStored } from "./useStored";
import {
  DOCUMENT_CATEGORY_ICONS,
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_CATEGORY_ORDER,
  DOCUMENT_CATEGORY_SHORT_LABELS,
  DocumentCard,
  compactValue,
  copyText,
  documentCategory,
  isPaperKind,
  record,
} from "./CustomerDocumentCard";

/** "Нэргүй хэрэглэгч" while Facebook has not given a name (the page asks for it on load). */
function senderTitle(input: { display_name: string; sender_id: string }) {
  return input.display_name || "Нэргүй хэрэглэгч";
}

function idTail(senderId: string) {
  return senderId ? `ID …${senderId.slice(-4)}` : "";
}

function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  return (
    <div className={cx("flex shrink-0 items-center justify-center rounded-full bg-brand-soft font-bold text-brand", size === "sm" ? "h-8 w-8 text-sm" : "h-10 w-10 text-base")}>
      {name ? name.slice(0, 1).toUpperCase() : <Icons.user size={size === "sm" ? 15 : 18} />}
    </div>
  );
}

/** A number the customer left: one click copies it. */
export function PhoneChip({ phone }: { phone: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="Утасны дугаар хуулах"
      onClick={(event) => {
        event.stopPropagation();
        void copyText(phone).then((done) => {
          if (!done) return;
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1400);
        });
      }}
      className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-2.5 py-1 font-mono text-[13px] font-semibold tracking-tight text-ink transition-colors hover:bg-brand hover:text-white"
    >
      {copied ? <Icons.check size={13} /> : <Icons.phone size={13} />}
      {phone.slice(0, 4)} {phone.slice(4)}
    </button>
  );
}

type EditFields = {
  summary: string;
  visibleText: string;
  paymentAmount: string;
  paymentCurrency: string;
  paymentSender: string;
  paymentPhone: string;
  paymentDescription: string;
  paymentReference: string;
  paymentDate: string;
  passportSurname: string;
  passportGivenName: string;
  passportName: string;
  passportRegister: string;
  passportNumber: string;
  passportBirthDate: string;
  passportExpiryDate: string;
  passportNationality: string;
  passportSex: string;
  bookingCode: string;
  bookingTripName: string;
  bookingTravelerName: string;
  bookingPhone: string;
  bookingNotes: string;
  tripTitle: string;
  tripDestination: string;
  tripDepartureDates: string;
  tripPriceText: string;
  tripDuration: string;
  tripOperator: string;
};

function editFieldsFromDocument(doc: CustomerDocument): EditFields {
  const data = doc.extracted_json || {};
  const payment = record(data.payment);
  const passport = record(data.passport);
  const booking = record(data.booking);
  const trip = record(data.trip);
  const read = passportFields(data);
  return {
    summary: compactValue(data.summary),
    visibleText: compactValue(data.visible_text),
    paymentAmount: compactValue(payment.amount),
    paymentCurrency: compactValue(payment.currency),
    paymentSender: compactValue(payment.sender_name),
    paymentPhone: compactValue(payment.phone),
    paymentDescription: compactValue(payment.description),
    paymentReference: compactValue(payment.reference),
    paymentDate: compactValue(payment.date),
    passportSurname: read.surname,
    passportGivenName: read.givenName,
    passportName: compactValue(passport.full_name),
    passportRegister: read.registerNumber,
    passportNumber: read.passportNumber,
    passportBirthDate: read.birthDate,
    passportExpiryDate: read.expiryDate,
    passportNationality: compactValue(passport.nationality),
    passportSex: compactValue(passport.sex),
    bookingCode: compactValue(booking.code),
    bookingTripName: compactValue(booking.trip_name),
    bookingTravelerName: compactValue(booking.traveler_name),
    bookingPhone: compactValue(booking.phone),
    bookingNotes: compactValue(booking.notes),
    tripTitle: compactValue(trip.title),
    tripDestination: compactValue(trip.destination),
    tripDepartureDates: compactValue(trip.departure_dates),
    tripPriceText: compactValue(trip.price_text),
    tripDuration: compactValue(trip.duration),
    tripOperator: compactValue(trip.operator),
  };
}

function buildEditedJson(doc: CustomerDocument, fields: EditFields): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(doc.extracted_json || {}) };
  next.summary = fields.summary;
  const category = documentCategory(doc.category);
  if (category === "payment_screenshot") {
    next.payment = {
      ...record(next.payment),
      amount: fields.paymentAmount,
      currency: fields.paymentCurrency,
      sender_name: fields.paymentSender,
      phone: fields.paymentPhone,
      description: fields.paymentDescription,
      reference: fields.paymentReference,
      date: fields.paymentDate,
    };
  }
  if (category === "passport") {
    next.passport = {
      ...record(next.passport),
      surname: fields.passportSurname.trim(),
      given_name: fields.passportGivenName.trim(),
      full_name: fields.passportName,
      register_number: fields.passportRegister.replace(/\s+/g, "").toUpperCase(),
      passport_number: fields.passportNumber,
      staff_edited: true,
      date_of_birth: fields.passportBirthDate,
      expiry_date: fields.passportExpiryDate,
      nationality: fields.passportNationality,
      sex: fields.passportSex,
    };
  }
  if (category === "booking_code") {
    next.booking = {
      ...record(next.booking),
      code: fields.bookingCode,
      trip_name: fields.bookingTripName,
      traveler_name: fields.bookingTravelerName,
      phone: fields.bookingPhone,
      notes: fields.bookingNotes,
    };
  }
  if (category === "trip_screenshot") {
    next.trip = {
      ...record(next.trip),
      title: fields.tripTitle,
      destination: fields.tripDestination,
      departure_dates: fields.tripDepartureDates
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
      price_text: fields.tripPriceText,
      duration: fields.tripDuration,
      operator: fields.tripOperator,
    };
  }
  if (category === "travel_document" || category === "other") {
    next.visible_text = fields.visibleText;
  }
  return next;
}

/** yyyy-mm-dd in local time, for <input type="date"> values. */
function localIsoDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** One passport photo read: about 1.5 cents in the usage records of December 2026, rounded up. */
const REREAD_COST_USD = 0.017;

const DATE_PRESETS: Array<{ label: string; days: number | null }> = [
  { label: "Өнөөдөр", days: 1 },
  { label: "7 хоног", days: 7 },
  { label: "30 хоног", days: 30 },
  { label: "Бүгд", days: null },
];

type Section = CustomerDocumentCategory | "voice";
const SECTIONS: Section[] = [...DOCUMENT_CATEGORY_ORDER.filter((key) => key !== "other"), "voice", "other"];

export function CustomerDocumentsTab({
  apiFetch,
  onChanged,
  onCreateContract,
}: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onChanged?: () => void;
  /** Opens the contract tab with this customer chosen. */
  onCreateContract?: (customer: { senderId: string; name: string }) => void;
}) {
  const toast = useToast();
  const [storedView, setView] = useStored("admin.photos.view", "leaving");
  const view = storedView === "people" || storedView === "all" ? storedView : "leaving";
  const [leavingReload, setLeavingReload] = useState(0);
  const [leavingCount, setLeavingCount] = useState("");
  /** The customer opened from «Явах өдрөөр»: their name is known there before the list of customers is read. */
  const [openedName, setOpenedName] = useState("");
  const [senders, setSenders] = useState<DocumentSenderSummary[]>([]);
  const [sendersLoading, setSendersLoading] = useState(false);
  const [sendersMore, setSendersMore] = useState(false);
  const senderRequest = useRef(0);
  const [selectedSender, setSelectedSender] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [documents, setDocuments] = useState<CustomerDocument[]>([]);
  const [documentsMore, setDocumentsMore] = useState(false);
  const [personPhones, setPersonPhones] = useState<{ senderId: string; phones: string[] } | null>(null);
  const documentRequest = useRef(0);
  const rereadRun = useRef(false);
  const [rereadProgress, setRereadProgress] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => () => { rereadRun.current = false; }, []);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [category, setCategory] = useState<CustomerDocumentCategory | "all">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showDeleted, setShowDeleted] = useState(false);
  /** «Бүх зураг»: voice messages fold away above the photos. */
  const [showVoices, setShowVoices] = useState(false);
  const [editing, setEditing] = useState<CustomerDocument | null>(null);
  const [deleting, setDeleting] = useState<PersonToDelete | null>(null);
  const [zoomUrl, setZoomUrl] = useState<string | null>(null);
  const [editFields, setEditFields] = useState<EditFields>(() => editFieldsFromDocument({ extracted_json: {} } as CustomerDocument));

  const loadSenders = useCallback(async (options?: { quiet?: boolean; offset?: number }) => {
    const request = ++senderRequest.current;
    setSendersLoading(true);
    try {
      const params = new URLSearchParams({ group: "senders" });
      if (dateFrom) params.set("from", dateFrom);
      if (dateTo) params.set("to", dateTo);
      if (showDeleted) params.set("deleted", "true");
      if (search.trim()) params.set("q", search.trim());
      if (options?.offset) params.set("offset", String(options.offset));
      const res = await apiFetch(`/api/admin/customer-documents?${params.toString()}`);
      const json = (await res.json().catch(() => ({}))) as {
        senders?: DocumentSenderSummary[];
        hasMore?: boolean;
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "load_failed");
      if (request !== senderRequest.current) return;
      const page = Array.isArray(json.senders) ? json.senders : [];
      setSenders((previous) => options?.offset ? [...previous, ...page] : page);
      setSendersMore(Boolean(json.hasMore));
    } catch {
      if (request === senderRequest.current && !options?.quiet) toast.error("Хэрэглэгчдийн жагсаалтыг ачаалж чадсангүй.");
    } finally {
      if (request === senderRequest.current) setSendersLoading(false);
    }
  }, [apiFetch, dateFrom, dateTo, showDeleted, search, toast]);

  const loadDocuments = useCallback(async (offset = 0) => {
    const request = ++documentRequest.current;
    setLoading(true);
    try {
      const params = new URLSearchParams(
        selectedSender
          ? { sender_id: selectedSender, status: "all", limit: "100" }
          : { status: "all", category: "all", limit: "100" },
      );
      params.set("category", category);
      if (search.trim()) params.set("q", search.trim());
      if (offset) params.set("offset", String(offset));
      if (dateFrom) params.set("from", dateFrom);
      if (dateTo) params.set("to", dateTo);
      if (showDeleted) params.set("deleted", "true");
      const res = await apiFetch(`/api/admin/customer-documents?${params.toString()}`);
      const json = (await res.json().catch(() => ({}))) as {
        documents?: CustomerDocument[];
        hasMore?: boolean;
        phones?: string[];
        error?: string;
      };
      if (!res.ok) throw new Error(json.error || "load_failed");
      if (request !== documentRequest.current) return;
      if (selectedSender && Array.isArray(json.phones)) setPersonPhones({ senderId: selectedSender, phones: json.phones });
      const page = Array.isArray(json.documents) ? json.documents : [];
      setDocuments((previous) => offset ? [...previous, ...page] : page);
      setDocumentsMore(Boolean(json.hasMore));
    } catch {
      if (request === documentRequest.current) toast.error("Зургаар ирсэн бичиг баримтуудыг ачаалж чадсангүй.");
    } finally {
      if (request === documentRequest.current) setLoading(false);
    }
  }, [apiFetch, category, dateFrom, dateTo, selectedSender, showDeleted, search, toast]);

  useEffect(() => {
    if (view === "leaving" && !selectedSender) return;
    if (view === "people" && !selectedSender) {
      void loadSenders();
    } else {
      void loadDocuments();
      // Name lookup for "all photos" cards — a person's name beats "…1450".
      // Quiet: a failed lookup only means IDs show, not an error worth a toast.
      if (view === "all") void loadSenders({ quiet: true });
    }
  }, [view, selectedSender, loadSenders, loadDocuments]);

  const senderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const sender of senders) {
      if (sender.display_name) map.set(sender.sender_id, sender.display_name);
    }
    return map;
  }, [senders]);

  const filteredSenders = senders;

  const visibleDocuments = useMemo(
    () => {
      return documents.filter((doc) => {
        if (category !== "all" && documentCategory(doc.category) !== category) return false;
        return true;
      });
    },
    [category, documents],
  );

  /** Voice messages are a section of their own: small rows among tall cards leave holes. */
  const documentsByCategory = useMemo(() => {
    const groups = new Map<Section, CustomerDocument[]>();
    for (const doc of visibleDocuments) {
      const docCategory = documentKind(doc) === "audio" ? "voice" : documentCategory(doc.category);
      const list = groups.get(docCategory) || [];
      list.push(doc);
      groups.set(docCategory, list);
    }
    return groups;
  }, [visibleDocuments]);

  const [voices, photos] = useMemo(() => [
    visibleDocuments.filter((doc) => documentKind(doc) === "audio"),
    visibleDocuments.filter((doc) => documentKind(doc) !== "audio"),
  ], [visibleDocuments]);

  const selectedSenderSummary = useMemo(
    () => senders.find((sender) => sender.sender_id === selectedSender) || null,
    [selectedSender, senders],
  );

  // The numbers of the open customer: from their own page load, or from the list while that is on its way.
  const selectedPhones = personPhones && personPhones.senderId === selectedSender
    ? personPhones.phones
    : selectedSenderSummary?.phones || [];

  /** The one-line copy of every passport on screen, all with one click: a line for each person. */
  function copyAllLinesButton(docs: CustomerDocument[]) {
    const passports = docs.filter((doc) => documentCategory(doc.category) === "passport");
    const lines = passportCopyLines(passports.map((doc) => passportFields(doc.extracted_json)));
    if (showDeleted || lines.count < 2) return null;
    const copy = async () => {
      if (!(await copyText(lines.text))) { toast.error("Хуулж чадсангүй."); return; }
      const notes = [
        lines.doubtful.length && `зургаас нь шалгах: ${lines.doubtful.join("; ")}`,
        lines.incomplete && `${lines.incomplete} мөрөнд мэдээлэл дутуу`,
        lines.unread && `${lines.unread} зураг уншигдаагүй тул ороогүй`,
        lines.repeated && `давхардсан ${lines.repeated} зургийг нэг удаа авсан`,
      ].filter(Boolean);
      const message = `${lines.count} хүний мөр хуулагдлаа.${notes.length ? ` Анхаар: ${notes.join(", ")}.` : ""}`;
      if (lines.doubtful.length || lines.incomplete || lines.unread) toast.info(message);
      else toast.success(message);
    };
    return (
      <button
        type="button"
        onClick={() => void copy()}
        title="Хүн бүрийн овог, нэр, регистр, паспорт № — нэг хүн нэг мөр"
        className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover active:scale-95"
      >
        <Icons.copy size={14} /> {lines.count} хүнийг нэг дор хуулах
      </button>
    );
  }

  /** «Ээжтэйгээ яваа», or taken back, on every photo of one child's passport. */
  async function settleWithMother(ids: number[], on: boolean) {
    setBusyId(ids[0]);
    try {
      const response = await apiFetch("/api/admin/customer-documents", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: ids[0], ids, with_mother: on }),
      });
      const json = (await response.json().catch(() => ({}))) as { documents?: CustomerDocument[] };
      if (!response.ok || !json.documents) throw new Error("not_saved");
      const saved = new Map(json.documents.map((doc) => [String(doc.id), doc]));
      setDocuments((previous) => previous.map((item) => saved.get(String(item.id)) ?? item));
    } catch { toast.error("Хадгалж чадсангүй. Дахин оролдоно уу."); }
    finally { setBusyId(null); }
  }

  /** Children under 18 whose father's passport is not among this customer's: a reminder about «итгэмжлэл», until staff settle it. */
  function consentReminder(docs: CustomerDocument[]) {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Ulaanbaatar" });
    const list = showDeleted ? [] : childrenWithoutFather(docs, today);
    if (!list.length) return null;
    return (
      <div className="space-y-1.5">
        {list.filter((child) => !child.settled).map((child) => <ConsentAlarm key={child.ids[0]} name={child.name} text={child.text} busy={busyId !== null} onSettle={() => void settleWithMother(child.ids, true)} />)}
        {list.filter((child) => child.settled).map((child) => (
          <div key={child.ids[0]} className="flex flex-wrap items-center gap-2 px-3 text-[13px] text-ink">
            {child.name}: ээжтэйгээ яваа <Button size="xs" variant="secondary" disabled={busyId !== null} onClick={() => void settleWithMother(child.ids, false)}>Буцаах</Button>
          </div>
        ))}
      </div>
    );
  }

  /** The photo of every passport on screen, the newest where one was sent twice. */
  function passportPhotos(docs: CustomerDocument[]) {
    const photos = docs.filter((doc) => doc.stored_url).map((doc) => ({ url: doc.stored_url, fields: passportFields(doc.extracted_json) }));
    const kept = onePerPassport(photos, (photo) => photo.fields.passportNumber);
    return { photos: kept.map((photo) => ({ url: photo.url, name: photo.fields.fullName })), repeated: photos.length - kept.length };
  }

  /** Every passport of the open customer as spreadsheet lines: surname, name, register, passport, birth, expiry. */
  async function copyPassportSheet(docs: CustomerDocument[]) {
    const read = docs.map((doc) => passportFields(doc.extracted_json));
    const doubtful = read.filter((fields) => fields.doubts.length).map((fields) => fields.fullName || fields.passportNumber);
    const copied = `${docs.length} паспортын мэдээлэл хуулагдлаа. Excel дээр Ctrl+V дарна.`;
    if (await copyText(read.map(passportSheetLine).join("\n"))) {
      if (doubtful.length) toast.info(`${copied} Анхаар, зургаас нь шалгах: ${doubtful.join("; ")}.`);
      else toast.success(copied);
    }
    else toast.error("Хуулж чадсангүй.");
  }

  async function deleteDocument(doc: CustomerDocument) {
    setBusyId(doc.id);
    try {
      const res = await apiFetch(`/api/admin/customer-documents?id=${encodeURIComponent(String(doc.id))}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("failed");
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
      onChanged?.();
      toast.success("Устгагдлаа. «Устгасан» хэсгээс сэргээж болно.");
    } catch {
      toast.error("Зураг устгаж чадсангүй.");
    } finally {
      setBusyId(null);
    }
  }

  async function restoreDocument(doc: CustomerDocument) {
    setBusyId(doc.id);
    try {
      const res = await apiFetch("/api/admin/customer-documents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: doc.id, restore: true }),
      });
      if (!res.ok) throw new Error("failed");
      setDocuments((prev) => prev.filter((item) => item.id !== doc.id));
      onChanged?.();
      toast.success("Зураг сэргээгдлээ.");
    } catch {
      toast.error("Зураг сэргээж чадсангүй.");
    } finally {
      setBusyId(null);
    }
  }

  // Permanent: the stored file is deleted and cannot be restored (customerDocumentPurge.ts).
  async function purgeDocument(doc: CustomerDocument) {
    if (!window.confirm("Энэ баримтын файлыг бүр мөсөн устгах уу? Дараа нь сэргээх боломжгүй.")) return;
    setBusyId(doc.id);
    try {
      const res = await apiFetch(`/api/admin/customer-documents?id=${doc.id}&permanent=true`, { method: "DELETE" });
      const json = (await res.json().catch(() => ({}))) as { outcome?: string };
      if (json.outcome === "linked_to_payment") { toast.error("Төлбөртэй холбоотой баримтыг устгахгүй."); return; }
      if (!res.ok) throw new Error(json.outcome || "purge_failed");
      setDocuments((prev) => prev.map((item) => item.id === doc.id ? { ...item, stored_url: "", purged_at: new Date().toISOString() } : item));
      toast.success("Файл бүр мөсөн устгагдлаа.");
    } catch {
      toast.error("Файлыг устгаж чадсангүй. Админ системийн шалгалтад харагдана, өдөр бүр дахин оролдоно.");
    } finally {
      setBusyId(null);
    }
  }

  async function retryDocument(doc: CustomerDocument) {
    setBusyId(doc.id);
    try {
      const response = await apiFetch("/api/admin/customer-documents", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: doc.id, retry: true }),
      });
      const json = (await response.json().catch(() => ({}))) as { document?: CustomerDocument };
      if (!response.ok || !json.document) throw new Error("retry_failed");
      setDocuments((previous) => previous.map((item) => item.id === doc.id ? json.document! : item));
      toast.success("Зургийг дахин татаж байна.");
    } catch { toast.error("Дахин татаж чадсангүй."); }
    finally { setBusyId(null); }
  }

  const REREAD_ERRORS: Record<string, string> = {
    already_reread: "Энэ паспортыг өмнө нь дахин уншсан. «Засах» дээр гараар бичнэ үү.",
    image_unavailable: "Зургийг нээж чадсангүй.",
    read_failed: "AI уншиж чадсангүй. Дараа дахин оролдоно уу.",
    daily_limit: "Өнөөдрийн дахин унших хязгаар дууссан. Маргааш үргэлжлүүлнэ үү.",
    too_soon: "Энэ зургийг дөнгөж сая уншсан. Нэг минутын дараа дахин оролдоно уу.",
  };

  /** One passport photo read again for its missing copy fields (one AI call; the server allows it once per passport). */
  async function rereadDocument(doc: CustomerDocument) {
    setBusyId(doc.id);
    try {
      const response = await apiFetch("/api/admin/customer-documents", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: doc.id, reread: true }),
      });
      const json = (await response.json().catch(() => ({}))) as { document?: CustomerDocument; outcome?: string; added?: number };
      if (!response.ok || !json.document) { toast.error(REREAD_ERRORS[json.outcome || ""] || "Дахин уншиж чадсангүй."); return; }
      setDocuments((previous) => previous.map((item) => item.id === doc.id ? json.document! : item));
      if (json.added) toast.success(`Энэ зураг дээрх өөр ${json.added} хүний паспортыг тусад нь салгалаа. Хуудсыг шинэчлэхэд харагдана.`);
      else if (json.outcome === "updated") toast.success("Паспортын мэдээлэл нөхөгдлөө.");
      else toast.info("Зургаас шинэ мэдээлэл уншигдсангүй. «Засах» дээр гараар бичнэ үү.");
    } catch { toast.error("Дахин уншиж чадсангүй."); }
    finally { setBusyId(null); }
  }

  /**
   * Every passport on screen with something missing, one after another. Started by a person who was told the
   * count and the cost; it stops when they press it again, when they leave, at the server's daily limit, or
   * after two failures in a row (no AI credit).
   */
  async function rereadMissing(docs: CustomerDocument[]) {
    if (rereadRun.current) { rereadRun.current = false; return; }
    const cost = (docs.length * REREAD_COST_USD).toFixed(2);
    if (!window.confirm(`${docs.length} паспортын зургийг AI-аар дахин уншуулж дутуу мэдээллийг нөхнө.\nЗардал: ихдээ $${cost}.\nДуустал энэ хуудсыг хаахгүй байна уу. Эхлэх үү?`)) return;
    rereadRun.current = true;
    let filled = 0;
    let failedInRow = 0;
    let stopped = "";
    for (const [index, doc] of docs.entries()) {
      if (!rereadRun.current) break;
      setRereadProgress({ done: index, total: docs.length });
      try {
        const response = await apiFetch("/api/admin/customer-documents", {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: doc.id, reread: true }),
        });
        const json = (await response.json().catch(() => ({}))) as { document?: CustomerDocument; outcome?: string };
        if (json.document) setDocuments((previous) => previous.map((item) => item.id === doc.id ? json.document! : item));
        if (json.outcome === "updated") filled += 1;
        if (json.outcome === "daily_limit") { stopped = REREAD_ERRORS.daily_limit; break; }
        const harmless = response.ok || ["image_unavailable", "already_reread", "too_soon"].includes(json.outcome || "");
        failedInRow = harmless ? 0 : failedInRow + 1;
      } catch { failedInRow += 1; }
      if (failedInRow >= 2) { stopped = REREAD_ERRORS.read_failed; break; }
    }
    rereadRun.current = false;
    setRereadProgress(null);
    if (stopped) toast.error(`${filled} паспорт нөхөгдлөө. ${stopped}`);
    else toast.success(`${filled} паспортын мэдээлэл нөхөгдлөө.`);
  }

  function rereadMissingButton(docs: CustomerDocument[]) {
    const missing = docs.filter((doc) => documentCategory(doc.category) === "passport" && doc.stored_url
      && (doc.mime_type || "").startsWith("image/") && passportNeedsReread(doc.extracted_json));
    if (showDeleted || (!missing.length && !rereadProgress)) return null;
    return (
      <button
        type="button"
        onClick={() => void rereadMissing(missing)}
        className="inline-flex items-center gap-1.5 rounded-md bg-brand-soft px-2.5 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white"
      >
        {rereadProgress ? <Spinner className="h-3.5 w-3.5" /> : <Icons.refresh size={14} />}
        {rereadProgress ? `Уншиж байна ${rereadProgress.done + 1}/${rereadProgress.total} · зогсоох` : `Дутуу ${missing.length} паспортыг нөхөх`}
      </button>
    );
  }

  function openEdit(doc: CustomerDocument) {
    setEditing(doc);
    setEditFields(editFieldsFromDocument(doc));
  }

  async function saveEdit() {
    if (!editing) return;
    setBusyId(editing.id);
    try {
      const res = await apiFetch("/api/admin/customer-documents", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editing.id,
          extracted_json: buildEditedJson(editing, editFields),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        document?: CustomerDocument;
        error?: string;
      };
      if (!res.ok || !json.document) throw new Error(json.error || "failed");
      setDocuments((prev) =>
        prev.map((item) => (item.id === editing.id ? (json.document as CustomerDocument) : item)),
      );
      setEditing(null);
      onChanged?.();
      toast.success("Засвар хадгалагдлаа.");
    } catch {
      toast.error("Засвар хадгалж чадсангүй.");
    } finally {
      setBusyId(null);
    }
  }

  function openPerson(senderId: string) {
    setSearch("");
    setSelectedSender(senderId);
    setView("people");
  }

  function setEditField(key: keyof EditFields, value: string) {
    setEditFields((prev) => ({ ...prev, [key]: value }));
  }

  function applyDatePreset(days: number | null) {
    if (days == null) {
      setDateFrom("");
      setDateTo("");
      return;
    }
    const today = new Date();
    const from = new Date(today);
    from.setDate(today.getDate() - (days - 1));
    setDateFrom(localIsoDate(from));
    setDateTo(localIsoDate(today));
  }

  function presetActive(days: number | null): boolean {
    if (days == null) return !dateFrom && !dateTo;
    const today = new Date();
    const from = new Date(today);
    from.setDate(today.getDate() - (days - 1));
    return dateFrom === localIsoDate(from) && dateTo === localIsoDate(today);
  }

  const showPeopleList = view === "people" && !selectedSender;
  const showPersonDetail = view !== "all" && Boolean(selectedSender);
  const showLeaving = view === "leaving" && !selectedSender;
  const editingCategory = editing ? documentCategory(editing.category) : "other";
  const anyLoading = sendersLoading || loading;
  const resultText = showLeaving ? leavingCount : `${showPeopleList
    ? `${filteredSenders.length}${sendersMore ? "+" : ""}`
    : `${visibleDocuments.length}${documentsMore ? "+" : ""}`} ${showPeopleList ? "хэрэглэгч" : "зураг"}`;

  return (
    <div className="space-y-3">
      <TabHeader
        icon={<Icons.file size={20} />}
        title="Ирсэн зургууд"
        description="Хэрэглэгчээс ирсэн бүх зураг автоматаар хадгалагдана. Нэг зургийг устгавал сэргээж болно, чатыг устгавал болохгүй."
      />
      <Card className="space-y-2.5 p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-md border border-line-strong bg-surface-sunken p-0.5">
            <button
              type="button"
              onClick={() => {
                setSelectedSender(null);
                setSearch("");
                setShowDeleted(false);
                setView("leaving");
              }}
              className={cx(
                "rounded-[6px] px-3 py-1.5 text-xs font-medium transition-colors",
                view === "leaving" ? "bg-surface text-ink shadow-xs" : "text-ink-muted hover:text-ink",
              )}
            >
              Явах өдрөөр
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedSender(null);
                setView("people");
              }}
              className={cx(
                "rounded-[6px] px-3 py-1.5 text-xs font-medium transition-colors",
                view === "people" ? "bg-surface text-ink shadow-xs" : "text-ink-muted hover:text-ink",
              )}
            >
              Хүмүүс
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedSender(null);
                setView("all");
              }}
              className={cx(
                "rounded-[6px] px-3 py-1.5 text-xs font-medium transition-colors",
                view === "all" ? "bg-surface text-ink shadow-xs" : "text-ink-muted hover:text-ink",
              )}
            >
              Бүх зураг
            </button>
          </div>
          {view === "all" && (
            <Select
              value={category}
              onChange={(e) =>
                setCategory(e.target.value as CustomerDocumentCategory | "all")
              }
              className="w-48"
            >
              <option value="all">Бүх төрөл</option>
              {DOCUMENT_CATEGORY_ORDER.map((key) => (
                <option key={key} value={key}>
                  {DOCUMENT_CATEGORY_ICONS[key]} {DOCUMENT_CATEGORY_LABELS[key]}
                </option>
              ))}
            </Select>
          )}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {view === "all" && category === "passport" && copyAllLinesButton(visibleDocuments)}
            {view === "all" && category === "passport" && rereadMissingButton(visibleDocuments)}
            {!showLeaving && <button
              type="button"
              onClick={() => setShowDeleted((value) => !value)}
              aria-pressed={showDeleted}
              className={cx(
                "h-9 rounded-full px-3 text-xs font-medium transition-colors",
                showDeleted
                  ? "bg-danger-soft text-danger ring-1 ring-danger/30"
                  : "bg-surface-sunken text-ink-muted hover:text-ink",
              )}
            >
              <span className="inline-flex items-center gap-1.5"><Icons.trash size={13} /> Устгасан</span>
            </button>}
            <IconButton
              label="Шинэчлэх"
              onClick={() => (showLeaving ? setLeavingReload((value) => value + 1) : showPeopleList ? void loadSenders() : void loadDocuments())}
            >
              {anyLoading ? <Spinner className="h-4 w-4" /> : <Icons.refresh size={17} />}
            </IconButton>
          </div>
        </div>

        {!showLeaving && <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5">
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyDatePreset(preset.days)}
                className={cx(
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  presetActive(preset.days)
                    ? "bg-brand text-white"
                    : "bg-surface-sunken text-ink-muted hover:bg-brand-soft hover:text-brand",
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5 text-xs text-ink-subtle">
            <Input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-9 w-34 text-xs"
              aria-label="Эхлэх өдөр"
            />
            <span aria-hidden="true">—</span>
            <Input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-9 w-34 text-xs"
              aria-label="Дуусах өдөр"
            />
          </div>
        </div>}

        <div className="flex items-center gap-2.5">
          <div className="min-w-0 flex-1">
          <Input
            placeholder={
              showLeaving
                ? "Нэр, аялал, утсаар хайх…"
                : showPeopleList
                ? "Нэр, ID-аар хайх…"
                : "Нэр, утас, дүн, журнал №, паспорт, аялалаар хайх…"
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full"
          />
          </div>
          {!anyLoading && (
            <span className="shrink-0 text-xs text-ink-subtle">
              {resultText}
            </span>
          )}
        </div>
      </Card>

      {view === "leaving" && (
        <LeavingList apiFetch={apiFetch} search={search} reload={leavingReload} hidden={!showLeaving} onCount={setLeavingCount}
          onOpen={(senderId, name) => { setDateFrom(""); setDateTo(""); setCategory("all"); setSearch(""); setDocuments([]); setOpenedName(name); setSelectedSender(senderId); }} />
      )}
      {showPeopleList && (
        <>
          {sendersLoading && senders.length === 0 ? (
            <div className="flex justify-center py-8">
              <Spinner className="h-6 w-6 text-brand" />
            </div>
          ) : filteredSenders.length === 0 ? (
            <Card className="p-4">
              <EmptyState
                icon={<Icons.image size={26} />}
                title="Зураг илгээсэн хэрэглэгч алга"
                description="Хэрэглэгч зураг илгээмэгц энд автоматаар бүртгэгдэнэ."
              />
            </Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredSenders.map((sender) => (
                <div key={sender.sender_id} className="relative">
                <button
                  type="button"
                  onClick={() => { setSearch(""); setSelectedSender(sender.sender_id); }}
                  className="h-full w-full rounded-xl text-left"
                >
                  <Card className="h-full p-3.5 transition-colors hover:border-brand">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar name={sender.display_name} />
                      <div className="min-w-0">
                        <p className={cx("truncate text-sm font-semibold", sender.display_name ? "text-ink" : "text-ink-muted")}>
                          {senderTitle(sender)}
                        </p>
                        <p className="text-xs text-ink-muted">
                          {sender.total} файл · {formatTime(sender.last_at)}{sender.display_name ? "" : ` · ${idTail(sender.sender_id)}`}
                        </p>
                      </div>
                      {sender.phones?.[0] && (
                        <span className="ml-auto flex shrink-0 items-center gap-1 font-mono text-[13px] font-semibold tracking-tight text-ink">
                          <Icons.phone size={13} className="text-brand" />
                          {sender.phones[0].slice(0, 4)} {sender.phones[0].slice(4)}
                        </span>
                      )}
                    </div>
                    <div className="mt-2.5 flex min-h-6 flex-wrap items-center gap-1.5 pr-10">
                      {sender.consent?.length ? <ConsentBadge names={sender.consent} /> : null}
                      {DOCUMENT_CATEGORY_ORDER.map((key) => {
                        const count = sender.by_category[key] || 0;
                        return count ? (
                          <span
                            key={key}
                            className="rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] text-ink-muted"
                            title={DOCUMENT_CATEGORY_LABELS[key]}
                          >
                            {DOCUMENT_CATEGORY_ICONS[key]} {DOCUMENT_CATEGORY_SHORT_LABELS[key]} {count}
                          </span>
                        ) : null;
                      })}
                    </div>
                  </Card>
                </button>
                <button
                  type="button"
                  aria-label={`${senderTitle(sender)}: чатыг бүр мөсөн устгах`}
                  title="Чатыг бүр мөсөн устгах"
                  onClick={() => setDeleting({ senderId: sender.sender_id, name: sender.display_name })}
                  className="absolute bottom-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-md border border-line-strong bg-surface text-danger transition-colors hover:border-danger hover:bg-danger hover:text-white active:scale-95"
                >
                  <Icons.trash size={15} />
                </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {showPeopleList && sendersMore && (
        <div className="flex justify-center"><Button variant="secondary" loading={sendersLoading}
          onClick={() => void loadSenders({ offset: senders.length })}>Цааш харах</Button></div>
      )}

      {showPersonDetail && (
        <>
          <div className="flex items-center gap-2">
            <IconButton label="Буцах" onClick={() => setSelectedSender(null)}>
              <Icons.chevronLeft size={17} />
            </IconButton>
            <Avatar name={selectedSenderSummary?.display_name || (view === "leaving" ? openedName : "")} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">
                {selectedSenderSummary
                  ? senderTitle(selectedSenderSummary)
                  : (view === "leaving" && openedName) || "Нэргүй хэрэглэгч"}
              </p>
              {selectedSenderSummary && (
                <p className="text-xs text-ink-muted">
                  {selectedSenderSummary.total} файл · сүүлд {formatTime(selectedSenderSummary.last_at)}
                </p>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
              {selectedPhones.length > 0 ? (
                selectedPhones.map((phone) => <PhoneChip key={phone} phone={phone} />)
              ) : !loading ? (
                <span className="text-xs text-ink-muted">Утасны дугаар үлдээгээгүй</span>
              ) : null}
              {onCreateContract && selectedSender && !showDeleted && (
                <Button size="sm" onClick={() => onCreateContract({ senderId: selectedSender, name: selectedSenderSummary?.display_name || (view === "leaving" ? openedName : "") })}>
                  <Icons.edit size={14} /> Гэрээ үүсгэх
                </Button>
              )}
              {selectedSender && (
                <Button size="sm" variant="danger" onClick={() => setDeleting({ senderId: selectedSender, name: selectedSenderSummary?.display_name || (view === "leaving" ? openedName : "") })}>
                  <Icons.trash size={14} /> Чатыг устгах
                </Button>
              )}
            </div>
          </div>
          {loading && documents.length === 0 ? (
            <div className="flex justify-center py-8">
              <Spinner className="h-6 w-6 text-brand" />
            </div>
          ) : documents.length === 0 ? (
            <Card className="p-4">
              <EmptyState
                icon={<Icons.image size={26} />}
                title="Зураг алга"
                description="Энэ хэрэглэгчээс ирсэн зураг олдсонгүй."
              />
            </Card>
          ) : (
            SECTIONS.map((key) => {
              const docs = documentsByCategory.get(key);
              if (!docs || docs.length === 0) return null;
              return (
                <div key={key} className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="mr-auto text-sm font-semibold text-ink">
                      {key === "voice" ? "🎤 Дуут мессеж" : `${DOCUMENT_CATEGORY_ICONS[key]} ${DOCUMENT_CATEGORY_LABELS[key]}`}{" "}
                      <span className="font-normal text-ink-muted">({docs.length})</span>
                    </p>
                    {key === "passport" && copyAllLinesButton(docs)}
                    {key === "passport" && !showDeleted && <PhotoCopy {...passportPhotos(docs)} />}
                    {key === "passport" && rereadMissingButton(docs)}
                    {key === "passport" && !showDeleted && (
                      <button
                        type="button"
                        onClick={() => void copyPassportSheet(docs)}
                        title="Овог, нэр, регистр, паспорт №, төрсөн огноо, дуусах огноо — мөр мөрөөр"
                        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft"
                      >
                        <Icons.copy size={14} /> Бүгдийг Excel-д хуулах
                      </button>
                    )}
                  </div>
                  {key === "passport" && consentReminder(docs)}
                  <div className={cx("grid gap-3", key === "voice" || isPaperKind(key) ? "lg:grid-cols-2 2xl:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-3")}>
                    {docs.map((doc) => (
                      <DocumentCard
                        key={doc.id}
                        doc={doc}
                        busyId={busyId}
                        onEdit={openEdit}
                        onDelete={(target) => void deleteDocument(target)}
                        onRestore={(target) => void restoreDocument(target)}
                        onPurge={(target) => void purgeDocument(target)}
                        onRetry={(target) => void retryDocument(target)}
                        onReread={(target) => void rereadDocument(target)}
                        onZoom={setZoomUrl}
                        showSender={false}
                        showDeleted={showDeleted}
                      />
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </>
      )}

      {view === "all" && (
        <>
          {!loading && visibleDocuments.length === 0 ? (
            <Card className="p-4">
              <EmptyState
                icon={<Icons.image size={26} />}
                title="Зурагтай бичлэг алга"
                description="Шинэ паспорт, төлбөрийн баримт эсвэл аяллын зураг ирвэл энд харагдана."
              />
            </Card>
          ) : (
            <>
            {voices.length > 0 && photos.length > 0 && (
              <button type="button" aria-expanded={showVoices} onClick={() => setShowVoices(!showVoices)} className="flex items-center gap-1.5 rounded text-sm font-semibold text-ink hover:text-brand">
                <span aria-hidden="true" className={cx("transition-transform", showVoices && "rotate-90")}><Icons.chevronRight size={16} /></span> 🎤 Дуут мессеж ({voices.length})
              </button>
            )}
            {[...(showVoices || !photos.length ? [voices] : []), photos].filter((list) => list.length > 0).map((list) => (
            <div key={list === voices ? "voices" : "photos"} className="grid items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3">
              {list.map((doc) => (
                <DocumentCard
                  key={doc.id}
                  doc={doc}
                  busyId={busyId}
                  onEdit={openEdit}
                  onDelete={(target) => void deleteDocument(target)}
                  onRestore={(target) => void restoreDocument(target)}
                  onPurge={(target) => void purgeDocument(target)}
                  onRetry={(target) => void retryDocument(target)}
                        onReread={(target) => void rereadDocument(target)}
                  onOpenPerson={openPerson}
                  onZoom={setZoomUrl}
                  senderLabel={senderNameById.get(doc.sender_id)}
                  showSender
                  showDeleted={showDeleted}
                />
              ))}
            </div>
            ))}
            </>
          )}
          {loading && visibleDocuments.length === 0 && (
            <div className="flex justify-center py-8">
              <Spinner className="h-6 w-6 text-brand" />
            </div>
          )}
        </>
      )}
      {!showPeopleList && !showLeaving && documentsMore && (
        <div className="flex justify-center"><Button variant="secondary" loading={loading}
          onClick={() => void loadDocuments(documents.length)}>Цааш харах</Button></div>
      )}

      {deleting && (
        <PersonDelete key={deleting.senderId} apiFetch={apiFetch} person={deleting} onClose={() => setDeleting(null)}
          onDeleted={(senderId) => {
            setDeleting(null);
            setSelectedSender(null);
            setDocuments((previous) => previous.filter((doc) => doc.sender_id !== senderId));
            setSenders((previous) => previous.filter((sender) => sender.sender_id !== senderId));
            if (showPeopleList) void loadSenders({ quiet: true });
            onChanged?.();
          }} />
      )}
      <PhotoLightbox url={zoomUrl} onClose={() => setZoomUrl(null)} />

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Зургийн мэдээлэл засах"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Болих
            </Button>
            <Button
              onClick={() => void saveEdit()}
              loading={busyId === editing?.id}
              disabled={!editing}
            >
              Хадгалах
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {editing && (
            <div className="flex items-center gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink-muted">
              <span>{DOCUMENT_CATEGORY_ICONS[editingCategory]}</span>
              <span>{DOCUMENT_CATEGORY_LABELS[editingCategory]}</span>
              <span className="text-ink-subtle">#{editing.id}</span>
            </div>
          )}
          <Input
            label="Товч"
            value={editFields.summary}
            onChange={(e) => setEditField("summary", e.target.value)}
          />
          {editingCategory === "payment_screenshot" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Дүн"
                value={editFields.paymentAmount}
                onChange={(e) => setEditField("paymentAmount", e.target.value)}
              />
              <Input
                label="Валют"
                value={editFields.paymentCurrency}
                onChange={(e) => setEditField("paymentCurrency", e.target.value)}
              />
              <Input
                label="Илгээгч"
                value={editFields.paymentSender}
                onChange={(e) => setEditField("paymentSender", e.target.value)}
              />
              <Input
                label="Утас"
                value={editFields.paymentPhone}
                onChange={(e) => setEditField("paymentPhone", e.target.value)}
              />
              <Input
                label="Журнал №"
                value={editFields.paymentReference}
                onChange={(e) => setEditField("paymentReference", e.target.value)}
              />
              <Input
                label="Төлсөн огноо"
                value={editFields.paymentDate}
                onChange={(e) => setEditField("paymentDate", e.target.value)}
              />
              <div className="sm:col-span-2">
                <Textarea
                  label="Гүйлгээний утга"
                  rows={3}
                  value={editFields.paymentDescription}
                  onChange={(e) => setEditField("paymentDescription", e.target.value)}
                />
              </div>
            </div>
          )}
          {editingCategory === "passport" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Овог"
                value={editFields.passportSurname}
                onChange={(e) => setEditField("passportSurname", e.target.value)}
              />
              <Input
                label="Нэр"
                value={editFields.passportGivenName}
                onChange={(e) => setEditField("passportGivenName", e.target.value)}
              />
              <Input
                label="Бүтэн нэр (зурагнаас уншсан)"
                value={editFields.passportName}
                onChange={(e) => setEditField("passportName", e.target.value)}
              />
              <Input
                label="Регистр"
                value={editFields.passportRegister}
                onChange={(e) => setEditField("passportRegister", e.target.value)}
              />
              <Input
                label="Паспорт №"
                value={editFields.passportNumber}
                onChange={(e) => setEditField("passportNumber", e.target.value)}
              />
              <Input
                label="Төрсөн огноо"
                value={editFields.passportBirthDate}
                onChange={(e) => setEditField("passportBirthDate", e.target.value)}
              />
              <Input
                label="Дуусах огноо"
                value={editFields.passportExpiryDate}
                onChange={(e) => setEditField("passportExpiryDate", e.target.value)}
              />
              <Input
                label="Иргэншил"
                value={editFields.passportNationality}
                onChange={(e) => setEditField("passportNationality", e.target.value)}
              />
              <Input
                label="Хүйс"
                value={editFields.passportSex}
                onChange={(e) => setEditField("passportSex", e.target.value)}
              />
            </div>
          )}
          {editingCategory === "booking_code" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Код"
                value={editFields.bookingCode}
                onChange={(e) => setEditField("bookingCode", e.target.value)}
              />
              <Input
                label="Аяллын нэр"
                value={editFields.bookingTripName}
                onChange={(e) => setEditField("bookingTripName", e.target.value)}
              />
              <Input
                label="Зорчигч"
                value={editFields.bookingTravelerName}
                onChange={(e) => setEditField("bookingTravelerName", e.target.value)}
              />
              <Input
                label="Утас"
                value={editFields.bookingPhone}
                onChange={(e) => setEditField("bookingPhone", e.target.value)}
              />
              <div className="sm:col-span-2">
                <Textarea
                  label="Тэмдэглэл"
                  rows={3}
                  value={editFields.bookingNotes}
                  onChange={(e) => setEditField("bookingNotes", e.target.value)}
                />
              </div>
            </div>
          )}
          {editingCategory === "trip_screenshot" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input
                label="Аяллын нэр"
                value={editFields.tripTitle}
                onChange={(e) => setEditField("tripTitle", e.target.value)}
              />
              <Input
                label="Чиглэл"
                value={editFields.tripDestination}
                onChange={(e) => setEditField("tripDestination", e.target.value)}
              />
              <Input
                label="Гарах өдрүүд"
                value={editFields.tripDepartureDates}
                onChange={(e) => setEditField("tripDepartureDates", e.target.value)}
              />
              <Input
                label="Үнэ"
                value={editFields.tripPriceText}
                onChange={(e) => setEditField("tripPriceText", e.target.value)}
              />
              <Input
                label="Хугацаа"
                value={editFields.tripDuration}
                onChange={(e) => setEditField("tripDuration", e.target.value)}
              />
              <Input
                label="Оператор"
                value={editFields.tripOperator}
                onChange={(e) => setEditField("tripOperator", e.target.value)}
              />
            </div>
          )}
          {(editingCategory === "travel_document" || editingCategory === "other") && (
            <Textarea
              label="Уншигдсан текст"
              rows={5}
              value={editFields.visibleText}
              onChange={(e) => setEditField("visibleText", e.target.value)}
            />
          )}
        </div>
      </Modal>
    </div>
  );
}
