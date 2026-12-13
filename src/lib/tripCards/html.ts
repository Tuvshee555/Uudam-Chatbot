/**
 * The trip cards' page: 1080x1350 CSS px each (4:5, a shape a phone chat shows whole). No text is under 36px, so it
 * stays readable after Messenger shrinks the picture. The look (owner, 2026-12-13, on the dark blocks and gold figures
 * before it: "really ugly"): the cover is the photo, edge to edge, with a few quiet lines on it; every other picture is
 * black on white with thin lines and one accent, the brand's own blue. The browser itself spreads the blocks (PAGINATE): one that does
 * not fit starts the next picture, so nothing is cut.
 */
import type { TripCardContent } from "./content";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

const esc = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export type CardAssets = {
  regular: string;
  bold: string;
  logo: string;
  /** data: URI per photo URL; a photo that could not be fetched is simply absent. */
  photos: Record<string, string>;
  /** The brand's colours (brand.ts posterCss), after the defaults. */
  brandCss: string;
  asOf: string;
};

export function tripCardsHtml(content: TripCardContent, assets: CardAssets): string {
  const photo = (url: string | null, cls: string) => url && assets.photos[url] ? `<img class="${cls}" src="${assets.photos[url]}" alt="">` : "";
  const phones = content.phones.slice(0, 2).join(" · ");
  const foot = `<div class="foot"><img src="${assets.logo}" alt=""><span>${[phones, content.site].filter(Boolean).map(esc).join("<i></i>")}</span></div>`;
  const hero = photo(content.hero, "hero");
  const facts = [content.duration, content.dates].filter(Boolean).map(esc);
  const cover = `<section class="card cover${hero ? "" : " nophoto"}">${hero}<div class="shade"></div><div class="mark${assets.logo.startsWith("data:image/jpeg") ? " solid" : ""}"><img src="${assets.logo}" alt=""></div>
    <div class="body"><h1 data-fit="${hero ? 260 : 420}">${esc(content.title)}</h1>
    ${facts.map((fact) => `<div class="fact">${fact}</div>`).join("")}
    ${content.headline ? `<div class="price"><small>${esc(content.headline.label)}</small>${esc(content.headline.price)}</div>` : ""}</div></section>`;
  const many = content.prices.length > 5 ? " many" : "";
  const prices = content.prices.map((group) => `<div class="block${many}">${group.heading ? `<h3>${esc(group.heading)}</h3>` : ""}
    ${group.rows.map((row) => `<div class="row"><span>${esc(row.label)}</span><b${/[0-9]/.test(row.value) || row.value === "Үнэгүй" ? "" : ' class="say"'}>${esc(row.value)}</b></div>`).join("")}
    ${group.notes.map((note) => `<p>${esc(note)}</p>`).join("")}</div>`).join("");
  const days = content.days.map((day) => `<div class="block day">${photo(day.photo, "dayphoto")}<i>${day.day}-р өдөр</i><h3>${esc(day.title)}</h3>${day.text ? `<p>${esc(day.text)}</p>` : ""}</div>`).join("");
  const header = (title: string) => `<header><em>${esc(content.title)}</em><h2>${title}</h2></header>`;
  const flow = (title: string, blocks: string, note = "") => blocks
    ? `<section class="card flow">${header(title)}<div class="body">${blocks}</div>${note ? `<div class="note">${esc(note)}</div>` : ""}${foot}</section>` : "";
  const shots = content.gallery.filter((url) => assets.photos[url]);
  const gallery = shots.length >= 2
    ? `<section class="card gallery"><div class="body grid g${shots.length}">${shots.map((url) => photo(url, "shot")).join("")}</div></section>` : "";
  return `<!doctype html><html lang="mn"><head><meta charset="utf-8"><style>
  @font-face{font-family:Card;src:url(${assets.regular})}
  @font-face{font-family:Card;src:url(${assets.bold});font-weight:700}
  :root{--navy:#0d2b4e;--navy-soft:#1b4a7c;--gold:#f2b632}
  ${assets.brandCss}
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Card,sans-serif;color:#16181d;background:#fff;-webkit-font-smoothing:antialiased}
  .card{position:relative;width:${CARD_WIDTH}px;height:${CARD_HEIGHT}px;display:flex;flex-direction:column;overflow:hidden;background:#fff}
  .body{flex:1;min-height:0;padding:8px 64px 0;overflow:hidden}
  .cover{justify-content:flex-end;color:#fff;background:var(--navy)}
  .hero{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
  .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(8,14,24,0) 38%,rgba(8,14,24,.34) 56%,rgba(8,14,24,.78) 78%,rgba(8,14,24,.9))}
  .nophoto .shade{display:none}
  .mark{position:absolute;top:52px;left:52px;padding:14px 22px;border-radius:22px;background:rgba(255,255,255,.94)}
  .mark img{display:block;height:72px;max-width:260px;object-fit:contain}
  .mark.solid{padding:0;background:none}.mark.solid img{height:112px;border-radius:22px}
  .foot img{border-radius:10px}
  .cover .body{position:relative;flex:none;padding:0 64px 68px}
  h1{font-size:72px;line-height:1.14;font-weight:700;letter-spacing:-.5px;overflow-wrap:anywhere}
  .fact{margin-top:14px;font-size:42px;line-height:1.3}
  h1+.fact{margin-top:24px}
  .price{margin-top:26px;font-size:80px;line-height:1.1;font-weight:700;white-space:nowrap}
  .price small{margin-right:20px;font-size:42px;font-weight:400}
  header{flex:none;margin:0 64px;padding:56px 0 26px}
  header em{display:block;font-style:normal;font-size:36px;line-height:1.3;color:#6b7280;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  header h2{margin-top:6px;font-size:62px;line-height:1.15;letter-spacing:-.5px}
  .foot{flex:none;display:flex;align-items:center;gap:24px;margin:0 64px;padding:22px 0 34px;border-top:2px solid #e5e7eb;color:#4b5563}
  .foot img{height:64px;max-width:170px;object-fit:contain}
  .foot span{font-size:36px;line-height:1.2;white-space:nowrap}
  .foot i{display:inline-block;width:7px;height:7px;margin:0 18px;border-radius:50%;background:#9ca3af;vertical-align:middle}
  .block{padding:26px 0}
  .block+.block{border-top:2px solid #e5e7eb}
  h3{font-size:46px;line-height:1.24;overflow-wrap:anywhere}
  .day i{display:block;margin-bottom:4px;font-style:normal;font-size:38px;font-weight:700;color:var(--navy-soft)}
  .dayphoto{width:100%;height:215px;object-fit:cover;border-radius:16px;display:block;margin-bottom:22px}
  p{margin-top:8px;font-size:40px;line-height:1.38;color:#374151}
  .row{display:flex;justify-content:space-between;align-items:baseline;gap:28px;margin-top:14px;font-size:42px;line-height:1.25;color:#374151}
  .row b{flex:none;font-size:50px;color:#16181d;white-space:nowrap}
  .row b.say{flex:0 1 auto;font-size:40px;font-weight:400;white-space:normal;text-align:right}
  .many{padding:16px 0}.many h3{font-size:40px}.many .row{font-size:38px;margin-top:4px}.many .row b{font-size:42px}
  .grid{flex:1;min-height:0;display:grid;gap:10px;padding:0;background:#fff}
  .g2{grid-template-rows:1fr 1fr}.g3{grid-template-columns:1fr 1fr;grid-template-rows:1.3fr 1fr}.g3 .shot:first-child{grid-column:1/3}
  .g4{grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr}
  .shot{width:100%;height:100%;min-height:0;object-fit:cover;display:block}
  .note{flex:none;margin:0 64px;padding:0 0 14px;font-size:36px;color:#6b7280}
  </style></head><body>${cover}${flow("Үнэ, гарах өдөр", prices, `${assets.asOf}-ны байдлаар`)}${flow("Аяллын хөтөлбөр", days)}${gallery}</body></html>`;
}

/** Runs in the page: fit the cover's title and price, then spread each flow's blocks over as many cards as they need. */
export const PAGINATE = `(() => {
  const shrink = (el, tooBig, min) => {
    let size = parseFloat(getComputedStyle(el).fontSize);
    while (tooBig() && size > min) el.style.fontSize = (size -= 2) + 'px';
  };
  for (const el of document.querySelectorAll('[data-fit]')) shrink(el, () => el.getBoundingClientRect().height > Number(el.dataset.fit), 48);
  for (const el of document.querySelectorAll('.price')) shrink(el, () => el.scrollWidth > el.clientWidth, 60);
  const over = (body) => body.scrollHeight > body.clientHeight + 1;
  for (const first of Array.from(document.querySelectorAll('.flow'))) {
    const blocks = Array.from(first.querySelectorAll('.block'));
    // Photos never cost a picture of their own: they are put back below, where there is room.
    const photos = new Map(blocks.map((block) => [block, block.querySelector('.dayphoto')]));
    photos.forEach((img) => img && img.remove());
    first.querySelector('.body').innerHTML = '';
    const shell = first.cloneNode(true);
    let card = first;
    for (const block of blocks) {
      let body = card.querySelector('.body');
      body.appendChild(block);
      if (over(body) && body.children.length > 1) {
        block.remove();
        const next = shell.cloneNode(true);
        card.after(next);
        card = next;
        body = card.querySelector('.body');
        body.appendChild(block);
      }
      // One block taller than a whole card: smaller, but whole.
      let zoom = 1;
      while (over(body) && zoom > 0.6) block.style.zoom = String(zoom -= 0.04);
    }
    for (const block of blocks) {
      const img = photos.get(block);
      const body = block.parentElement;
      if (!img || body.querySelector('.dayphoto')) continue;
      const last = body.lastElementChild.getBoundingClientRect().bottom;
      const free = body.getBoundingClientRect().bottom - 30 - last - 24;
      // A lower strip cut the heads off statues and towers.
      if (free < 260) continue;
      img.style.height = Math.min(free, 420) + 'px';
      block.prepend(img);
      if (over(body)) img.remove();
    }
  }
  const cards = Array.from(document.querySelectorAll('.card'));
  // Room left over goes to the text: up to a third larger.
  for (const card of cards.filter((entry) => entry.classList.contains('flow'))) {
    const body = card.querySelector('.body');
    const blocks = Array.from(body.children);
    if (blocks.some((block) => block.style.zoom)) continue;
    const set = (zoom) => blocks.forEach((block) => { block.style.zoom = String(zoom); });
    const wide = () => Array.from(body.querySelectorAll('.row')).some((row) => row.scrollWidth > row.clientWidth + 1);
    for (let zoom = 1.04; zoom < 1.34; zoom += 0.04) {
      set(zoom);
      if (over(body) || wide()) { set(zoom - 0.04); break; }
    }
  }
  const spill = cards.filter((card) => over(card) || over(card.querySelector('.body'))
    || Array.from(card.querySelectorAll('.row,.price')).some((row) => row.scrollWidth > row.clientWidth + 1)).length;
  return { cards: cards.length, spill };
})()`;
