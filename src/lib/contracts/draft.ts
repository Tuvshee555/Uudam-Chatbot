/** The draft «Чатаас бөглөх» hands to the form. No server imports: the admin page uses this file in the browser. */
import type { ContractData, ContractField } from "./types";

export type TierName = "adult" | "child" | "smallChild" | "infant";

/** "problem": a value is missing and the contract cannot go out without it. "check": filled, but staff must look. */
export type FillFlag = { level: "check" | "problem"; field: ContractField | null; text: string; /** The message it was read from. */ quote?: string };

export type FillTraveller = {
  documentId: number | null;
  /** A signed, expiring link to the passport photo, so the person can be compared with it. */
  photoUrl: string;
  /** As the passport prints it. */
  latin: string;
  name: string;
  register: string;
  /** Every Cyrillic reading of the register's letters. */
  registerOptions: string[];
  birthDate: string;
  tier: TierName;
  /** The trip's ages settle the line for this birth date. */
  ageSure: boolean;
  warnings: string[];
};

export type FillDraft = {
  patch: Partial<ContractData>;
  customerName: string;
  travellers: FillTraveller[];
  flags: FillFlag[];
  trip: { tripId: string; date: string | null; hotel: string | null; package: string | null } | null;
  /** AI calls used (1 or 2). */
  calls: number;
};

/** «Овог Нэр Уб12345678, …»: the adults, as the opening paragraph names them. */
export const touristLine = (travellers: Array<Pick<FillTraveller, "name" | "register" | "tier">>): string =>
  travellers.filter((person) => person.tier === "adult").map((person) => `${person.name} ${person.register}`.trim()).filter(Boolean).join(", ");
