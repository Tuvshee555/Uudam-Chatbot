import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "@/components/ui";
import { formatMoney, MONEY_FIELDS, toNumber, toTitleCase } from "@/lib/contracts/form";
import { CONSENT_QUESTION, CONTRACT_PAGES, ORGANIZER_LINES, piecesOf, TOURIST_LINES, type ContractBlock } from "@/lib/contracts/text";
import { CONTRACT_CSS, FULL_PT, SHEET_RATIO, SMALLEST_PT } from "@/lib/contracts/paperCss";
import type { ConsentChoice, ContractData, ContractField, ContractSettings } from "@/lib/contracts/types";

/** The grey word in an empty blank, and how wide the blank is (px). */
const BLANKS: Partial<Record<ContractField, [placeholder: string, width: number]>> = {
  contractYear: ["он", 44], contractMonth: ["сар", 30], contractDay: ["өдөр", 30], contractNumberSuffix: ["дугаар", 60],
  touristName: ["Жуулчны нэр, регистр", 230], tripCountry: ["улс", 60], tripDestination: ["аяллын чиглэл", 120], tripYear: ["он", 44], tripMonth: ["сар", 38], tripDay: ["өдөр", 44],
  startYear: ["он", 44], startMonth: ["сар", 38], startDay: ["өдөр", 44], endYear: ["он", 44], endMonth: ["сар", 38], endDay: ["өдөр", 44], duration: ["хугацаа", 72],
  adultCount: ["тоо", 40], childCount: ["тоо", 40], smallChildCount: ["тоо", 40], infantCount: ["тоо", 40],
  adultPrice: ["үнэ", 92], childPrice: ["үнэ", 92], smallChildPrice: ["үнэ", 92], infantPrice: ["үнэ", 92], totalPrice: ["нийт дүн", 112], extraCost: ["нэмэлт", 80], extraCostNote: ["тайлбар", 160], discount: ["хөнгөлөлт", 80], discountNote: ["шалтгаан", 120],
  travelerFullName: ["овог нэр", 190], travelerRegister: ["регистр", 150], travelerAddress: ["хаяг", 220], travelerPhone: ["утас", 150], travelerSignatureText: ["", 150],
};
const NAMES: ReadonlySet<ContractField> = new Set<ContractField>(["touristName", "travelerFullName"]);

const shown = (field: ContractField, value: string) => (MONEY_FIELDS.has(field) && toNumber(value) ? formatMoney(toNumber(value)) : value.trim());

/** Drawn, not typed: the font of the PDF has no tick, and a lost tick would be a lost consent. */
const TICK = <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M2 6.6 4.8 9.6 10.2 2.6" /></svg>;

type Change = (field: ContractField, value: string) => void;
/** The blank being typed in, with what it held before; null when it is left. */
type Held = { field: ContractField; value: string } | null;

/** One blank of the contract, typed into right on the page. What is being typed is never rewritten under the cursor. */
function EditableBlank({ field, value, onChange, onHold }: { field: ContractField; value: string; onChange: Change; onHold: (held: Held) => void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [placeholder, width] = BLANKS[field] ?? ["", 60];
  useLayoutEffect(() => {
    const node = ref.current;
    if (node && document.activeElement !== node && node.textContent !== shown(field, value)) node.textContent = shown(field, value);
  }, [field, value]);
  return (
    <span
      ref={ref}
      role="textbox"
      aria-label={placeholder || field}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      spellCheck={false}
      data-field={field}
      data-placeholder={placeholder}
      style={{ "--blank": `${width}px` } as CSSProperties}
      className={cx("ct-field", !value.trim() && "ct-empty")}
      onFocus={() => onHold({ field, value })}
      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
      onInput={(event) => onChange(field, (event.currentTarget.textContent ?? "").replace(/[\r\n]+/g, " "))}
      onBlur={(event) => {
        const typed = event.currentTarget.textContent ?? "";
        const tidy = NAMES.has(field) ? toTitleCase(typed) : typed;
        if (tidy !== typed) onChange(field, tidy);
        event.currentTarget.textContent = shown(field, tidy);
        onHold(null);
      }}
    />
  );
}

function Blank({ field, data, onChange, onHold }: { field: ContractField; data: ContractData; onChange?: Change; onHold?: (held: Held) => void }) {
  if (onChange) return <EditableBlank field={field} value={data[field]} onChange={onChange} onHold={onHold ?? (() => undefined)} />;
  const value = shown(field, data[field]);
  return <span className={cx("ct-field", !value && "ct-empty")} style={{ "--blank": `${BLANKS[field]?.[1] ?? 60}px` } as CSSProperties}>{value}</span>;
}

type PaperProps = {
  data: ContractData;
  settings: ContractSettings;
  /** Left out for the printed copy, which is plain text. */
  onChange?: Change;
  onConsent?: (choice: ConsentChoice) => void;
};

function Line({ text, data, settings, onChange }: { text: string } & PaperProps) {
  const [held, setHeld] = useState<Held>(null);
  // A line that shows only when it has a value (a child, a discount) stays while its blank is emptied to be typed again.
  const emptied = held && !/[^\s0−–-]/.test(data[held.field]);
  return piecesOf(text, emptied ? { ...data, [held.field]: held.value } : data).map((piece, index) => {
    const inner: ReactNode = piece.kind === "text" ? piece.text
      : piece.kind === "org" ? settings.organizer[piece.key] || "______"
      : <Blank field={piece.field} data={data} onChange={onChange} onHold={setHeld} />;
    return piece.bold ? <strong key={index}>{inner}</strong> : <span key={index}>{inner}</span>;
  });
}

function Block({ block, ...paper }: { block: ContractBlock } & PaperProps) {
  const { data, settings, onChange, onConsent } = paper;
  if (block.kind === "title") return <h1>{block.text}</h1>;
  if (block.kind === "heading") return <h2>{block.text}</h2>;
  if (block.kind === "clause") return <p><Line text={block.text} {...paper} /></p>;
  if (block.kind === "number") {
    return (
      <div className="ct-number">
        <span><Line text="{contractYear} оны {contractMonth} сар {contractDay} өдөр" {...paper} /></span>
        <span>№ {data.contractNumberPrefix}<Blank field="contractNumberSuffix" data={data} onChange={onChange} /></span>
        <span>Улаанбаатар хот</span>
      </div>
    );
  }
  if (block.kind === "consent") {
    return (
      <>
        <p className="ct-question">{CONSENT_QUESTION}</p>
        <div className="ct-consent">
          {([["yes", "Зөвшөөрнө"], ["no", "Зөвшөөрөхгүй"]] as const).map(([choice, label]) => {
            const inner = <><span className="ct-box">{data.socialConsent === choice && TICK}</span>{label}</>;
            return onConsent
              ? <button key={choice} type="button" aria-pressed={data.socialConsent === choice} onClick={() => onConsent(data.socialConsent === choice ? "" : choice)}>{inner}</button>
              : <span key={choice}>{inner}</span>;
          })}
        </div>
      </>
    );
  }
  return (
    <>
      <h2 className="ct-signed">Гэрээ байгуулсан:</h2>
      <div className="ct-signatures">
        <section>
          <h3>Жуулчин:</h3>
          {TOURIST_LINES.map((line) => <p key={line}><Line text={line} {...paper} /></p>)}
        </section>
        <section>
          <h3>Жуулчлал зохион байгуулагч:</h3>
          {ORGANIZER_LINES.map((line) => {
            const [label, rest] = [line.slice(0, line.indexOf("{")), line.slice(line.indexOf("{"))];
            return <p key={line}>{label}<span className="ct-ours"><Line text={rest} {...paper} /></span></p>;
          })}
          <div className="ct-marks">
            <span>Гарын үсэг:</span>
            <span>(Тамга, тэмдэг)</span>
            {/* Pictures from the settings (data: URLs): next/image has nothing to optimise here. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {settings.signatureImage && <img className="ct-signature" src={settings.signatureImage} alt="Гарын үсэг" />}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {settings.stampImage && <img className="ct-stamp" src={settings.stampImage} alt="Тамга" />}
          </div>
        </section>
      </div>
    </>
  );
}

/** The three sheets. Without onChange they are plain text: what is printed, and what the server makes the PDF from. */
export const ContractPages = (paper: PaperProps) => CONTRACT_PAGES.map((blocks, page) => (
  <article key={page} className="ct-page" data-contract-page={page + 1}>
    {blocks.map((block, index) => <Block key={index} block={block} {...paper} />)}
  </article>
));

/** The contract on screen, typed into directly. Long names make the letters a little smaller instead of spilling past a sheet. */
export function ContractPaper(paper: PaperProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { data, settings } = paper;
  useLayoutEffect(() => {
    const pages = [...(ref.current?.querySelectorAll<HTMLElement>("[data-contract-page]") ?? [])];
    // On the root, so the printed copy below uses the same size.
    const root = document.documentElement;
    const spills = () => pages.some((page) => {
      const box = page.getBoundingClientRect();
      return box.width > 0 && box.height / box.width > SHEET_RATIO;
    });
    let pt = FULL_PT;
    root.style.setProperty("--contract-pt", `${pt}pt`);
    while (spills() && pt > SMALLEST_PT) {
      pt = Math.round((pt - 0.2) * 10) / 10;
      root.style.setProperty("--contract-pt", `${pt}pt`);
    }
  }, [data, settings]);
  return <div ref={ref} className="ct-stack"><style>{CONTRACT_CSS}</style><ContractPages {...paper} /></div>;
}

const PRINT_RULES = `
#contract-print { display: none; }
@media print {
  @page { size: A4; margin: 0; }
  html, body { background: #fff !important; min-height: 0 !important; }
  body > * { display: none !important; }
  body > #contract-print { display: block !important; }
}`;

/**
 * What the printer (and «PDF болгож хадгалах») gets: a plain copy beside the admin page. Everything else is hidden
 * while printing. The rules live here, so they exist only while the contract tab is open.
 */
export function ContractPrintCopy({ data, settings }: { data: ContractData; settings: ContractSettings }) {
  return createPortal(
    <div id="contract-print" className="ct-printed">
      <style>{PRINT_RULES}</style>
      <ContractPages data={data} settings={settings} />
    </div>,
    document.body,
  );
}
