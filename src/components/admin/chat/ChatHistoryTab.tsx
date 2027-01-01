import { useCallback, useEffect, useRef, useState } from "react";
import { Icons, cx, useToast } from "@/components/ui";
import { whileSomebodyIsHere } from "@/lib/adminIdle";
import { ensureOk } from "@/lib/adminUtils";
import type { ChatListResponse, ChatRow, ChatView } from "@/lib/chatListTypes";
import { ChatList } from "./ChatList";
import { ChatPane } from "./ChatPane";

const REFRESH_MS = 15_000;
const PAGE = 40;
/** The most one refresh reads again; the pages below that stay as they were. */
const MOST_AGAIN = 200;
const TYPING_MS = 350;

/** The fresh first page over what is already on the screen: nobody twice, the newest on top. */
function merged(fresh: ChatRow[], shown: ChatRow[]): ChatRow[] {
  const seen = new Set(fresh.map((chat) => chat.senderId));
  return [...fresh, ...shown.filter((chat) => !seen.has(chat.senderId))].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/** «Чатын түүх»: everybody who wrote on the left, the open conversation on the right; on a phone one of them at a time. */
export function ChatHistoryTab({ apiFetch, openSender, onOpened, onChanged, onCreateContract }: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** A chat opened from «Бүртгэл». */
  openSender: string | null;
  onOpened: () => void;
  onChanged: () => void;
  onCreateContract: (customer: { senderId: string; name: string }) => void;
}) {
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState<{ words: string; view: ChatView }>({ words: "", view: "all" });
  const [list, setList] = useState<{ chats: ChatRow[]; hasMore: boolean; words: string }>({ chats: [], hasMore: false, words: "" });
  const [waiting, setWaiting] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filling, setFilling] = useState(false);
  const [open, setOpen] = useState<{ senderId: string; found: number | null } | null>(null);
  const request = useRef(0);
  const loud = useRef(false);
  const shownCount = useRef(0);
  /** People whose profile was asked for since the page opened: one try each. */
  const askedProfiles = useRef(new Set<string>());
  useEffect(() => { shownCount.current = list.chats.length; }, [list]);

  const read = useCallback(async (offset: number, limit = PAGE): Promise<ChatListResponse> => {
    const response = await apiFetch(`/api/admin/chats?${new URLSearchParams({ q: query.words, view: query.view, offset: String(offset), limit: String(limit) })}`);
    if (!response.ok) throw new Error("load_failed");
    return (await response.json()) as ChatListResponse;
  }, [apiFetch, query]);

  const load = useCallback(async (quiet: boolean) => {
    if (quiet && loud.current) return;
    const mine = ++request.current;
    if (!quiet) { loud.current = true; setLoading(true); }
    try {
      const page = await read(0, quiet ? Math.min(Math.max(shownCount.current, PAGE), MOST_AGAIN) : PAGE);
      if (mine !== request.current) return;
      setList((shown) => {
        const keep = quiet && page.hasMore && shown.chats.length > page.chats.length;
        return { chats: keep ? merged(page.chats, shown.chats) : page.chats, hasMore: keep ? shown.hasMore : page.hasMore, words: query.words };
      });
      if (page.waiting !== null) setWaiting(page.waiting);
      setNow(Date.now());
      setFailed(false);
    } catch {
      if (mine === request.current && !quiet) setFailed(true);
    } finally {
      if (mine === request.current) { loud.current = false; setLoading(false); setLoadingMore(false); }
    }
  }, [read, query]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(false), 0);
    return () => window.clearTimeout(timer);
  }, [load]);
  // The list as it is asked for now: an answer that took seconds must not bring back the list of an earlier search.
  const newestLoad = useRef(load);
  useEffect(() => { newestLoad.current = load; }, [load]);
  // The public profiles of the people on the screen, read from Meta once a week each; their pictures then appear by themselves.
  useEffect(() => {
    const due = list.chats.filter((chat) => chat.profileDue && !askedProfiles.current.has(chat.senderId)).slice(0, PAGE).map((chat) => chat.senderId);
    if (!due.length) return;
    for (const senderId of due) askedProfiles.current.add(senderId);
    void (async () => {
      try {
        const response = await apiFetch("/api/admin/chat-photo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sender_ids: due }) });
        if (response.ok && ((await response.json()) as { filled?: string[] }).filled?.length) await newestLoad.current(true);
      } catch { /* the initials stay */ }
    })();
  }, [list, apiFetch]);
  useEffect(() => whileSomebodyIsHere(() => { if (!query.words) void load(true); }, REFRESH_MS), [load, query.words]);
  useEffect(() => {
    const words = search.trim();
    if (words === query.words) return;
    // One letter fits every chat.
    const timer = window.setTimeout(() => { if (words.length !== 1) setQuery((before) => ({ ...before, words })); }, TYPING_MS);
    return () => window.clearTimeout(timer);
  }, [search, query.words]);
  useEffect(() => {
    if (!openSender) return;
    const timer = window.setTimeout(() => { setOpen({ senderId: openSender, found: null }); onOpened(); }, 0);
    return () => window.clearTimeout(timer);
  }, [openSender, onOpened]);

  async function loadMore() {
    if (loadingMore || loading) return;
    const mine = ++request.current;
    setLoadingMore(true);
    try {
      const page = await read(list.chats.length);
      if (mine !== request.current) return;
      setList((shown) => ({ ...shown, hasMore: page.hasMore, chats: [...shown.chats, ...page.chats.filter((chat) => !shown.chats.some((own) => own.senderId === chat.senderId))] }));
    } catch { if (mine === request.current) toast.error("Цааш ачаалж чадсангүй."); } finally { if (mine === request.current) setLoadingMore(false); }
  }

  async function fillNames() {
    setFilling(true);
    try {
      const done = await ensureOk<{ filled?: number }>(await apiFetch("/api/pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "backfill_names" }) }), "Нэр татаж чадсангүй.");
      toast.success(`${done.filled ?? 0} хүний нэрийг татлаа.`);
      await newestLoad.current(true);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Нэр татаж чадсангүй."); } finally { setFilling(false); }
  }

  const changed = () => { onChanged(); void load(true); };
  return (
    <div className="flex min-h-0 flex-1">
      <aside aria-label="Чатын жагсаалт" className={cx("min-h-0 w-full shrink-0 flex-col border-line bg-surface lg:flex lg:w-[23rem] lg:border-r", open ? "hidden" : "flex")}>
        <ChatList chats={list.chats} words={list.words} hasMore={list.hasMore} openId={open?.senderId ?? null} search={search} setSearch={setSearch}
          view={query.view} setView={(view) => setQuery((before) => ({ ...before, view }))} waiting={waiting} now={now} loading={loading} failed={failed} loadingMore={loadingMore} filling={filling}
          onOpen={(chat) => setOpen({ senderId: chat.senderId, found: chat.found?.id ?? null })} onMore={() => void loadMore()} onRetry={() => void load(false)} onFillNames={() => void fillNames()} />
      </aside>
      <section aria-label="Нээсэн чат" className={cx("min-h-0 min-w-0 flex-1 flex-col lg:flex", open ? "flex" : "hidden")}>
        {open ? (
          <ChatPane key={`${open.senderId}:${open.found ?? ""}`} senderId={open.senderId} fromList={list.chats.find((chat) => chat.senderId === open.senderId) ?? null} words={list.words} now={now} apiFetch={apiFetch}
            onBack={() => setOpen(null)} onChanged={changed} onCreateContract={onCreateContract}
            onDeleted={(senderId) => { setOpen(null); setList((shown) => ({ ...shown, chats: shown.chats.filter((chat) => chat.senderId !== senderId) })); changed(); }} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-surface-sunken/60 px-6 text-center text-sm text-ink">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-brand"><Icons.chat size={22} /></span>
            <p>Зүүн талаас хүн сонгоход чат нь энд нээгдэнэ.</p>
          </div>
        )}
      </section>
    </div>
  );
}
