import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { contractPassports, runContractFill } from "../../../lib/contracts/fillRun";
import { listContractCustomers } from "../../../lib/contracts/store";
import { phonesForSenders } from "../../../lib/documentSenderPhones";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";
import { getClientKey, rateLimitAsync } from "../../../lib/rateLimit";

export const config = { maxDuration: 180 };

const FILL_RATE_LIMIT = 12;
const FILL_RATE_WINDOW_MS = 10 * 60 * 1000;

/**
 * GET ?q=            customers to fill a contract from
 * GET ?passportsOf=  that customer's passports as they were read on arrival, for the age check
 * POST { senderId }  reads that customer's chat and passports into a draft. The only contract route that spends model
 *                    credit, and only on the button; the draft is returned, never saved and never sent to anyone.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.contract_fill", method: req.method, url: req.url });
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!(await requireAdminAccess(req, res, "api.admin.contract_fill"))) return;
    if (req.method === "GET" && typeof req.query.passportsOf === "string") {
      return res.status(200).json({ passports: await contractPassports(req.query.passportsOf.trim().slice(0, 120)) });
    }
    if (req.method === "GET") {
      const customers = await listContractCustomers(typeof req.query.q === "string" ? req.query.q : "");
      const phones = await phonesForSenders(customers.map((customer) => customer.senderId)).catch(() => new Map<string, string[]>());
      return res.status(200).json({ customers: customers.map((customer) => ({ ...customer, phones: phones.get(customer.senderId) ?? [] })) });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
    const senderId = typeof req.body?.senderId === "string" ? req.body.senderId.trim().slice(0, 120) : "";
    if (!senderId) return res.status(400).json({ error: "Хэрэглэгчээ сонгоно уу." });
    const limit = await rateLimitAsync(`contract-fill:${getClientKey(req)}`, FILL_RATE_LIMIT, FILL_RATE_WINDOW_MS);
    if (!limit.allowed) return res.status(429).json({ error: "Хэт олон удаа уншууллаа. Хэдэн минутын дараа дахин оролдоно уу." });
    const outcome = await runContractFill(senderId);
    if (!outcome.ok) return res.status(outcome.status).json({ error: outcome.error });
    return res.status(200).json({ draft: outcome.draft });
  } catch (error) {
    logError("contract_fill.failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "Чатыг уншиж чадсангүй. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
