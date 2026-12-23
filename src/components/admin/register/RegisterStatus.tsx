import { IconButton, Icons } from "@/components/ui";
import { formatMoney } from "@/lib/contracts/form";
import type { Totals } from "@/lib/register/money";

export const ZOOMS = [40, 50, 60, 70, 80, 90, 100, 110, 125, 150];
/** All of the owner's columns fit on a large screen at this size. */
export const DEFAULT_ZOOM = 90;
export const zoomFrom = (text: string): number => Math.min(150, Math.max(40, Math.round(Number(text)) || DEFAULT_ZOOM));
/** The next step up or down, also from an odd size «Багтаах» left behind. */
export const zoomStep = (zoom: number, direction: 1 | -1): number => (direction > 0 ? ZOOMS.find((step) => step > zoom) : ZOOMS.findLast((step) => step < zoom)) ?? zoom;

/** The line under the sheet, as in Excel: the sums of what is listed, and the zoom. */
export function RegisterStatus({ totals, cancelledOnly, ownerView, zoom, onZoom, onFit }: { totals: Totals | null; cancelledOnly: boolean; ownerView: boolean; /** Null: nothing here to zoom. */ zoom: number | null; onZoom: (zoom: number) => void; /** Null: the table fits by itself. */ onFit: (() => void) | null }) {
  const sum = (name: string, amount: number, title?: string) => <span title={title}>{name} <strong className="tabular-nums">{formatMoney(amount)}₮</strong></span>;
  return (
    <footer className="flex min-h-9 shrink-0 items-center gap-3 border-t border-line-strong bg-surface-sunken pl-3 pr-1.5 text-[12.5px] text-ink">
      <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-0.5 py-1 *:whitespace-nowrap">
        {totals && (
          <>
            {!cancelledOnly && <span>{totals.bookings} бүртгэл, {totals.people} хүн</span>}
            {totals.cancelled > 0 && <span>Цуцалсан {totals.cancelled}{totals.cancelledPaid !== 0 && <>, тэднээс авсан <strong className="tabular-nums">{formatMoney(totals.cancelledPaid)}₮</strong></>}</span>}
            {!cancelledOnly && <>{sum("Төлсөн", totals.paid)}{sum("Үлдэгдэл", totals.owed)}</>}
            {totals.overdueCount > 0 && <span className="text-danger">Хэтэрсэн {totals.overdueCount}: <strong className="tabular-nums">{formatMoney(totals.overdue)}₮</strong></span>}
            {ownerView && !cancelledOnly && <>{sum("Ландад төлөх", totals.landLeft)}{sum("Ашиг", totals.profit)}{totals.noLand > 0 && <span title="Ланд үнэ, эсвэл аялагчийн үнэ нь бичигдээгүй">({totals.noLand} бүртгэлийн ашиг ороогүй)</span>}</>}
          </>
        )}
      </p>
      {zoom !== null && <div className="flex shrink-0 items-center max-md:hidden" role="group" aria-label="Томруулах, жижигрүүлэх">
        <IconButton size="xs" label="Жижигрүүлэх" disabled={zoom <= ZOOMS[0]} className="!border-transparent !bg-transparent" onClick={() => onZoom(zoomStep(zoom, -1))}><Icons.minus size={15} /></IconButton>
        <button type="button" title="100% болгох" aria-label={`Хэмжээ ${zoom}%. 100% болгох`} onClick={() => onZoom(100)} className="h-8 w-12 rounded-sm text-center font-semibold tabular-nums hover:bg-surface">{zoom}%</button>
        <IconButton size="xs" label="Томруулах" disabled={zoom >= ZOOMS.at(-1)!} className="!border-transparent !bg-transparent" onClick={() => onZoom(zoomStep(zoom, 1))}><Icons.plus size={15} /></IconButton>
        {onFit && <button type="button" title="Бүх баганыг дэлгэцэнд багтаах" onClick={onFit} className="h-8 rounded-sm px-2 font-semibold hover:bg-surface max-md:hidden">Багтаах</button>}
      </div>}
    </footer>
  );
}
