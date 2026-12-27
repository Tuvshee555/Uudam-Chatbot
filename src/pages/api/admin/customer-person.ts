import type { NextApiRequest, NextApiResponse } from "next";
import { readAdminSession, requireAdminAccess } from "../../../lib/adminAccess";
import { deletePerson, planPersonDelete } from "../../../lib/deletePerson";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";

export const config = { maxDuration: 120 };

/**
 * A person's whole chat (deletePerson.ts). Staff sign-in only.
 * GET ?sender_id=        what would be deleted and what stays
 * DELETE { sender_id }   deletes it for good
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.customer_person", method: req.method, url: "/api/admin/customer-person" });
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!(await requireAdminAccess(req, res, "api.admin.customer_person"))) return;
    if (req.method !== "GET" && req.method !== "DELETE") return res.status(405).json({ error: "method_not_allowed" });
    const given: unknown = req.method === "GET" ? req.query.sender_id : req.body?.sender_id;
    const senderId = typeof given === "string" ? given.trim() : "";
    if (!senderId || senderId.length > 100) return res.status(400).json({ error: "sender_id is required" });
    if (req.method === "GET") return res.status(200).json({ ok: true, plan: await planPersonDelete(senderId) });
    return res.status(200).json({ ok: true, deleted: await deletePerson(senderId, readAdminSession(req)?.email || "admin") });
  } catch (error) {
    logError("customer_person.failed", { method: req.method, message: error instanceof Error ? error.message : String(error) });
    return res.status(503).json({ error: "Түр болсонгүй. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
