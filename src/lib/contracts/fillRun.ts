/** The live side of «Чатаас бөглөх»: loads the customer's chat, passports and the catalogue, and asks the model (fill.ts holds the rules). */
import { aiBudgetMessage, aiBudgetState } from "../aiUsage";
import { claudeEnabled } from "../anthropicChat";
import { loadCallCatalogue } from "../callAssist/catalogue";
import { listCustomerDocuments } from "../customerDocuments";
import { adminCustomerDocument } from "../customerImageAccess";
import { phonesForSenders } from "../documentSenderPhones";
import { queryNeon } from "../neonDb";
import { askOpenAIChatParts } from "../openaiFallback";
import { passportFields } from "../passportFields";
import { dbGetConversationRows } from "../travelSessionDb";
import type { ContractPassport } from "./ages";
import { FILL_SOURCE, FILL_SYSTEM, fillFromChat, passportsForAges, type AskModel, type FillInput, type FillOutcome, type FillPassport } from "./fill";
import { claimFillCall } from "./store";

const ask: AskModel = async (prompt) => {
  let failure = "";
  const result = await askOpenAIChatParts([{ text: prompt }], {
    source: FILL_SOURCE, systemText: FILL_SYSTEM, jsonMode: true, maxOutputTokens: 3000, timeoutMs: 70_000, maxRetries: 0,
    onFailure: (reason) => { failure = reason.kind; },
  });
  if (result) return { ok: true, text: result.text };
  return { ok: false, error: failure === "billing" || failure === "quota" ? "AI-ийн цэнэг дууссан байна. Админд мэдэгдээрэй." : "AI одоогоор хариулсангүй. Дахин оролдоно уу." };
};

async function loadPassports(senderId: string): Promise<FillPassport[]> {
  const documents = await listCustomerDocuments({ senderId, status: "all", category: "passport", limit: 60 });
  return documents.filter((doc) => doc.category === "passport").map((doc) => ({ documentId: Number(doc.id), photoUrl: adminCustomerDocument(doc).stored_url, fields: passportFields(doc.extracted_json) }));
}

/** Who the customer sent passports of, for the age check. Reads the database only. */
export const contractPassports = async (senderId: string): Promise<ContractPassport[]> => passportsForAges(await loadPassports(senderId));

async function loadFillInput(senderId: string, now = new Date()): Promise<FillInput> {
  const [messages, passports, phones, sender, { trips }] = await Promise.all([
    dbGetConversationRows(senderId),
    loadPassports(senderId),
    phonesForSenders([senderId]).catch(() => new Map<string, string[]>()),
    queryNeon<{ display_name: string | null }>("SELECT display_name FROM travel_senders WHERE sender_id = $1", [senderId]),
    loadCallCatalogue(),
  ]);
  return {
    customerName: (sender?.rows?.[0]?.display_name || "").trim(), messages, phones: phones.get(senderId) ?? [], trips, now, passports,
  };
}

export async function runContractFill(senderId: string): Promise<FillOutcome> {
  if (!claudeEnabled() && !process.env.OPENAI_API_KEY?.trim()) return { ok: false, status: 503, error: "AI тохируулаагүй байна." };
  const budget = await aiBudgetState();
  if (budget.exceeded) return { ok: false, status: 429, error: aiBudgetMessage(budget) };
  return fillFromChat(await loadFillInput(senderId), { ask, claim: claimFillCall });
}
