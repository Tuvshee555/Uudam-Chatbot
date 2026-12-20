import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { contractRecipient, sendContract } from "../../../lib/contracts/send";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";
import { getClientKey, rateLimitAsync } from "../../../lib/rateLimit";

export const config = { maxDuration: 120 };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SENDS_PER_WINDOW = 20;
const WINDOW_MS = 10 * 60 * 1000;

/**
 * GET ?senderId=                                        who it would go to, and when they last wrote
 * POST { contractId, senderId, again?, noteOnly? }      sends the saved contract and the payment message to that customer
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.contract_send", method: req.method, url: req.url });
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!(await requireAdminAccess(req, res, "api.admin.contract_send"))) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const given = req.method === "GET" ? req.query.senderId : body.senderId;
    const senderId = typeof given === "string" ? given.trim().slice(0, 120) : "";
    if (req.method !== "GET" && req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
    if (!senderId) return res.status(400).json({ error: "Хэрэглэгчээ сонгоно уу." });
    if (req.method === "GET") {
      const recipient = await contractRecipient(senderId);
      return recipient ? res.status(200).json({ recipient }) : res.status(404).json({ error: "Энэ хэрэглэгч Messenger чатад алга." });
    }
    if (typeof body.contractId !== "string" || !UUID.test(body.contractId)) return res.status(400).json({ error: "Эхлээд гэрээгээ хадгална уу." });
    const limit = await rateLimitAsync(`contract-send:${getClientKey(req)}`, SENDS_PER_WINDOW, WINDOW_MS);
    if (!limit.allowed) return res.status(429).json({ error: "Хэт олон гэрээ илгээлээ. Хэдэн минутын дараа дахин оролдоно уу." });
    const result = await sendContract({ contractId: body.contractId, senderId, again: body.again === true, noteOnly: body.noteOnly === true });
    if (!result.ok) return res.status(result.code).json({ error: result.error, alreadySent: result.alreadySent });
    return res.status(200).json({ status: result.status, warning: result.warning });
  } catch (error) {
    logError("contract_send.error", { message: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "Гэрээг илгээж чадсангүй. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
