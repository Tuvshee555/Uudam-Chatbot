import { useEffect, useState } from "react";
import { Badge, Button, Card, Icons, Input, Modal, useToast } from "@/components/ui";
import type { AdRow, AdSource, AdsResponse } from "@/lib/adOverviewTypes";

/**
 * Which boost or reel people came from. «Тойм» lists the ads with the people each one brought and the trips the bot
 * answers about; a conversation shows the one its customer opened (AdSourceLine).
 */

const SHOWN = 6;
const MAX_TRIPS = 12;

/** «12/18 13:20» on Ulaanbaatar's clock (UTC+8 all year); browsers disagree on how Mongolian dates are written. */
const dayOf = (value: string) => {
  const at = new Date(Date.parse(value) + 8 * 3_600_000).toISOString();
  return `${Number(at.slice(5, 7))}/${Number(at.slice(8, 10))} ${at.slice(11, 16)}`;
};
const titleOf = (ad: { title: string }) => ad.title || "Гарчиггүй зар";

function AdPicture({ ad, className }: { ad: { thumb: string | null; isVideo: boolean }; className: string }) {
  return (
    <div className={`relative shrink-0 overflow-hidden rounded-lg border border-line bg-surface-sunken ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a small copy kept as a data URI */}
      {ad.thumb ? <img src={ad.thumb} alt="" className="h-full w-full object-cover" />
        : <span className="flex h-full w-full items-center justify-center text-ink"><Icons.image size={18} /></span>}
      {ad.isVideo && <span className="absolute inset-x-0 bottom-0 bg-ink/75 py-0.5 text-center text-[10px] font-semibold text-white">Рийл</span>}
    </div>
  );
}

function PostLink({ link, isVideo }: { link: string | null; isVideo: boolean }) {
  if (!link) return null;
  return <a href={link} target="_blank" rel="noreferrer" className="text-xs font-semibold text-brand hover:underline">{isVideo ? "Рийлийг үзэх" : "Постыг үзэх"}</a>;
}

/** The boost, post or reel this customer opened the chat from. */
export function AdSourceLine({ sources }: { sources: AdSource[] }) {
  if (!sources.length) return null;
  return (
    <ul className="space-y-2 border-b border-line px-4 py-3 sm:px-5">
      {sources.map((ad) => (
        <li key={ad.adId} className="flex items-center gap-3">
          <AdPicture ad={ad} className="h-12 w-12" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-ink">Зараас ирсэн · {dayOf(ad.at)}</p>
            <p className="line-clamp-2 text-sm font-semibold text-ink">{titleOf(ad)}</p>
          </div>
          <PostLink link={ad.link} isVideo={ad.isVideo} />
        </li>
      ))}
    </ul>
  );
}

function TripPicker({ ad, trips, onClose, onSave }: {
  ad: AdRow; trips: AdsResponse["trips"]; onClose: () => void; onSave: (tripIds: string[]) => Promise<void>;
}) {
  const [chosen, setChosen] = useState<string[]>(ad.trips.map((trip) => trip.id));
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const words = search.trim().toLocaleLowerCase("mn");
  // A chosen trip that has no departure left is still shown, so it can be taken off.
  const all = [...trips, ...ad.trips.filter((trip) => !trips.some((own) => own.id === trip.id))];
  const shown = all.filter((trip) => !words || trip.name.toLocaleLowerCase("mn").includes(words))
    .sort((a, b) => Number(ad.trips.some((trip) => trip.id === b.id)) - Number(ad.trips.some((trip) => trip.id === a.id)));
  const save = async (tripIds: string[]) => { setSaving(true); await onSave(tripIds); setSaving(false); };
  return (
    <Modal open onClose={onClose} title="Энэ зар аль аяллынх вэ?" description={titleOf(ad)}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          {ad.by === "staff" && <Button variant="ghost" disabled={saving} onClick={() => void save([])}>Ботоор олуулах</Button>}
          <Button loading={saving} disabled={!chosen.length} onClick={() => void save(chosen)}>Хадгалах</Button>
        </div>
      }>
      <Input label="Аялал хайх" value={search} onChange={(event) => setSearch(event.target.value)} />
      <ul className="mt-3 max-h-[45vh] divide-y divide-line overflow-y-auto">
        {shown.map((trip) => {
          const on = chosen.includes(trip.id);
          return (
            <li key={trip.id}>
              <label className="flex cursor-pointer items-start gap-3 py-2.5 text-sm text-ink">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand" checked={on} disabled={!on && chosen.length >= MAX_TRIPS}
                  onChange={() => setChosen(on ? chosen.filter((id) => id !== trip.id) : [...chosen, trip.id])} />
                <span className="min-w-0">{trip.name}</span>
              </label>
            </li>
          );
        })}
        {!shown.length && <li className="py-4 text-sm text-ink">Ийм нэртэй аялал алга.</li>}
      </ul>
    </Modal>
  );
}

export function AdSourcesCard({ apiFetch, days, refresh = 0 }: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>; days: 7 | 30; refresh?: number;
}) {
  const [data, setData] = useState<AdsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AdRow | null>(null);
  const [saved, setSaved] = useState(0);
  const toast = useToast();
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch(`/api/admin/ads?days=${days}`, { signal: controller.signal })
      .then(async (response) => {
        const json = await response.json().catch(() => null) as AdsResponse | null;
        if (!response.ok || !json?.ok) throw new Error("ads_unavailable");
        setFailed(false);
        setData(json);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [apiFetch, days, refresh, saved]);

  const save = async (ad: AdRow, tripIds: string[]) => {
    const response = await apiFetch("/api/admin/ads", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ad_id: ad.adId, trip_ids: tripIds }) }).catch(() => null);
    if (!response?.ok) {
      const body = await response?.json().catch(() => null) as { error?: string } | null | undefined;
      toast.error(body?.error || "Хадгалж чадсангүй. Дахин оролдоно уу.");
      return;
    }
    toast.success("Хадгаллаа. Энэ зараас ирсэн хүнд бот эдгээр аяллаар хариулна.");
    setEditing(null);
    setSaved((value) => value + 1);
  };

  if (!data && !failed) return null;
  const ads = data?.ads ?? [];
  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-sm font-semibold text-ink">Аль зараас ирсэн бэ</h3>
      <p className="mt-1 text-xs leading-5 text-ink">Сүүлийн {data?.days ?? days} хоногт бүүст, рийлээс чат нээсэн хүмүүс. Бот тухайн зарын аяллаар хариулна.</p>
      {failed && <p className="mt-3 text-sm text-warning">Зарын мэдээллийг ачаалж чадсангүй. Шинэчилнэ үү.</p>}
      {!failed && !ads.length && <p className="mt-3 text-sm text-ink">Энэ хугацаанд зараас ирсэн хүн алга.</p>}
      <ul className="mt-3 divide-y divide-line">
        {(open ? ads : ads.slice(0, SHOWN)).map((ad) => (
          <li key={ad.adId} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
            <AdPicture ad={ad} className="h-16 w-16" />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm font-semibold text-ink">{titleOf(ad)}</p>
              <p className="mt-0.5 line-clamp-2 text-sm text-ink">
                {ad.trips.length === 0 ? "Аялал нь тодорхойгүй: бот «хаашаа явах вэ» гэж асууна" : ad.trips.length === 1 ? ad.trips[0].name : `${ad.trips.length} аялал: ${ad.trips.map((trip) => trip.name).join(", ")}`}
              </p>
              {ad.priceDiffers && <Badge tone="warning" className="mt-1.5">Зар дээрх үнэ аяллын үнээс өөр байна</Badge>}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
                <PostLink link={ad.link} isVideo={ad.isVideo} />
                <button type="button" onClick={() => setEditing(ad)} className="text-xs font-semibold text-brand hover:underline">{ad.trips.length ? "Аяллыг солих" : "Аялал сонгох"}</button>
              </div>
            </div>
            <div className="shrink-0 text-right text-ink">
              <p className="text-lg font-bold leading-6 tabular-nums">{ad.people}</p>
              <p className="text-xs">хүн</p>
              {ad.phones > 0 && <p className="mt-1 text-xs tabular-nums">{ad.phones} утсаа өгсөн</p>}
            </div>
          </li>
        ))}
      </ul>
      {ads.length > SHOWN && (
        <button type="button" onClick={() => setOpen((value) => !value)} className="mt-3 text-xs font-semibold text-brand hover:underline">{open ? "Хураах" : `Бусад ${ads.length - SHOWN} зар`}</button>
      )}
      {editing && data && <TripPicker ad={editing} trips={data.trips} onClose={() => setEditing(null)} onSave={(tripIds) => save(editing, tripIds)} />}
    </Card>
  );
}
