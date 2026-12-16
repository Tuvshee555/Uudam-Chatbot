/** The trip's PDF as a few plain A4 pages: what sheet.ts says, each thing once. */
import { printableText } from "./printText";
import type { Sheet } from "./sheet";

export type SheetBrand = {
  logoSrc: string;
  name: string;
  phones: string[];
  address: string;
  websiteHost: string;
};

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** The words as the PDF's font can print them (printText.ts), safe inside markup. */
const say = (value: string): string => printableText(value).replace(/[&<>"']/g, (char) => ENTITIES[char]!);

const list = (title: string, items: string[]) => items.length
  ? `<div><h3>${title}</h3><ul>${items.map((item) => `<li>${say(item)}</li>`).join("")}</ul></div>`
  : "";

export const SHEET_CSS = `
  :root{--navy:#113e67;--gold:#f2bd4a}
  *{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body{font-family:PosterNoto,sans-serif;font-size:9.5pt;line-height:1.35;color:#1a1f26;background:#fff}
  .top{display:flex;justify-content:space-between;align-items:center;gap:6mm;border-bottom:2px solid var(--navy);padding-bottom:2mm}
  .brand{display:flex;align-items:center;gap:3mm;font-size:13pt;font-weight:700;color:var(--navy)}
  .brand img{height:13mm;width:13mm;object-fit:contain;border-radius:2mm}
  .contact{text-align:right;font-size:9pt}
  .contact b{display:block;font-size:10.5pt;color:var(--navy)}
  h1{margin-top:3mm;font-size:16pt;line-height:1.2;color:var(--navy)}
  .facts{margin-top:1mm;font-weight:700}
  .intro{margin-top:1mm}
  .photos{display:flex;gap:2mm;margin-top:3mm}
  .photos img{flex:1;min-width:0;height:38mm;object-fit:cover;border-radius:2mm}
  h2{margin:3.5mm 0 1.5mm;padding-bottom:.6mm;border-bottom:1.5px solid var(--gold);font-size:10.5pt;text-transform:uppercase;color:var(--navy);break-after:avoid}
  h3{font-size:9.5pt;break-after:avoid}
  table{width:100%;border-collapse:collapse;font-size:9pt}
  th,td{border:1px solid #cfd4da;padding:1mm 1.8mm;text-align:left;vertical-align:top}
  th{background:var(--navy);color:#fff}
  td.money{white-space:nowrap;font-weight:700}
  tr,.day,li{break-inside:avoid}
  .note{margin-top:1mm}
  .day{margin-bottom:1.6mm}
  .day b{color:var(--navy)}
  .day span{color:#66707c}
  .two{display:flex;gap:6mm}
  .two>div{flex:1;min-width:0}
  ul{list-style:none}
  li::before{content:"• "}
  .foot{margin-top:4mm;padding-top:1.5mm;border-top:1px solid #cfd4da;font-size:8.5pt;color:#66707c;break-inside:avoid}
`;

/** Rows of the same dates (one per hotel or package) name the dates once. */
function tableRows(rows: NonNullable<Sheet["table"]>["rows"]): string {
  return rows.map((row, index) => {
    let span = 0;
    if (rows[index - 1]?.dates !== row.dates) while (rows[index + span]?.dates === row.dates) span++;
    const dates = span ? `<td${span > 1 ? ` rowspan="${span}"` : ""}>${say(row.dates)}</td>` : "";
    return `<tr>${dates}${row.cells.map((cell) => `<td${/₮/.test(cell) ? ' class="money"' : ""}>${say(cell)}</td>`).join("")}</tr>`;
  }).join("");
}

export function sheetHtml(sheet: Sheet, brand: SheetBrand): string {
  const numbers = brand.phones.join(", ");
  const table = sheet.table ? `<table><thead><tr><th>Гарах өдөр</th>${sheet.table.columns.map((column) => `<th>${say(column)}</th>`).join("")}</tr></thead><tbody>${
    tableRows(sheet.table.rows)
  }</tbody></table>` : "";
  const prices = table || sheet.tableNotes.length
    ? `<h2>Үнэ ба огноо (нэг хүн)</h2>${table}${sheet.tableNotes.map((line) => `<p class="note">${say(line)}</p>`).join("")}` : "";
  const program = sheet.days.length ? `<h2>Өдөр тутмын хөтөлбөр</h2>${sheet.days.map((day) =>
    `<div class="day"><p><b>${day.number}-р өдөр. ${say(day.title)}</b>${day.extra ? ` <span>— ${say(day.extra)}</span>` : ""}</p>${day.text ? `<p>${say(day.text)}</p>` : ""}</div>`).join("")}` : "";
  const packageLists = sheet.includes.length || sheet.excludes.length
    ? `<h2>Үнийн багц</h2><div class="two">${list("Багтсан", sheet.includes)}${list("Багтаагүй", sheet.excludes)}</div>` : "";
  const notes = sheet.notes.length ? `<h2>Анхаарах зүйл</h2>${sheet.notes.map(([label, note]) =>
    `<p class="note">${label ? `<b>${say(label)}:</b> ` : ""}${say(note)}</p>`).join("")}` : "";
  return `<div class="top"><div class="brand"><img src="${brand.logoSrc}" alt="">${say(brand.name)}</div>`
    + `<div class="contact">${numbers ? `<b>Утас: ${say(numbers)}</b>` : ""}${say(brand.address)}</div></div>`
    + `<h1>${say(sheet.title)}</h1>`
    + (sheet.facts.length ? `<p class="facts">${say(sheet.facts.join(" · "))}</p>` : "")
    + (sheet.intro ? `<p class="intro">${say(sheet.intro)}</p>` : "")
    + (sheet.photos.length ? `<div class="photos">${sheet.photos.map((src) => `<img src="${src.replace(/"/g, "%22")}" alt="">`).join("")}</div>` : "")
    + prices + program + packageLists + notes
    + `<p class="foot">Эцсийн үнийг захиалга баталгаажих үед ажилтан тодруулна. ${say([numbers, brand.websiteHost].filter(Boolean).join(" · "))}</p>`;
}
