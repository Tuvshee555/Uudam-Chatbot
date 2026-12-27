import { useState } from "react";
import { Button, useToast } from "@/components/ui";
import { packOf, packPeople } from "@/lib/register/arrivalPack";
import type { Booking } from "@/lib/register/types";

const LONGEST = 2000;
/** A phone's photo is several megabytes; the Chinese site takes one of about this size as well. */
async function photoData(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("photo");
  const image = await createImageBitmap(await response.blob());
  const scale = Math.min(1, LONGEST / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/jpeg", 0.92);
}

/** «Хятадын карт»: the file the side panel on the Chinese arrival-card page opens (src/lib/register/arrivalPack.ts). */
export function ArrivalPackButton({ booking }: { booking: Booking }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const people = packPeople(booking);
  if (!people.length) return null;
  async function save() {
    setBusy(true);
    try {
      const photos = await Promise.all(people.map((person) => photoData(person.photoUrl).catch(() => null)));
      const unread = people.filter((_, index) => !photos[index]);
      if (unread.length) return toast.error(`Зураг нээгдсэнгүй: ${unread.map((person) => person.name || "паспорт").join(", ")}. Хуудсыг шинэчлээд дахин дарна уу.`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(packOf(booking, people, photos as string[]))], { type: "application/json" }));
      Object.assign(document.createElement("a"), { href: url, download: `Хятадын карт ${booking.facts.customer.replace(/[\\/:*?"<>|]+/g, " ").trim()}.json` }).click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      const without = booking.people.filter((person) => person.status === "going" && !person.photoUrl).length;
      if (without) toast.info(`${people.length} хүнтэй файл татлаа. ${without} хүний паспортын зураг алга.`); else toast.success(`${people.length} хүнтэй файл татлаа.`);
    } finally {
      setBusy(false);
    }
  }
  return <Button size="xs" variant="secondary" loading={busy} title="Хятадын орох карт бөглөдөг хажуугийн самбарт нээх файл" onClick={() => void save()}>Хятадын карт</Button>;
}
