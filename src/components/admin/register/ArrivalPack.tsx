import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { packPeople } from "@/lib/register/arrivalPack";
import type { Booking } from "@/lib/register/types";

const toPanel = (type: string, extra: object = {}) => window.postMessage({ type, ...extra }, window.location.origin);

/**
 * «Хятадын карт»: opens the side panel of the company's Chrome extension at this booking. The panel reads the photos and the
 * trip itself (/api/admin/arrival-cards), opens the official Chinese form and fills it in up to what the traveller declares and signs.
 */
export function ArrivalPackButton({ booking }: { booking: Booking }) {
  const [panel, setPanel] = useState(false);
  useEffect(() => {
    const heard = (event: MessageEvent) => { if (event.source === window && event.origin === window.location.origin && event.data?.type === "arrival-panel-here") setPanel(true); };
    window.addEventListener("message", heard);
    toPanel("arrival-panel-ask");
    return () => window.removeEventListener("message", heard);
  }, []);
  if (!packPeople(booking).length) return null;
  // Not installed on this computer: the page that explains how.
  const open = () => (panel ? toPanel("arrival-panel-open", { booking: booking.id }) : void window.open("/khyatad-kart.html", "_blank", "noopener"));
  return <Button size="xs" variant="secondary" title="Хятадын орох картыг нээж бөглөнө. Гарын үсэг дээр зогсоно." onClick={open}>Хятадын карт</Button>;
}
