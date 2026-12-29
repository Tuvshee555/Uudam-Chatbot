/**
 * DESIGN SYSTEM — one reusable, accessible primitive per concern.
 *
 * Button · Card · Input · Textarea · Select · Badge · Skeleton ·
 * EmptyState · Alert · Modal · Toast · ErrorBoundary · Icons · Logo.
 *
 * All primitives consume the design tokens defined in globals.css, so the
 * UI is mathematically consistent: one radius scale, one shadow scale, one
 * spacing rhythm, one focus system, one accent colour (travel teal).
 */
import Link from "next/link";
import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ErrorInfo,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { t } from "@/lib/strings";

/* ----------------------------------------------------------------
   className helper
   ---------------------------------------------------------------- */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/* ----------------------------------------------------------------
   Icons — inline, dependency-free, currentColor stroke icons
   ---------------------------------------------------------------- */
type IconProps = { className?: string; size?: number };

function makeIcon(path: ReactNode) {
  return function Icon({ className, size = 18 }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        {path}
      </svg>
    );
  };
}

export const Icons = {
  menu: makeIcon(
    <>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </>,
  ),
  /** A window with a side panel: hides and shows the menu. */
  sidebar: makeIcon(
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <line x1="9" y1="4" x2="9" y2="20" />
    </>,
  ),
  minus: makeIcon(<line x1="5" y1="12" x2="19" y2="12" />),
  more: makeIcon(
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>,
  ),
  close: makeIcon(
    <>
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </>,
  ),
  search: makeIcon(
    <>
      <circle cx="11" cy="11" r="7" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </>,
  ),
  refresh: makeIcon(
    <>
      <path d="M3 12a9 9 0 0 1 15.5-6.3L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.5 6.3L3 16" />
      <path d="M3 21v-5h5" />
    </>,
  ),
  control: makeIcon(
    <>
      <path d="M3 12h4l3 8 4-16 3 8h4" />
    </>,
  ),
  settings: makeIcon(
    <>
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="17" x2="20" y2="17" />
      <circle cx="9" cy="7" r="2.4" />
      <circle cx="15" cy="17" r="2.4" />
    </>,
  ),
  ai: makeIcon(
    <>
      <path d="M12 3l1.8 4.8L18.6 9.6 13.8 11.4 12 16.2 10.2 11.4 5.4 9.6 10.2 7.8z" />
      <path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
    </>,
  ),
  trips: makeIcon(
    <>
      <path d="M9 3 3.5 5.2v15.3L9 18l6 3 5.5-2.2V3.5L15 6 9 3z" />
      <line x1="9" y1="3" x2="9" y2="18" />
      <line x1="15" y1="6" x2="15" y2="21" />
    </>,
  ),
  calendar: makeIcon(
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <line x1="8" y1="3.5" x2="8" y2="7" />
      <line x1="16" y1="3.5" x2="16" y2="7" />
      <line x1="3.5" y1="10" x2="20.5" y2="10" />
      <path d="M8 14h.1M12 14h.1M16 14h.1M8 17h.1M12 17h.1" />
    </>,
  ),
  pause: makeIcon(
    <>
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </>,
  ),
  play: makeIcon(<path d="M7 4.5v15l13-7.5z" />),
  plus: makeIcon(
    <>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </>,
  ),
  paperclip: makeIcon(
    <path d="M20.5 11.5 12 20a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.9-2.9l8.3-8.3" />,
  ),
  trash: makeIcon(
    <>
      <path d="M4 7h16" />
      <path d="M9 7V4.5h6V7" />
      <path d="M6 7l1 13h10l1-13" />
    </>,
  ),
  edit: makeIcon(
    <>
      <path d="M4 20h4L18.5 9.5a2 2 0 0 0-2.8-2.8L5 17.2V20z" />
      <line x1="13.5" y1="9" x2="16" y2="11.5" />
    </>,
  ),
  download: makeIcon(
    <>
      <path d="M12 3v12" />
      <path d="M7 11l5 5 5-5" />
      <path d="M4 21h16" />
    </>,
  ),
  check: makeIcon(<path d="M5 12.5 10 17.5 19.5 7" />),
  copy: makeIcon(
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
    </>,
  ),
  phone: makeIcon(
    <path d="M5.5 3.5h3.6l1.7 4.6-2.3 1.5a12 12 0 0 0 5.9 5.9l1.5-2.3 4.6 1.7v3.6a2 2 0 0 1-2.1 2A16.6 16.6 0 0 1 3.5 5.6a2 2 0 0 1 2-2.1z" />,
  ),
  alert: makeIcon(
    <>
      <path d="M12 3 1.5 21h21L12 3z" />
      <line x1="12" y1="9.5" x2="12" y2="14" />
      <line x1="12" y1="17.4" x2="12" y2="17.5" />
    </>,
  ),
  info: makeIcon(
    <>
      <circle cx="12" cy="12" r="9" />
      <line x1="12" y1="11" x2="12" y2="16.5" />
      <line x1="12" y1="7.6" x2="12" y2="7.7" />
    </>,
  ),
  database: makeIcon(
    <>
      <ellipse cx="12" cy="5.5" rx="7.5" ry="3" />
      <path d="M4.5 5.5v13c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-13" />
      <path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" />
    </>,
  ),
  chevronLeft: makeIcon(<path d="M15 18L9 12 15 6" />),
  chevronRight: makeIcon(<path d="M9 18L15 12 9 6" />),
  send: makeIcon(
    <>
      <path d="M21 3 10.4 13.6" />
      <path d="M21 3 14.2 21l-3.8-7.4L3 9.8z" />
    </>,
  ),
  upload: makeIcon(
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </>,
  ),
  image: makeIcon(
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <path d="M21 15l-5-5L5 21" />
    </>,
  ),
  user: makeIcon(
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4.4 3.6-8 8-8s8 3.6 8 8" />
    </>,
  ),
  logout: makeIcon(
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </>,
  ),
  chat: makeIcon(<path d="M21 12a8 8 0 0 1-8 8H4l2.2-3A8 8 0 1 1 21 12z" />),
  bot: makeIcon(
    <>
      <rect x="5" y="7" width="14" height="10" rx="2" />
      <circle cx="9" cy="12" r="1.2" />
      <circle cx="15" cy="12" r="1.2" />
      <path d="M8 17l2.5 2.5L15 17" />
    </>,
  ),
  file: makeIcon(
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6z" />
      <polyline points="14 2 14 8 20 8" />
    </>,
  ),
  chart: makeIcon(
    <>
      <line x1="5.5" y1="20" x2="5.5" y2="12" />
      <line x1="12" y1="20" x2="12" y2="4.5" />
      <line x1="18.5" y1="20" x2="18.5" y2="9" />
    </>,
  ),
  card: makeIcon(
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <line x1="3" y1="10" x2="21" y2="10" />
      <line x1="7" y1="15" x2="11" y2="15" />
    </>,
  ),
  braces: makeIcon(
    <>
      <path d="M8.5 4H8a2 2 0 0 0-2 2v3.5c0 1.4-.7 2.1-2 2.5 1.3.4 2 1.1 2 2.5V18a2 2 0 0 0 2 2h.5" />
      <path d="M15.5 4h.5a2 2 0 0 1 2 2v3.5c0 1.4.7 2.1 2 2.5-1.3.4-2 1.1-2 2.5V18a2 2 0 0 1-2 2h-.5" />
    </>,
  ),
  tag: makeIcon(
    <>
      <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
      <circle cx="7.5" cy="7.5" r="1.25" />
    </>,
  ),
  users: makeIcon(
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>,
  ),
  utensils: makeIcon(
    <>
      <path d="M3 2v7a3 3 0 0 0 6 0V2" />
      <path d="M6 2v20" />
      <path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7" />
    </>,
  ),
  ban: makeIcon(
    <>
      <circle cx="12" cy="12" r="9" />
      <line x1="5.6" y1="5.6" x2="18.4" y2="18.4" />
    </>,
  ),
  arrowLeft: makeIcon(
    <>
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </>,
  ),
};

/* ----------------------------------------------------------------
   Logo
   ---------------------------------------------------------------- */
export function Logo({
  className,
  tone = "default",
}: {
  className?: string;
  /** "inverse" is for the dark navigation surface. */
  tone?: "default" | "inverse";
}) {
  const inverse = tone === "inverse";
  return (
    <span className={cx("flex items-center gap-2.5", className)}>
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-gradient-to-br from-nav-accent via-brand-hover to-brand text-base font-extrabold text-white shadow-xs ring-1 ring-white/15"
      >
        У
      </span>
      <span className="flex min-w-0 flex-col leading-tight">
        <span
          className={cx(
            "truncate text-sm font-bold tracking-tight",
            inverse ? "text-white" : "text-ink",
          )}
        >
          {t.app.name}
        </span>
        <span
          className={cx(
            "truncate text-[11px] font-medium",
            inverse ? "text-nav-ink-soft" : "text-ink-subtle",
          )}
        >
          {t.app.tagline}
        </span>
      </span>
    </span>
  );
}

/* ----------------------------------------------------------------
   Spinner
   ---------------------------------------------------------------- */
export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={cx("animate-spin", className)}
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="3"
        opacity="0.25"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/* ----------------------------------------------------------------
   Button — one system, five intents, four sizes
   ---------------------------------------------------------------- */
type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "success";
/** «xs»: toolbars and panels beside a dense table; a finger needs more, so it grows on a phone. */
type ButtonSize = "xs" | "sm" | "md" | "lg";

const BTN_BASE =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap border font-semibold transition-all duration-150 select-none active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100";

const BTN_VARIANT: Record<ButtonVariant, string> = {
  primary:
    "border-brand-active/40 bg-brand text-white shadow-xs hover:bg-brand-hover active:bg-brand-active",
  secondary:
    "border-line-strong bg-surface text-ink shadow-xs hover:border-ink-subtle hover:bg-surface-sunken/60",
  ghost:
    "border-transparent bg-transparent text-ink-muted hover:bg-surface-sunken hover:text-ink",
  danger:
    "border-transparent bg-danger text-white shadow-xs shadow-danger/30 hover:bg-danger-hover",
  success:
    "border-transparent bg-success text-white shadow-xs shadow-success/30 hover:bg-success-hover",
};

const BTN_SIZE: Record<ButtonSize, string> = {
  xs: "h-8 rounded-sm px-2.5 text-[13px] max-md:h-10",
  sm: "h-9 rounded-lg px-3 text-[13px]",
  md: "h-10 rounded-lg px-4 text-sm",
  lg: "h-11 rounded-lg px-5 text-sm",
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  block?: boolean;
  href?: string;
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  block = false,
  href,
  className,
  children,
  disabled,
  type,
  ...rest
}: ButtonProps) {
  const classes = cx(
    BTN_BASE,
    BTN_VARIANT[variant],
    BTN_SIZE[size],
    block && "w-full",
    className,
  );

  if (href) {
    return (
      <Link href={href} className={classes}>
        {children}
      </Link>
    );
  }

  return (
    <button
      type={type ?? "button"}
      className={classes}
      disabled={disabled || loading}
      {...rest}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

/* ----------------------------------------------------------------
   Card + PanelHeader
   ---------------------------------------------------------------- */
export function Card({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cx(
        "rounded-xl border border-line bg-surface shadow-card",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function PanelHeader({
  title,
  description,
  actions,
  titleId,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  titleId?: string;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h2 id={titleId} className="text-lg font-bold tracking-tight text-ink">
          {title}
        </h2>
        {description && (
          <p className="mt-1 text-sm text-ink-muted">{description}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------
   Badge
   ---------------------------------------------------------------- */
type BadgeTone = "brand" | "success" | "danger" | "warning" | "neutral";

const BADGE_TONE: Record<BadgeTone, string> = {
  brand: "bg-brand-soft text-brand",
  success: "bg-success-soft text-success",
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
  neutral: "bg-surface-sunken text-ink-muted",
};

const DOT_TONE: Record<BadgeTone, string> = {
  brand: "bg-brand",
  success: "bg-success",
  danger: "bg-danger",
  warning: "bg-warning",
  neutral: "bg-ink-subtle",
};

export function Badge({
  tone = "neutral",
  dot = false,
  children,
  className,
}: {
  tone?: BadgeTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-xs font-semibold ring-1 ring-inset ring-black/[0.04]",
        BADGE_TONE[tone],
        className,
      )}
    >
      {dot && (
        <span
          aria-hidden="true"
          className={cx("h-1.5 w-1.5 rounded-full", DOT_TONE[tone])}
        />
      )}
      {children}
    </span>
  );
}

/* ----------------------------------------------------------------
   Switch — the one toggle for the whole product. `activeClass`
   lets status toggles use warning/danger instead of brand.
   ---------------------------------------------------------------- */
export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
  activeClass = "bg-brand",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  activeClass?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-7 w-14 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-50",
        checked ? activeClass : "bg-line-strong",
      )}
    >
      <span
        className={cx(
          "pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm transition-transform duration-200",
          checked ? "translate-x-7" : "translate-x-0",
        )}
      />
    </button>
  );
}

/* ----------------------------------------------------------------
   IconButton — square bordered action (refresh, close, edit…)
   ---------------------------------------------------------------- */
export function IconButton({
  label,
  onClick,
  disabled = false,
  size = "md",
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  size?: "xs" | "md";
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex shrink-0 items-center justify-center border border-line-strong bg-surface text-ink-muted transition-colors hover:border-brand hover:text-brand active:scale-95 disabled:cursor-not-allowed disabled:opacity-50",
        size === "xs" ? "h-8 w-8 rounded-sm max-md:h-10 max-md:w-10" : "h-10 w-10 rounded-md",
        className,
      )}
    >
      {children}
    </button>
  );
}

/* ----------------------------------------------------------------
   Form controls — label is always bound to the control
   ---------------------------------------------------------------- */
const CONTROL_BASE =
  "w-full border bg-surface text-ink transition-all duration-150 placeholder:text-ink-subtle focus:border-brand focus:ring-3 focus:ring-brand/10 disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-70";

const DENSE = "h-8 rounded-sm px-2 text-[13px] max-md:h-10";
const DENSE_SELECT = "h-8 rounded-sm pl-2 text-[13px] max-md:h-10";

function FieldShell({
  label,
  hint,
  error,
  htmlFor,
  dense,
  children,
}: {
  label?: string;
  hint?: string;
  error?: string;
  htmlFor: string;
  dense?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cx("flex flex-col", dense ? "gap-1" : "gap-1.5")}>
      {label && (
        <label htmlFor={htmlFor} className={cx("font-medium text-ink", dense ? "text-[12.5px]" : "text-sm")}>
          {label}
        </label>
      )}
      {children}
      {error ? (
        <p className="text-xs font-medium text-danger">{error}</p>
      ) : hint ? (
        <p className="text-xs text-ink-subtle">{hint}</p>
      ) : null}
    </div>
  );
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  /** For panels beside a table: lower, with a smaller label. */
  dense?: boolean;
  label?: string;
  hint?: string;
  error?: string;
};

export function Input({
  label,
  hint,
  error,
  dense,
  id,
  className,
  ...rest
}: InputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={fieldId} dense={dense}>
      <input
        id={fieldId}
        className={cx(
          CONTROL_BASE,
          dense ? DENSE : "h-10 rounded-md px-3 text-sm",
          error ? "border-danger" : "border-line-strong",
          className,
        )}
        {...rest}
      />
    </FieldShell>
  );
}

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  dense?: boolean;
  label?: string;
  hint?: string;
  error?: string;
};

export function Textarea({
  label,
  hint,
  error,
  dense,
  id,
  className,
  rows = 4,
  ...rest
}: TextareaProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={fieldId} dense={dense}>
      <textarea
        id={fieldId}
        rows={rows}
        className={cx(
          CONTROL_BASE,
          dense ? "resize-y rounded-sm px-2 py-1.5 text-[13px] leading-snug" : "resize-y rounded-md px-3 py-2 text-sm leading-relaxed",
          error ? "border-danger" : "border-line-strong",
          className,
        )}
        {...rest}
      />
    </FieldShell>
  );
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  dense?: boolean;
  label?: string;
  hint?: string;
  error?: string;
};

export function Select({
  label,
  hint,
  error,
  dense,
  id,
  className,
  children,
  ...rest
}: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell label={label} hint={hint} error={error} htmlFor={fieldId} dense={dense}>
      <span className="relative block">
        <select
          id={fieldId}
          className={cx(
            CONTROL_BASE,
            "appearance-none pr-9",
            dense ? DENSE_SELECT : "h-10 rounded-md pl-3 text-sm",
            error ? "border-danger" : "border-line-strong",
            className,
          )}
          {...rest}
        >
          {children}
        </select>
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rotate-90 text-ink-subtle">
          <Icons.chevronRight size={14} />
        </span>
      </span>
    </FieldShell>
  );
}

/* ----------------------------------------------------------------
   DatePicker — single-date popover calendar, styled to match the rest
   of the design system instead of the browser's native <input type="date">.
   Emits Mongolian-style "M сарын D" text (matching how dates are typed
   and stored everywhere else in this app), not an ISO string.
   ---------------------------------------------------------------- */
const MONGOLIAN_WEEKDAYS = ["Ня", "Да", "Мя", "Лх", "Пү", "Ба", "Бя"];

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}

export function formatMongolianDate(date: Date): string {
  return `${date.getMonth() + 1} сарын ${date.getDate()}`;
}

export function DatePicker({
  value,
  onSelect,
  label,
  placeholder = "ж: 7 сарын 12",
  className,
}: {
  value?: string;
  onSelect: (formatted: string, date: Date) => void;
  label?: string;
  placeholder?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const today = useMemo(() => new Date(), []);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const rootRef = useRef<HTMLDivElement>(null);
  const fieldId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const totalDays = daysInMonth(viewYear, viewMonth);
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: totalDays }, (_, i) => i + 1),
  ];
  const isToday = (day: number) =>
    viewYear === today.getFullYear() && viewMonth === today.getMonth() && day === today.getDate();

  const goToMonth = (delta: number) => {
    let nextMonth = viewMonth + delta;
    let nextYear = viewYear;
    if (nextMonth < 0) { nextMonth = 11; nextYear -= 1; }
    if (nextMonth > 11) { nextMonth = 0; nextYear += 1; }
    setViewMonth(nextMonth);
    setViewYear(nextYear);
  };

  const pick = (day: number) => {
    const date = new Date(viewYear, viewMonth, day);
    onSelect(formatMongolianDate(date), date);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className={cx("relative", className)}>
      {label && (
        <label htmlFor={fieldId} className="mb-1.5 block text-sm font-medium text-ink">
          {label}
        </label>
      )}
      <button
        id={fieldId}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cx(
          CONTROL_BASE,
          "flex h-10 items-center justify-between gap-2 rounded-md px-3 text-left text-sm",
          "border-line-strong",
        )}
      >
        <span className={value ? "text-ink" : "text-ink-subtle"}>{value || placeholder}</span>
        <Icons.calendar size={16} className="shrink-0 text-ink-subtle" />
      </button>
      {open && (
        <div className="absolute z-40 mt-1.5 w-72 rounded-lg border border-line bg-surface p-3 shadow-lg">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => goToMonth(-1)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-surface-sunken"
              aria-label="Өмнөх сар"
            >
              <Icons.chevronLeft size={16} />
            </button>
            <span className="text-sm font-semibold text-ink">
              {viewYear} — {viewMonth + 1} сар
            </span>
            <button
              type="button"
              onClick={() => goToMonth(1)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-ink-muted hover:bg-surface-sunken"
              aria-label="Дараах сар"
            >
              <Icons.chevronRight size={16} />
            </button>
          </div>
          <div className="mt-2 grid grid-cols-7 gap-1">
            {MONGOLIAN_WEEKDAYS.map((wd) => (
              <span key={wd} className="flex h-7 items-center justify-center text-xs font-medium text-ink-subtle">
                {wd}
              </span>
            ))}
            {cells.map((day, i) =>
              day === null ? (
                <span key={`empty-${i}`} />
              ) : (
                <button
                  key={day}
                  type="button"
                  onClick={() => pick(day)}
                  className={cx(
                    "flex h-8 w-8 items-center justify-center rounded-md text-sm transition-colors",
                    isToday(day)
                      ? "border border-brand/40 font-semibold text-brand"
                      : "text-ink hover:bg-brand-soft hover:text-brand",
                  )}
                >
                  {day}
                </button>
              ),
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setViewYear(today.getFullYear());
              setViewMonth(today.getMonth());
              pick(today.getDate());
            }}
            className="mt-2 w-full rounded-md border border-line px-2 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-sunken"
          >
            Өнөөдөр
          </button>
        </div>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------
   Skeleton
   ---------------------------------------------------------------- */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} aria-hidden="true" />;
}

/* ----------------------------------------------------------------
   EmptyState
   ---------------------------------------------------------------- */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong bg-surface-sunken/40 px-6 py-12 text-center">
      {icon && (
        <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-brand">
          {icon}
        </div>
      )}
      <p className="text-sm font-semibold text-ink">{title}</p>
      {description && (
        <p className="max-w-sm text-sm text-ink-muted">{description}</p>
      )}
      {action && <div className="mt-1">{action}</div>}
    </div>
  );
}

/* ----------------------------------------------------------------
   Alert — inline, contextual messaging
   ---------------------------------------------------------------- */
type AlertTone = "danger" | "success" | "warning" | "info";

const ALERT_TONE: Record<AlertTone, string> = {
  danger: "border-danger/25 bg-danger-soft text-danger",
  success: "border-success/25 bg-success-soft text-success",
  warning: "border-warning/25 bg-warning-soft text-warning",
  info: "border-brand/20 bg-brand-soft text-brand",
};

export function Alert({
  tone = "info",
  children,
}: {
  tone?: AlertTone;
  children: ReactNode;
}) {
  return (
    <div
      role="alert"
      className={cx(
        "flex items-start gap-2 rounded-md border px-3 py-2 text-sm",
        ALERT_TONE[tone],
      )}
    >
      <span className="mt-0.5 shrink-0">
        {tone === "success" ? (
          <Icons.check size={16} />
        ) : tone === "info" ? (
          <Icons.info size={16} />
        ) : (
          <Icons.alert size={16} />
        )}
      </span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/* ----------------------------------------------------------------
   Modal — accessible dialog: focus trap, Esc, scroll-lock,
   focus restoration, scrollable body, reachable footer.
   ---------------------------------------------------------------- */
const FOCUSABLE =
  'a[href],button:not([disabled]),textarea:not([disabled]),input:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  toolbar,
  panelClassName,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Stays put above the scrolling body (tabs, filters): content never slides behind it. */
  toolbar?: ReactNode;
  panelClassName?: string;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE);
      if (!nodes || nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    const focusTimer = window.setTimeout(() => {
      const target = panelRef.current?.querySelector<HTMLElement>(FOCUSABLE);
      target?.focus();
    }, 30);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(focusTimer);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        className="animate-overlay-in absolute inset-0 bg-nav-deep/60 backdrop-blur-[2px]"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        className={cx(
          "animate-scale-in relative flex max-h-[92dvh] w-full flex-col rounded-t-xl bg-surface shadow-lg sm:max-h-[88dvh] sm:rounded-xl",
          panelClassName || "max-w-2xl",
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-ink">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-0.5 truncate text-sm text-ink-muted">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="-mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink"
          >
            <Icons.close />
          </button>
        </div>

        {toolbar && <div className="shrink-0 border-b border-line px-5">{toolbar}</div>}

        <div className="scroll-area min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {children}
        </div>

        {footer && (
          <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------
   Toast — non-blocking, accessible feedback
   ---------------------------------------------------------------- */
type ToastTone = "success" | "error" | "info";
type ToastItem = { id: number; tone: ToastTone; message: string };

type ToastApi = {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
};

const ToastContext = createContext<ToastApi | null>(null);

const TOAST_TONE: Record<ToastTone, string> = {
  success: "border-success/30 text-success",
  error: "border-danger/30 text-danger",
  info: "border-brand/25 text-brand",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const idRef = useRef(0);

  const remove = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (tone: ToastTone, message: string) => {
      const id = (idRef.current += 1);
      setItems((prev) => [...prev, { id, tone, message }]);
      window.setTimeout(() => remove(id), 5000);
    },
    [remove],
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (message) => push("success", message),
      error: (message) => push("error", message),
      info: (message) => push("info", message),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-60 flex flex-col items-center gap-2 p-4 sm:items-end"
        aria-live="polite"
        role="status"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={cx(
              "animate-toast-in pointer-events-auto flex w-full max-w-sm items-start gap-2.5 rounded-lg border bg-surface px-3.5 py-3 shadow-md",
              TOAST_TONE[item.tone],
            )}
          >
            <span className="mt-0.5 shrink-0">
              {item.tone === "success" ? (
                <Icons.check size={16} />
              ) : item.tone === "error" ? (
                <Icons.alert size={16} />
              ) : (
                <Icons.info size={16} />
              )}
            </span>
            <p className="min-w-0 flex-1 text-sm font-medium text-ink">
              {item.message}
            </p>
            <button
              type="button"
              onClick={() => remove(item.id)}
              aria-label={t.common.close}
              className="-mr-1 -mt-1 shrink-0 rounded p-1 opacity-70 transition-opacity hover:opacity-100"
            >
              <Icons.close size={15} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within <ToastProvider>");
  }
  return ctx;
}

/* ----------------------------------------------------------------
   ErrorBoundary — prevents a single render throw from
   white-screening the whole app.
   ---------------------------------------------------------------- */
type ErrorBoundaryState = { hasError: boolean };

export class ErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (typeof console !== "undefined") {
      console.error("Unhandled UI error:", error, info.componentStack);
    }
  }

  private handleReload = () => {
    if (typeof window !== "undefined") window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-dvh items-center justify-center px-4">
        <Card className="w-full max-w-md p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-danger-soft text-danger">
            <Icons.alert size={22} />
          </div>
          <h1 className="mt-4 text-lg font-semibold text-ink">
            {t.errors.boundaryTitle}
          </h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            {t.errors.boundaryBody}
          </p>
          <div className="mt-5">
            <Button onClick={this.handleReload} block>
              {t.errors.boundaryAction}
            </Button>
          </div>
        </Card>
      </div>
    );
  }
}
