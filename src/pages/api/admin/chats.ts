import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdminAccess } from "../../../lib/adminAccess";
import { CHAT_PAGE, listChats } from "../../../lib/chatList";
import type { ChatView } from "../../../lib/chatListTypes";
import { logError } from "../../../lib/observability";

/** GET ?q=&view=all|waiting|paused&offset=&limit=: one page of «Чатын түүх». */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!(await requireAdminAccess(req, res, "api.admin.chats"))) return;
  if (req.method !== "GET") return res.status(405).end();
  const one = (value: unknown) => (typeof value === "string" ? value : "");
  const view: ChatView = (["waiting", "paused"] as const).find((name) => name === one(req.query.view)) ?? "all";
  const number = (value: unknown, least: number, most: number, otherwise: number) => Math.min(Math.max(Number.parseInt(one(value), 10) || otherwise, least), most);
  const offset = number(req.query.offset, 0, 5000, 0);
  const limit = number(req.query.limit, 1, 200, CHAT_PAGE);
  res.setHeader("Cache-Control", "private, no-store");
  try {
    return res.status(200).json({ ok: true, ...(await listChats({ q: one(req.query.q), view, offset, limit })) });
  } catch (error) {
    logError("admin.chats_failed", { message: error instanceof Error ? error.message : String(error) });
    return res.status(503).json({ error: "chats_unavailable" });
  }
}
