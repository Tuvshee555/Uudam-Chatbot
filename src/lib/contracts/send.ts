/**
 * «Чатаар илгээх»: the saved contract goes to the customer in Messenger as a PDF, then the payment message. Only a
 * signed-in admin's press starts it. What is sent is read from the database, never from the browser, so the customer
 * has exactly what is saved. Every try is a row in travel_contract_sends, and one contract is sent by one press at a time.
 */
import { randomUUID } from "node:crypto";
import { ownedBrandSql } from "../brand";
import { getEnv, pageTokenForRecipient } from "../env";
import { classifyFbFailure, sendFbFileAttachmentDetailed, sendFbTextDetailed, uploadPdfBufferDetailed, type FbCallDetail, type FbFailureClass } from "../fbAttachmentUpload";
import { queryNeon } from "../neonDb";
import { logInfo, logWarn } from "../observability";
import { recordOutboundMessage } from "../outboundMessages";
import { fetchThreadMessages } from "../staffTakeover";
import { dbAppendStaffMessages } from "../travelSessionDb";
import { ensureContractSchema, getContract, getContractSettings, SEND_STALE_SQL } from "./store";
import type { ContractSendStatus } from "./types";

export type ContractRecipient = { senderId: string; name: string; /** Their newest message we have. */ lastWroteAt: string | null };

/** A Messenger customer of this brand, or null. */
export async function contractRecipient(senderId: string): Promise<ContractRecipient | null> {
  const row = (await queryNeon<{ display_name: string | null; last_user: Date | string | null }>(
    `SELECT s.display_name, (SELECT MAX(c.created_at) FROM travel_conversations c WHERE c.sender_id = s.sender_id AND c.role = 'user') AS last_user
       FROM travel_senders s WHERE s.sender_id = $1 AND s.platform = 'facebook' AND s.sender_id NOT LIKE 'demo:%' AND ${ownedBrandSql("s.")}`, [senderId],
  ))?.rows?.[0];
  return row ? { senderId, name: (row.display_name || "").trim(), lastWroteAt: row.last_user ? new Date(row.last_user).toISOString() : null } : null;
}

/** «Geree-26-1-474.pdf»: plain letters, because a file name in Cyrillic can arrive broken. */
export const sentFileName = (contractNumber: string): string => `Geree-${contractNumber.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "Uudam"}.pdf`;

const WHY: Record<FbFailureClass, string> = {
  window_closed: "Facebook зөвшөөрсөнгүй: хэрэглэгч сүүлийн 24 цагт бичээгүй байна. Хэрэглэгч бичмэгц дахин илгээнэ үү, эсвэл PDF-ээ татаад Messenger-ээс өөрөө явуулна уу.",
  permission: "Facebook хуудасны эрх хүчингүй байна. PDF-ээ татаад Messenger-ээс явуулна уу.",
  rate_limited: "Facebook түр хязгаарлалаа. Хэдэн минутын дараа дахин илгээнэ үү.",
  transient: "Facebook хариу өгсөнгүй. Дахин илгээнэ үү.",
  suppressed: "Энэ орчноос Messenger рүү илгээх хаалттай байна.",
  attachment_rejected: "Facebook файлыг хүлээж авсангүй. Дахин илгээнэ үү.",
  other: "Facebook илгээж чадсангүй. PDF-ээ татаад Messenger-ээс явуулна уу.",
};
const MAYBE_SENT = "Facebook хариу өгсөнгүй, файл очсон эсэх тодорхойгүй. Дахин илгээхээс өмнө чатаа шалгана уу.";

export type SendResult =
  | { ok: true; status: "sent" | "file_only"; warning?: string }
  | { ok: false; code: number; error: string; alreadySent?: boolean };

const deps = { renderPdf: async (...args: Parameters<typeof import("./pdf").renderContractPdf>) => (await import("./pdf")).renderContractPdf(...args) };
export const setContractSendDepsForTests = (next: Partial<typeof deps>) => Object.assign(deps, next);

/** One running send per contract; one left behind by a server that stopped is let go after three minutes. */
async function claim(contractId: string, senderId: string): Promise<string | null> {
  await queryNeon(`UPDATE travel_contract_sends SET status = 'unknown', reason = 'interrupted', updated_at = NOW() WHERE contract_id = $1 AND status = 'sending' AND created_at < NOW() - ${SEND_STALE_SQL}`, [contractId]);
  const id = randomUUID();
  const made = await queryNeon<{ id: string }>("INSERT INTO travel_contract_sends (id, contract_id, sender_id) VALUES ($1, $2, $3) ON CONFLICT (contract_id) WHERE status = 'sending' DO NOTHING RETURNING id", [id, contractId, senderId]);
  return made?.rows?.length ? id : null;
}

const finish = (id: string, status: ContractSendStatus, reason = "") =>
  queryNeon("UPDATE travel_contract_sends SET status = $2, reason = $3, updated_at = NOW() WHERE id = $1", [id, status, reason.slice(0, 200)])
    .catch((error) => { logWarn("contract_send.record_failed", { message: error instanceof Error ? error.name : "unknown" }); });

/** The token of the page this customer writes to. With one page there is nothing to look up. */
async function tokenFor(senderId: string): Promise<string | null> {
  const env = getEnv();
  const pages = env.facebookPages.length ? env.facebookPages : env.tokenPage ? [{ pageId: env.facebookPageId, token: env.tokenPage }] : [];
  const tokens = pages.map((page) => pageTokenForRecipient(page.pageId, senderId) ?? page.token);
  if (tokens.length < 2) return tokens[0] ?? null;
  for (const token of tokens) {
    const thread = await fetchThreadMessages({ token, senderId, timeoutMs: 5_000 });
    if (thread.status === "ok" && thread.messages.length) return token;
  }
  return null;
}

/** In the chat's history as our side's message: the next reader, the bot and the follow-up series know the contract went out. */
async function remember(senderId: string, mid: string | null, text: string): Promise<void> {
  if (!mid) return;
  await Promise.all([recordOutboundMessage(mid, senderId), dbAppendStaffMessages(senderId, [{ mid, text, at: new Date() }])])
    .catch((error) => logWarn("contract_send.history_failed", { message: error instanceof Error ? error.name : "unknown" }));
}

export type SendInput = {
  contractId: string;
  senderId: string;
  /** Staff saw that it was sent before and send it once more. */
  again?: boolean;
  /** Only the payment message: the PDF arrived, the message did not. */
  noteOnly?: boolean;
};

export async function sendContract({ contractId, senderId, again = false, noteOnly = false }: SendInput): Promise<SendResult> {
  await ensureContractSchema();
  const [contract, settings, recipient] = await Promise.all([getContract(contractId), getContractSettings(), contractRecipient(senderId)]);
  if (!contract) return { ok: false, code: 404, error: "Энэ гэрээ устсан байна." };
  if (!recipient) return { ok: false, code: 404, error: "Энэ хэрэглэгч Messenger чатад алга." };
  if (!settings.organizer.companyName || !settings.organizer.signerName) return { ok: false, code: 400, error: "Эхлээд «Манай талын мэдээлэл»-ийг бөглөнө үү." };
  if (contract.sent && !again && !noteOnly) return { ok: false, code: 409, alreadySent: true, error: "Энэ гэрээг өмнө нь илгээсэн байна." };
  const token = await tokenFor(senderId);
  if (!token) return { ok: false, code: 503, error: WHY.permission };

  const id = await claim(contractId, senderId);
  if (!id) return { ok: false, code: 409, error: "Энэ гэрээг яг одоо илгээж байна. Түр хүлээнэ үү." };
  const log = { contractId, noteOnly };
  const failed = async (detail: FbCallDetail, step: string, unsure: boolean): Promise<SendResult> => {
    const why = classifyFbFailure(detail);
    const maybe = unsure && why === "transient";
    await finish(id, maybe ? "unknown" : "failed", `${step}:${why}:${detail.errorCode ?? detail.status ?? "-"}`);
    logWarn("contract_send.failed", { ...log, step, why, errorCode: detail.errorCode, errorSubcode: detail.errorSubcode });
    return { ok: false, code: 502, error: maybe ? MAYBE_SENT : WHY[why] };
  };

  try {
    if (!noteOnly) {
      const pdf = await deps.renderPdf(contract.data, settings);
      const upload = await uploadPdfBufferDetailed(pdf, sentFileName(contract.contractNumber), token);
      if (!upload.ok || !upload.attachmentId) return await failed(upload, "upload", false);
      const file = await sendFbFileAttachmentDetailed(senderId, upload.attachmentId, token);
      if (!file.ok) return await failed(file, "file", true);
      await remember(senderId, file.messageId, `📄 Аяллын гэрээ илгээсэн: № ${contract.contractNumber}`);
      // Found from this customer from now on, without counting as a change of the contract.
      await queryNeon("UPDATE travel_contracts SET sender_id = $2 WHERE id = $1", [contractId, senderId]).catch(() => null);
    }
    if (settings.sendNote) {
      const note = await sendFbTextDetailed(senderId, settings.sendNote, token);
      if (!note.ok) {
        const why = classifyFbFailure(note);
        await finish(id, "file_only", `note:${why}:${note.errorCode ?? note.status ?? "-"}`);
        logWarn("contract_send.note_failed", { ...log, why, errorCode: note.errorCode });
        return { ok: true, status: "file_only", warning: "Гэрээ очсон, харин төлбөрийн мессеж явсангүй. «Мессежийг илгээх» дээр дарна уу." };
      }
      await remember(senderId, note.messageId, settings.sendNote);
    }
    await finish(id, "sent");
    logInfo("contract_send.sent", log);
    return { ok: true, status: "sent" };
  } catch (error) {
    await finish(id, "failed", `error:${error instanceof Error ? error.name : "unknown"}`);
    throw error;
  }
}
