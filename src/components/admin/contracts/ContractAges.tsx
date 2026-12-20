import { Button, cx, Icons } from "@/components/ui";
import { ageText, TIER_LABEL, type AgeCheck } from "@/lib/contracts/ages";

/** In words for a banner or a question before the contract goes out; empty when there is nothing to say. */
export const ageWarning = (check: AgeCheck | null): string => [
  check?.text ?? "",
  check?.unknownChildren ? `${check.unknownChildren} хүүхдийн нас тодорхойгүй байна. Насыг нь асууж бичнэ үү.` : "",
].filter(Boolean).join(" ");

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Everybody whose age is known and the fare that age pays, what does not agree, and one button that puts it right. */
export function ContractAges({ check, counted, onRemove, onFix }: {
  check: AgeCheck;
  /** The headcount was filled from the passports, not by a person. */
  counted: boolean;
  /** A passport of somebody who is not on this trip. */
  onRemove: (documentId: number) => void;
  onFix: () => void;
}) {
  const aged = check.people.filter((person) => person.months !== null);
  const fine = aged.length > 0 && !check.result && !check.unknownChildren && !check.notes.length;
  return (
    <div className="space-y-2 text-[13px] text-ink">
      {check.people.length > 0 && (
        <ul aria-label="Насаар" className="divide-y divide-line rounded-lg border border-line">
          {check.people.map((person) => {
            const child = person.months !== null && person.months < 18 * 12;
            return (
              <li key={person.key} className="flex items-center gap-2 px-2.5 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold">{person.name || "Хүүхэд"}</span>
                  <span className={cx(child && "font-semibold")}>{person.months === null ? "Нас тодорхойгүй" : ageText(person.months)}{person.birthDate && ` · ${person.birthDate}`}</span>
                </span>
                {person.months !== null && <span className={cx("shrink-0 rounded-full px-2 py-0.5 font-semibold", child ? "bg-brand-soft text-brand" : "bg-surface-sunken")}>{capital(TIER_LABEL[person.tier])}{!person.sure && "?"}</span>}
                {person.photoUrl && <a href={person.photoUrl} target="_blank" rel="noreferrer" className="shrink-0 font-semibold text-brand underline">Зураг</a>}
                {person.documentId !== null && <button type="button" aria-label={`${person.name || "Энэ хүн"} явахгүй`} title="Явахгүй, шалгалтаас хасах" onClick={() => onRemove(person.documentId!)} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-danger-soft hover:text-danger"><Icons.close size={13} /></button>}
              </li>
            );
          })}
        </ul>
      )}
      {counted && <p className="rounded-lg bg-warning-soft px-3 py-2">Хүний тоог ирсэн паспортоор бөглөлөө. Паспорт нь ирээгүй хүн байвал тоог нь засна уу.</p>}
      {check.text && (
        <div role="alert" className={cx("space-y-2 rounded-lg px-3 py-2", check.result === "wrong" ? "bg-danger-soft" : "bg-warning-soft")}>
          <p>{check.text}</p>
          <Button size="sm" onClick={onFix}>Тоог насаар засах</Button>
        </div>
      )}
      {check.unknownChildren > 0 && <p className="rounded-lg bg-warning-soft px-3 py-2">{check.unknownChildren} хүүхдийн нас тодорхойгүй байна. Насыг нь асууж доор бичнэ үү.</p>}
      {check.notes.map((note) => <p key={note} className="rounded-lg bg-warning-soft px-3 py-2">{note}</p>)}
      {fine && <p className="flex items-center gap-1.5 font-semibold text-success"><Icons.check size={14} /> Нас, тоо таарч байна</p>}
    </div>
  );
}
