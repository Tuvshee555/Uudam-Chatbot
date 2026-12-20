/**
 * The contract as a PDF file made on the server, for sending to the customer: the same three sheets the tab prints
 * (ContractPages), with the same fitting of long names. The browser may load nothing but what is inside the page.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ContractPages } from "../../components/admin/contracts/ContractPaper";
import { preparePage, withRenderPage } from "../catalogue/render/browser";
import { CONTRACT_CSS, FULL_PT, SHEET_RATIO, SMALLEST_PT } from "./paperCss";
import type { ContractData, ContractSettings } from "./types";

const FONTS = [["Tinos-Regular.ttf", 400], ["Tinos-Bold.ttf", 700]] as const;
let fonts: Promise<string> | null = null;
const fontCss = () => (fonts ??= Promise.all(FONTS.map(async ([file, weight]) => {
  const bytes = await readFile(path.join(/*turbopackIgnore: true*/ process.cwd(), "public/fonts", file));
  return `@font-face{font-family:ContractSerif;font-weight:${weight};src:url(data:font/ttf;base64,${bytes.toString("base64")}) format("truetype")}`;
})).then((faces) => faces.join("\n")).catch((error) => { fonts = null; throw error; }));

/** Smaller letters until no sheet spills, as ContractPaper does on screen. Text: a compiled function does not survive the trip into the page. */
const FIT = `(() => {
  const spills = () => [...document.querySelectorAll("[data-contract-page]")].some((page) => {
    const box = page.getBoundingClientRect();
    return box.height / box.width > ${SHEET_RATIO};
  });
  for (let pt = ${FULL_PT}; spills() && pt > ${SMALLEST_PT};) {
    pt = Math.round((pt - 0.2) * 10) / 10;
    document.documentElement.style.setProperty("--contract-pt", pt + "pt");
  }
})()`;

export async function contractHtml(data: ContractData, settings: ContractSettings): Promise<string> {
  const sheets = renderToStaticMarkup(createElement("div", { className: "ct-printed" }, createElement(ContractPages, { data, settings })));
  return `<!doctype html><html lang="mn"><head><meta charset="utf-8"><title>Гэрээ</title><style>${await fontCss()}
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;-webkit-print-color-adjust:exact}${CONTRACT_CSS}</style></head><body>${sheets}</body></html>`;
}

export async function renderContractPdf(data: ContractData, settings: ContractSettings): Promise<Buffer> {
  const html = await contractHtml(data, settings);
  return withRenderPage({ width: 900, height: 1200, scale: 1 }, async (page) => {
    await preparePage(page, html);
    await page.evaluate(FIT);
    return page.pdf({ preferCSSPageSize: true, printBackground: true });
  });
}
