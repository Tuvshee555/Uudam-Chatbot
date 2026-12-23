import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, cx } from "@/components/ui";

export type MenuItem = { label: string; hint?: string; danger?: boolean; disabled?: boolean; onSelect: () => void };

/** A button that opens a short list of actions, for what is used now and then and must not fill the toolbar. */
export function Menu({ label, children, items, busy = false }: { label: string; children: ReactNode; items: MenuItem[]; busy?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    // It hangs from the button's right edge; near the left of the page it is moved back into sight.
    const list = root.current?.querySelector<HTMLElement>('[role="menu"]');
    const edge = ((root.current?.closest("#register-panel") ?? document.getElementById("admin-content"))?.getBoundingClientRect().left ?? 0) + 8;
    if (list && list.getBoundingClientRect().left < edge) list.style.translate = `${edge - list.getBoundingClientRect().left}px`;
    root.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const close = () => { setOpen(false); root.current?.querySelector("button")?.focus(); };
  function onKeyDown(event: React.KeyboardEvent) {
    if (!open) return;
    if (event.key === "Escape") { event.stopPropagation(); return close(); }
    if (event.key === "Tab") return setOpen(false);
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const list = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    list[(at + (event.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
  }
  return (
    <div ref={root} className="relative shrink-0" onKeyDown={onKeyDown}>
      <Button size="xs" variant="secondary" loading={busy} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{children}</Button>
      {open && (
        <div role="menu" aria-label={label} className="absolute right-0 top-full z-40 mt-1 w-64 rounded-md border border-line-strong bg-surface p-1 shadow-md">
          {items.map((item) => (
            <button key={item.label} type="button" role="menuitem" disabled={item.disabled} onClick={() => { close(); item.onSelect(); }}
              className={cx("block w-full rounded-sm px-2.5 py-1.5 text-left text-[13px] font-semibold hover:bg-surface-sunken focus:bg-surface-sunken disabled:opacity-50", item.danger ? "text-danger" : "text-ink")}>
              {item.label}{item.hint && <span className="block text-[12px] font-normal text-ink">{item.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
