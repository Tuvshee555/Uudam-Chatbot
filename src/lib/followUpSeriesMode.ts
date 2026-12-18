/**
 * Whether the follow-up series (followUpSeries.ts) runs, alone in this file so the old follow-up (followUp.ts) can ask
 * without loading the series.
 */
export type SeriesMode = "off" | "dry_run" | "on";

/** `FOLLOW_UP_SERIES` (off | dry_run | on) wins; else settings `extra.follow_up_series`; else dry run: it records what it would send and sends nothing. */
export function followUpSeriesMode(extra: Record<string, unknown> | null | undefined, env: Record<string, string | undefined> = process.env): SeriesMode {
  const read = (value: unknown): SeriesMode | null => {
    const text = String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (/^(?:off|false|0|no)$/.test(text)) return "off";
    if (/^(?:on|true|1|yes)$/.test(text)) return "on";
    return text === "dry_run" || text === "dryrun" ? "dry_run" : null;
  };
  return read(env.FOLLOW_UP_SERIES) ?? read(extra?.follow_up_series) ?? "dry_run";
}
