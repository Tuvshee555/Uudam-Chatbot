import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { TestContext } from "node:test";
import type { TravelTrip } from "../../src/lib/travelTypes";
import { readableTripName } from "../../src/lib/tripNameText";
import { applyTestEnv } from "./env";

export type FixtureTrip = TravelTrip & { id: string };
type HistoryRow = { id: number; sender_id: string; role: string; text: string; attachments: unknown[]; created_at: string };
type LeadRow = { id: number; sender_id: string; kind: string; platform: string; customer_message: string; contact_phone: string; context: string; status: string;
  lead_status: string; created_at: string; seen_at: string | null };
/** A Messenger thread as Meta's Conversations API returns it, or how reading it fails. */
export type ThreadScript =
  | { fail: "timeout" | "permission" | "api_error" | "incomplete" }
  | { messages: Array<{ from: "customer" | "page"; text?: string; agoMs: number; source?: "mobile" | "web" | "pages:private_reply"; id?: string }> };
export type ModelOverride = Partial<{ tripId: string; place: string | null; date: string | null; hotel: string | null;
  passengers: Array<{ kind: "adult" | "child"; count: number; age?: number }>; topics: string[]; certainty: string; intent: string; finalReply: string;
  requestedFacts: Array<{ field: string; evidence: string }>;
  /** The understanding call returns this text as is (malformed JSON, an empty reply). */
  rawUnderstanding: string;
  /** A non-trip need the understanding call proposes, with the exact words that show it (tripUnderstanding.ts). */
  need: string | null; need_evidence: string | null;
  /** The provider refuses every call (HTTP 429 insufficient_quota), as during the 2026-10-30 credit outage. */
  unavailable: boolean }>;

/** One real model completion made through the live pass-through (scripts/chatbot-eval.ts). */
export type LiveModelCall = { model: string; promptTokens: number; completionTokens: number; cachedTokens: number; kind: "understanding" | "reply" | "memory" | "other"; response: string };

/** The actual handler runs unchanged; only external SQL/provider transports are replaced. */
export async function conversationGateHarness(context: TestContext, options: {
  env?: Record<string, string | undefined>;
  /** Fixture bot settings merged over the defaults (hand-over keywords, contact details, quick info). */
  settings?: Record<string, unknown>;
  /**
   * Evaluation only: OpenAI calls go to the real API (every other host stays blocked) under a hard
   * call budget. Routine tests never set this, so `npm test` keeps running on the mocked model.
   */
  liveModel?: { budget: number; onCall?: (call: LiveModelCall) => void };
} = {}) {
  applyTestEnv({ NEON_DATABASE_URL: "postgres://fixture:fixture@127.0.0.1:1/conversation-gate",
    BOOKING_DATABASE_URL: undefined, TRIP_UNDERSTANDING: "on", STAFF_NOTIFY_PSIDS: undefined,
    TELEGRAM_BOT_TOKEN: undefined, TELEGRAM_STAFF_CHAT_IDS: undefined,
    // The follow-up series reads every quiet customer's thread: off unless a journey is about it (follow-up-series-journeys).
    FOLLOW_UP_SERIES: "off", FOLLOW_UP_TYPING_MS: "0", ...options.env });
  const realFetch = globalThis.fetch;
  let liveCalls = 0;
  context.mock.timers.enable({ apis: ["Date"], now: new Date("2098-02-01T04:00:00Z") });
  const history: HistoryRow[] = [], leads: LeadRow[] = [], sends: Array<{ senderId: string; text: string }> = [];
  // Pictures sent by URL (tripCards/send.ts), kept apart from the text sends every journey reads.
  // `message` numbers the Send API call, so a test can tell one package from pictures sent one by one.
  /** Trip lists sent as swipeable cards, in order. */
  const carousels: Array<{ senderId: string; cards: Array<{ title: string; subtitle: string; url: string; link: string | null; payload: string }>; chips: Array<{ title: string; payload: string }> }> = [];
  let refusingCards = false;
  /** Trip lists sent as one album of the trips' numbered pages, in order (tripCards/listPages.ts). */
  const albums: Array<{ senderId: string; urls: string[]; chips: Array<{ title: string; payload: string }> }> = [];
  let refusingAlbums = false;
  let refusingPageAddresses = false;
  let uploads = 0;
  let drawingFails = false;
  /** The trips whose page was asked to be drawn (or read) by the webhook. */
  const drawn: string[] = [];
  const images: Array<{ senderId: string; url: string; quickReplies: number; message: number }> = [];
  let imageMessages = 0;
  const pauses = new Map<string, { paused: boolean; expires_at: string | null; pause_reason: string }>();
  const logs: Array<{ level: string; event: string; senderHash: string; fields: Record<string, unknown> }> = [];
  const failingRecipients = new Set<string>();
  const seen = new Map<string, number>();
  const models: Array<{ user: string; response: ModelOverride }> = [];
  const answerModels: string[] = [];
  const blockedNetwork: string[] = [];
  let catalog: FixtureTrip[] = [];
  let override: ModelOverride = {};
  // Customers read ALL-CAPS trip names in normal letters (src/lib/tripNameText.ts; its own journey checks the sent
  // text in `rawSends`). Journeys name trips as the fixture saved them, so the recorded sends carry the saved name.
  const rawSends: Array<{ senderId: string; text: string }> = [];
  const withSavedNames = (text: string) => [...catalog].sort((a, b) => b.route_name.length - a.route_name.length)
    .reduce((value, trip) => value.replaceAll(readableTripName(trip.route_name), trip.route_name), text);
  const savedNameHistory = (senderId: string) => history.filter((row) => row.sender_id === senderId)
    .map((row) => row.role === "assistant" ? { ...row, text: withSavedNames(row.text) } : row);
  // Owner-entered bot settings (faq, special_offers, discount_policies ...) layered over the fixture row.
  let settingsOverride: Record<string, unknown> = {};
  let serial = 0;
  // Staff takeover (staffTakeover.ts): the scripted Meta thread per customer, the ids the bot
  // recorded for its own sends, and when a consultant last replied.
  const threads = new Map<string, ThreadScript>();
  const outbound = new Map<string, { recipient: string; at: number }>();
  const lastStaffReply = new Map<string, string>();
  // Which surface a consultant took over from (travel_senders.takeover_source).
  const takeoverSource = new Map<string, string>();
  // When staff handed the conversation back to the bot (travel_senders.bot_released_at).
  const released = new Map<string, string>();
  const graphAuth: Array<{ kind: "send" | "thread" | "other"; customer: string; token: string; proof: string }> = [];
  // Echo observations (travel_echo_events): shape and app id, never text (echoObserver.ts).
  const echoes: Array<{ recipient: string; appId: string; classification: string; hasBotMetadata: boolean; deliveredBy: string; verdict: string }> = [];
  // Runs once at the next model call: something that happens while the bot is composing.
  let duringModel: (() => void) | null = null;
  // The follow-up columns of travel_senders (followUp.ts) and each sender's platform (dbTrackSender).
  const followUps = new Map<string, { slot: string; question: string; armedAt: string | null; sentAt: string | null }>();
  const senderPlatform = new Map<string, string>();
  // The follow-up series' columns of travel_senders and its log (followUpSeries.ts).
  const series = new Map<string, { spellAt: string | null; step: number; lastAt: string | null; nextAt: string | null; done: boolean }>();
  const seriesLog: Array<{ senderId: string; step: number; kind: string; outcome: string; reason: string; staffChat: boolean; text: string }> = [];
  /** Facebook customers with a stored message newer than `windowStart`, each with the time of their last one. */
  const seriesCustomers = (windowStart: string) => [...senderPlatform.entries()].filter(([id, platform]) => platform === "facebook" && !id.startsWith("demo:"))
    .flatMap(([id]) => {
      const last = history.filter((row) => row.sender_id === id && row.role === "user").at(-1);
      return last && new Date(last.created_at).toISOString() > new Date(windowStart).toISOString() ? [{ id, lastUser: new Date(last.created_at).toISOString() }] : [];
    });
  // «Get Started» taps (dbMarkGetStarted) and when each was handled by the nudge sweep (getStartedNudge.ts).
  const getStarted = new Map<string, { tappedAt: string; nudgedAt: string | null }>();
  const iso = (value: unknown) => new Date(String(value)).toISOString();
  let sweepLockAt: number | null = null;
  // Runs once when this customer's Messenger thread is next read (e.g. a consultant takes over meanwhile).
  const threadHooks = new Map<string, () => void>();
  // The metadata each Messenger send carried (the bot's own marker makes the takeover guard apply).
  const sendMetadata: Array<{ senderId: string; metadata: string | null; quickReplies: string[] }> = [];
  // Trips whose current page is drawn and stored (trip_card_images, read by tripCards/covers.ts).
  const storedCovers = new Set<string>();
  const withPhotos = (trips: FixtureTrip[]) => trips.map((trip) => storedCovers.has(trip.id) && !trip.photo_urls?.length ? { ...trip, photo_urls: [`https://photos.invalid/${trip.id}.jpg`] } : trip);
  let coverLookupMs = 0;
  const result = (rows: unknown[] = []) => ({ rows, rowCount: rows.length });
  /** Waits (real time, up to 2 s) until fire-and-forget writes make `done` true. Only Date is mocked. */
  const settle = async (done: () => boolean) => {
    for (let waited = 0; waited < 2000 && !done(); waited += 5) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const query = async (sql: string, params: unknown[] = []) => {
    const sender = String(params[0] ?? "");
    // The stored-page lookup: [brand, ids[], hashes[]], aligned by index; a stored trip's version starts with its hash.
    if (/FROM trip_card_images/i.test(sql) && Array.isArray(params[1]) && Array.isArray(params[2])) {
      const ids = params[1] as string[], hashes = params[2] as string[];
      if (coverLookupMs) await new Promise((resolve) => setTimeout(resolve, coverLookupMs));
      return result(ids.flatMap((id, i) => storedCovers.has(id) ? [{ trip_id: id, version: `${hashes[i]}-fixturecover` }] : []));
    }
    // Follow-up arming, sweep and claim (followUp.ts). Times come from the mocked clock; each WHERE condition
    // is applied only when the statement holds it, so a query that drops one is caught here.
    if (/UPDATE travel_senders SET follow_up_slot = \$2, follow_up_question = \$3/i.test(sql)) {
      followUps.set(sender, { slot: String(params[1]), question: String(params[2]), armedAt: new Date().toISOString(), sentAt: followUps.get(sender)?.sentAt ?? null });
      return result();
    }
    if (/UPDATE travel_senders SET follow_up_slot = '', follow_up_question = ''/i.test(sql)) {
      const state = followUps.get(sender);
      if (state && (!/follow_up_armed_at = \$2/i.test(sql) || state.armedAt === new Date(String(params[1])).toISOString())) Object.assign(state, { slot: "", question: "" });
      return result();
    }
    if (/SELECT sender_id, follow_up_slot AS slot/i.test(sql)) {
      const [dueBy, windowStart, cooldown, limit] = params.map(String);
      const holds = (condition: string) => sql.includes(condition);
      return result([...followUps.entries()].filter(([id, state]) => state.slot && state.question && state.armedAt
        && (!holds("platform = 'facebook'") || senderPlatform.get(id) === "facebook") && (!holds("NOT LIKE 'demo:%'") || !id.startsWith("demo:"))
        && state.armedAt <= new Date(dueBy).toISOString()
        && (!holds("follow_up_armed_at > $2") || state.armedAt > new Date(windowStart).toISOString())
        && (!holds("follow_up_sent_at < $3") || !state.sentAt || state.sentAt < new Date(cooldown).toISOString()))
        .sort((a, b) => String(a[1].armedAt).localeCompare(String(b[1].armedAt))).slice(0, Number(limit))
        .map(([id, state]) => ({ sender_id: id, slot: state.slot, question: state.question, armed_at: state.armedAt })));
    }
    if (/UPDATE travel_senders SET follow_up_sent_at = \$3/i.test(sql)) {
      const state = followUps.get(sender);
      const fresh = state && state.slot && state.armedAt === new Date(String(params[1])).toISOString()
        && (!sql.includes("follow_up_sent_at < $4") || !state.sentAt || state.sentAt < new Date(String(params[3])).toISOString());
      if (!fresh) return result();
      Object.assign(state, { sentAt: new Date(String(params[2])).toISOString(),
        ...(sql.includes("follow_up_slot = ''") ? { slot: "", question: "" } : {}) });
      return result([{ sender_id: sender }]);
    }
    // The follow-up series (followUpSeries.ts): customers by their last stored message, the state of each silence,
    // the atomic claim of one message, and the record of what was sent, recorded (dry run) or ruled out.
    if (/SELECT s\.sender_id, s\.series_spell_at AS spell_at/i.test(sql)) {
      const [windowStart, quietBy, nowAt, limit] = params.map(String);
      return result(seriesCustomers(windowStart).filter(({ id, lastUser }) => {
        const state = series.get(id);
        return lastUser <= iso(quietBy) && (state?.spellAt !== lastUser || (!state.done && (!state.nextAt || state.nextAt <= iso(nowAt))));
      }).sort((a, b) => a.lastUser.localeCompare(b.lastUser)).slice(0, Number(limit)).map(({ id, lastUser }) => {
        const state = series.get(id);
        return { sender_id: id, spell_at: state?.spellAt ?? null, step: state?.step ?? 0, last_at: state?.lastAt ?? null,
          question: followUps.get(id)?.question ?? "", armed_at: followUps.get(id)?.armedAt ?? null, last_user: lastUser };
      }));
    }
    if (/SELECT MIN\(CASE WHEN s\.series_spell_at/i.test(sql)) {
      const firstLook = Number(/INTERVAL '(\d+) minutes'/.exec(sql)?.[1] ?? 55) * 60_000;
      const times = seriesCustomers(String(params[0])).flatMap(({ id, lastUser }) => {
        const state = series.get(id);
        if (state?.spellAt !== lastUser) return [Date.parse(lastUser) + firstLook];
        return state.done || !state.nextAt ? [] : [Date.parse(state.nextAt)];
      });
      return result([{ at: times.length ? new Date(Math.min(...times)).toISOString() : null }]);
    }
    if (/UPDATE travel_senders SET series_spell_at = \$2::timestamptz,\s+series_step = CASE/i.test(sql)) {
      const spellAt = iso(params[1]);
      const state = series.get(sender);
      const same = state?.spellAt === spellAt;
      series.set(sender, { spellAt, step: same ? state!.step : 0, lastAt: same ? state!.lastAt : null, done: Boolean(params[2]), nextAt: params[3] ? iso(params[3]) : null });
      return result();
    }
    if (/UPDATE travel_senders SET series_spell_at = \$2::timestamptz, series_step = \$4/i.test(sql)) {
      const spellAt = iso(params[1]);
      const state = series.get(sender);
      const free = state?.spellAt !== spellAt ? Number(params[2]) === 0 : state.step === Number(params[2]) && !state.done;
      if (!free) return result();
      series.set(sender, { spellAt, step: Number(params[3]), lastAt: iso(params[4]), done: Boolean(params[5]), nextAt: params[6] ? iso(params[6]) : null });
      return result([{ sender_id: sender }]);
    }
    if (/INSERT INTO travel_follow_up_series_log/i.test(sql)) {
      seriesLog.push({ senderId: sender, step: Number(params[3]), kind: String(params[4]), outcome: String(params[5]), reason: String(params[6]),
        staffChat: Boolean(params[7]), text: String(params[8]) });
      return result();
    }
    if (/SELECT kind, lead_status, assigned_to, contact_phone, created_at FROM travel_leads/i.test(sql)) {
      return result(leads.filter((lead) => lead.sender_id === sender && Date.now() - Date.parse(lead.created_at) < 14 * 86_400_000)
        .map((lead) => ({ kind: lead.kind, lead_status: lead.lead_status, assigned_to: (lead as { assigned_to?: string }).assigned_to ?? "",
          contact_phone: lead.contact_phone, created_at: lead.created_at })));
    }
    // «Ботод буцаах» (dbResumeSender): the pause is cleared and bot_released_at is set.
    if (/UPDATE travel_senders\s+SET paused = FALSE, pause_reason = '', paused_at = NULL, expires_at = NULL, msg_count = 0/i.test(sql)) {
      pauses.delete(sender);
      released.set(sender, new Date().toISOString());
      return result();
    }
    // The traffic sweep's one-row lock (trafficSweep.ts): one claim per 4 minutes of the mocked clock.
    if (/INSERT INTO travel_sweep_lock/i.test(sql)) {
      const minutes = Number(params[0] || 4);
      if (sweepLockAt !== null && Date.now() - sweepLockAt < minutes * 60_000) return result();
      sweepLockAt = Date.now();
      return result([{ id: 1 }]);
    }
    // Postgres NOW() keeps MICROseconds; a value read back into a JavaScript Date keeps milliseconds. The tap time is
    // held at microsecond precision here so an exact "=" against the read-back value fails, as it does in production.
    if (/INSERT INTO travel_senders \(sender_id, platform, last_seen, msg_count, get_started_at/i.test(sql)) {
      senderPlatform.set(sender, String(params[1] ?? ""));
      getStarted.set(sender, { tappedAt: `${new Date().toISOString().slice(0, 23)}417Z`, nudgedAt: getStarted.get(sender)?.nudgedAt ?? null });
      return result();
    }
    if (/SELECT sender_id, get_started_at AS tapped_at FROM travel_senders/i.test(sql)) {
      const [dueBy, windowStart, limit] = params;
      const at = (value: unknown) => Date.parse(String(value));
      return result([...getStarted.entries()].filter(([id, state]) => senderPlatform.get(id) === "facebook" && !id.startsWith("demo:")
        && at(state.tappedAt) <= at(dueBy) && at(state.tappedAt) > at(windowStart) && (!state.nudgedAt || at(state.nudgedAt) < at(state.tappedAt)))
        .sort((a, b) => a[1].tappedAt.localeCompare(b[1].tappedAt)).slice(0, Number(limit))
        // pg hands back a Date: milliseconds only.
        .map(([id, state]) => ({ sender_id: id, tapped_at: new Date(state.tappedAt) })));
    }
    if (/UPDATE travel_senders SET get_started_nudge_at = \$3/i.test(sql)) {
      const state = getStarted.get(sender);
      if (!state) return result();
      const exact = /get_started_at = \$2::timestamptz/i.test(sql);
      const matches = exact ? state.tappedAt === String(params[1]) : Math.abs(Date.parse(state.tappedAt) - Date.parse(String(params[1]))) < 1;
      if (!matches || (state.nudgedAt && Date.parse(state.nudgedAt) >= Date.parse(state.tappedAt))) return result();
      state.nudgedAt = iso(params[2]);
      return result([{ sender_id: sender }]);
    }
    if (/INSERT INTO travel_outbound_messages/i.test(sql)) {
      if (!outbound.has(sender)) outbound.set(sender, { recipient: String(params[1] ?? ""), at: Date.now() });
      return result();
    }
    if (/SELECT mid FROM travel_outbound_messages WHERE mid = ANY/i.test(sql)) {
      return result(((params[0] as string[]) || []).filter((mid) => outbound.has(mid)).map((mid) => ({ mid })));
    }
    if (/SELECT min\(created_at\) AS since FROM travel_outbound_messages/i.test(sql)) {
      const first = Math.min(...[...outbound.values()].map((entry) => entry.at));
      return result([{ since: Number.isFinite(first) ? new Date(first).toISOString() : null }]);
    }
    if (/SELECT created_at AS at, text FROM travel_conversations/i.test(sql)) {
      return result(history.filter((row) => row.sender_id === sender && row.role === "assistant").map((row) => ({ at: row.created_at, text: row.text })));
    }
    if (/UPDATE travel_senders SET last_staff_reply_at/i.test(sql)) {
      lastStaffReply.set(sender, String(params[1]));
      if (params[2]) takeoverSource.set(sender, String(params[2]));
      return result();
    }
    if (/SELECT bot_released_at AS released FROM travel_senders/i.test(sql)) {
      return result([{ released: released.get(sender) ?? null }]);
    }
    if (/INSERT INTO travel_echo_events/i.test(sql)) {
      echoes.push({ recipient: String(params[1]), appId: String(params[3]), hasBotMetadata: Boolean(params[4]),
        classification: String(params[5]), deliveredBy: String(params[8]), verdict: String(params[9] ?? "") });
      return result();
    }
    // A consultant's message read from the thread or proven by its echo (dbAppendStaffMessages):
    // role 'staff', stored once per Meta message id.
    if (/INSERT INTO travel_conversations \(sender_id, role, text, attachments, created_at, mid\)/i.test(sql)) {
      if (!history.some((row) => (row as HistoryRow & { mid?: string }).mid === String(params[3]))) {
        history.push(Object.assign({ id: (history.at(-1)?.id || 0) + 1, sender_id: sender, role: "staff", text: String(params[1]),
          attachments: [], created_at: String(params[2]) }, { mid: String(params[3]) }));
      }
      return result();
    }
    if (/AS staff,[\s\S]*AS assigned,[\s\S]*AS open/i.test(sql)) {
      const staffAt = lastStaffReply.get(sender);
      const releasedAt = released.get(sender);
      const open = leads.some((lead) => lead.sender_id === sender && ["new_lead", "contacted", "no_answer"].includes(lead.lead_status)
        && Date.now() - Date.parse(lead.created_at) < 3 * 86_400_000);
      return result([{ staff: Boolean(staffAt && Date.now() - Date.parse(staffAt) < 7 * 86_400_000
        && (!releasedAt || Date.parse(staffAt) > Date.parse(releasedAt))), assigned: false, open }]);
    }
    if (/SELECT[\s\S]*FROM travel_trip_entries/i.test(sql)) {
      if (/WHERE\s+id\s*=\s*\$1/i.test(sql)) return result(withPhotos(catalog.filter(trip => trip.id === sender)));
      if (params[1] === "archived") return result(catalog.filter(trip => trip.status === "archived"));
      return result(withPhotos(catalog));
    }
    if (/SELECT[\s\S]*FROM travel_bot_settings/i.test(sql)) return result([{
      business_name: "Fixture agency", system_prompt: "Use catalog facts only", handoff_enabled: true,
      handoff_keywords: [], quick_info_keywords: [], chat_buttons: [],
      extra: { greeting: { enabled: false }, goodbye: { enabled: false }, reminder_enabled: false },
      ...(options.settings || {}),
      ...settingsOverride,
    }]);
    if (/SELECT[\s\S]*FROM travel_(?:bot_control|page_control)/i.test(sql)) return result([{ bot_paused: false, photo_only: false }]);
    if (/INSERT INTO travel_conversations/i.test(sql)) {
      const id = (history.at(-1)?.id || 0) + 1;
      history.push({ id, sender_id: sender, role: String(params[1]), text: String(params[2]),
        attachments: JSON.parse(String(params[3] || "[]")), created_at: new Date().toISOString() });
      return result([{ id }]);
    }
    if (/DELETE FROM travel_conversations WHERE sender_id = \$1 AND role = 'user' AND id = ANY/i.test(sql)) {
      const ids = new Set((params[1] as number[]).map(Number));
      for (let index = history.length - 1; index >= 0; index -= 1) {
        if (history[index].sender_id === sender && history[index].role === "user" && ids.has(history[index].id)) history.splice(index, 1);
      }
      return result();
    }
    if (/UPDATE travel_conversations SET attachments/i.test(sql)) {
      const row = history.find((entry) => entry.id === Number(params[0]));
      if (row) row.attachments = [...row.attachments, ...JSON.parse(String(params[1]))];
      return result();
    }
    if (/SELECT 1 AS one FROM travel_conversations/i.test(sql)) {
      const found = history.some((entry) => entry.sender_id === params[0] && entry.role === "assistant"
        && params.slice(1).some((part) => typeof part === "string" && JSON.stringify(entry.attachments).includes(part)));
      return result(found ? [{ one: 1 }] : []);
    }
    // What staff wrote to everyone else (staffCheckIn.ts).
    if (/SELECT sender_id AS who, text AS said FROM travel_conversations/i.test(sql)) {
      return result(history.filter((row) => row.role === "staff" && row.sender_id !== params[0]).map((row) => ({ who: row.sender_id, said: row.text })));
    }
    if (/SELECT[\s\S]*FROM travel_conversations/i.test(sql)) {
      const rows = history.filter(row => row.sender_id === sender);
      return /id > \$2/.test(sql) ? result(rows.filter(row => row.id > Number(params[1])))
        : result(rows.slice(-Number(params[1] || 50)).reverse());
    }
    if (/COUNT[\s\S]*FROM travel_leads/i.test(sql)) return result([{ count: String(leads.filter(lead => lead.sender_id === sender && lead.kind === params[1]).length) }]);
    if (/INSERT INTO travel_leads/i.test(sql)) {
      const lead = { id: leads.length + 1, kind: String(params[0]), platform: String(params[1]), sender_id: String(params[2]),
        customer_message: String(params[3]), contact_phone: String(params[4] || ""), context: String(params[5]), status: "new",
        lead_status: "new_lead", created_at: new Date().toISOString(), seen_at: null };
      lead.context = withSavedNames(lead.context);
      leads.push(lead); return result([lead]);
    }
    if (/INSERT INTO travel_error_logs/i.test(sql)) {
      logs.push({ level: String(params[0]), event: String(params[1]), senderHash: String(params[5] || ""), fields: JSON.parse(String(params[6] || "{}")) });
      return result();
    }
    if (/SELECT COUNT\(\*\)::int AS n FROM travel_error_logs WHERE event = 'webhook.inbound_outcome'/i.test(sql)) {
      return result([{ n: logs.filter(log => log.event === "webhook.inbound_outcome" && log.fields.eventKeyHash === params[0] && log.fields.status === "failed").length }]);
    }
    if (/SELECT \* FROM travel_leads WHERE sender_id = \$1/i.test(sql)) {
      const own = leads.filter(lead => lead.sender_id === sender).sort((a, b) => Number(b.kind === "booking") - Number(a.kind === "booking") || b.id - a.id);
      return result(own.slice(0, 1));
    }
    if (/UPDATE travel_leads SET status = 'new'/i.test(sql)) {
      const lead = leads.find(row => row.id === Number(params[0]));
      if (!lead) return result();
      lead.status = "new"; lead.seen_at = null; lead.context = `${lead.context}\n${String(params[1])}`;
      return result([{ id: lead.id }]);
    }
    if (/SELECT paused, expires_at(?:, pause_reason)? FROM travel_senders/i.test(sql)) return result(pauses.has(sender) ? [pauses.get(sender)!] : []);
    if (/INSERT INTO travel_senders \(sender_id, paused,/i.test(sql)) {
      pauses.set(sender, { paused: true, expires_at: String(params[2]), pause_reason: String(params[1]) }); return result();
    }
    if (/INSERT INTO travel_senders \(sender_id, platform,/i.test(sql)) {
      senderPlatform.set(sender, String(params[1] ?? ""));
      seen.set(sender, (seen.get(sender) || 0) + 1);
      return result([{ msg_count: seen.get(sender), prev_msg_at: null, get_started_at: getStarted.get(sender)?.tappedAt ?? null }]);
    }
    // A customer image is receipted before the webhook acks (customerImageIngest); classification
    // itself never runs here — its claim UPDATE finds nothing.
    if (/INSERT INTO travel_customer_documents/i.test(sql)) {
      return result([{ id: ++serial, platform: params[0], sender_id: params[1], page_id: params[2], event_key: params[3],
        attachment_index: params[4], attachment_id: params[5], source_url: params[6], ingest_status: "pending" }]);
    }
    // Memory projections, document stores and nonessential claims start empty;
    // the full turn history above stays durable across handler invocations.
    return result();
  };
  const { Pool } = await import("pg");
  context.mock.method(Pool.prototype, "query", query as unknown as typeof Pool.prototype.query);
  context.mock.method(Pool.prototype, "connect", (async () => ({ query, release() {} })) as unknown as typeof Pool.prototype.connect);
  context.mock.method(globalThis, "fetch", async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/me/message_attachments") && init?.body instanceof FormData) { uploads += 1; return Response.json({ attachment_id: `fixture-file-${uploads}` }); }
    const body = JSON.parse(String(init?.body || "{}"));
    if (url === "https://api.openai.com/v1/chat/completions" && override.unavailable) {
      return new Response(JSON.stringify({ error: { message: "quota", type: "insufficient_quota", code: "insufficient_quota" } }), { status: 429 });
    }
    if (url === "https://api.openai.com/v1/chat/completions" && options.liveModel) {
      // Hard cap: a run that grows past its approved budget stops instead of draining the key.
      if (++liveCalls > options.liveModel.budget) throw new Error(`evaluation stopped: model call budget of ${options.liveModel.budget} reached`);
      const response = await realFetch(input as string, init);
      const data = await response.clone().json().catch(() => null) as { usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }; choices?: Array<{ message?: { content?: string } }> } | null;
      const messages = (body.messages || []) as Array<{ content: string | Array<{ text?: string }> }>;
      const prompt = messages.map(message => typeof message.content === "string" ? message.content : message.content.map(part => part.text || "").join("\n")).join("\n");
      options.liveModel.onCall?.({
        response: String(data?.choices?.[0]?.message?.content || ""),
        model: String(body.model || ""), promptTokens: Number(data?.usage?.prompt_tokens || 0), completionTokens: Number(data?.usage?.completion_tokens || 0),
        cachedTokens: Number(data?.usage?.prompt_tokens_details?.cached_tokens || 0),
        kind: prompt.includes("Catalog (key | name | length | next departures):") ? "understanding" : prompt.includes("maintain long-term memory") ? "memory"
          : prompt.includes("Reply rules:") ? "reply" : "other",
      });
      return response;
    }
    if (url === "https://api.openai.com/v1/chat/completions") {
      if (duringModel) { const hook = duringModel; duringModel = null; hook(); }
      const messages = body.messages as Array<{ content: string | Array<{ text?: string }> }>;
      const prompt = messages.map(message => typeof message.content === "string" ? message.content : message.content.map(part => part.text || "").join("\n")).join("\n");
      let content = "REFER";
      if (prompt.includes("Catalog (key | name | length | next departures):")) {
        const target = catalog.find(trip => trip.id === override.tripId);
        const key = [...prompt.matchAll(/^(T\d+) \| ([^|\n]+)/gm)].find(match => target && match[2].trim().startsWith(target.route_name))?.[1];
        const response = { place: null, intent: "trip", topics: ["price"], trips: key ? [key] : [], certainty: key ? "one" : "none",
          date: null, from: null, to: null, month: null, days: null, transport: null, hotel: null, package: null, passengers: [], unknown_destination: null,
          ...override };
        delete (response as Record<string, unknown>).tripId;
        delete (response as Record<string, unknown>).finalReply;
        delete (response as Record<string, unknown>).rawUnderstanding;
        models.push({ user: prompt, response: override });
        content = override.rawUnderstanding ?? JSON.stringify(response);
      } else if (prompt.includes("maintain long-term memory")) content = "";
      else if (prompt.includes("Reply rules:")) { answerModels.push(prompt); content = override.finalReply || "REFER"; }
      return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }), { status: 200 });
    }
    if (/^https:\/\/graph\.facebook\.com\//.test(url)) {
      // Which page token (and appsecret_proof) each Graph call used: the Meta-app migration sends
      // through one app or the other per customer.
      const { searchParams: params, pathname } = new URL(url);
      graphAuth.push({ kind: pathname.endsWith("/me/conversations") ? "thread" : pathname.endsWith("/me/messages") ? "send" : "other",
        customer: params.get("user_id") || String(body.recipient?.id || ""),
        token: params.get("access_token") || "", proof: params.get("appsecret_proof") || "" });
    }
    if (/^https:\/\/graph\.facebook\.com\/[^/]+\/me\/conversations\?platform=messenger&user_id=/.test(url)) {
      const customer = new URL(url).searchParams.get("user_id") || "";
      const hook = threadHooks.get(customer);
      if (hook) { threadHooks.delete(customer); hook(); }
      const script = threads.get(customer);
      if (script && "fail" in script) {
        if (script.fail === "timeout") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
        if (script.fail === "permission") return Response.json({ error: { message: "(#200) Permissions error", code: 200 } }, { status: 403 });
        if (script.fail === "api_error") return Response.json({ error: { message: "An unknown error occurred", code: 1 } }, { status: 500 });
        return Response.json({ paging: {} });
      }
      const messages = (script?.messages ?? []).map((entry, index) => ({
        // Meta message ids are unique across conversations: staff messages are stored once per id.
        id: entry.id ?? `m_thread_${customer}_${index}`,
        from: { id: entry.from === "page" ? "1234567890" : customer },
        message: entry.text ?? "",
        created_time: new Date(Date.now() - entry.agoMs).toISOString(),
        tags: { data: [{ name: "inbox" }, { name: "read" }, { name: "sent" }, ...(entry.from === "page" ? [{ name: `source:${entry.source ?? "web"}` }] : [])] },
      }));
      return Response.json(script ? { data: [{ messages: { data: messages } }] } : { data: [] });
    }
    if (url.includes("/api/trip-cards?id=")) {
      drawn.push(new URL(url).searchParams.get("id") ?? "");
      return drawingFails ? new Response("{}", { status: 500 }) : Response.json({ version: "fixture-1" });
    }
    if (/^https:\/\/graph\.(?:facebook|instagram)\.com\//.test(url)) {
      if (failingRecipients.has(String(body.recipient?.id || ""))) {
        return new Response(JSON.stringify({ error: { message: "(#100) Length of param message[text] must be less than or equal to 2000", code: 100 } }), { status: 400 });
      }
      const album = (body.message?.attachments ?? []) as Array<{ payload?: { url?: string } }>;
      if (album.length) {
        if (refusingAlbums) return new Response(JSON.stringify({ error: { message: "(#100) Failed to fetch the file from the url", code: 100 } }), { status: 400 });
        albums.push({ senderId: String(body.recipient?.id || ""), urls: album.map((part) => String(part.payload?.url || "")),
          chips: (body.message.quick_replies ?? []).map((reply: { title: string; payload: string }) => ({ title: reply.title, payload: withSavedNames(reply.payload) })) });
      }
      const pictures = [body.message?.attachment, ...(body.message?.attachments || [])].filter((part) => part?.type === "image");
      if (refusingPageAddresses && pictures.some((part) => part.payload?.url)) return new Response(JSON.stringify({ error: { message: "(#100) Upload attachment failure.", code: 100, error_subcode: 2018047 } }), { status: 400 });
      if (pictures.length) imageMessages += 1;
      for (const part of pictures) {
        images.push({ senderId: String(body.recipient?.id || ""), url: String(part.payload?.url || part.payload?.attachment_id || ""), quickReplies: body.message.quick_replies?.length ?? 0, message: imageMessages });
      }
      // A trip list's cards (listCovers.ts): the customer reads each card's title and line; the photo is fetched by Meta.
      const cards = body.message?.attachment?.payload?.elements as Array<{ title: string; subtitle?: string; image_url: string; default_action?: { url: string }; buttons?: Array<{ payload: string }> }> | undefined;
      if (cards) {
        if (refusingCards) return new Response(JSON.stringify({ error: { message: "(#100) Invalid template", code: 100 } }), { status: 400 });
        const senderId = String(body.recipient?.id || "");
        imageMessages += 1;
        carousels.push({ senderId, cards: cards.map((card) => ({ title: withSavedNames(card.title), subtitle: card.subtitle ?? "", url: card.image_url, link: card.default_action?.url ?? null, payload: card.buttons?.[0]?.payload ?? "" })),
          chips: (body.message.quick_replies ?? []).map((reply: { title: string; payload: string }) => ({ title: reply.title, payload: reply.payload })) });
        for (const card of cards) images.push({ senderId, url: card.image_url, quickReplies: body.message.quick_replies?.length ?? 0, message: imageMessages });
      }
      if (body.message?.text) {
        rawSends.push({ senderId: String(body.recipient?.id || ""), text: body.message.text });
        sends.push({ senderId: String(body.recipient?.id || ""), text: withSavedNames(body.message.text) });
        sendMetadata.push({ senderId: String(body.recipient?.id || ""), metadata: body.message.metadata ?? null,
          quickReplies: Array.isArray(body.message.quick_replies) ? body.message.quick_replies.map((reply: { payload?: string }) => String(reply.payload ?? "")) : [] });
      }
      return new Response(JSON.stringify({ recipient_id: body.recipient?.id || "fixture", message_id: `fixture-${++serial}`, data: [] }), { status: 200 });
    }
    blockedNetwork.push(url);
    throw new Error(`Conversation gate blocked unexpected network endpoint: ${new URL(url).hostname}`);
  });
  const env = await import("../../src/lib/env");
  env.resetEnvCacheForTests();
  const webhook = await import("../../src/pages/api/webhook");
  const demo = await import("../../src/pages/api/demo");
  const followUpCron = await import("../../src/pages/api/cron/follow-up");
  const { getTripSelection } = await import("../../src/lib/tripSelectionState");
  const { closeNeonPool } = await import("../../src/lib/neonDb");
  /** POST one signed webhook delivery and collect the handler's effects. */
  const deliver = async (payload: unknown, signSecret = "test-meta-secret") => {
    const raw = Buffer.from(JSON.stringify(payload));
    const req = { method: "POST", url: "/api/webhook", query: {}, headers: { "content-type": "application/json", "content-length": String(raw.length),
      "x-hub-signature-256": `sha256=${createHmac("sha256", signSecret).update(raw).digest("hex")}` },
      async *[Symbol.asyncIterator]() { yield raw; } };
    let status = 200;
    const res = { status(code: number) { status = code; return res; }, json() { return res; }, send() { return res; }, end() { return res; }, setHeader() {}, get statusCode() { return status; } };
    await webhook.default(req as never, res as never);
    return status;
  };
  const turn = async (senderId: string, text: string, model: ModelOverride = {}, eventId = `gate-event-${++serial}`,
    options: { platform?: "facebook" | "instagram"; signSecret?: string; postback?: boolean | { title: string; payload: string } } = {}) => {
    override = model;
    const beforeSend = sends.length, beforeLead = leads.length, beforeModel = models.length, beforeAnswerModel = answerModels.length;
    // A button tap: no message, no mid — only the postback's title (webhook derives the text).
    const event = options.postback
      ? { sender: { id: senderId }, recipient: { id: "1234567890" }, timestamp: Date.now(), postback: typeof options.postback === "object" ? options.postback : { title: text, payload: text } }
      : { sender: { id: senderId }, recipient: { id: "1234567890" }, timestamp: Date.now(), message: { mid: eventId, text } };
    // Facebook (the configured fixture page): the bot reads the Messenger thread before replying.
    const payload = options.platform === "facebook"
      ? { object: "page", entry: [{ id: "1234567890", time: Date.now(), messaging: [event] }] }
      : { object: "instagram", entry: [{ id: "gate-page", messaging: [{ sender: { id: senderId }, message: { mid: eventId, text } }] }] };
    const status = await deliver(payload, options.signSecret);
    if (process.env.CONVERSATION_GATE_TRACE === "1") console.log(`CONVERSATION_GATE_TURN ${JSON.stringify({ senderId, text, sends: sends.slice(beforeSend), selection: await getTripSelection(senderId) })}`);
    return { status, sends: sends.slice(beforeSend), leads: leads.slice(beforeLead), modelCalls: models.length - beforeModel, answerModelCalls: answerModels.length - beforeAnswerModel,
      selection: await getTripSelection(senderId), history: savedNameHistory(senderId) };
  };
  const demoTurn = async (conversationId: string, text: string, model: ModelOverride = {}) => {
    override = model;
    let status = 200;
    let body: Record<string, unknown> = {};
    const req = { method: "POST", url: "/api/demo", query: {}, headers: { "x-uudam-demo-qa": "1" },
      body: { text, conversationId }, socket: { remoteAddress: "127.0.0.1" } };
    const res = { status(code: number) { status = code; return res; }, json(value: Record<string, unknown>) { body = value; return res; },
      send() { return res; }, end() { return res; }, setHeader() {}, get statusCode() { return status; } };
    await demo.default(req as never, res as never);
    const senderId = `demo:${conversationId}`;
    if (typeof body.reply === "string") body = { ...body, reply: withSavedNames(body.reply) };
    return { status, body, selection: await getTripSelection(senderId), history: savedNameHistory(senderId) };
  };
  /** One run of the follow-up sweep (/api/cron/follow-up), as the 5-minute workflow calls it. */
  const runFollowUpCron = async (headers: Record<string, string> = {}) => {
    const beforeSend = sends.length;
    let status = 200;
    let body: Record<string, unknown> = {};
    const req = { method: "POST", url: "/api/cron/follow-up", query: {}, headers };
    const res = { status(code: number) { status = code; return res; }, json(value: Record<string, unknown>) { body = value; return res; },
      send() { return res; }, end() { return res; }, setHeader() {}, get statusCode() { return status; } };
    await followUpCron.default(req as never, res as never);
    return { status, body, sends: sends.slice(beforeSend) };
  };
  return { turn, demoTurn, rawSends, history, leads, models, blockedNetwork, logs, runFollowUpCron, images, carousels, albums, drawn,
    /** Meta refuses every set of cards (a bad picture address, a changed rule). */
    refuseCards(refuse = true) { refusingCards = refuse; },
    /** Meta refuses every album of pages. */
    refuseAlbums(refuse = true) { refusingAlbums = refuse; },
    /** Meta cannot download pictures sent by their address (live 2026-12-14); files handed to it still work. */
    refusePageAddresses(refuse = true) { refusingPageAddresses = refuse; },
    /** No page can be drawn now (the drawing server is down). */
    failDrawing(fail = true) { drawingFails = fail; },
    /** The follow-up columns of travel_senders for this customer (followUp.ts). */
    followUpState(senderId: string) { return followUps.get(senderId) ?? null; },
    getStartedState(senderId: string) { return getStarted.get(senderId) ?? null; },
    /** The follow-up series' state for this customer, and everything it recorded (followUpSeries.ts). */
    seriesState(senderId: string) { return series.get(senderId) ?? null; },
    seriesLog(senderId?: string) { return seriesLog.filter((row) => !senderId || row.senderId === senderId); },
    /** A consultant's message as the thread read stores it (role 'staff'), `agoMs` before now. */
    staffRow(senderId: string, text: string, agoMs = 0) {
      history.push(Object.assign({ id: (history.at(-1)?.id || 0) + 1, sender_id: senderId, role: "staff", text, attachments: [],
        created_at: new Date(Date.now() - agoMs).toISOString() }, { mid: `m_staff_${++serial}` }) as never);
    },
    /** Runs `hook` once, when this customer's Messenger thread is next read. */
    onThreadRead(senderId: string, hook: () => void) { threadHooks.set(senderId, hook); },
    /** The metadata of every Messenger text send so far. */
    sendMetadata() { return [...sendMetadata]; },
    /** Meta rejects every message to this customer (as the over-long replies of 2026-10-24). */
    failSends(senderId: string, failing = true) { if (failing) failingRecipients.add(senderId); else failingRecipients.delete(senderId); },
    catalog(value: FixtureTrip[]) { catalog = value; webhook.resetWebhookStateForTests(); },
    /** These trips have a photo, and their page is drawn and stored: a list of them goes out as one album of pages. */
    storeTripCovers(ids: string[]) { for (const id of ids) storedCovers.add(id); },
    /** No trip's page is stored any more. */
    clearTripCovers() { storedCovers.clear(); },
    /** How long (real time) the stored-page lookup takes: a server that has just started. */
    slowTripCovers(ms: number) { coverLookupMs = ms; },
    /** Owner-entered settings the bot reads (faq, special_offers, discount_policies ...); the 5 s settings cache is expired. */
    settings(value: Record<string, unknown>) { settingsOverride = value; context.mock.timers.tick(6_000); },
    /** The Messenger thread Meta returns for this customer (or how reading it fails). */
    thread(senderId: string, script: ThreadScript) { threads.set(senderId, script); },
    /** Ids of the messages the bot sent (recorded at send time, staffTakeover.ts). */
    botMids() { return [...outbound.keys()]; },
    /** A consultant hands the conversation back ("Ботод буцаах"), as dbResumeSender writes it:
     * the pause is cleared AND bot_released_at is set, so the old staff reply still visible in
     * the thread no longer re-takes the conversation. */
    resume(senderId: string) { pauses.delete(senderId); released.set(senderId, new Date().toISOString()); },
    /** A message echo from Meta: the Page (any app) sent `customerId` a message. */
    async echoTurn(customerId: string, echo: { appId?: string | number; metadata?: string; text?: string; mid?: string;
      attachments?: Array<{ type?: string }>; signSecret?: string } = {}) {
      const beforeSend = sends.length, beforeEchoes = echoes.length;
      const status = await deliver({ object: "page", entry: [{ id: "1234567890", time: Date.now(), messaging: [{
        sender: { id: "1234567890" }, recipient: { id: customerId }, timestamp: Date.now(),
        message: { is_echo: true, mid: echo.mid ?? `m_echo_${++serial}`, ...(echo.appId === undefined ? {} : { app_id: echo.appId }),
          ...(echo.metadata === undefined ? {} : { metadata: echo.metadata }), ...(echo.text === undefined ? {} : { text: echo.text }),
          ...(echo.attachments === undefined ? {} : { attachments: echo.attachments }) } }] }] }, echo.signSecret);
      // recordEchoEvent is fire-and-forget; let it land before the test reads `echoes`. Every
      // accepted echo is recorded, so wait (up to 2 s) for its row rather than a single tick,
      // which was not enough on a loaded machine.
      await settle(() => status !== 200 || echoes.length > beforeEchoes);
      return { status, sends: sends.slice(beforeSend) };
    },
    /** The echo observations recorded so far (travel_echo_events). */
    echoes() { return [...echoes]; },
    /** Token and appsecret_proof of every Graph call (sends and thread reads), per customer. */
    graphAuth() { return [...graphAuth]; },
    /** A raw signed delivery (e.g. a `standby` entry); returns status and any sends it caused. */
    async rawDelivery(payload: unknown, signSecret?: string) {
      const beforeSend = sends.length;
      const status = await deliver(payload, signSecret);
      return { status, sends: sends.slice(beforeSend) };
    },
    pauseState(senderId: string) { return pauses.get(senderId) ?? null; },
    /** Which surface the consultant took over from, as markStaffReply recorded it. */
    takeoverSource(senderId: string) { return takeoverSource.get(senderId) ?? null; },
    /** Runs `hook` at the next model call — e.g. a consultant replies while the bot composes. */
    duringNextModelCall(hook: () => void) { duringModel = hook; },
    /** Waits (up to 2 s) for fire-and-forget writes — persisted logs, echo rows — to land. */
    settle,
    /** A staff member took this conversation over: the stored pause the webhook honours. */
    pause(senderId: string, until = new Date(Date.now() + 3 * 86_400_000).toISOString(), reason = "manual") { pauses.set(senderId, { paused: true, expires_at: until, pause_reason: reason }); },
    /** Staff changed the lead in the Leads tab (seen, or a CRM status such as "no_answer"). */
    updateLead(id: number, fields: Partial<Pick<LeadRow, "lead_status" | "status" | "seen_at">>) { Object.assign(leads.find(lead => lead.id === id)!, fields); },
    reset() { webhook.resetWebhookStateForTests(); },
    async close() { await new Promise(resolve => setImmediate(resolve)); assert.deepEqual(blockedNetwork, [], "all nonfixture network must stay blocked"); await closeNeonPool(); },
  };
}
