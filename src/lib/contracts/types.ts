/**
 * The travel contract («Аялал жуулчлалын гэрээ») the «Гэрээ» tab fills. Every field is the text on the paper, as
 * staff type it. No server imports: the admin page uses this file in the browser.
 */
export type ConsentChoice = "yes" | "no" | "";

export type ContractData = {
  contractYear: string;
  contractMonth: string;
  contractDay: string;
  /** "Х-26-1-": kept with each contract, so changing the setting for a new year never renumbers an old one. */
  contractNumberPrefix: string;
  contractNumberSuffix: string;
  touristName: string;
  tripCountry: string;
  tripDestination: string;
  tripYear: string;
  tripMonth: string;
  tripDay: string;
  startYear: string;
  startMonth: string;
  startDay: string;
  endYear: string;
  endMonth: string;
  endDay: string;
  duration: string;
  adultCount: string;
  adultPrice: string;
  /** «Том хүүхэд» */
  childCount: string;
  childPrice: string;
  /** «Жижиг хүүхэд» */
  smallChildCount: string;
  smallChildPrice: string;
  infantCount: string;
  infantPrice: string;
  extraCost: string;
  /** "person": each traveller pays it; "" : once, on the total. The same for the discount. */
  extraPer: string;
  extraCostNote: string;
  discount: string;
  discountPer: string;
  discountNote: string;
  totalPrice: string;
  travelerFullName: string;
  travelerRegister: string;
  travelerAddress: string;
  travelerPhone: string;
  travelerSignatureText: string;
  socialConsent: ConsentChoice;
  /** Not printed. Ages or birth dates of the children without a passport photo: «13, 2019.05.02, 8 сар». */
  childAges: string;
  /** Not printed. Passport photos of people who are not on this trip, by their document numbers: «12,45». */
  notTravelling: string;
};

export type ContractField = Exclude<keyof ContractData, "socialConsent">;

export type ContractRecord = {
  id: string;
  title: string;
  contractNumber: string;
  touristName: string;
  /** The Messenger customer the contract was filled from, when it was. */
  senderId: string | null;
  data: ContractData;
  createdAt: string;
  updatedAt: string;
  /** The last time it went to a customer in Messenger (send.ts). */
  sent: ContractSend | null;
};

/** "file_only": the PDF arrived, the payment message did not. "unknown": Facebook did not answer, so it may have arrived. */
export type ContractSendStatus = "sent" | "file_only" | "failed" | "unknown";
export type ContractSend = { at: string; senderId: string; status: ContractSendStatus };

/**
 * Our side of the contract. Kept in the database and edited in the tab's settings, never in the code: the
 * repository is public, and an address or a phone changes without a developer.
 */
export type ContractOrganizer = {
  companyName: string;
  companyRegister: string;
  /** In the opening paragraph («…ийн …»). */
  representative: string;
  /** In the signature block. */
  signerName: string;
  signerRegister: string;
  address: string;
  phones: string;
  /** Bank, account number and account name, as the payment clause states them. */
  bankAccount: string;
  numberPrefix: string;
};

export type ContractSettings = {
  organizer: ContractOrganizer;
  /** data: URLs, so they are only ever sent to a signed-in admin. */
  signatureImage: string;
  stampImage: string;
  /** Sent to the customer right after the contract; empty: only the contract is sent. */
  sendNote: string;
};

export const DEFAULT_SEND_NOTE = "Гүйлгээний утган дээр ФБ нэр утасны дугаараа бичээд хуулгаа явуулаарай. Гүйлгээ орсны дараа аяллын суудал баталгаажна. Баярлалаа";

export const EMPTY_ORGANIZER: ContractOrganizer = {
  companyName: "", companyRegister: "", representative: "", signerName: "", signerRegister: "", address: "", phones: "", bankAccount: "", numberPrefix: "",
};
export const EMPTY_SETTINGS: ContractSettings = { organizer: EMPTY_ORGANIZER, signatureImage: "", stampImage: "", sendNote: DEFAULT_SEND_NOTE };

export const DEFAULT_COUNTRY = "БНХАУ";

export const EMPTY_CONTRACT: ContractData = {
  contractYear: "", contractMonth: "", contractDay: "", contractNumberPrefix: "", contractNumberSuffix: "",
  touristName: "", tripCountry: DEFAULT_COUNTRY, tripDestination: "", tripYear: "", tripMonth: "", tripDay: "",
  startYear: "", startMonth: "", startDay: "", endYear: "", endMonth: "", endDay: "", duration: "",
  adultCount: "", adultPrice: "", childCount: "", childPrice: "", smallChildCount: "", smallChildPrice: "", infantCount: "", infantPrice: "",
  extraCost: "", extraPer: "", extraCostNote: "", discount: "", discountPer: "", discountNote: "", totalPrice: "",
  travelerFullName: "", travelerRegister: "", travelerAddress: "", travelerPhone: "", travelerSignatureText: "", socialConsent: "", childAges: "", notTravelling: "",
};

export const CONTRACT_FIELDS = Object.keys(EMPTY_CONTRACT) as Array<keyof ContractData>;

const MAX_FIELD_CHARS = 2000;

/** Anything from the browser, the database or the old app as a full contract: known fields only, all text. */
export function contractDataFrom(value: unknown): ContractData {
  const source = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const key of CONTRACT_FIELDS) {
    const raw = source[key];
    out[key] = typeof raw === "string" ? raw.slice(0, MAX_FIELD_CHARS) : typeof raw === "number" ? String(raw) : EMPTY_CONTRACT[key];
  }
  if (out.socialConsent !== "yes" && out.socialConsent !== "no") out.socialConsent = "";
  return out as ContractData;
}

export const contractNumberOf = (data: ContractData): string => `${data.contractNumberPrefix}${data.contractNumberSuffix.trim()}`;
