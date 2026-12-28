/** What the admin's ad screens receive (adOverview.ts); safe to import in the browser. */
export type AdSource = { adId: string; title: string; link: string | null; isVideo: boolean; thumb: string | null; at: string };

export type AdRow = {
  adId: string; title: string; link: string | null; isVideo: boolean; thumb: string | null; lastAt: string;
  /** People who opened a chat from it in the period, and how many of them left a phone number afterwards. */
  people: number; phones: number;
  /** The trips the bot answers about for this ad, and what told it so. */
  trips: Array<{ id: string; name: string }>;
  by: "staff" | "picture" | "title" | "earlier" | "kind" | "none";
  /** The picture prints an adult fare the trip no longer sells. */
  priceDiffers: boolean;
};

export type AdsResponse = { ok: true; days: number; ads: AdRow[]; trips: Array<{ id: string; name: string }> };

/** The post or reel itself; Meta gives its id, and facebook.com/<id> opens both. */
export const adDestination = (postId: string | null | undefined): string | null => postId && /^\d+(?:_\d+)?$/.test(postId) ? `https://www.facebook.com/${postId}` : null;

/** The ad's title as a person reads it: Meta wraps it («Post: "🎄 **…»), or names an always-on ad after the page. */
export function adTitle(title: string | null | undefined, imageText?: string | null): string {
  const plain = (value: string) => value.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
  const own = plain((title || "").replace(/^\s*(?:post|reel|video)\s*:\s*["“«]?/i, "").replace(/["”»]\s*$/, ""));
  if (own && !/^ongoing messages ad/i.test(own)) return own;
  return plain(imageText || "").slice(0, 80) || (own ? "Байнгын чат зар" : "");
}
