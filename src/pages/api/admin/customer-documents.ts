import type { NextApiRequest, NextApiResponse } from "next";
import { waitUntil } from "@vercel/functions";
import { requireAdminAccess } from "../../../lib/adminAccess";
import {
  deleteCustomerDocument,
  getCustomerDocumentStats,
  listCustomerDocuments,
  listDocumentSenders,
  restoreCustomerDocument,
  updateCustomerDocument,
  updateCustomerDocumentStatus,
  type CustomerDocumentCategory,
  type CustomerDocumentStatus,
} from "../../../lib/customerDocuments";
import { beginRequestTrace, finishRequestTrace } from "../../../lib/observability";
import { adminCustomerDocument } from "../../../lib/customerImageAccess";
import { phonesForSenders } from "../../../lib/documentSenderPhones";
import { requeueCustomerImage, retryDueCustomerImages, scheduleReservedCustomerImages } from "../../../lib/customerImageIngest";

const VALID_STATUSES: CustomerDocumentStatus[] = [
  "needs_review",
  "verified",
  "wrong_extraction",
  "duplicate",
  "attached_to_booking",
  "reviewed",
  "ignored",
];
const VALID_CATEGORIES: CustomerDocumentCategory[] = [
  "passport",
  "travel_document",
  "booking_code",
  "trip_screenshot",
  "payment_screenshot",
  "other",
];

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({
    route: "api.admin.customer-documents",
    method: req.method,
    url: req.url,
    headers: req.headers,
    setHeader: (name, value) => res.setHeader(name, value),
  });

  try {
    const allowed = await requireAdminAccess(req, res, "api.admin.customer-documents");
    if (!allowed) return;

    if (req.method === "GET") {
      if (!req.query.stats) {
        try { waitUntil(retryDueCustomerImages(6).then(() => {})); } catch { /* local runtime */ }
      }
      if (req.query.stats) {
        const stats = await getCustomerDocumentStats();
        return res.status(200).json({ ok: true, stats });
      }
      if (req.query.group === "leaving") {
        const { readLeaving } = await import("../../../lib/register/leavingStore");
        return res.status(200).json({ ok: true, ...(await readLeaving()) });
      }
      if (req.query.group === "senders") {
        const dateFrom = typeof req.query.from === "string" ? req.query.from : undefined;
        const dateTo = typeof req.query.to === "string" ? req.query.to : undefined;
        const deleted = req.query.deleted === "true";
        const limit = 100;
        const offset = Number.isSafeInteger(Number(req.query.offset))
          ? Math.max(0, Number(req.query.offset)) : 0;
        const senders = await listDocumentSenders({ dateFrom, dateTo, deleted,
          search: typeof req.query.q === "string" ? req.query.q : undefined,
          limit: limit + 1, offset });
        const { childrenToAskAbout } = await import("../../../lib/passportWithMother");
        // The list opens also when this cannot be worked out.
        const children = deleted ? new Map<string, string[]>() : await childrenToAskAbout(senders.slice(0, limit).map((sender) => sender.sender_id)).catch(() => new Map<string, string[]>());
        return res.status(200).json({ ok: true, senders: senders.slice(0, limit).map((sender) => ({ ...sender, consent: children.get(sender.sender_id) })), hasMore: senders.length > limit });
      }
      const senderId =
        typeof req.query.sender_id === "string" ? req.query.sender_id : undefined;
      const statusRaw =
        typeof req.query.status === "string" ? req.query.status : "needs_review";
      const categoryRaw =
        typeof req.query.category === "string" ? req.query.category : "all";
      const status =
        statusRaw === "all" || VALID_STATUSES.includes(statusRaw as CustomerDocumentStatus)
          ? (statusRaw as CustomerDocumentStatus | "all")
          : "needs_review";
      const category =
        categoryRaw === "all" || VALID_CATEGORIES.includes(categoryRaw as CustomerDocumentCategory)
          ? (categoryRaw as CustomerDocumentCategory | "all")
          : "all";
      const requestedLimit = Number(req.query.limit);
      const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(100, Math.max(1, Math.trunc(requestedLimit))) : 100;
      const offset = Number.isSafeInteger(Number(req.query.offset))
        ? Math.max(0, Number(req.query.offset)) : 0;
      const dateFrom = typeof req.query.from === "string" ? req.query.from : undefined;
      const dateTo = typeof req.query.to === "string" ? req.query.to : undefined;
      const deleted = req.query.deleted === "true";
      const documents = await listCustomerDocuments({
        senderId,
        status,
        category,
        dateFrom,
        dateTo,
        deleted,
        limit: limit + 1,
        offset,
        search: typeof req.query.q === "string" ? req.query.q : undefined,
      });
      // One customer's page also shows the numbers they left, beside their name.
      const phones = senderId && !offset
        ? (await phonesForSenders([senderId]).catch(() => new Map<string, string[]>())).get(senderId) || []
        : undefined;
      return res.status(200).json({ ok: true,
        documents: documents.slice(0, limit).map(adminCustomerDocument), hasMore: documents.length > limit, phones });
    }

    if (req.method === "PATCH") {
      const id = Number(req.body?.id);
      const status = req.body?.status === undefined ? undefined : String(req.body.status);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "valid id is required" });
      }
      // One passport photo read again for the fields staff copy: one model call, once per passport.
      if (req.body?.reread === true) {
        const { rereadPassport } = await import("../../../lib/passportReread");
        const result = await rereadPassport(id);
        if ("document" in result) return res.status(200).json({ ok: true, outcome: result.outcome, document: adminCustomerDocument(result.document), ...("added" in result && { added: result.added }) });
        const status = result.outcome === "not_found" ? 404 : result.outcome === "daily_limit" || result.outcome === "too_soon" ? 429 : result.outcome === "read_failed" || result.outcome === "image_unavailable" ? 502 : 409;
        return res.status(status).json({ error: result.outcome, outcome: result.outcome });
      }
      // «Ээжтэйгээ яваа»: one press for every photo of the child's passport.
      if (typeof req.body?.with_mother === "boolean") {
        const ids = [...new Set([id, ...(Array.isArray(req.body.ids) ? req.body.ids.map(Number) : [])])];
        if (ids.length > 50 || ids.some((item) => !Number.isSafeInteger(item) || item <= 0)) return res.status(400).json({ error: "valid ids are required" });
        const { setWithMother } = await import("../../../lib/passportWithMother");
        const rows = await setWithMother(ids, req.body.with_mother, "admin");
        if (!rows?.length) return res.status(rows ? 404 : 503).json({ error: rows ? "document_not_found" : "no_database" });
        return res.status(200).json({ ok: true, documents: rows.map(adminCustomerDocument) });
      }
      if (req.body?.retry === true) {
        const row = await requeueCustomerImage(id);
        if (!row) return res.status(404).json({ error: "image_not_retryable" });
        scheduleReservedCustomerImages([row]);
        return res.status(200).json({ ok: true, document: adminCustomerDocument(row) });
      }
      if (status !== undefined && !VALID_STATUSES.includes(status as CustomerDocumentStatus)) {
        return res.status(400).json({ error: "invalid status" });
      }
      const hasEditableFields =
        req.body?.extracted_json !== undefined ||
        req.body?.matched_trip_id !== undefined ||
        req.body?.matched_payment_id !== undefined ||
        req.body?.restore === true;
      if (req.body?.restore === true) {
        const ok = await restoreCustomerDocument(id, "admin");
        return res.status(ok ? 200 : 404).json({ ok });
      }
      if (hasEditableFields) {
        const extractedJson =
          req.body?.extracted_json && typeof req.body.extracted_json === "object"
            ? (req.body.extracted_json as Record<string, unknown>)
            : undefined;
        const updated = await updateCustomerDocument({
          id,
          status: status as CustomerDocumentStatus | undefined,
          extractedJson,
          matchedTripId:
            req.body?.matched_trip_id === undefined
              ? undefined
              : req.body.matched_trip_id === null
                ? null
                : String(req.body.matched_trip_id),
          matchedPaymentId:
            req.body?.matched_payment_id === undefined
              ? undefined
              : req.body.matched_payment_id === null
                ? null
                : Number(req.body.matched_payment_id),
          actor: "admin",
        });
        if (!updated) return res.status(404).json({ error: "document_not_found" });
        return res.status(200).json({ ok: true, document: adminCustomerDocument(updated) });
      }
      if (status === undefined) return res.status(400).json({ error: "status required" });
      const updated = await updateCustomerDocumentStatus(id, status as CustomerDocumentStatus, "admin");
      if (!updated) return res.status(404).json({ error: "document_not_found" });
      return res.status(200).json({ ok: true });
    }

    if (req.method === "DELETE") {
      const id = Number(req.query.id || req.body?.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "valid id is required" });
      }
      // Permanent: only a document already deleted (hidden) loses its stored file.
      if (req.query.permanent === "true" || req.body?.permanent === true) {
        const { purgeCustomerDocument } = await import("../../../lib/customerDocumentPurge");
        const result = await purgeCustomerDocument(id, "admin");
        const status = result.outcome === "purged" || result.outcome === "already_purged" ? 200
          : result.outcome === "not_found" ? 404 : result.outcome === "storage_failed" ? 502 : 409;
        return res.status(status).json({ ok: status === 200, outcome: result.outcome, error: result.error });
      }
      const ok = await deleteCustomerDocument(id, "admin");
      if (!ok) return res.status(404).json({ error: "document_not_found" });
      return res.status(200).json({ ok: true });
    }

    return res.status(405).end();
  } finally {
    finishRequestTrace(trace, res.statusCode || 500);
  }
}
