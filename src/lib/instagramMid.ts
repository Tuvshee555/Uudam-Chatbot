/**
 * Instagram names one message in two ways (found live, 2026-12-31, in the Ursgal hub's lib/meta/ig-mid.ts). A private reply
 * to a comment comes back from the Send API as «new_ig_dm_item:1:IGMessageID:…», but its echo carries the same message as
 * «ig_dm_item:1:IGMessageID:…». Compared as they are, the bot takes its own comment reply for a consultant and leaves the
 * chat for good. Both are base64 in Meta's own alphabet, where Z starts an escape: ZA is Z, ZB is +, ZC is / and ZD is =.
 */
const decode = (mid: string) => Buffer.from(mid.replace(/Z([ABCD])/g, (_, code: string) => ({ A: "Z", B: "+", C: "/", D: "=" })[code]!), "base64").toString("latin1");
const encode = (plain: string) => Buffer.from(plain, "latin1").toString("base64").replace(/[Z+/=]/g, (char) => ({ Z: "ZA", "+": "ZB", "/": "ZC", "=": "ZD" })[char]!);

/** Every id this message may come back under: its own, and the echo's form of a private reply to an Instagram comment. */
export function midForms(mid: string): string[] {
  if (/^(?:m_|mid\.)/.test(mid)) return [mid];
  const plain = decode(mid);
  return /^new_ig_dm_item:1:IGMessageID:\d+:\d+:\d+$/.test(plain) ? [mid, encode(plain.slice("new_".length))] : [mid];
}
