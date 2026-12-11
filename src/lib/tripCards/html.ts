/**
 * The trip cards' page: 1080x1350 CSS px each (4:5, a shape a phone chat shows whole). No text is under 38px, so it
 * stays readable after Messenger shrinks the picture. The browser itself spreads the blocks (PAGINATE): one that does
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
  const foot = `<div class="foot"><img src="${assets.logo}" alt=""><div>${phones ? `<b>Утас: ${esc(phones)}</b>` : ""}<span>${esc(content.site)}</span></div></div>`;
  const hero = photo(content.hero, "hero");
  const cover = `<section class="card cover${hero ? "" : " nophoto"}">${hero}
    <div class="body"><h1 data-fit="${hero ? 330 : 480}">${esc(content.title)}</h1>
    ${content.duration ? `<div class="pill">${esc(content.duration)}</div>` : ""}
    ${content.headline ? `<div class="price"><small>${esc(content.headline.label)}</small>${esc(content.headline.price)}</div>` : ""}
    ${content.dates ? `<div class="dates"><small>Гарах өдөр</small>${esc(content.dates)}</div>` : ""}</div>${foot}</section>`;
  const many = content.prices.length > 5 ? " many" : "";
  const prices = content.prices.map((group) => `<div class="block${many}">${group.heading ? `<h3>${esc(group.heading)}</h3>` : ""}
    ${group.rows.map((row) => `<div class="row"><span>${esc(row.label)}</span><b${/[0-9]/.test(row.value) || row.value === "Үнэгүй" ? "" : ' class="say"'}>${esc(row.value)}</b></div>`).join("")}
    ${group.notes.map((note) => `<p>${esc(note)}</p>`).join("")}</div>`).join("");
  const days = content.days.map((day) => `<div class="block day">${photo(day.photo, "dayphoto")}<h3><i>${day.day}-р өдөр</i>${esc(day.title)}</h3>${day.text ? `<p>${esc(day.text)}</p>` : ""}</div>`).join("");
  const flow = (title: string, blocks: string, note = "") => blocks
    ? `<section class="card flow"><header><h2>${title}</h2><em>${esc(content.title)}</em></header><div class="body">${blocks}</div>${note ? `<div class="note">${esc(note)}</div>` : ""}${foot}</section>` : "";
  const shots = content.gallery.filter((url) => assets.photos[url]);
  const gallery = shots.length >= 2
    ? `<section class="card gallery"><header><h2>Аяллын зургууд</h2><em>${esc(content.title)}</em></header><div class="body grid g${shots.length}">${shots.map((url) => photo(url, "shot")).join("")}</div>${foot}</section>` : "";
  return `<!doctype html><html lang="mn"><head><meta charset="utf-8"><style>
  @font-face{font-family:Card;src:url(${assets.regular})}
  @font-face{font-family:Card;src:url(${assets.bold});font-weight:700}
  :root{--navy:#0d2b4e;--navy-soft:#1b4a7c;--gold:#f2b632}
  ${assets.brandCss}
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Card,sans-serif;color:#14202e;background:#fff}
  .card{width:${CARD_WIDTH}px;height:${CARD_HEIGHT}px;display:flex;flex-direction:column;overflow:hidden;background:#fff}
  .body{flex:1;min-height:0;padding:30px 48px;overflow:hidden}
  .hero{width:100%;flex:1;min-height:0;object-fit:cover;display:block}
  .cover{background:var(--navy);color:#fff}
  .cover .body{flex:none;padding:36px 48px 30px}
  .nophoto .body{flex:1;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;background:linear-gradient(160deg,var(--navy-soft),var(--navy) 70%)}
  h1{font-size:78px;line-height:1.12;font-weight:700;overflow-wrap:anywhere}
  .pill{display:inline-block;margin-top:20px;padding:8px 30px;border-radius:50px;background:#fff;color:var(--navy);font-size:48px;font-weight:700}
  .price{margin-top:18px;font-size:108px;line-height:1.1;font-weight:700;color:var(--gold);white-space:nowrap}
  .cover small{display:block;font-size:42px;font-weight:400;color:#fff;line-height:1.3}
  .dates{margin-top:14px;font-size:54px;line-height:1.25;font-weight:700}
  .nophoto h1{font-size:104px}.nophoto .pill{font-size:60px;margin-top:40px}.nophoto .price{font-size:124px;margin-top:44px}.nophoto .dates{font-size:64px;margin-top:40px}
  .foot{flex:none;display:flex;align-items:center;gap:28px;padding:16px 48px;background:#fff;border-top:6px solid var(--gold);color:var(--navy)}
  .foot img{height:104px;max-width:220px;object-fit:contain}
  .foot b{display:block;font-size:46px;line-height:1.2}
  .foot span{font-size:38px;line-height:1.2}
  header{flex:none;padding:24px 48px 22px;background:var(--navy);color:#fff}
  header h2{font-size:66px;line-height:1.15}
  header em{display:block;font-style:normal;font-size:38px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .block{padding-bottom:26px}
  .block+.block{padding-top:24px;border-top:4px solid #d5dde7}
  h3{font-size:50px;line-height:1.2;color:var(--navy);overflow-wrap:anywhere}
  .day h3 i{display:inline-block;font-style:normal;background:var(--gold);color:#14202e;border-radius:14px;padding:0 20px;margin-right:18px}
  .dayphoto{width:100%;height:215px;object-fit:cover;border-radius:20px;display:block;margin-bottom:22px}
  p{font-size:42px;line-height:1.32;margin-top:8px}
  .row{display:flex;justify-content:space-between;align-items:center;gap:28px;margin-top:10px;font-size:42px;line-height:1.2}
  .row b{flex:none;font-size:56px;white-space:nowrap}
  .row b.say{flex:0 1 auto;font-size:42px;font-weight:400;white-space:normal;text-align:right}
  .many{padding-bottom:16px}.block.many+.many{padding-top:14px}.many h3{font-size:42px}.many .row{font-size:38px;margin-top:3px}.many .row b{font-size:46px}
  .grid{flex:1;min-height:0;display:grid;gap:14px;padding:14px}
  .g2{grid-template-rows:1fr 1fr}.g3{grid-template-columns:1fr 1fr;grid-template-rows:1.3fr 1fr}.g3 .shot:first-child{grid-column:1/3}
  .g4{grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr}
  .shot{width:100%;height:100%;min-height:0;object-fit:cover;border-radius:18px;display:block}
  .note{flex:none;padding:0 48px 14px;font-size:38px;color:#44546a}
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
      if (free < 170) continue;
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
