import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button, IconButton, Icons, Spinner, cx, useToast } from "@/components/ui";
import type { AdSource } from "@/lib/adOverviewTypes";
import type { CustomerDocument } from "@/lib/adminTypes";
import { ensureOk, timeLeft } from "@/lib/adminUtils";
import { isMarker, readableMessage, type ChatRole, type ChatRow } from "@/lib/chatListTypes";
import { mediaUrl } from "@/lib/mediaHost";
import { AdSourceLine } from "../AdSourcesCard";
import { PhoneChip } from "../CustomerDocumentsTab";
import { PhotoLightbox } from "../CustomerDocumentPreview";
import { Menu } from "../Menu";
import { PersonDelete } from "../PersonDelete";
import { ChatPhoto } from "./ChatPhoto";
import { MessageText, clockOf, dayKey, dayName, nameOf } from "./chatView";

type Attachment = { type: "image" | "file"; url: string; caption?: string };
type Message = { id?: number; role: ChatRole; text: string; attachments?: Attachment[]; created_at?: string };
type ApiFetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The server hands over at most this many of the newest messages. */
const LONGEST = 200;
const HOUR = 3_600_000;
const PAUSES: Array<{ label: string; hint?: string; ms?: number }> = [
  { label: "1 цаг зогсоох", ms: HOUR },
  { label: "24 цаг зогсоох", ms: 24 * HOUR },
  { label: "Буцаах хүртэл зогсоох", hint: "«Ботод буцаах» дартал бот хариулахгүй." },
];
const WHY: Record<string, string> = {
  operator_reply: "Ажилтан хариулж байгаа тул бот зогссон",
  handoff: "Хүнтэй ярихыг хүссэн тул бот зогссон",
  booked_customer: "Захиалга өгсөн тул бот зогссон",
};
const PAPERS: Partial<Record<CustomerDocument["category"], string>> = { passport: "Паспорт", payment_screenshot: "Төлбөр", travel_document: "Бичиг баримт", booking_code: "Код" };
const SIDE: Record<ChatRole, { who: string; bubble: string }> = {
  user: { who: "", bubble: "bg-surface border-line-strong" },
  assistant: { who: "Бот", bubble: "bg-brand-soft border-brand-border" },
  staff: { who: "Ажилтан", bubble: "bg-[#fff3cf] border-[#ecd58e]" },
};

/** A photo behind its signed link; a link Meta has already closed gets a note instead of a broken picture. */
function Photo({ file, onOpen }: { file: Attachment; onOpen: (url: string) => void }) {
  const [failed, setFailed] = useState(false);
  if (failed || !file.url) return <span className="block px-1 py-1.5 text-[13px] text-ink">Зургийн хугацаа дууссан. Messenger дээр харагдана.</span>;
  const url = mediaUrl(file.url);
  return (
    <button type="button" onClick={() => onOpen(url)} aria-label={file.caption || "Зургийг томоор харах"} className="block overflow-hidden rounded-lg">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" onError={() => setFailed(true)} className="max-h-64 min-h-16 w-full max-w-72 object-cover transition-opacity hover:opacity-90" />
    </button>
  );
}

function Bubble({ message, first, marked, words, onOpenPhoto }: { message: Message; first: boolean; marked: boolean; words: string; onOpenPhoto: (url: string) => void }) {
  const side = SIDE[message.role];
  const files = message.attachments ?? [];
  const text = files.length && isMarker(message.text) ? "" : readableMessage(message.text ?? "");
  return (
    <div data-message={message.id} className={cx("flex flex-col", message.role === "user" ? "items-start" : "items-end", first ? "mt-3" : "mt-1")}>
      {first && side.who && <p className="mb-0.5 px-1 text-xs font-semibold text-ink">{side.who}</p>}
      <div className={cx("max-w-[86%] rounded-2xl border px-3 py-2 text-sm leading-relaxed text-ink sm:max-w-[72%]", side.bubble, marked && "ring-2 ring-[#e0a400] ring-offset-2")}>
        {text && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]"><MessageText text={text} words={words} /></p>}
        {!text && !files.length && <p>Зураг эсвэл файл. Messenger дээр харагдана.</p>}
        {files.length > 0 && (
          <div className={cx("grid gap-1.5", text && "mt-2", files.length > 1 && "grid-cols-2")}>
            {files.map((file, index) => (file.type === "image"
              ? <Photo key={index} file={file} onOpen={onOpenPhoto} />
              : <a key={index} href={file.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-2.5 py-1.5 text-[13px] font-semibold text-brand hover:border-brand"><Icons.file size={14} /> Файл нээх</a>))}
          </div>
        )}
        {message.created_at && <p className="mt-0.5 text-right text-[11px] tabular-nums text-ink">{clockOf(message.created_at)}</p>}
      </div>
    </div>
  );
}

function RenameRow({ name, busy, onSave, onClose }: { name: string; busy: boolean; onSave: (name: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(name);
  return (
    <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (value.trim()) onSave(value.trim()); }}>
      <input autoFocus aria-label="Нэр" value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}
        className="h-9 min-w-0 flex-1 rounded-md border border-brand bg-surface px-2.5 text-sm text-ink" />
      <Button size="sm" type="submit" loading={busy}>Хадгалах</Button>
      <Button size="sm" variant="secondary" onClick={onClose}>Болих</Button>
    </form>
  );
}

/** One person's conversation, opened at the newest message, or at the one the search found. */
export function ChatPane({ senderId, fromList, words, now, apiFetch, onBack, onChanged, onDeleted, onCreateContract }: {
  senderId: string;
  /** The same person's line in the list: a newer message there reads the conversation again. */
  fromList: ChatRow | null;
  words: string;
  now: number;
  apiFetch: ApiFetch;
  onBack: () => void;
  onChanged: () => void;
  onDeleted: (senderId: string) => void;
  onCreateContract: (customer: { senderId: string; name: string }) => void;
}) {
  const toast = useToast();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [ads, setAds] = useState<AdSource[]>([]);
  const [own, setOwn] = useState<ChatRow | null>(null);
  const [papers, setPapers] = useState<CustomerDocument[]>([]);
  const [phones, setPhones] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const closePhoto = useCallback(() => setPhoto(null), []);
  const box = useRef<HTMLDivElement>(null);
  /** The reader stays at the newest message until they scroll up themselves. */
  const atEnd = useRef(true);
  const [foundId] = useState(fromList?.found?.id ?? null);
  const goToFound = useRef(foundId !== null);

  const chat = fromList ?? own;
  const name = chat ? nameOf(chat) : `Нэргүй …${senderId.slice(-4)}`;

  const load = useCallback(async () => {
    try {
      const response = await apiFetch(`/api/admin/conversation?sender_id=${encodeURIComponent(senderId)}`);
      if (!response.ok) throw new Error("load_failed");
      const json = (await response.json()) as { messages?: Message[]; ads?: AdSource[]; chat?: ChatRow | null };
      setMessages(Array.isArray(json.messages) ? json.messages : []);
      setAds(Array.isArray(json.ads) ? json.ads : []);
      setOwn(json.chat ?? null);
      setFailed(false);
    } catch { setFailed(true); }
  }, [apiFetch, senderId]);

  const newest = fromList?.lastAt ?? "";
  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, newest]);

  useEffect(() => {
    let open = true;
    void (async () => {
      try {
        const response = await apiFetch(`/api/admin/customer-documents?${new URLSearchParams({ sender_id: senderId, status: "all", limit: "20" })}`);
        if (!response.ok) return;
        const json = (await response.json()) as { documents?: CustomerDocument[]; phones?: string[] };
        if (!open) return;
        setPapers((json.documents ?? []).filter((doc) => PAPERS[doc.category] && doc.stored_url && /^image\//.test(doc.mime_type || "image/")));
        setPhones(json.phones ?? []);
      } catch { /* the conversation is what was asked for; the papers are an extra */ }
    })();
    return () => { open = false; };
  }, [apiFetch, senderId]);

  const settle = useCallback(() => {
    const view = box.current;
    if (!view?.querySelector("[data-message]")) return;
    if (goToFound.current) {
      const target = view.querySelector<HTMLElement>(`[data-message="${foundId}"]`);
      if (target) { view.scrollTop += target.getBoundingClientRect().top - view.getBoundingClientRect().top - view.clientHeight / 3; return; }
      goToFound.current = false;
    }
    if (atEnd.current) view.scrollTop = view.scrollHeight;
  }, [foundId]);
  useLayoutEffect(settle, [messages, ads, settle]);

  async function send(body: Record<string, unknown>, done: string) {
    setBusy(true);
    try {
      await ensureOk(await apiFetch("/api/pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sender_id: senderId, ...body }) }), "Хадгалж чадсангүй.");
      toast.success(done);
      setRenaming(false);
      onChanged();
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Хадгалж чадсангүй.");
    } finally { setBusy(false); }
  }

  const paused = chat?.paused ?? null;
  const left = paused ? timeLeft(paused.until) : "";
  return (
    <>
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface px-3 py-2.5 sm:px-4">
        <span className="lg:hidden"><IconButton label="Чатын жагсаалт руу буцах" size="xs" onClick={onBack}><Icons.chevronLeft size={18} /></IconButton></span>
        {renaming ? <RenameRow name={chat?.name ?? ""} busy={busy} onClose={() => setRenaming(false)} onSave={(value) => void send({ action: "rename", name: value }, "Нэрийг хадгаллаа.")} /> : (
          <>
            <ChatPhoto photo={chat?.photo ?? ""} name={chat?.name ?? ""} size={48} className="bg-brand-soft text-brand" />
            <div className="min-w-0 flex-1 basis-40">
              <h2 className="truncate text-base font-bold text-ink">{name}</h2>
              <p className="text-[13px] text-ink">
                {chat?.instagram ? "Instagram" : "Messenger"} · {paused ? `${WHY[paused.reason] ?? "Бот зогссон"}${left.startsWith("«") || left === "гараар сэргээнэ" ? "" : ` · ${left}`}` : "Бот хариулж байна"}
              </p>
              {chat?.profile && (
                <p className="text-[13px] text-ink">
                  <a href={`https://www.instagram.com/${encodeURIComponent(chat.profile.username)}/`} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand hover:underline">@{chat.profile.username}</a>
                  {chat.profile.followers !== null && ` · ${chat.profile.followers.toLocaleString("en-US")} дагагчтай`}
                  {chat.profile.followsUs && " · Манай хуудсыг дагадаг"}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {phones.map((phone) => <PhoneChip key={phone} phone={phone} />)}
              {paused
                ? <Button size="xs" loading={busy} onClick={() => void send({ action: "resume" }, "Бот энэ чатад дахин хариулна.")}><Icons.play size={14} /> Ботод буцаах</Button>
                : <Menu label="Энэ чатад ботыг зогсоох" busy={busy} items={PAUSES.map((item) => ({ label: item.label, hint: item.hint, onSelect: () => void send({ action: "pause", ...(item.ms ? { duration_ms: item.ms } : {}) }, "Бот энэ чатад зогслоо.") }))}><Icons.pause size={14} /> Зогсоох</Menu>}
              <Menu label="Бусад үйлдэл" items={[
                { label: "Гэрээ үүсгэх", onSelect: () => onCreateContract({ senderId, name: chat?.name ?? "" }) },
                { label: "Нэр засах", onSelect: () => setRenaming(true) },
                { label: "Чатыг бүр мөсөн устгах", danger: true, onSelect: () => setDeleting(true) },
              ]}><Icons.more size={16} /></Menu>
            </div>
          </>
        )}
      </header>

      {papers.length > 0 && (
        <div className="scroll-area flex shrink-0 gap-2 overflow-x-auto border-b border-line bg-surface px-3 py-2 sm:px-4" aria-label="Ирсэн бичиг баримт">
          {papers.map((doc) => (
            <button key={doc.id} type="button" onClick={() => setPhoto(doc.stored_url)} className="flex shrink-0 items-center gap-2 rounded-md border border-line-strong bg-surface py-1 pl-1 pr-2.5 text-[13px] font-semibold text-ink hover:border-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={doc.stored_url} alt="" loading="lazy" className="h-8 w-8 rounded-sm bg-surface-sunken object-cover" />{PAPERS[doc.category]}
            </button>
          ))}
        </div>
      )}

      <div ref={box} role="region" aria-label={`${name}: чат`} tabIndex={0} onLoadCapture={settle}
        onWheel={() => { goToFound.current = false; }} onTouchMove={() => { goToFound.current = false; }} onKeyDown={() => { goToFound.current = false; }} onPointerDown={() => { goToFound.current = false; }}
        onScroll={(event) => { const view = event.currentTarget; atEnd.current = view.scrollHeight - view.scrollTop - view.clientHeight < 60; }}
        className="scroll-area min-h-0 flex-1 overflow-y-auto bg-surface-sunken/60 px-3 pb-4 sm:px-5">
        {ads.length > 0 && <div className="-mx-3 bg-surface sm:-mx-5"><AdSourceLine sources={ads} /></div>}
        {failed && !messages ? (
          <div className="space-y-3 py-16 text-center text-sm text-ink"><p>Чатыг ачаалж чадсангүй.</p><Button size="sm" variant="secondary" onClick={() => void load()}>Дахин оролдох</Button></div>
        ) : !messages ? (
          <div className="flex justify-center py-16"><Spinner className="h-6 w-6 text-brand" /></div>
        ) : !messages.length ? (
          <p className="py-16 text-center text-sm text-ink">Хадгалсан мессеж алга. 90 хоногоос хуучин чат өөрөө устдаг.</p>
        ) : (
          <>
            {messages.length >= LONGEST && <p className="pt-3 text-center text-[13px] text-ink">Сүүлийн {LONGEST} мессеж. Түүнээс өмнөхийг Messenger дээр үзнэ.</p>}
            {messages.map((message, index) => {
              const before = messages[index - 1];
              const newDay = Boolean(message.created_at) && (!before?.created_at || dayKey(before.created_at) !== dayKey(message.created_at!));
              return (
                <div key={message.id ?? index}>
                  {newDay && <p className="sticky top-2 z-10 mx-auto mt-4 w-fit rounded-full border border-line-strong bg-surface px-3 py-0.5 text-xs font-semibold text-ink">{dayName(message.created_at!, now)}</p>}
                  <Bubble message={message} first={newDay || before?.role !== message.role} marked={message.id !== undefined && message.id === foundId} words={foundId ? words : ""} onOpenPhoto={setPhoto} />
                </div>
              );
            })}
          </>
        )}
      </div>
      <PhotoLightbox url={photo} onClose={closePhoto} />
      {deleting && <PersonDelete apiFetch={apiFetch} person={{ senderId, name: chat?.name ?? "" }} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
    </>
  );
}
