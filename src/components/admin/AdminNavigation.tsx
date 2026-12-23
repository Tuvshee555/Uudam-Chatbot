import { useEffect, useMemo } from "react";
import { Icons, Logo, Modal, cx } from "@/components/ui";
import type { TabKey } from "@/lib/adminTypes";
import { AdminSidebarItem, NAV_GROUPS } from "./AdminSidebarItem";
import { useStored } from "./useStored";

export function AdminNavigation({
  tab,
  badges,
  mobileOpen,
  desktopHidden,
  onClose,
  onToggleDesktop,
  onSelect,
  onSignOut,
}: {
  tab: TabKey;
  badges: Partial<Record<TabKey, number>>;
  mobileOpen: boolean;
  desktopHidden: boolean;
  onClose: () => void;
  onToggleDesktop: () => void;
  onSelect: (tab: TabKey) => void;
  onSignOut: () => void;
}) {
  useEffect(() => {
    if (!mobileOpen) return;
    const media = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => {
      if (media.matches) onClose();
    };
    closeOnDesktop();
    media.addEventListener("change", closeOnDesktop);
    return () => media.removeEventListener("change", closeOnDesktop);
  }, [mobileOpen, onClose]);

  // Ctrl+B, by the key's place: the letter on it is another one in the Cyrillic layout.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "KeyB" || event.repeat || document.querySelector('[aria-modal="true"]') || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || !window.matchMedia("(min-width: 768px)").matches) return;
      event.preventDefault();
      onToggleDesktop();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onToggleDesktop]);

  // Which groups the person opened or folded by hand ({ groupId: open }).
  const [savedFolds, saveFolds] = useStored("admin.nav.groups", "{}");
  const chosen = useMemo<Record<string, boolean>>(() => {
    try {
      const saved: unknown = JSON.parse(savedFolds);
      return saved && typeof saved === "object" ? (saved as Record<string, boolean>) : {};
    } catch { return {}; }
  }, [savedFolds]);
  const toggleGroup = (id: string, open: boolean) => saveFolds(JSON.stringify({ ...chosen, [id]: open }));

  function links() {
    return (
      <nav aria-label="Удирдлагын цэс" className="space-y-3">
        {NAV_GROUPS.map((group) => {
          const holdsOpenTab = group.items.some((item) => item.key === tab);
          const open = holdsOpenTab || (chosen[group.id] ?? !group.folded);
          const unread = group.items.reduce((sum, item) => sum + (badges[item.key] || 0), 0);
          return (
            <div key={group.id}>
              <button
                type="button"
                onClick={() => toggleGroup(group.id, !open)}
                aria-expanded={open}
                disabled={holdsOpenTab}
                title={holdsOpenTab ? undefined : open ? "Нуух" : "Харуулах"}
                className="mb-1 flex min-h-8 w-full items-center gap-1.5 rounded-md px-3 text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink-muted transition-colors enabled:hover:bg-surface-sunken enabled:hover:text-ink focus-visible:outline-brand"
              >
                <Icons.chevronRight size={13} className={cx("shrink-0 transition-transform duration-150", open && "rotate-90")} />
                <span className="flex-1 text-left">{group.label}</span>
                {!open && unread > 0 && (
                  <span className="min-w-5 rounded-full bg-danger px-1.5 py-0.5 text-center text-[10px] font-bold tabular-nums tracking-normal text-white">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </button>
              {open && (
                <div className="space-y-0.5">
                  {group.items.map((item) => (
                    <AdminSidebarItem
                      key={item.key}
                      icon={item.icon}
                      label={item.label}
                      active={tab === item.key}
                      badge={badges[item.key]}
                      onClick={() => onSelect(item.key)}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    );
  }

  const signOutButton = (
    <button
      type="button"
      onClick={onSignOut}
      className="flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink focus-visible:outline-brand"
    >
      <Icons.logout size={16} />
      Гарах
    </button>
  );

  return (
    <>
      <aside
        id="admin-navigation"
        aria-label="Удирдлагын хэсгүүд"
        inert={desktopHidden}
        className={cx(
          "hidden shrink-0 overflow-hidden bg-surface transition-[width] duration-200 ease-out-soft motion-reduce:transition-none md:block",
          desktopHidden ? "w-0" : "w-60",
        )}
      >
        <div className="flex h-full w-60 flex-col border-r border-line">
          <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-line pl-4 pr-2">
            <Logo className="min-w-0" />
            <button
              id="admin-navigation-hide"
              type="button"
              aria-label="Цэс хураах"
              title="Цэс хураах (Ctrl+B)"
              aria-controls="admin-navigation"
              aria-expanded
              onClick={onToggleDesktop}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-sm text-ink transition-colors hover:bg-surface-sunken"
            >
              <Icons.sidebar size={18} />
            </button>
          </div>
          <div className="scroll-area flex-1 overflow-y-auto px-3 py-3">{links()}</div>
          <div className="shrink-0 border-t border-line px-3 py-2">{signOutButton}</div>
        </div>
      </aside>
      <Modal
        open={mobileOpen}
        onClose={onClose}
        title="Удирдлагын цэс"
        panelClassName="max-w-sm"
      >
        <div className="-m-1 space-y-3 rounded-xl bg-surface p-3">
          {links()}
          <div className="border-t border-line pt-2">{signOutButton}</div>
        </div>
      </Modal>
    </>
  );
}
