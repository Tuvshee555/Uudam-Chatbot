import { chromiumHostState, tidyChromiumLeftovers } from "../chromiumHost";
import { launchWithRetry, sharedExecutablePath } from "../chromiumLaunch";
import { logWarn } from "../observability";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { chromium as playwright } from "playwright-core";
import chromium from "@sparticuz/chromium";
import type { PosterTrip } from "@/components/admin/poster/PosterTab";
import { queryNeon } from "../neonDb";
import { ensureConnectedTripSchema } from "../connectedTripStore";
import type { PosterPdfRow } from "./pdf";
import { isAllowedPosterPdfImageUrl } from "./pdfImagePolicy";
import { readCachedPdf, storeCachedPdf } from "./pdfCache";
import { withCompanyContacts } from "./printText";
import { buildSheet } from "./sheet";
import { sheetHtml, SHEET_CSS } from "./sheetHtml";
import { contactSettingsOf } from "../contactReplies";
import { getTravelBotSettings, getTripById } from "../travelDb";
import { isResizableUrl, PDF_PHOTO_TRANSFORM, pdfPhotosIn } from "../mediaHost";
import { brandText, getBrand } from "../brand";
import { applyBrandFaresToPoster, posterFareMap, tripFareMap, type FareMap } from "../brandFares";

/** The chatbot trip this poster is attached to, or null. */
async function linkedTripId(posterId: string): Promise<string | null> {
  const result = await queryNeon<{ id: string }>(
    `SELECT id FROM travel_trip_entries WHERE extra->>'poster_trip_id' = $1 ORDER BY updated_at DESC LIMIT 1`,
    [posterId],
  );
  return result?.rows?.[0]?.id ?? null;
}

/**
 * The fares of the attached trip, read RAW (a secondary deployment's trip reads are already in its
 * fares, and the map must go from the catalogue's figure to the brand's).
 */
async function linkedTripFares(posterId: string, discount: number): Promise<FareMap | null> {
  const result = await queryNeon<{ adult_price: number | null; child_price: number | null; extra: Record<string, unknown> | null }>(
    `SELECT adult_price, child_price, extra FROM travel_trip_entries WHERE extra->>'poster_trip_id' = $1 ORDER BY updated_at DESC LIMIT 1`,
    [posterId],
  );
  const row = result?.rows?.[0];
  if (!row) return null;
  return tripFareMap({ adult_price: row.adult_price ?? null, child_price: row.child_price ?? null, extra: row.extra ?? {} }, discount);
}

/** The poster as this deployment's brand prints it: its fares and name (brandFares.ts); the primary's unchanged. */
async function brandPosterData(poster: PosterPdfRow): Promise<PosterTrip> {
  const brand = getBrand();
  const data = poster.data as PosterTrip;
  if (brand.isPrimary) return data;
  const fares = posterFareMap(data, await linkedTripFares(poster.id, brand.fareDiscountMnt), brand.fareDiscountMnt);
  return applyBrandFaresToPoster(data, fares, brandText) as PosterTrip;
}

function renderFriendlyImageUrl(value: string): string {
  try {
    const url = new URL(value);
    if (isResizableUrl(value) && url.pathname.includes("/image/upload/")) {
      url.pathname = url.pathname.replace("/image/upload/", `/image/upload/${PDF_PHOTO_TRANSFORM}/`);
      return url.toString();
    }
  } catch {
    return value;
  }
  return value;
}

/** Chromium died under the page (a tired warm server, chromiumHost.ts), as opposed to a fault in the poster. */
export function isDeadBrowserError(error: unknown): boolean {
  return /(?:Target page, context or browser|Target|Browser|Page) (?:has been )?closed|Page crashed|TransferBuffer/iu.test(error instanceof Error ? error.message : String(error));
}

/** The poster's PDF, stored or drawn. A browser that died is started once more: the customer is waiting for this file. */
export async function renderPosterPdf(poster: PosterPdfRow) {
  try {
    return await renderOnce(poster);
  } catch (error) {
    if (!isDeadBrowserError(error)) throw error;
    logWarn("poster_pdf.browser_died", { message: (error as Error).message.slice(0, 200), ...await chromiumHostState() });
    return renderOnce(poster);
  }
}

async function renderOnce(poster: PosterPdfRow) {
  await ensureConnectedTripSchema();
  const brand = getBrand();
  const [data, tripId, settings] = await Promise.all([brandPosterData(poster), linkedTripId(poster.id), getTravelBotSettings()]);
  // getTripById gives this brand's fares, with the website's seat counts and sale dates.
  const sheet = buildSheet(data, tripId ? await getTripById(tripId) : null);
  sheet.photos = sheet.photos.filter(isAllowedPosterPdfImageUrl).map(renderFriendlyImageUrl);
  const company = withCompanyContacts(data, contactSettingsOf(settings.extra)).contacts as { phones?: string[]; address?: string };
  const contacts = { phones: company.phones ?? [], address: company.address ?? "" };
  // The key is everything printed, so a changed fare or seat count draws a new file. The brand is
  // part of it: one brand's PDF is never served for the other (a secondary deployment cannot write
  // this cache at all — brandWriteGuard.ts — so it renders every time).
  const hash = createHash("sha256").update(`poster-sheet-v1:${brand.isPrimary ? "" : `${brand.key}:`}${JSON.stringify([sheet, contacts])}`).digest("hex");
  const cached = await readCachedPdf(poster.id, hash);
  if (cached) return cached;
  const root = process.cwd();
  const [logo, regular, bold] = await Promise.all([
    readFile(path.join(root, brand.posterLogoPath)),
    readFile(path.join(root,"public/fonts/NotoSans-Regular.ttf")),
    readFile(path.join(root,"public/fonts/NotoSans-Bold.ttf")),
  ]);
  // Only here, never in the cache key above: a changed key would redraw every stored PDF.
  const markup = pdfPhotosIn(sheetHtml(sheet, {
    logoSrc: `data:${brand.posterLogoMime};base64,${logo.toString("base64")}`,
    name: brand.nameMn,
    websiteHost: brand.websiteHost,
    ...contacts,
  }));
  const localExecutable = process.env.CHROME_EXECUTABLE_PATH || [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync);
  if (!localExecutable) await tidyChromiumLeftovers();
  const browser = await launchWithRetry(async () => playwright.launch({
    executablePath: localExecutable || await sharedExecutablePath(() => chromium.executablePath()),
    args: localExecutable ? [] : chromium.args, headless: true,
  }));
  try {
    const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
    // This renderer may load images, never arbitrary document scripts or local URLs.
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      const allowed = isAllowedPosterPdfImageUrl(url.toString());
      return allowed ? route.continue() : route.abort();
    });
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      @font-face{font-family:PosterNoto;src:url(data:font/ttf;base64,${regular.toString("base64")})}
      @font-face{font-family:PosterNoto;src:url(data:font/ttf;base64,${bold.toString("base64")});font-weight:700}
      ${SHEET_CSS}
      ${brand.posterCss}
    </style></head><body>${markup}</body></html>`, { waitUntil: "domcontentloaded", timeout: 15000 });
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(async () => {
      const loads = Array.from(document.images).map(img => img.complete ? true : new Promise(resolve => {
        img.addEventListener("load", resolve, { once: true });
        img.addEventListener("error", resolve, { once: true });
      }));
      await Promise.race([Promise.all(loads), new Promise(resolve => setTimeout(resolve, 8000))]);
      // A photo that did not load leaves no broken-picture mark.
      for (const img of Array.from(document.images)) if (!img.naturalWidth) img.remove();
    });
    const options = { format: "A4", printBackground: true, margin: { top: "12mm", bottom: "12mm", left: "12mm", right: "12mm" } } as const;
    let pdf: Buffer;
    try {
      pdf = await page.pdf(options);
    } catch {
      await page.waitForTimeout(500);
      pdf = await page.pdf(options);
    }
    // Free the renderer (and every decoded photo in it) before the database
    // round-trip: Vercel reuses a warm container between requests, so holding
    // the page open across the write leaves that memory in place for the next
    // poster to trip over.
    await page.close();
    // The cache holds the primary's PDF per poster; a secondary brand renders its own every time.
    if (brand.isPrimary) {
      await storeCachedPdf(poster.id, hash, pdf);
    }
    return pdf;
  } finally {
    await browser.close();
    // A Chromium that crashed leaves a core dump of about 120 MB; a few of them fill /tmp for every later launch.
    if (!localExecutable) await tidyChromiumLeftovers();
  }
}
