/**
 * How the contract looks on paper: A4, the same on the admin's screen, in the browser's PDF and in the PDF the server
 * makes for the customer (pdf.ts). Text, not a CSS module, because the server has no stylesheet of the admin page.
 *
 * --contract-pt is lowered a little when long names would push a sheet past its end, so nothing is ever cut off.
 * ContractSerif exists only on the server (a font with Times New Roman's letter widths); a browser has the real one.
 */
export const FULL_PT = 11.4;
export const SMALLEST_PT = 8.6;
/** A sheet taller than this, for its width, has spilled. */
export const SHEET_RATIO = 297 / 210 + 0.002;

export const CONTRACT_CSS = `
.ct-stack {
  display: grid;
  justify-content: center;
  gap: 18px;
}

.ct-page {
  box-sizing: border-box;
  width: 210mm;
  min-height: 297mm;
  background: #fff;
  padding: 18mm 17mm 15mm;
  box-shadow: 0 12px 32px rgba(20, 24, 24, 0.12);
  color: #111;
  font-family: ContractSerif, "Times New Roman", "Noto Serif", serif;
  font-size: var(--contract-pt, ${FULL_PT}pt);
  line-height: 1.35;
}

.ct-page h1 {
  margin: 0 0 10px;
  text-align: center;
  font-size: 1.14em;
  font-weight: 700;
  letter-spacing: 0;
}

.ct-page h2 {
  margin: 10px 0 5px;
  text-align: center;
  font-size: 1em;
  font-weight: 700;
  letter-spacing: 0;
}

.ct-page h3 {
  margin: 0 0 7px;
  font-size: 0.97em;
  font-weight: 700;
  letter-spacing: 0;
}

.ct-page p {
  margin: 0 0 5px;
  text-align: justify;
}

.ct-number {
  display: grid;
  grid-template-columns: 1.05fr 0.78fr 0.62fr;
  column-gap: 12px;
  align-items: end;
  margin: 0 auto 8px;
  max-width: 150mm;
  font-size: 0.95em;
  line-height: 1.2;
  white-space: nowrap;
}

.ct-number > :nth-child(2) {
  text-align: center;
}

.ct-number > :last-child {
  text-align: right;
}

.ct-field {
  padding: 0 2px;
  outline: none;
  overflow-wrap: anywhere;
  text-decoration: underline;
  text-decoration-thickness: 1px;
  text-decoration-skip-ink: none;
  text-underline-offset: 0.18em;
}

/* A blank: a line to write on. The grey word in it is only on screen. */
.ct-empty {
  display: inline-block;
  min-width: var(--blank, 60px);
  min-height: 1.1em;
  border-bottom: 1px solid #111;
  line-height: 1.1;
  text-decoration: none;
  vertical-align: baseline;
}

.ct-empty:empty::before {
  content: attr(data-placeholder);
  color: #8b8f8e;
}

.ct-field[contenteditable]:hover {
  background: #f1f8f7;
}

.ct-field[contenteditable]:focus {
  background: #fffaf0;
  box-shadow: 0 0 0 1px #fed7aa;
}

.ct-consent {
  display: flex;
  gap: 24px;
  margin: 4px 0 8px;
}

.ct-question {
  margin-top: 8px !important;
  font-weight: 700;
  text-align: left !important;
}

.ct-consent button {
  color: #111;
  cursor: pointer;
}

.ct-box {
  display: inline-grid;
  width: 14px;
  height: 14px;
  margin-right: 6px;
  place-items: center;
  border: 1px solid #111;
  font-size: 11px;
  line-height: 1;
  vertical-align: -2px;
}

.ct-signed {
  text-align: left !important;
}

.ct-signatures {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  border: 1px solid #111;
  padding: 10px;
}

.ct-signatures section + section {
  position: relative;
  border-left: 1px solid #111;
  padding-left: 14px;
}

.ct-signatures p {
  margin-bottom: 6px;
  text-align: left;
}

.ct-ours {
  border-bottom: 1px solid #111;
}

.ct-marks {
  position: relative;
  min-height: 44px;
  margin-top: 8px;
}

.ct-marks span {
  display: block;
}

.ct-marks span + span {
  margin: 4px 0 0 98px;
}

.ct-signature,
.ct-stamp {
  position: absolute;
  display: block;
  max-width: none;
  object-fit: contain;
  pointer-events: none;
}

.ct-signature {
  left: 92px;
  bottom: 34px;
  width: 126px;
  height: 54px;
  object-position: left bottom;
}

.ct-stamp {
  left: 102px;
  bottom: 16px;
  width: 138px;
  height: 138px;
  opacity: 0.92;
}

/* The copy that is printed: exactly one sheet per page, nothing around it. */
.ct-printed {
  display: block;
}

.ct-printed .ct-page {
  box-shadow: none;
  break-after: page;
}

.ct-printed .ct-page:last-child {
  break-after: auto;
}
`;
