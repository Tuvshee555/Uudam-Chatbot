/** «Чатын түүх»: one person in the list (chatList.ts reads them, ChatHistoryTab.tsx shows them). */
export type ChatView = "all" | "waiting" | "paused";
export type ChatRole = "user" | "assistant" | "staff";

export type ChatRow = {
  senderId: string;
  name: string;
  instagram: boolean;
  /** Their public Instagram profile, read when they write to us (profilePhotos.ts); null on Messenger. */
  profile: { username: string; followers: number | null; followsUs: boolean } | null;
  /** The address of our copy of their profile picture; empty when there is none. */
  photo: string;
  /** Their profile was not read from Meta this week. */
  profileDue: boolean;
  lastAt: string;
  lastRole: ChatRole;
  /** The newest message on one line; empty for a photo or a file. */
  lastText: string;
  lastFile: "" | "image" | "file";
  /** Nobody has answered the customer's newest message, and it asks for an answer. */
  waiting: boolean;
  /** Why the bot is quiet in this chat, null while it answers. */
  paused: { reason: string; until: string | null } | null;
  /** The newest message that holds the searched words. */
  found: { id: number; role: ChatRole; text: string } | null;
  /** «Гэрээ: …», «Паспорт: …»: the search found the person by that name, not by the one on Messenger. */
  foundBy: string;
};

export type ChatListResponse = { chats: ChatRow[]; hasMore: boolean; /** Chats waiting for an answer; only on the first page. */ waiting: number | null };

/** «[Хэрэглэгч зураг илгээсэн]» stands in the history for a message with no words: «Зураг илгээсэн». */
export function readableMessage(text: string): string {
  const marker = /^\[(?:Хэрэглэгч\s+)?([^\]]+)\]$/u.exec(text.trim());
  return marker ? marker[1].slice(0, 1).toLocaleUpperCase("mn") + marker[1].slice(1) : text;
}
export const isMarker = (text: string) => /^\[[^\]]+\]$/u.test(text.trim());
