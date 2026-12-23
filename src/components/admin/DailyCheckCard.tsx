import { useEffect, useState } from "react";
import { Badge, Card, Modal, Skeleton, cx } from "@/components/ui";
import { CHECK_DAYS, type CheckItem, type CheckPerson, type DailyCheckResponse } from "@/lib/dailyCheckTypes";

/** «Өдрийн шалгалт»: the questions the bot left unanswered on one day, what the admin wrote back, and the chat itself. */

const SHOWN = 6;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;
type Message = { role: "user" | "assistant" | "staff"; text: string; created_at?: string };

/** Ulaanbaatar's clock (UTC+8 all year). */
const local = (at: number) => new Date(at + 8 * 3_600_000).toISOString();
const clock = (at: string) => local(Date.parse(at)).slice(11, 16);
const dayLabel = (ago: number, now: number) => {
  if (ago < 2) return ago ? "Өчигдөр" : "Өнөөдөр";
  const day = local(now - ago * 86_400_000);
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
};
const WHO = { user: "Хэрэглэгч", assistant: "Бот", staff: "Админ" };

function ChatModal({ person, apiFetch, onClose }: { person: CheckPerson; apiFetch: Fetch; onClose: () => void }) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch(`/api/admin/conversation?sender_id=${encodeURIComponent(person.senderId)}`, { signal: controller.signal })
      .then(async (response) => {
        const json = await response.json().catch(() => null) as { messages?: Message[] } | null;
        if (!response.ok || !json?.messages) throw new Error("chat_unavailable");
        // A few messages before the question and what came after it, not months of history.
        const asked = json.messages.findIndex((message) => Date.parse(message.created_at || "") >= Date.parse(person.at) - 1_000);
        setMessages(json.messages.slice(Math.max(0, (asked < 0 ? json.messages.length : asked) - 8)).slice(0, 40));
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [apiFetch, person]);
  return (
    <Modal open onClose={onClose} title={person.name || "Нэргүй хэрэглэгч"}>
      {failed ? <p className="text-sm text-warning">Яриаг ачаалж чадсангүй.</p> : !messages ? <Skeleton className="h-40 rounded-xl" /> : (
        <ul className="max-h-[60vh] space-y-3 overflow-y-auto">
          {messages.map((message, index) => (
            <li key={index} className={cx("rounded-lg border border-line p-3 text-sm text-ink", message.role !== "user" && "ml-6 bg-surface-sunken")}>
              <p className="text-xs font-semibold">{WHO[message.role]}{message.created_at && ` · ${clock(message.created_at)}`}</p>
              <p className="mt-1 whitespace-pre-wrap wrap-break-word">{message.text}</p>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function Item({ item, onOpen }: { item: CheckItem; onOpen: (person: CheckPerson) => void }) {
  const answered = item.people.find((person) => person.admin);
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 wrap-break-word text-sm font-semibold text-ink">{item.kind === "lost" ? "Мессеж ирсэн ч бот хүлээж аваагүй" : item.question}</p>
        {(item.kind === "lost" || item.people.length > 1) && <Badge tone={item.kind === "lost" ? "warning" : "neutral"} className="shrink-0 tabular-nums">{item.people.length} хүн</Badge>}
      </div>
      {answered && <p className="mt-1 line-clamp-3 wrap-break-word text-sm text-ink"><span className="font-semibold">Админ:</span> {answered.admin}</p>}
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        {item.people.map((person) => (
          <button key={person.senderId} type="button" onClick={() => onOpen(person)} className="text-xs font-semibold text-brand hover:underline">{person.name || "Нэргүй"} · {clock(person.at)}</button>
        ))}
      </div>
    </li>
  );
}

export function DailyCheckCard({ apiFetch, refresh = 0 }: { apiFetch: Fetch; refresh?: number }) {
  const [day, setDay] = useState(0);
  const [data, setData] = useState<DailyCheckResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<CheckPerson | null>(null);
  const [now] = useState(() => Date.now());
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch(`/api/admin/daily-check?day=${day}`, { signal: controller.signal })
      .then(async (response) => {
        const json = await response.json().catch(() => null) as DailyCheckResponse | null;
        if (!response.ok || !json?.ok) throw new Error("daily_check_unavailable");
        setFailed(false);
        setData(json);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [apiFetch, day, refresh]);
  const ready = data?.day === day ? data : null;
  const people = new Set(ready?.items.flatMap((item) => item.people.map((person) => person.senderId))).size;
  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-sm font-semibold text-ink">Өдрийн шалгалт</h3>
      <p className="mt-1 text-xs leading-5 text-ink">Бот хариулаагүй асуултууд, админы хариултын хамт. Админ өөрөө ярьж байгаа чат орохгүй.</p>
      <div role="group" aria-label="Өдөр" className="mt-3 flex flex-wrap gap-1.5">
        {Array.from({ length: CHECK_DAYS }, (_, ago) => (
          <button key={ago} type="button" aria-pressed={ago === day} onClick={() => { setDay(ago); setAll(false); setFailed(false); }}
            className={cx("rounded-md border px-2.5 py-1 text-xs font-semibold tabular-nums", ago === day ? "border-brand bg-brand-soft text-brand" : "border-line text-ink hover:bg-surface-sunken")}>{dayLabel(ago, now)}</button>
        ))}
      </div>
      <div className="mt-4">
        {failed ? <p className="text-sm text-warning">Өдрийн шалгалтыг ачаалж чадсангүй. Шинэчилнэ үү.</p>
          : !ready ? <Skeleton className="h-32 rounded-xl" />
            : !ready.items.length ? <p className="text-sm text-ink">{ready.wrote ? `${ready.wrote} хүн бичсэн, хариугүй үлдсэн асуулт алга.` : "Энэ өдөр хэн ч бичээгүй."}</p> : (
              <>
                <p className="mb-3 text-sm text-ink">{ready.wrote} хүн бичсэнээс <span className="font-semibold">{people}</span> хүний асуулт хариугүй үлдсэн.</p>
                <ul className="divide-y divide-line">
                  {(all ? ready.items : ready.items.slice(0, SHOWN)).map((item) => <Item key={item.kind + item.question} item={item} onOpen={setOpen} />)}
                </ul>
                {ready.items.length > SHOWN && <button type="button" onClick={() => setAll((value) => !value)} className="mt-3 text-xs font-semibold text-brand hover:underline">{all ? "Хураах" : `Бусад ${ready.items.length - SHOWN} асуулт`}</button>}
              </>
            )}
      </div>
      {open && <ChatModal person={open} apiFetch={apiFetch} onClose={() => setOpen(null)} />}
    </Card>
  );
}
