import { useState } from "react";
import { Button, Input, Modal, Textarea } from "@/components/ui";
import type { ContractOrganizer, ContractSettings } from "@/lib/contracts/types";

const FIELDS: Array<[keyof ContractOrganizer, string]> = [
  ["companyName", "Компанийн нэр"], ["companyRegister", "Компанийн РД"],
  ["representative", "Төлөөлөх хүн (эхний догол мөрөнд)"], ["signerName", "Төлөөлөх хүн (гарын үсгийн хэсэгт)"],
  ["signerRegister", "Төлөөлөх хүний регистр"], ["phones", "Утас"], ["address", "Хаяг"], ["bankAccount", "Банк, данс, дансны нэр"], ["numberPrefix", "Гэрээний дугаарын эхлэл"],
];

const MAX_IMAGE_BYTES = 900_000;

const readPicture = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error("unreadable"));
  reader.readAsDataURL(file);
});

/** Our side of every contract: changed here once, right on the page, in the PDF and in Word. */
export function ContractSettingsDialog({ settings, onSave, onClose }: {
  settings: ContractSettings;
  onSave: (settings: ContractSettings) => Promise<string | null>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function choose(key: "signatureImage" | "stampImage", file: File | undefined) {
    if (!file) return;
    if (!/^image\/(?:png|jpeg|webp)$/.test(file.type) || file.size > MAX_IMAGE_BYTES) return setError("PNG, JPG эсвэл WEBP, 900KB-аас бага зураг сонгоно уу.");
    try {
      const picture = await readPicture(file);
      setError("");
      setDraft((current) => ({ ...current, [key]: picture }));
    } catch {
      setError("Зургийг уншиж чадсангүй.");
    }
  }

  async function save() {
    setBusy(true);
    const failure = await onSave(draft);
    setBusy(false);
    if (failure) setError(failure);
    else onClose();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Манай талын мэдээлэл"
      description="Бүх гэрээнд (өмнө хадгалсан гэрээг дахин хэвлэхэд ч) ингэж гарна."
      footer={<Button onClick={() => void save()} loading={busy}>Хадгалах</Button>}
    >
      <div className="space-y-3">
        {error && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map(([key, label]) => (
            <Input key={key} label={label} value={draft.organizer[key]} onChange={(event) => { const { value } = event.target; setDraft((current) => ({ ...current, organizer: { ...current.organizer, [key]: value } })); }} />
          ))}
        </div>
        <p className="text-[13px] text-ink">Дугаарын эхлэлийг өөрчилбөл (жишээ нь шинэ онд) шинэ гэрээ 1-ээс эхэлнэ. Хуучин гэрээний дугаар хэвээр үлдэнэ.</p>
        <Textarea label="Гэрээг чатаар илгээсний дараа явах мессеж" hint="Хоосон бол зөвхөн гэрээ явна." rows={3} value={draft.sendNote} onChange={(event) => { const { value } = event.target; setDraft((current) => ({ ...current, sendNote: value })); }} />
        <div className="grid gap-3 sm:grid-cols-2">
          {([["signatureImage", "Гарын үсэг"], ["stampImage", "Тамга"]] as const).map(([key, label]) => (
            <label key={key} className="block cursor-pointer rounded-lg border border-line-strong p-3 text-[13px] font-semibold text-ink hover:border-brand">
              {label}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {draft[key] ? <img src={draft[key]} alt={label} className="my-2 h-24 w-full object-contain" /> : <span className="my-2 block font-normal">Зураг алга</span>}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="block w-full text-[13px] font-normal" onChange={(event) => void choose(key, event.target.files?.[0])} />
            </label>
          ))}
        </div>
      </div>
    </Modal>
  );
}
