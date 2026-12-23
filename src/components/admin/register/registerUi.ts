import { useSyncExternalStore } from "react";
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
const watchers = new Set<() => void>();
/** Counted only when something typed appears or is gone, not at every letter: the sheet marks the cells that wait to be saved. */
let changes = 0;
const watch = (watcher: () => void) => { watchers.add(watcher); return () => { watchers.delete(watcher); }; };
export const useDraftMarks = (): number => useSyncExternalStore(watch, () => changes, () => 0);
/** The bookings with something typed and not saved. */
export const draftBookings = (): Set<string> => new Set([...drafts.keys()].filter((key) => !key.startsWith("expense:")).map((key) => key.slice(0, key.indexOf(":"))));
export function writeDraft(key: string, next: unknown): void {
  const had = drafts.has(key);
  if (next === null) drafts.delete(key); else drafts.set(key, next);
  if (had !== drafts.has(key)) changes += 1;
  for (const watcher of [...watchers]) watcher();
}
/** As it is now, also for an answer that comes back after the form was closed. */
export const readDraft = <T,>(key: string): T | null => (drafts.get(key) as T | undefined) ?? null;
/** Seen by every form that shows it: the side panel and a cell never hold two versions of one amount. */
export function useDraft<T>(key: string): [T | null, (next: T | null) => void, () => boolean] {
  const value = useSyncExternalStore(watch, () => (drafts.get(key) as T | undefined) ?? null, () => null);
  return [value, (next) => writeDraft(key, next), () => drafts.has(key)];
}

/** The keyboard went on to something else on the page. Another window coming in front is not that: somebody is looking a day up at the bank. */
export const leftBox = ({ currentTarget, relatedTarget }: { currentTarget: HTMLElement; relatedTarget: EventTarget | null }): boolean => !currentTarget.contains(relatedTarget as Node | null) && document.hasFocus() && !currentTarget.contains(document.activeElement);

/** A form opened on a cell of the sheet instead of in the side panel: it takes the keyboard at once, and is gone as soon as what was typed is sent. */
export type InCell = { onSent: () => void };

/** «12.9 сая»: for charts, where the exact amount is in the tip and in the list. */
export const moneyShort = (amount: number): string => (Math.abs(amount) >= 1_000_000 ? `${(amount / 1_000_000).toFixed(1).replace(/\.0$/, "")} сая` : amount ? `${Math.round(amount / 1000)} мянга` : "0");
