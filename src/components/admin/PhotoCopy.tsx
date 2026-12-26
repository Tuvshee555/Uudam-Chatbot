import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton, Icons, Modal, useToast } from "@/components/ui";
import { savePhotos, type Photo } from "@/lib/photoFiles";

/** Whether this computer has the helper that copies the files: staff say so once. A page cannot see it by itself. */
const KEY = "admin.photos.helper";
const HELPER = "/zurag-huulagch.cmd";
type Helper = "yes" | "no" | null;
const helperHere = (): Helper => {
  if (!/Windows/.test(navigator.userAgent)) return "no";
  try { const saved = localStorage.getItem(KEY); return saved === "yes" || saved === "no" ? saved : null; } catch { return null; }
};

/** How the helper is installed. On the page itself, not in the tab, whose layout would cut its background short. */
function Setup({ onAnswer, onClose }: { onAnswer: (helper: "yes" | "no") => void; onClose: () => void }) {
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; }, [onClose]);
  useEffect(() => {
    // Opened over another dialog, Esc closes only this one.
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopImmediatePropagation(); close.current(); } };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);
  return createPortal(
    <Modal open onClose={onClose} title="Зургуудыг Ctrl+V-ээр буулгах"
      footer={<div className="flex w-full flex-wrap justify-end gap-2"><Button size="xs" variant="secondary" onClick={() => onAnswer("no")}>Зөвхөн татаж авна</Button><Button size="xs" onClick={() => onAnswer("yes")}>Суулгасан</Button></div>}>
      <div className="space-y-2 text-[13px] text-ink">
        <p>Вэб хуудас олон зургийг нэг дор хуулж чаддаггүй. Жижиг туслах програмыг энэ компьютерт <strong>нэг удаа</strong> суулгавал зургууд тус тусдаа файлаар хуулагдана.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li><a href={HELPER} download className="font-semibold text-brand underline underline-offset-2">Туслах програмыг татах</a></li>
          <li>Татсан файлыг нээнэ. Windows анхааруулга гаргавал «More info», «Run anyway» дарна.</li>
          <li>«Бэлэн боллоо» гэж гарсны дараа энд «Суулгасан» дарна.</li>
        </ol>
        <p>Дараа нь «Зургуудыг хуулах» дараад Viber, Messenger эсвэл хавтсанд Ctrl+V дарна. Chrome олон файл татахыг асуувал «Allow» дарна.</p>
      </div>
    </Modal>, document.body);
}

/** Passport photos copied as separate files, to paste into any chat or folder with one Ctrl+V. */
export function PhotoCopy({ photos, repeated = 0 }: { photos: Photo[]; /** Photos left out because the same passport is already in. */ repeated?: number }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  if (!photos.length) return null;

  async function copy() {
    setBusy(true);
    const missing = await savePhotos(photos), helper = helperHere(), done = photos.length - missing.length;
    // The helper needs a moment to gather them.
    if (helper === "yes" && done) await new Promise((resolve) => window.setTimeout(resolve, 1200));
    setBusy(false);
    if (missing.length) toast.error(`Нээгдээгүй тул ороогүй: ${missing.map((photo) => photo.name || "нэргүй зураг").join(", ")}. Хуудсыг шинэчлээд дахин оролдоно уу.`);
    if (!done) return;
    if (helper === null) return setAsking(true);
    const twice = repeated ? ` Давхардсан ${repeated} зургийг авсангүй.` : "";
    toast.success(helper === "yes" ? `${done} зураг хуулагдлаа. Ctrl+V дарж буулгана.${twice}` : `${done} зураг татагдлаа. «Татсан файл» хавтсанд байна.${twice}`);
  }
  function answer(helper: "yes" | "no") {
    try { localStorage.setItem(KEY, helper); } catch { /* asked again next time */ }
    setAsking(false);
  }
  return (
    <>
      <span className="inline-flex items-center gap-0.5">
        <Button size="xs" variant="secondary" loading={busy} title="Зураг бүр тусдаа файлаар хуулагдана. Viber, Messenger, хавтсанд Ctrl+V" onClick={() => void copy()}><Icons.copy size={14} /> Зургуудыг хуулах ({photos.length})</Button>
        <IconButton size="xs" label="Ctrl+V тохируулах" onClick={() => setAsking(true)}><Icons.settings size={14} /></IconButton>
      </span>
      {asking && <Setup onAnswer={answer} onClose={() => setAsking(false)} />}
    </>
  );
}
