import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Card, cx, EmptyState, Icons, Spinner } from "@/components/ui";
import { leavingMatches, paidBy, type LeavingPayload, type LeavingRow, type LooseChat } from "@/lib/register/leaving";
import { ConsentBadge } from "./ConsentAlarm";
import { LeavingPay } from "./LeavingPay";
import { bandDay, moneyShort, shortDay, TONE_CLASS } from "./register/registerUi";

const COLUMNS = "lg:grid lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_8.5rem_9rem_11.5rem_6.5rem_1rem] lg:items-center lg:gap-3";
const PINK = `${TONE_CLASS.pink} rounded px-1.5 py-0.5 font-semibold`;
const GREEN = `${TONE_CLASS.green} rounded px-1.5 py-0.5 font-semibold`;
const untilText = (days: number): string => (days === 0 ? "Өнөөдөр" : days === 1 ? "Маргааш" : `${days} хоногийн дараа`);
const phoneText = (phone: string): string => (/^\d{8}$/.test(phone) ? `${phone.slice(0, 4)} ${phone.slice(4)}` : phone);

function passportsOf(row: LeavingRow) {
  if (row.missing) return <span className={PINK}>Паспорт {row.passports}/{row.people}</span>;
  if (row.check) return <span className={PINK} title="Хугацаа, уншилтыг «Бүртгэл» дээр шалгана">Паспорт шалгах: {row.check}</span>;
  return row.people ? <span>Паспорт {row.passports}/{row.people} ✓</span> : <span>Хүний тоо бичээгүй</span>;
}
function moneyCell(row: LeavingRow) {
  if (row.owed === null) return <span className={PINK}>Үнэ бичигдээгүй</span>;
  if (row.owed <= 0) return <span className={GREEN}>{["Бүрэн төлсөн", paidBy(row.payments)].filter(Boolean).join(" · ")}</span>;
  return <span className={PINK} title={`Нийт ${row.total.toLocaleString("en-US")}₮, төлсөн ${row.paid.toLocaleString("en-US")}₮`}>{row.paid > 0 ? "Үлдэгдэл" : "Төлөөгүй"} {moneyShort(row.owed)}</span>;
}

/** «Явах өдрөөр»: everybody who is going, the nearest day on top. Hidden, not taken away, while a customer is open, so coming back finds the same line. */
export function LeavingList({ apiFetch, search, reload, hidden, onOpen, onCount }: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  search: string;
  /** Changes when «Шинэчлэх» is pressed. */
  reload: number;
  hidden: boolean;
  onOpen: (senderId: string, name: string) => void;
  onCount: (text: string) => void;
}) {
  const [data, setData] = useState<LeavingPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState("");
  /** Whose payment is open. */
  const [paying, setPaying] = useState("");
  const openedRow = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/api/admin/customer-documents?group=leaving");
      const json = (await response.json().catch(() => ({}))) as Partial<LeavingPayload>;
      if (!response.ok || !json.rows || !json.loose || !json.today) throw new Error("load_failed");
      setData({ today: json.today, rows: json.rows, loose: json.loose });
      setFailed(false);
    } catch { setFailed(true); }
  }, [apiFetch]);
  // Read again on the way back from a customer: what was settled there («Ээжтэйгээ яваа») is gone from the line.
  useEffect(() => { if (!hidden) void load(); }, [load, reload, hidden]);
  useEffect(() => { if (!hidden) openedRow.current?.scrollIntoView({ block: "center" }); }, [hidden]);

  const rows = useMemo(() => (data?.rows ?? []).filter((row) => leavingMatches(row, search)), [data, search]);
  const loose = useMemo(() => (data?.loose ?? []).filter((chat) => leavingMatches(chat, search)), [data, search]);
  const days = useMemo(() => [...new Set(rows.map((row) => row.day))].map((day) => ({ day, rows: rows.filter((row) => row.day === day) })), [rows]);
  useEffect(() => { onCount(data ? `${rows.length} захиалга` : ""); }, [data, rows.length, onCount]);

  if (hidden) return null;
  const open = (key: string, senderId: string, name: string) => { setOpened(key); onOpen(senderId, name); };
  const mark = (key: string) => (key === opened ? { ref: (element: HTMLElement | null) => { openedRow.current = element; } } : {});

  function line(row: LeavingRow) {
    const chat = row.senderId;
    const name = row.name || row.chatName || "Нэргүй";
    const cells = (
      <>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {chat ? <button type="button" className="text-left font-semibold">{name}</button> : <span className="font-semibold">{name}</span>}
          {row.chatName && row.name && <span className="text-xs">({row.chatName})</span>}
          {row.consent.length > 0 && <ConsentBadge names={row.consent} />}
        </span>
        <span className="block min-w-0 lg:truncate" title={row.trip}>{row.trip}</span>
        <span>{row.party}</span>
        <span>{passportsOf(row)}</span>
        <span>
          <button type="button" aria-label={`Төлбөр бичих: ${name}`} title="Төлбөр бичих, засах" onClick={(event) => { event.stopPropagation(); setPaying(row.id); }}
            className="-my-1 inline-flex min-h-8 items-center gap-1 rounded text-left hover:ring-2 hover:ring-brand/40">{moneyCell(row)}<Icons.edit size={13} /></button>
        </span>
        <span className="whitespace-nowrap font-mono text-[13px] font-semibold tracking-tight">{phoneText(row.phone)}</span>
      </>
    );
    const shape = cx("flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 text-left text-[13px] text-ink", COLUMNS, row.id === opened && "shadow-[inset_4px_0_0_var(--color-brand)]");
    // The whole line opens the chat, for the keyboard by the name in it; the payment on it is a button of its own.
    return chat
      ? <div key={row.id} {...mark(row.id)} onClick={() => open(row.id, chat, row.chatName || row.name)} className={cx(shape, "cursor-pointer transition-colors hover:bg-brand-soft")}>{cells}<Icons.chevronRight size={15} /></div>
      : <div key={row.id} className={shape} title="Энэ захиалгад чат холбогдоогүй. «Бүртгэл» дээр харна уу.">{cells}<span aria-hidden="true" /></div>;
  }

  function looseLine(chat: LooseChat) {
    return (
      <button key={chat.senderId} type="button" {...mark(chat.senderId)} onClick={() => open(chat.senderId, chat.senderId, chat.name)}
        className={cx("flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 text-left text-[13px] text-ink transition-colors hover:bg-brand-soft", COLUMNS, chat.senderId === opened && "shadow-[inset_4px_0_0_var(--color-brand)]")}>
        <span className="min-w-0 truncate font-semibold">{chat.name || "Нэргүй хэрэглэгч"}</span>
        <span>{shortDay(chat.lastOn)}-нд паспортоо явуулсан</span>
        <span />
        <span>Паспорт {chat.passports}</span>
        <span />
        <span className="whitespace-nowrap font-mono text-[13px] font-semibold tracking-tight">{phoneText(chat.phone)}</span>
        <Icons.chevronRight size={15} />
      </button>
    );
  }

  if (!data) {
    return failed
      ? <Card className="flex flex-wrap items-center gap-3 p-4 text-sm text-ink">Жагсаалтыг ачаалж чадсангүй. <Button size="sm" variant="secondary" onClick={() => void load()}>Дахин оролдох</Button></Card>
      : <div className="flex justify-center py-8"><Spinner className="h-6 w-6 text-brand" /></div>;
  }
  const payingRow = data.rows.find((row) => row.id === paying);
  return (
    <div className="space-y-3">
      {payingRow && <LeavingPay key={paying} row={payingRow} today={data.today} apiFetch={apiFetch} onChanged={load} onClose={() => setPaying("")} />}
      {failed && <p role="status" className={cx("text-[13px] text-ink", PINK)}>Шинэчилж чадсангүй. Өмнөх жагсаалтыг харуулж байна.</p>}
      {!rows.length && !loose.length && <Card className="p-4"><EmptyState icon={<Icons.calendar size={26} />} title={search.trim() ? "Олдсонгүй" : "Явах хүн алга"} description="«Гэрээ» эсвэл «Бүртгэл» дээр явах өдөртэй хүн нэмэгдмэгц энд гарна." /></Card>}
      {days.map(({ day, rows: list }) => {
        const left = list[0].daysLeft;
        const people = list.reduce((sum, row) => sum + row.people, 0);
        const missing = list.reduce((sum, row) => sum + row.missing, 0);
        const owed = list.reduce((sum, row) => sum + (row.owed ?? 0), 0);
        return (
          <Card key={day || "none"} className="overflow-hidden p-0">
            <div className={cx("flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 text-[13px]", left !== null && left <= 1 ? "bg-brand text-white" : left !== null && left <= 7 ? "bg-brand-soft text-ink" : "bg-surface-sunken text-ink")}>
              <h3 className="text-sm font-bold">{day && left !== null ? `${bandDay(day, data.today)} · ${untilText(left)}` : "Явах өдөр бичигдээгүй"}</h3>
              <span className="ml-auto">{[`${list.length} захиалга`, people && `${people} хүн`, missing && `паспорт ${missing} дутуу`, owed && `үлдэгдэл ${moneyShort(owed)}`].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="divide-y divide-line">{list.map(line)}</div>
          </Card>
        );
      })}
      {loose.length > 0 && (
        <Card className="overflow-hidden p-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-[#fff2cc] px-3.5 py-2 text-[13px] text-ink">
            <h3 className="text-sm font-bold">Паспортоо явуулсан, бүртгэлд алга</h3>
            <span className="ml-auto">{loose.length} хүн · гэрээ хийвэл явах өдрөөрөө дээр гарна</span>
          </div>
          <div className="divide-y divide-line">{loose.map(looseLine)}</div>
        </Card>
      )}
    </div>
  );
}
