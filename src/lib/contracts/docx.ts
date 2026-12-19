/** The contract as a Word file, built from the same wording as the page (text.ts). Loaded only when the button is pressed. */
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { formatMoney, toNumber } from "./form";
import { CONSENT_QUESTION, CONTRACT_PAGES, ORGANIZER_LINES, piecesOf, TOURIST_LINES } from "./text";
import { contractNumberOf, type ContractData, type ContractField, type ContractOrganizer } from "./types";

const MONEY: ReadonlySet<ContractField> = new Set<ContractField>(["adultPrice", "childPrice", "smallChildPrice", "infantPrice", "totalPrice"]);
const BLANK = "______";

type Options = { bold?: boolean; size?: number; center?: boolean; after?: number };

const runs = (text: string, data: ContractData, organizer: ContractOrganizer, options: Options) =>
  piecesOf(text, data).map((piece) => {
    const value = piece.kind === "text" ? piece.text
      : piece.kind === "org" ? organizer[piece.key] || BLANK
      : MONEY.has(piece.field) ? (toNumber(data[piece.field]) ? formatMoney(toNumber(data[piece.field])) : BLANK)
      : data[piece.field].trim() || BLANK;
    return new TextRun({ text: value, bold: options.bold || piece.bold, size: options.size ?? 22 });
  });

export function contractParagraphs(data: ContractData, organizer: ContractOrganizer): Paragraph[] {
  const p = (text: string, options: Options = {}) => new Paragraph({
    alignment: options.center ? AlignmentType.CENTER : undefined,
    spacing: { after: options.after ?? 160 },
    children: runs(text, data, organizer, options),
  });
  const heading = (text: string) => new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 120 }, children: [new TextRun({ text, bold: true, size: 24 })] });
  const consent = data.socialConsent === "yes" ? "Зөвшөөрнө" : data.socialConsent === "no" ? "Зөвшөөрөхгүй" : "☐ Зөвшөөрнө   ☐ Зөвшөөрөхгүй";

  return CONTRACT_PAGES.flat().flatMap((block): Paragraph[] => {
    if (block.kind === "title") return [p(block.text, { bold: true, size: 32, center: true, after: 240 })];
    if (block.kind === "heading") return [heading(block.text)];
    if (block.kind === "clause") return [p(block.text)];
    if (block.kind === "number") {
      return [p(`{contractYear} оны {contractMonth} сар {contractDay} өдөр    № ${contractNumberOf(data)}    Улаанбаатар хот`, { center: true, after: 240 })];
    }
    if (block.kind === "consent") return [p(`${CONSENT_QUESTION} — ${consent}`, { bold: true })];
    return [
      heading("Гэрээ байгуулсан:"),
      p("Жуулчин:", { bold: true, after: 80 }),
      ...TOURIST_LINES.map((line, index) => p(line, { after: index === TOURIST_LINES.length - 1 ? 240 : 60 })),
      p("Жуулчлал зохион байгуулагч:", { bold: true, after: 80 }),
      ...ORGANIZER_LINES.map((line) => p(line, { after: 60 })),
      p("Гарын үсэг: ______________________", { after: 60 }),
      p("(Тамга, тэмдэг)"),
    ];
  });
}

export const contractDocument = (data: ContractData, organizer: ContractOrganizer): Document =>
  new Document({ sections: [{ children: contractParagraphs(data, organizer) }] });

export const buildContractDocx = (data: ContractData, organizer: ContractOrganizer): Promise<Blob> => Packer.toBlob(contractDocument(data, organizer));
