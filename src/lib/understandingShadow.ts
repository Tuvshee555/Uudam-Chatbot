/**
 * A cheaper model read silently beside the one that answers (owner, 2026-12-19: "we will do easy things on the dry
 * run, nothing real will happen, but we always compare for 3 days, and start using them on the small or easy tasks").
 *
 * After the which-trip model (tripUnderstandingModel.ts) has answered a real customer's message, the same prompt goes
 * to a candidate model and the two readings are stored side by side. The customer's reply is already decided: nothing
 * here can change, delay or fail it. Only a comparison that shows the candidate reads messages the same way is a
 * reason to switch, and switching is a separate, deliberate change.
 *
 * Bounded: on only until the date in settings `extra.understanding_shadow_until`, at most UNDERSTANDING_SHADOW_DAILY_CAP
 * (default 150) calls a day per candidate across all instances, off with UNDERSTANDING_SHADOW=off.
 *
 * Candidates: Claude Haiku on the account the bot already uses, and, only when its three settings are present, one
 * model behind an OpenAI-style API (UNDERSTANDING_SHADOW_ALT_URL / _ALT_MODEL / _ALT_KEY). That one sends customers'
 * messages to another company: setting its key is the owner's decision.
 */
import Anthropic from "@anthropic-ai/sdk";
import { waitUntil } from "@vercel/functions";
import { CLAUDE_FAST_DEFAULT, JSON_RULE, claudeCallShape, claudeEnabled, jsonObjectText } from "./anthropicChat";
import { recordAiUsage } from "./aiUsage";
import { getBrand } from "./brand";
import { queryNeon } from "./neonDb";
import { logWarn } from "./observability";
import { getTravelBotSettings } from "./travelDb";
import { ensureTravelSchema } from "./travelSchema";

const SOURCE = "trip_understanding_shadow";
const TIMEOUT_MS = 20_000;
const MAX_OUTPUT_TOKENS = 600;

export type ShadowInput = { system: string; user: string; primary: string };
type Reading = { text: string; promptTokens: number; completionTokens: number };
type Candidate = { name: string; read: (input: ShadowInput) => Promise<Reading> };

export function shadowDailyCap(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.UNDERSTANDING_SHADOW_DAILY_CAP);
  return Number.isFinite(raw) && raw > 0 ? Math.min(300, Math.trunc(raw)) : 150;
}

/** On until the date staff or the owner set; never without one. */
export function shadowEnabled(extra: Record<string, unknown> | null | undefined, now: number, env: Record<string, string | undefined> = process.env): boolean {
  if (/^(?:off|false|0|no)$/i.test(String(env.UNDERSTANDING_SHADOW ?? "").trim())) return false;
  const until = Date.parse(String(extra?.understanding_shadow_until ?? ""));
  return Number.isFinite(until) && now < until;
}

/** The other company's model, when all three settings are present. */
export function altCandidateConfig(env: Record<string, string | undefined> = process.env): { url: string; model: string; key: string } | null {
  const url = String(env.UNDERSTANDING_SHADOW_ALT_URL ?? "").trim().replace(/\/+$/, "");
  const model = String(env.UNDERSTANDING_SHADOW_ALT_MODEL ?? "").trim();
  const key = String(env.UNDERSTANDING_SHADOW_ALT_KEY ?? "").trim();
  return /^https:\/\//.test(url) && model && key ? { url, model, key } : null;
}

/** The customer's new message as the prompt carries it (tripUnderstanding.ts buildUnderstandingPrompt). */
export function customerMessageOf(user: string): string {
  const at = user.lastIndexOf("\nCustomer's new message: ");
  return at < 0 ? "" : user.slice(at + "\nCustomer's new message: ".length).trim().slice(0, 500);
}

const parse = (text: string): Record<string, unknown> | null => {
  try {
    const value = JSON.parse(jsonObjectText(text)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
};
const list = (value: unknown) => (Array.isArray(value) ? value : []);
const plain = (value: unknown) => (value === null || value === undefined || value === "" ? "" : String(value).trim().toLowerCase());
const sorted = (values: unknown[]) => values.map((value) => plain(value)).filter(Boolean).sort().join(",");
const passengers = (value: unknown) => list(value).map((entry) => {
  const one = (entry ?? {}) as Record<string, unknown>;
  return `${plain(one.kind)}:${Number(one.count) || 1}:${one.age ?? ""}:${one.age === null || one.age === undefined ? "" : plain(one.ageUnit) || "year"}`;
}).sort().join(",");

/** The fields that decide what the bot does with a message, each in a form two models can be compared on. */
const FIELDS: Array<[string, (reading: Record<string, unknown>) => string]> = [
  ["trips", (r) => sorted(list(r.trips))],
  ["certainty", (r) => plain(r.certainty)],
  ["intent", (r) => plain(r.intent)],
  ["need", (r) => plain(r.need)],
  ["topics", (r) => sorted(list(r.topics))],
  ["date", (r) => plain(r.date)],
  ["from", (r) => plain(r.from)],
  ["to", (r) => plain(r.to)],
  ["month", (r) => plain(r.month)],
  ["days", (r) => list(r.days).join("-")],
  ["transport", (r) => plain(r.transport)],
  ["passengers", (r) => passengers(r.passengers)],
  ["hotel", (r) => plain(r.hotel)],
  ["package", (r) => plain(r.package)],
  ["requestedFacts", (r) => sorted(list(r.requestedFacts).map((fact) => (fact as Record<string, unknown> | null)?.field))],
  // Spelled as the customer wrote it, so only whether one was named is compared.
  ["unknown_destination", (r) => (plain(r.unknown_destination) ? "named" : "")],
];
/** A difference in one of these sends the customer down another path. */
export const DECISION_FIELDS: ReadonlySet<string> = new Set(["trips", "certainty", "intent", "need"]);

/** Where the candidate's reading differs from the answering model's. `place` (free text) is not compared. */
export function compareUnderstanding(primary: string, candidate: string): { agree: boolean; differs: string[] } {
  const a = parse(primary);
  const b = parse(candidate);
  if (!a) return { agree: false, differs: ["primary_invalid_json"] };
  if (!b) return { agree: false, differs: ["invalid_json"] };
  const differs = FIELDS.filter(([, read]) => read(a) !== read(b)).map(([name]) => name);
  return { agree: differs.length === 0, differs };
}

let anthropic: Anthropic | null = null;

function haikuCandidate(): Candidate {
  const model = process.env.AI_CLAUDE_FAST_MODEL?.trim() || CLAUDE_FAST_DEFAULT;
  return {
    name: model,
    read: async (input) => {
      anthropic ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      // Thinking, effort and room exactly as the bot would call this model for this step.
      const shape = claudeCallShape(model, "trip_understanding", MAX_OUTPUT_TOKENS);
      const response = await anthropic.messages.create({
        model, max_tokens: shape.maxTokens, system: `${input.system}\n\n${JSON_RULE}`, messages: [{ role: "user", content: input.user }],
        thinking: shape.thinking, output_config: { effort: shape.effort },
      }, { timeout: TIMEOUT_MS, maxRetries: 0 });
      const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("").trim();
      const promptTokens = response.usage.input_tokens + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
      recordAiUsage({ model, source: SOURCE, usage: { prompt_tokens: promptTokens, completion_tokens: response.usage.output_tokens } });
      return { text: jsonObjectText(text), promptTokens, completionTokens: response.usage.output_tokens };
    },
  };
}

/** The request an OpenAI-style API takes for the same prompt. */
export function altRequestBody(model: string, input: Pick<ShadowInput, "system" | "user">) {
  return {
    model, temperature: 0, max_tokens: MAX_OUTPUT_TOKENS, response_format: { type: "json_object" },
    messages: [{ role: "system", content: `${input.system}\n\n${JSON_RULE}` }, { role: "user", content: input.user }],
  };
}

function altCandidate(config: { url: string; model: string; key: string }): Candidate {
  return {
    name: config.model,
    read: async (input) => {
      const response = await fetch(`${config.url}/chat/completions`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.key}` },
        body: JSON.stringify(altRequestBody(config.model, input)), signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`alt_model_http_${response.status}`);
      const body = await response.json() as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      return { text: jsonObjectText(String(body.choices?.[0]?.message?.content ?? "")), promptTokens: Number(body.usage?.prompt_tokens) || 0,
        completionTokens: Number(body.usage?.completion_tokens) || 0 };
    },
  };
}

export const shadowSql = {
  /** One row per call, taken only while today's calls of this candidate are under the cap. [brand, candidate, message, primary, cap] */
  claim: `INSERT INTO travel_understanding_shadow (brand, candidate, message, primary_json)
     SELECT $1, $2, $3, $4
      WHERE (SELECT COUNT(*) FROM travel_understanding_shadow WHERE candidate = $2 AND created_at > NOW() - INTERVAL '24 hours') < $5::int
     RETURNING id`,
  /** [id, status, candidate json, agree, differs, ms, prompt tokens, completion tokens] */
  finish: `UPDATE travel_understanding_shadow SET status = $2, candidate_json = $3, agree = $4::boolean, differs = $5, ms = $6::int,
            prompt_tokens = $7::int, completion_tokens = $8::int WHERE id = $1`,
  prune: `DELETE FROM travel_understanding_shadow WHERE created_at < NOW() - INTERVAL '30 days'`,
} as const;

async function readWith(candidate: Candidate, input: ShadowInput): Promise<void> {
  const claimed = await queryNeon<{ id: number }>(shadowSql.claim,
    [getBrand().storageKey, candidate.name, customerMessageOf(input.user), input.primary.slice(0, 4000), shadowDailyCap()]);
  const id = claimed?.rows[0]?.id;
  if (id === undefined || id === null) return;
  const startedAt = Date.now();
  try {
    const reading = await candidate.read(input);
    const { agree, differs } = compareUnderstanding(input.primary, reading.text);
    await queryNeon(shadowSql.finish, [id, "done", reading.text.slice(0, 4000), agree, differs.join(","), Date.now() - startedAt, reading.promptTokens, reading.completionTokens]);
  } catch (error) {
    await queryNeon(shadowSql.finish, [id, "failed", "", null, error instanceof Error ? error.name.slice(0, 60) : "error", Date.now() - startedAt, 0, 0]).catch(() => {});
  }
}

async function run(input: ShadowInput): Promise<void> {
  const alt = altCandidateConfig();
  const candidates = [...(claudeEnabled() ? [haikuCandidate()] : []), ...(alt ? [altCandidate(alt)] : [])];
  if (!candidates.length) return;
  const extra = ((await getTravelBotSettings().catch(() => null))?.extra ?? {}) as Record<string, unknown>;
  if (!shadowEnabled(extra, Date.now()) || !await ensureTravelSchema()) return;
  await Promise.all(candidates.map((candidate) => readWith(candidate, input)));
}

/** Called after the answering model's reading is in hand. Returns at once; never throws; never touches the reply. */
export function scheduleUnderstandingShadow(input: ShadowInput): void {
  const work = run(input).catch((error) => { logWarn("understanding_shadow.failed", { message: error instanceof Error ? error.name : "unknown" }); });
  try {
    waitUntil(work);
  } catch {
    // Not on Vercel (tests, local node): a detached promise is fine; it never rejects.
    void work;
  }
}

/** Deletes comparisons older than 30 days (the daily job). */
export async function pruneUnderstandingShadow(): Promise<void> {
  if (!await ensureTravelSchema()) return;
  await queryNeon(shadowSql.prune).catch(() => {});
}
