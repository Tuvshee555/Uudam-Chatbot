import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { contractSettingsFrom, getContractSettings, getNumberPrefix, listContracts, nextContractNumber, saveContract, saveContractSettings, setContractDeleted } from "../../../lib/contracts/store";
import { contractDataFrom } from "../../../lib/contracts/types";
import { beginRequestTrace, finishRequestTrace, logError } from "../../../lib/observability";

// The settings hold two pictures (our signature and stamp).
export const config = { api: { bodyParser: { sizeLimit: "4mb" } } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idFrom = (value: unknown) => (typeof value === "string" && UUID.test(value) ? value : null);

/**
 * GET ?q=          saved contracts and the next free number
 * GET ?settings=1  our own details, signature and stamp
 * POST             saves a contract, or the settings ({ settings })
 * DELETE ?id=      hides a contract; PATCH { id, restore: true } brings it back
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const trace = beginRequestTrace({ route: "api.admin.contracts", method: req.method, url: req.url });
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!(await requireAdminAccess(req, res, "api.admin.contracts"))) return;
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;

    if (req.method === "GET") {
      if (req.query.settings) return res.status(200).json({ settings: await getContractSettings() });
      const prefix = await getNumberPrefix();
      const [contracts, number] = await Promise.all([listContracts(typeof req.query.q === "string" ? req.query.q : ""), nextContractNumber(prefix)]);
      return res.status(200).json({ contracts, nextNumber: number });
    }

    if (req.method === "POST" && body.settings !== undefined) {
      const settings = contractSettingsFrom(body.settings);
      await saveContractSettings(settings);
      return res.status(200).json({ settings });
    }

    if (req.method === "POST") {
      const id = body.id === undefined || body.id === null ? undefined : idFrom(body.id);
      const title = typeof body.title === "string" ? body.title.replace(/\s+/g, " ").trim().slice(0, 300) : "";
      if (id === null || !title || !body.data || typeof body.data !== "object") return res.status(400).json({ error: "Гэрээний мэдээлэл дутуу байна." });
      const senderId = typeof body.senderId === "string" ? body.senderId.slice(0, 120) : null;
      const result = await saveContract({ id, title, data: contractDataFrom(body.data), senderId, keepNumber: body.keepNumber === true });
      if (result.outcome === "not_found") return res.status(404).json({ error: "Энэ гэрээ устсан байна." });
      if (result.outcome === "number_taken") return res.status(409).json({ error: `${result.number} дугаар өөр гэрээнд байна.`, numberTaken: result });
      return res.status(200).json({ contract: result.contract });
    }

    if (req.method === "DELETE" || req.method === "PATCH") {
      const id = idFrom(req.method === "DELETE" ? req.query.id : body.id);
      if (!id || (req.method === "PATCH" && body.restore !== true)) return res.status(400).json({ error: "valid id is required" });
      const done = await setContractDeleted(id, req.method === "DELETE");
      return res.status(done ? 200 : 404).json({ ok: done });
    }
    return res.status(405).json({ error: "method_not_allowed" });
  } catch (error) {
    logError("contracts.failed", { method: req.method, message: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ error: "Гэрээний сан түр ажиллахгүй байна. Дахин оролдоно уу." });
  } finally {
    finishRequestTrace(trace, res.statusCode || 500, {});
  }
}
