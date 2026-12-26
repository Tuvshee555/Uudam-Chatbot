import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Icons, Modal, useToast } from "@/components/ui";
import { copyPhotos, downloadPhotos, helperState, type Photo } from "@/lib/photoFiles";

/** Shown only while this computer has no helper. It looks for it by itself, and goes on with the copy once it is there. */
function Setup({ onFound, onDownload, onClose }: { onFound: () => void; onDownload: () => void; onClose: () => void }) {
  const now = useRef({ onFound, onClose });
  useEffect(() => { now.current = { onFound, onClose }; }, [onFound, onClose]);
  useEffect(() => {
    let live = true, timer = 0;
    const look = async () => { const state = await helperState(); if (!live) return; if (state === "here") now.current.onFound(); else timer = window.setTimeout(() => void look(), 1500); };
    timer = window.setTimeout(() => void look(), 1500);
    // Opened over another dialog, Esc closes only this one.
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopImmediatePropagation(); now.current.onClose(); } };
    document.addEventListener("keydown", onKey, true);
    return () => { live = false; window.clearTimeout(timer); document.removeEventListener("keydown", onKey, true); };
  }, []);
  return createPortal(
    <Modal open onClose={onClose} title="Энэ компьютерт нэг удаа тохируулна"
      footer={<div className="flex w-full flex-wrap justify-end gap-2"><Button size="xs" variant="secondary" onClick={onDownload}>Зургуудыг файлаар татах</Button></div>}>
      <div className="space-y-2 text-[13px] text-ink">
        <p>Олон зургийг нэг дор хуулахад жижиг туслах програм хэрэгтэй. Суулгасны дараа зөвхөн «Зургуудыг хуулах», Ctrl+V хоёрыг дарна.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li><a href="/zurag-huulagch.cmd" download className="font-semibold text-brand underline underline-offset-2">Туслах програмыг татах</a></li>
          <li>Татсан файлыг нээнэ. Windows анхааруулга гаргавал «More info», «Run anyway» дарна.</li>
        </ol>
        <p>Суусны дараа энэ цонх өөрөө хаагдаж, зургууд хуулагдана.</p>
      </div>
    </Modal>, document.body);
}

/** Passport photos copied as separate files: one press here, one Ctrl+V in any chat or folder. */
export function PhotoCopy({ photos, repeated = 0 }: { photos: Photo[]; /** Photos left out because the same passport is already in. */ repeated?: number }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(false);
  if (!photos.length) return null;

  function report(missing: Photo[], done: (count: number) => string) {
    if (missing.length) toast.error(`Нээгдээгүй тул ороогүй: ${missing.map((photo) => photo.name || "нэргүй зураг").join(", ")}. Хуудсыг шинэчлээд дахин оролдоно уу.`);
    if (missing.length < photos.length) toast.success(`${done(photos.length - missing.length)}${repeated ? ` Давхардсан ${repeated} зургийг авсангүй.` : ""}`);
  }
  async function copy() {
    setBusy(true);
    try {
      const helper = await helperState();
      if (helper === "absent") return setSetup(true);
      if (helper === "blocked") return toast.error("Chrome энэ үйлдлийг хориглосон байна. Хаягийн мөрний зүүн талын тэмдэг дээр дарж, «Apps on device»-ийг зөвшөөрнө үү.");
      report(await copyPhotos(photos), (count) => `${count} зураг хуулагдлаа. Ctrl+V дарж буулгана.`);
    } catch {
      toast.error("Зургуудыг хуулж чадсангүй. Дахин дарна уу.");
    } finally { setBusy(false); }
  }
  async function download() {
    setSetup(false);
    setBusy(true);
    try { report(await downloadPhotos(photos), (count) => `${count} зураг татагдлаа. «Татсан файл» хавтсанд байна.`); } finally { setBusy(false); }
  }
  return (
    <>
      <Button size="xs" variant="secondary" loading={busy} title="Зураг бүр тусдаа хуулагдана. Viber, Messenger, хавтсанд Ctrl+V" onClick={() => void copy()}><Icons.copy size={14} /> Зургуудыг хуулах ({photos.length})</Button>
      {setup && <Setup onClose={() => setSetup(false)} onDownload={() => void download()} onFound={() => { setSetup(false); void copy(); }} />}
    </>
  );
}
