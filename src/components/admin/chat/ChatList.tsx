import { useEffect, useRef } from "react";
import { Button, Icons, Spinner, cx } from "@/components/ui";
import type { ChatRow, ChatView } from "@/lib/chatListTypes";
import { Menu } from "../Menu";
import { Marked, listTime, nameOf } from "./chatView";

const WHO = { user: "", assistant: "Бот: ", staff: "Ажилтан: " } as const;
const VIEWS: Array<{ key: ChatView; label: string }> = [
  { key: "all", label: "Бүгд" },
  { key: "waiting", label: "Хариу хүлээж байна" },
  { key: "paused", label: "Бот зогссон" },
];

function Row({ chat, open, words, now, onOpen }: { chat: ChatRow; open: boolean; words: string; now: number; onOpen: () => void }) {
  const name = nameOf(chat);
  const shown = chat.foundBy ? null : chat.found ?? { role: chat.lastRole, text: chat.lastText || (chat.lastFile === "image" ? "Зураг" : "Файл") };
  return (
    <button type="button" onClick={onOpen} aria-current={open ? "true" : undefined}
      className={cx("flex w-full items-center gap-2.5 border-b border-line px-3 py-2 text-left transition-colors", open ? "bg-brand-soft" : "hover:bg-surface-sunken")}>
      <span aria-hidden="true" className={cx("flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold", chat.waiting ? "bg-[#fcdce7] text-[#970f49]" : "bg-brand-soft text-brand", open && "bg-surface")}>
        {chat.name ? chat.name.slice(0, 1).toUpperCase() : <Icons.user size={16} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="truncate text-sm font-semibold text-ink"><Marked text={name} words={words} /></span>
          {chat.instagram && <span className="shrink-0 text-[11px] font-semibold text-brand">Instagram</span>}
          <span className="ml-auto shrink-0 text-xs tabular-nums text-ink">{listTime(chat.lastAt, now)}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{shown ? <>{WHO[shown.role]}<Marked text={shown.text} words={words} /></> : <strong className="font-semibold">{chat.foundBy}</strong>}</span>
          {chat.paused && !chat.waiting && <span title="Энэ чатад бот зогссон" className="shrink-0 text-ink"><Icons.pause size={13} /><span className="sr-only">Бот зогссон</span></span>}
          {chat.waiting && <span className="shrink-0 rounded-full border border-[#ec7fa9] bg-[#fcdce7] px-1.5 text-[11px] font-semibold leading-[18px] text-ink">Хариулаагүй</span>}
        </span>
      </span>
    </button>
  );
}

export function ChatList({ chats, openId, search, setSearch, words, view, setView, waiting, now, loading, failed, hasMore, loadingMore, filling, onOpen, onMore, onRetry, onFillNames }: {
  chats: ChatRow[]; openId: string | null;
  search: string; setSearch: (value: string) => void;
  /** The words this list was found with. */
  words: string;
  view: ChatView; setView: (view: ChatView) => void;
  waiting: number | null; now: number;
  loading: boolean; failed: boolean; hasMore: boolean; loadingMore: boolean; filling: boolean;
  onOpen: (chat: ChatRow) => void; onMore: () => void; onRetry: () => void; onFillNames: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useEffect(() => { more.current = onMore; });
  // The next page comes by itself when the end of the list is near.
  useEffect(() => {
    const mark = end.current;
    if (!mark || !hasMore || loadingMore || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) more.current(); }, { rootMargin: "300px" });
    seen.observe(mark);
    return () => seen.disconnect();
  }, [hasMore, loadingMore, chats.length]);

  return (
    <>
      <div className="shrink-0 space-y-2 border-b border-line p-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-extrabold tracking-tight text-ink">Чатын түүх</h1>
          <Menu label="Бусад үйлдэл" busy={filling} items={[{ label: "Нэргүй хүмүүсийн нэрийг татах", hint: "Messenger дээрх нэрээр нь нөхнө.", onSelect: onFillNames }]}><Icons.more size={16} /></Menu>
        </div>
        <div className="relative">
          <Icons.search size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Чат хайх" placeholder="Нэр, утас, чатад бичсэн үг"
            className="h-9 w-full rounded-md border border-line-strong bg-surface pl-8 pr-2 text-sm text-ink placeholder:text-ink-subtle focus:border-brand max-md:h-11" />
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Чатыг шүүх">
          {VIEWS.map((item) => (
            <button key={item.key} type="button" aria-pressed={view === item.key} onClick={() => setView(item.key)}
              className={cx("rounded-md border px-2.5 py-1 text-[13px] font-semibold transition-colors max-md:py-2", view === item.key ? "border-brand bg-brand text-white" : "border-line-strong bg-surface text-ink hover:border-brand")}>
              {item.label}{item.key === "waiting" && waiting ? <span className="ml-1 tabular-nums">{waiting}</span> : null}
            </button>
          ))}
        </div>
      </div>
      <div className="scroll-area min-h-0 flex-1 overflow-y-auto" aria-busy={loading}>
        {failed ? (
          <div className="space-y-3 px-4 py-10 text-center text-sm text-ink"><p>Чатуудыг ачаалж чадсангүй.</p><Button size="sm" variant="secondary" onClick={onRetry}>Дахин оролдох</Button></div>
        ) : loading && !chats.length ? (
          <div className="flex justify-center py-10"><Spinner className="h-6 w-6 text-brand" /></div>
        ) : !chats.length ? (
          <p className="px-4 py-10 text-center text-sm text-ink">{words ? `«${words}» гэсэн чат олдсонгүй. Сүүлийн 90 хоногийн чатаас хайлаа.` : view === "waiting" ? "Хариу хүлээж байгаа хүн алга." : "Чат алга."}</p>
        ) : (
          <div className={cx(loading && "opacity-60")}>
            {chats.map((chat) => <Row key={chat.senderId} chat={chat} open={chat.senderId === openId} words={words} now={now} onOpen={() => onOpen(chat)} />)}
            <div ref={end} />
            {hasMore && <div className="p-3 text-center"><Button size="sm" variant="secondary" loading={loadingMore} onClick={onMore}>Цааш харах</Button></div>}
          </div>
        )}
      </div>
    </>
  );
}
