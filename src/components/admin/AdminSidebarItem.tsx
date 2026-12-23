import type { ReactNode } from "react";
import { Icons, cx } from "@/components/ui";
import type { TabKey } from "@/lib/adminTypes";

/**
 * Grouped nav for the admin rail — one place to add or reorder tabs.
 *
 * The first group is what staff open every day and is always shown. The other two fold away behind their
 * heading (AdminNavigation.tsx): the owner found eighteen tabs in one column too many (2026-12-19), and
 * the consultant only ever adds data. Nothing is removed; a folded group opens with one click, opens by
 * itself when one of its tabs is the open one, and shows its tabs' unread count on the heading.
 */
export const NAV_GROUPS: Array<{
  id: string;
  label: string;
  /** Folded until the person opens it; their choice is remembered in the browser. */
  folded?: boolean;
  items: Array<{ key: TabKey; label: string; icon: ReactNode }>;
}> = [
  {
    id: "daily",
    label: "Өдөр тутам",
    items: [
      { key: "documents", label: "Ирсэн зургууд", icon: <Icons.file size={16} /> },
      { key: "contracts", label: "Гэрээ", icon: <Icons.edit size={16} /> },
      { key: "register", label: "Бүртгэл", icon: <Icons.users size={16} /> },
      { key: "leads", label: "Хүсэлтүүд", icon: <Icons.user size={16} /> },
      { key: "bot", label: "Ботын хяналт", icon: <Icons.control size={16} /> },
      { key: "trips", label: "Аяллууд", icon: <Icons.trips size={16} /> },
      { key: "assistant", label: "AI туслах", icon: <Icons.ai size={16} /> },
      { key: "call", label: "Дуудлага", icon: <Icons.phone size={16} /> },
      { key: "calendar", label: "Календарь", icon: <Icons.calendar size={16} /> },
      { key: "analytics", label: "Тойм", icon: <Icons.chart size={16} /> },
    ],
  },
  {
    id: "content",
    label: "Контент",
    folded: true,
    items: [
      { key: "poster", label: "Постер үүсгэгч", icon: <Icons.image size={16} /> },
      { key: "photos", label: "Зураг оруулах", icon: <Icons.upload size={16} /> },
      { key: "catalogue", label: "Аяллын каталог", icon: <Icons.file size={16} /> },
      { key: "greeting", label: "Мэндчилгээ", icon: <Icons.bot size={16} /> },
      { key: "seasons", label: "Улирал", icon: <Icons.refresh size={16} /> },
    ],
  },
  {
    id: "system",
    label: "Систем",
    folded: true,
    items: [
      { key: "settings", label: "Тохиргоо", icon: <Icons.settings size={16} /> },
      { key: "payments", label: "Төлбөр", icon: <Icons.card size={16} /> },
      { key: "flow", label: "Урсгал", icon: <Icons.play size={16} /> },
      { key: "errors", label: "Алдааны бүртгэл", icon: <Icons.alert size={16} /> },
      { key: "json", label: "JSON засвар", icon: <Icons.braces size={16} /> },
    ],
  },
];

/** One row of the admin navigation. */
export function AdminSidebarItem({
  icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cx(
        "relative flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-1.5 md:min-h-9 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-brand",
        active
          ? "bg-brand-soft font-semibold text-brand"
          : "text-ink-muted hover:bg-surface-sunken hover:text-ink",
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "absolute -left-3 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-brand transition-opacity duration-150",
          active ? "opacity-100" : "opacity-0",
        )}
      />
      <span
        className={cx(
          "shrink-0 transition-colors",
          active ? "text-brand" : "text-ink-muted",
        )}
      >
        {icon}
      </span>
      <span className="flex-1 truncate text-left">{label}</span>
      {badge != null && badge > 0 && (
        <span className="min-w-5 rounded-full bg-danger px-1.5 py-0.5 text-center text-[10px] font-bold tabular-nums text-white">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}
