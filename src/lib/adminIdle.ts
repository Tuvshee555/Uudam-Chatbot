/**
 * Is anybody looking at the admin? An admin tab left open refreshed itself every few seconds all day
 * and kept the database awake (and billed) with nobody there. Away = the tab is hidden, or nobody has
 * touched it for five minutes. The refreshes stop then, and run at once when somebody is back.
 */
export const AWAY_AFTER_MS = 5 * 60_000;

const SIGNS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"] as const;

let lastSign = Date.now();
let wasAway = false;
let listening = false;
const returns = new Set<() => void>();

export function adminAway(now = Date.now()): boolean {
  if (typeof document === "undefined") return false;
  listen();
  const away = document.hidden || now - lastSign >= AWAY_AFTER_MS;
  if (away) wasAway = true;
  return away;
}

function somebodyIsHere() {
  if (document.hidden) { wasAway = true; return; }
  const away = wasAway || Date.now() - lastSign >= AWAY_AFTER_MS;
  lastSign = Date.now();
  wasAway = false;
  if (away) for (const callback of [...returns]) callback();
}

function listen() {
  if (listening) return;
  listening = true;
  for (const sign of SIGNS) window.addEventListener(sign, somebodyIsHere, { passive: true, capture: true });
  document.addEventListener("visibilitychange", somebodyIsHere);
}

/** Runs `callback` when somebody is back after being away. Returns the stop function. */
export function onAdminReturn(callback: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  listen();
  returns.add(callback);
  return () => { returns.delete(callback); };
}

/** setInterval that rests while nobody is there and runs once on return. Returns the stop function. */
export function whileSomebodyIsHere(task: () => void, intervalMs: number): () => void {
  const timer = setInterval(() => { if (!adminAway()) task(); }, intervalMs);
  const stopReturn = onAdminReturn(task);
  return () => { clearInterval(timer); stopReturn(); };
}
