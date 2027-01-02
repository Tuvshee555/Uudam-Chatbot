/**
 * A message that is only a link to somebody else's page. One sender sent 30 of them in two days and every one was answered
 * by the model with the same warning (2027-01-01..02). One fixed line a day, then nothing; the model is never asked.
 * A link to files, a map or a hotel (passports, a receipt, a meeting place) is a consultant's to open.
 * Our own pages and Facebook / Instagram posts are not such links: those are trips and ads shared into the chat.
 */
import { ownHosts } from "./brand";

const LINK = /^(?:https?:\/\/)?((?:[\p{L}\p{N}-]+\.)+[a-z]{2,})(?:[/?#]\S*)?$/iu;
const SHARED_POSTS = /(?:^|\.)(?:facebook\.com|fb\.(?:com|me|watch|gg)|instagram\.com|ig\.me|m\.me|messenger\.com)$/iu;

export const DEAD_LINK_REPLY = "Би аяллын талаар л хариулдаг 😊 Сонирхож байгаа чиглэл, сараа бичээрэй.";

/** Where customers keep files, places and hotels. */
const USEFUL = /(?:^|\.)(?:google\.\p{L}+|goo\.gl|icloud\.com|dropbox\.com|1drv\.ms|onedrive\.live\.com|sharepoint\.com|wetransfer\.com|we\.tl|booking\.com|agoda\.com|trip\.com|airbnb\.\p{L}+|t\.me|viber\.com|wa\.me|amap\.com|youtube\.com|youtu\.be|tiktok\.com)$/iu;

/** "staff": a link somebody has to open; "dead": nothing of ours or theirs; null: no link, or one of ours or a shared post. */
export function linkOnly(text: string): "staff" | "dead" | null {
  const hosts = text.trim().split(/\s+/u).filter(Boolean).map((part) => {
    // «ok.za», «12.30nd» are words, not links: without «https» an address has a path.
    const host = /^https?:\/\//iu.test(part) || /\.[a-z]{2,}\/\S/iu.test(part) ? LINK.exec(part)?.[1]?.toLowerCase() : undefined;
    return host && !SHARED_POSTS.test(host) && !ownHosts().some((own) => host === own || host.endsWith(`.${own}`)) ? host : null;
  });
  if (!hosts.length || hosts.some((host) => !host)) return null;
  return hosts.some((host) => USEFUL.test(host!)) ? "staff" : "dead";
}
