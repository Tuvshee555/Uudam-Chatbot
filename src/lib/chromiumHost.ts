/**
 * The server a headless Chromium runs on, kept usable. One warm Vercel instance draws many pages one after another; on
 * 2026-12-03, after about twenty trip-picture sets, every further browser died at once ("Target page, context or browser
 * has been closed", "TransferBuffer::Initialize() failed") until the instance was replaced. The cause, measured live the same
 * day: the browser leaves a core dump of about 120 MB in /tmp (core.chromium.<pid>), and after two to four of them the disk
 * is full. A core dump is removed at any age, before a launch and after a close; old profile folders, shared-memory files
 * and processes that did not exit go too. Every picture set and failure logs disk and memory. Linux only; never throws.
 */
import { readdir, readFile, rm, stat, statfs } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** Longer than any render may run here (maxDuration 300 s): nothing younger is touched, whichever route started it. */
export const LEFTOVER_AFTER_MS = 6 * 60_000;
/** Names Chromium and Playwright create in /tmp. The unpacked browser itself ("chromium", fonts, libraries) is never one. */
export const LEFTOVER_NAME = /^(?:playwright[-_]|\.org\.chromium\.|\.com\.google\.Chrome|org\.chromium\.)/u;
/** Nothing reads a core dump: no age makes it worth its space. */
const CORE_DUMP = /^core(?:\.|$)/u;

const isLinux = () => process.platform === "linux";
const mb = (bytes: number) => Math.round(bytes / 1_048_576);

async function chromiumProcesses(): Promise<Array<{ pid: number; ageMs: number }>> {
  const pids = (await readdir("/proc").catch(() => [] as string[])).filter((name) => /^\d+$/.test(name));
  const found: Array<{ pid: number; ageMs: number }> = [];
  for (const pid of pids) {
    const name = await readFile(`/proc/${pid}/comm`, "utf8").catch(() => "");
    if (!name.startsWith("chromium")) continue;
    const started = await stat(`/proc/${pid}`).catch(() => null);
    if (started) found.push({ pid: Number(pid), ageMs: Date.now() - started.ctimeMs });
  }
  return found;
}

export async function tidyChromiumLeftovers(dir = os.tmpdir(), now = Date.now(), linux = isLinux()): Promise<number> {
  if (!linux) return 0;
  let removed = 0;
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const core = CORE_DUMP.test(name);
    if (!core && !LEFTOVER_NAME.test(name)) continue;
    const file = path.join(dir, name);
    const info = await stat(file).catch(() => null);
    if (!info || (!core && now - info.mtimeMs < LEFTOVER_AFTER_MS)) continue;
    await rm(file, { recursive: true, force: true }).then(() => { removed += 1; }, () => {});
  }
  for (const { pid, ageMs } of process.platform === "linux" ? await chromiumProcesses() : []) {
    if (ageMs < LEFTOVER_AFTER_MS) continue;
    try { process.kill(pid, "SIGKILL"); removed += 1; } catch { /* already gone */ }
  }
  return removed;
}

/** Disk, memory and leftover numbers for the log. */
export async function chromiumHostState(): Promise<Record<string, unknown>> {
  if (!isLinux()) return {};
  const [disk, names, processes, used, limit] = await Promise.all([
    statfs(os.tmpdir()).catch(() => null), readdir(os.tmpdir()).catch(() => [] as string[]), chromiumProcesses(),
    readFile("/sys/fs/cgroup/memory.current", "utf8").catch(() => ""), readFile("/sys/fs/cgroup/memory.max", "utf8").catch(() => ""),
  ]);
  const memory = process.memoryUsage();
  return {
    tmpFreeMb: disk ? mb(disk.bavail * disk.bsize) : null, tmpEntries: names.length, tmpNames: names.slice(0, 25).join(" "),
    chromiumProcesses: processes.length, rssMb: mb(memory.rss), externalMb: mb(memory.external), freeMemMb: mb(os.freemem()), totalMemMb: mb(os.totalmem()),
    cgroupMb: Number(used) ? mb(Number(used)) : null, cgroupMaxMb: Number(limit) ? mb(Number(limit)) : null,
  };
}
