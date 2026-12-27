import { useEffect, useState } from "react";
import { Button, Icons, Modal, Spinner, useToast } from "@/components/ui";
import type { PersonDeleted, PersonPlan } from "@/lib/deletePerson";

export type PersonToDelete = { senderId: string; name: string };

/** Asks once, with the counts: what goes for good and what stays (deletePerson.ts). */
export function PersonDelete({ apiFetch, person, onClose, onDeleted }: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  person: PersonToDelete;
  onClose: () => void;
  onDeleted: (senderId: string) => void;
}) {
  const toast = useToast();
  const [plan, setPlan] = useState<PersonPlan | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const { senderId } = person;

  useEffect(() => {
    let open = true;
    void (async () => {
      try {
        const response = await apiFetch(`/api/admin/customer-person?sender_id=${encodeURIComponent(senderId)}`);
        const json = (await response.json().catch(() => ({}))) as { plan?: PersonPlan };
        if (!response.ok || !json.plan) throw new Error("load_failed");
        if (open) setPlan(json.plan);
      } catch { if (open) setFailed(true); }
    })();
    return () => { open = false; };
  }, [apiFetch, senderId]);

  async function remove() {
    setBusy(true);
    try {
      const response = await apiFetch("/api/admin/customer-person", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sender_id: senderId }),
      });
      const json = (await response.json().catch(() => ({}))) as { deleted?: PersonDeleted };
      if (!response.ok || !json.deleted) throw new Error("not_deleted");
      if (json.deleted.failedFiles) toast.info(`Чат устлаа. ${json.deleted.failedFiles} файлыг хадгалалтаас устгаж чадаагүй, өдөр бүр өөрөө дахин оролдоно.`);
      else toast.success("Бүр мөсөн устгалаа.");
      onDeleted(senderId);
    } catch {
      toast.error("Устгаж дуусаагүй. Дахин дарна уу.");
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} title={`${person.name || "Нэргүй хэрэглэгч"}: чатыг бүр мөсөн устгах уу?`}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={onClose}>Болих</Button>
        <Button variant="danger" loading={busy} disabled={!plan} onClick={() => void remove()}><Icons.trash size={15} /> Бүр мөсөн устгах</Button>
      </>}>
      {failed ? <p className="text-sm text-ink">Мэдээллийг уншиж чадсангүй. Хаагаад дахин оролдоно уу.</p>
        : !plan ? <div className="flex justify-center py-4"><Spinner className="h-6 w-6 text-brand" /></div>
        : (
          <div className="space-y-2.5 text-sm text-ink">
            <p><strong>Устна:</strong> {plan.messages} мессеж, {plan.files} зураг/файл, хүсэлт, тэмдэглэл. Сэргээх боломжгүй.</p>
            {(plan.bookings > 0 || plan.keptFiles > 0) && (
              <p className="rounded-md border border-[#ec7fa9] bg-[#fcdce7] px-3 py-2">
                <strong>Үлдэнэ:</strong> {plan.bookings > 0 && `энэ хүн ${plan.bookings} захиалгатай, захиалга, гэрээ, төлбөр нь хэвээр. `}
                {plan.keptFiles > 0 && `Захиалга, төлбөрт хэрэгтэй ${plan.keptFiles} зураг (паспорт, шилжүүлэг) устахгүй.`}
              </p>
            )}
            <p>Messenger, Instagram доторх чат хэвээр үлдэнэ. Дахин бичвэл бот шинэ хүн гэж үзнэ.</p>
          </div>
        )}
    </Modal>
  );
}
