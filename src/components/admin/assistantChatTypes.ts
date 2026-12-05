/**
 * The assistant conversation as the admin page keeps it. These extend the base chat
 * messages in src/lib/adminTypes.ts with what the agent-era route returns (how a reply was
 * made, the open question's context, a stored request a question belongs to) without
 * changing the shared types other tabs read.
 */
import type { AdminMsg, AIProposal, AskMsg, NoteMsg, ProposalMsg, ProposalQuestionOption } from "@/lib/adminTypes";

/** One choice of a dialog question: what it does, and what goes back to the assistant when it is chosen. */
export type AskDialogOption = { label: string; description?: string; recommended?: boolean; answer: string };
/** One question of a dialog the assistant asks all at once (its tab heading, the question, the choices). */
export type AskDialogQuestion = { id: string; header: string; text: string; options: AskDialogOption[]; custom_label?: string; custom_placeholder?: string; no_custom?: boolean };

/** Who built a reply: the agent, the code-side brain, the bulk model path, or the file reader. */
export type ReplySource = "agent" | "brain" | "model" | "file";

/** How a reply was made, shown as one small line under it. */
export type ReplyMeta = {
  source?: ReplySource;
  /** The brain alone answered because the model was unavailable («энгийн горим»). */
  simple?: boolean;
  /** The agent's tool calls in order (search_trips, get_trip, read_web_page, …). */
  steps?: string[];
};

/** The open question a typed answer belongs to: the route sends it with the ask and gets it back. */
export type AnswerToRef = {
  id?: string;
  question: string;
  instruction?: string;
  /** The assistant's own note written with a dialog; it comes back with the answers. */
  memo?: string;
  /** A dialog's answers, one per question in its order. */
  answers?: string[];
  /** What each attached file is and which questions were asked: the server's own note, sent back as it came. */
  intake?: string;
};

export type AssistantAdminMsg = AdminMsg & {
  /** Photos sent with the instruction, already on our Cloudinary (shown as thumbnails). */
  imageUrls?: string[];
};

export type AssistantAskMsg = AskMsg & {
  answerTo?: AnswerToRef;
  /**
   * The stored proposal this question belongs to (a proposal with no actions yet): the answer
   * goes back as a clarification on that request, not as a new instruction.
   */
  requestId?: number | null;
  meta?: ReplyMeta;
  /** Several questions asked together: shown as one dialog and answered in one go. */
  questions?: AskDialogQuestion[];
  /** What was answered to each, once the dialog is sent (the dialog then reads as history). */
  dialogAnswers?: Array<{ header: string; answer: string }>;
};

export type AssistantNoteMsg = NoteMsg & { meta?: ReplyMeta };

export type AssistantProposalMsg = ProposalMsg & {
  meta?: ReplyMeta;
  /** The stored request was older than a day; saving was refused (409 proposal_expired). */
  expired?: boolean;
  /**
   * The admin answered the card's question dialog with «Нийтлэх» or «Ноорог» (newTripQuestions.ts): the revised card
   * presses that save itself once, when nothing on it blocks the save. Never kept across a reload.
   */
  autoSave?: "publish" | "draft";
  /**
   * Epoch ms until which Save stays off: the server may still be saving an earlier attempt. Set
   * before the save request goes out and cleared by any definite answer, so a save still running
   * when the page reloads keeps Save off on the restored card too (it is stored with the thread).
   */
  saveLockedUntil?: number;
  /**
   * The last save got no answer: it may or may not have been saved. `saveError` (or `resultText`
   * on an unsaved proposal, which is never saved again) holds the plain explanation. Shown as
   * "unknown", never as «Хадгалагдсангүй» — that word is for a refusal that left nothing saved.
   */
  saveUnknown?: boolean;
};

export type AssistantChatMessage = AssistantAdminMsg | AssistantAskMsg | AssistantNoteMsg | AssistantProposalMsg;

/** The ask as /api/admin/ai-change returns it. */
export type AssistantAskPayload = {
  id?: string;
  text: string;
  options?: ProposalQuestionOption[];
  allow_custom?: boolean;
  custom_placeholder?: string;
  answer_to?: AnswerToRef;
  questions?: AskDialogQuestion[];
  memo?: string;
};

/** Every field the assistant route may answer with (instruction, clarification, quick action). */
export type AssistantResponse = {
  ok?: boolean;
  proposal?: AIProposal;
  ask?: AssistantAskPayload;
  note?: string;
  request_id?: number | null;
  source?: ReplySource;
  steps?: string[];
  requires_confirmation?: boolean;
  error?: string;
  message?: string;
  results?: string[];
  retry_after_ms?: number;
  reset?: number;
  max_chars?: number;
  /** Attached files the assistant called whole new trips: each set is read by the new-trip reader next. */
  handoffs?: Array<{ files: string[]; note: string }>;
};

/** An image the agent receives with the instruction (hosted by the page first). */
export type AssistantAttachment = { url: string; kind: "image" };
