/** The Excel file itself: which tab holds the coming trips, and its cells with their colours. */
import ExcelJS from "exceljs";
import { RegisterRefusal } from "./base";
import { colourOf, readBlocks, type Cell, type Grid } from "./sheet";

const COLUMNS = 26, MAX_ROWS = 4000;

function toGrid(sheet: ExcelJS.Worksheet): Grid {
  const grid: Grid = new Map();
  sheet.eachRow((row, at) => {
    if (at > MAX_ROWS) return;
    const cells: Record<string, Cell> = {};
    row.eachCell((cell, column) => {
      if (column > COLUMNS) return;
      const raw = cell.value as unknown;
      const whole = raw && typeof raw === "object" && !(raw instanceof Date) ? (raw as { result?: unknown; richText?: Array<{ text: string }>; text?: unknown }) : null;
      const value = whole ? (whole.richText ? whole.richText.map((part) => part.text).join("") : whole.result ?? whole.text) : raw;
      if (typeof value !== "string" && typeof value !== "number" && !(value instanceof Date)) return;
      const fill = cell.fill as { type?: string; pattern?: string; fgColor?: { argb?: string } } | undefined;
      cells[String.fromCharCode(64 + column)] = { value, colour: fill?.type === "pattern" && fill.pattern !== "none" ? colourOf(fill.fgColor?.argb) : "" };
    });
    if (Object.keys(cells).length) grid.set(at, cells);
  });
  return grid;
}

/** Days as they are written in P, last year's not moved: a tab of last winter would otherwise look like the coming one. */
function near(grid: Grid, today: string): number {
  const now = Date.parse(today), day = 86_400_000;
  return [...grid.values()].filter((row) => row.P?.value instanceof Date && row.P.value.getTime() >= now - 14 * day && row.P.value.getTime() <= now + 60 * day).length;
}

/** The tab she works in now, the one with the most departures around today: she starts a new one when a tab gets long. */
export async function gridOf(file: Buffer, today: string): Promise<{ name: string; grid: Grid }> {
  const book = new ExcelJS.Workbook();
  try { await book.xlsx.load(file as unknown as ArrayBuffer); } catch { throw new RegisterRefusal("Excel файлыг уншиж чадсангүй. .xlsx файл илгээнэ үү."); }
  const tabs = book.worksheets.map((sheet) => { const grid = toGrid(sheet); return { name: sheet.name, grid, near: near(grid, today) }; }).filter((tab) => tab.near > 0);
  const best = tabs.sort((a, b) => b.near - a.near).find((tab) => readBlocks(tab.grid, today).some((block) => !block.doubt));
  if (!best) throw new RegisterRefusal("Энэ файлаас явах аялал олдсонгүй. «Бүртгэл» Excel мөн эсэхийг шалгана уу.");
  return best;
}
