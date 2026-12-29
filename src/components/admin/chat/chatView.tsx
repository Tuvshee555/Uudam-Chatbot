import { Fragment } from "react";

/** Ulaanbaatar's clock (UTC+8 all year), the same on every computer. */
const local = (value: string | number) => new Date(new Date(value).getTime() + 8 * 3_600_000).toISOString();
const WEEKDAYS = ["Ням", "Даваа", "Мягмар", "Лхагва", "Пүрэв", "Баасан", "Бямба"];

export const clockOf = (value: string) => local(value).slice(11, 16);
export const dayKey = (value: string | number) => local(value).slice(0, 10);

/** «Өнөөдөр», «Өчигдөр», «12/26 Бямба». */
export function dayName(value: string, now: number): string {
  const key = dayKey(value);
  if (key === dayKey(now)) return "Өнөөдөр";
  if (key === dayKey(now - 86_400_000)) return "Өчигдөр";
  return `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))} ${WEEKDAYS[new Date(`${key}T00:00:00Z`).getUTCDay()]}`;
}

/** The time in the list: today by the clock, before that by the day. */
export function listTime(value: string, now: number): string {
  const key = dayKey(value);
  if (key === dayKey(now)) return clockOf(value);
  return key === dayKey(now - 86_400_000) ? "Өчигдөр" : `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`;
}

export const nameOf = (chat: { name: string; senderId: string }) => chat.name || `Нэргүй …${chat.senderId.slice(-4)}`;

/** The searched words marked inside a text. */
export function Marked({ text, words }: { text: string; words: string }) {
  const wanted = words.trim();
  if (!wanted) return <>{text}</>;
  const parts = text.split(new RegExp(`(${wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")})`, "giu"));
  return <>{parts.map((part, index) => (index % 2 ? <mark key={index} className="rounded-sm bg-[#ffe58a] text-ink">{part}</mark> : <Fragment key={index}>{part}</Fragment>))}</>;
}

/** Web addresses in a message open in a new tab. */
export function MessageText({ text, words }: { text: string; words: string }) {
  return <>{text.split(/(https?:\/\/[^\s<>"']+)/g).map((part, index) => (index % 2
    ? <a key={index} href={part} target="_blank" rel="noopener noreferrer" className="font-medium text-brand underline underline-offset-2">{part}</a>
    : <Marked key={index} text={part} words={words} />))}</>;
}
