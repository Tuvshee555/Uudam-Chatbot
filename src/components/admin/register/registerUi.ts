import { useState } from "react";
import type { Tone } from "@/lib/register/money";
import type { Booking, EntryKind, TransferShot } from "@/lib/register/types";

/** The boss's Excel colours, the same shades as in her file. */
export const TONE_CLASS: Record<Exclude<Tone, null>, string> = {
  green: "bg-[#d9ead3]", pink: "bg-[#f3d5e1]", yellow: "bg-[#ffe97a]", paleYellow: "bg-[#fff2cc]",
};
export const toneClass = (tone: Tone): string => (tone ? TONE_CLASS[tone] : "");

/** One change sent to the server. True once it is saved. `quiet`: saved while somebody goes on working, so no button waits for it. */
export type Change = (body: Record<string, unknown>, done?: string, quiet?: boolean) => Promise<boolean>;
export type EntryDraft = { kind: EntryKind; amount: number; day: string | null; name: string; documentId?: number };
export type AddEntry = (booking: Booking, draft: EntryDraft) => Promise<boolean>;
export type SkipShot = (shot: TransferShot) => void;

export const shortDay = (day: string | null): string => (day ? `${Number(day.slice(5, 7))}/${Number(day.slice(8))}` : "өдөргүй");
const WEEKDAYS = ["Ням", "Даваа", "Мягмар", "Лхагва", "Пүрэв", "Баасан", "Бямба"];
export const longDay = (day: string): string => `${day.slice(0, 4)} оны ${Number(day.slice(5, 7))} сарын ${Number(day.slice(8))}, ${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}`;

/** «12/27 Ням», with the year when it is another one. */
export const bandDay = (day: string, today: string): string => `${day.slice(0, 4) === today.slice(0, 4) ? "" : `${day.slice(0, 4)}/`}${shortDay(day)} ${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}`;

/** What is typed and not saved yet, by booking: clicking another customer, or another tab, does not lose it. */
const drafts = new Map<string, unknown>();
export const hasDraft = (key: string): boolean => drafts.has(key);
/** As it is now, also for an answer that comes back after the form was closed. */
export const readDraft = <T,>(key: string): T | null => (drafts.get(key) as T | undefined) ?? null;
export function useDraft<T>(key: string): [T | null, (next: T | null) => void, () => boolean] {
  const [value, setValue] = useState<T | null>(() => (drafts.get(key) as T | undefined) ?? null);
  const set = (next: T | null) => {
    if (next === null) drafts.delete(key); else drafts.set(key, next);
    setValue(next);
  };
  return [value, set, () => drafts.has(key)];
}
