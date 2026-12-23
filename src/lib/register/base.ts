/** Small things every part of the register's database code uses. */
export class RegisterStoreError extends Error {}
/** Said to staff as it is. */
export class RegisterRefusal extends Error {
  constructor(message: string, readonly status = 400, readonly code = "", readonly more: Record<string, unknown> = {}) { super(message); }
}
export const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
export const line = (value: unknown, max = 200): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
export const UB_DAY = (column: string) => `to_char(${column} AT TIME ZONE 'Asia/Ulaanbaatar', 'YYYY-MM-DD')`;
