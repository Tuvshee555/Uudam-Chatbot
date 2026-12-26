import { useState } from "react";
import { Button, Icons, useToast } from "@/components/ui";
import { copyPhotos, savePhotos, SHEET_PHOTOS, sheetsOf, type Photo } from "@/lib/photoSheet";

const names = (photos: Photo[]) => photos.map((photo) => photo.name || "нэргүй зураг").join(", ");

/** Passport photos copied as one picture, to paste into any chat, or downloaded one by one. A long list is copied six at a time. */
export function PhotoCopy({ photos, repeated = 0 }: { photos: Photo[]; /** Photos left out because the same passport is already in. */ repeated?: number }) {
  const toast = useToast();
  const [busy, setBusy] = useState<"copy" | "save" | null>(null);
  /** Which six come next, for this very list: another choice of people starts from the first. */
  const [turn, setTurn] = useState({ of: "", index: 0 });
  const key = photos.map((photo) => photo.url.replace(/&expires=.*$/, "")).join();
  const sheets = sheetsOf(photos), index = turn.of === key ? turn.index : 0;
  if (!photos.length) return null;
  const range = (at: number) => `${at * SHEET_PHOTOS + 1}–${Math.min(photos.length, (at + 1) * SHEET_PHOTOS)}`;

  async function copy() {
    setBusy("copy");
    const missing = await copyPhotos(sheets[index]);
    setBusy(null);
    if (!missing) return toast.error("Зургийг хуулж чадсангүй. Хуудсыг шинэчлээд дахин дарах, эсвэл «Татах» дарна уу.");
    const next = (index + 1) % sheets.length;
    setTurn({ of: key, index: next });
    if (missing.length) return toast.error(`Нээгдээгүй тул ороогүй: ${names(missing)}. Бусад нь хуулагдлаа.`);
    if (sheets.length === 1) return toast.success(`${photos.length === 1 ? "Зураг" : `${photos.length} паспорт нэг зураг болж`} хуулагдлаа. Ctrl+V дарж буулгана.${repeated ? ` Давхардсан ${repeated} зургийг авсангүй.` : ""}`);
    toast.success(next ? `${range(index)} хуулагдлаа. Буулгаад, дахин дарж ${range(next)}-г хуулна.` : `${range(index)} хуулагдлаа. Энэ нь сүүлийнх.`);
  }
  async function save() {
    setBusy("save");
    const missing = await savePhotos(photos);
    setBusy(null);
    if (missing.length) toast.error(`Татагдаагүй: ${names(missing)}. Хуудсыг шинэчлээд дахин оролдоно уу.`);
  }
  return (
    <>
      <Button size="xs" variant="secondary" loading={busy === "copy"} disabled={busy !== null} title="Паспортын зургуудыг нэг зураг болгож хуулна. Viber, Messenger, Word дээр Ctrl+V" onClick={() => void copy()}><Icons.image size={14} /> Зураг хуулах ({sheets.length > 1 ? `${range(index)} / ${photos.length}` : photos.length})</Button>
      <Button size="xs" variant="secondary" loading={busy === "save"} disabled={busy !== null} title="Зураг бүрийг тусад нь файлаар татна" onClick={() => void save()}><Icons.download size={14} /> Зураг татах</Button>
    </>
  );
}
