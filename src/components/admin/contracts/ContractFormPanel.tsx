import { useState, type ReactNode } from "react";
import { cx, Icons, Input, Select } from "@/components/ui";
import type { ContractFares, ContractTripOption } from "@/lib/contracts/fares";
import { adjustment, contractTotal, formatMoney, moneyWarnings, payingPeople, TIERS, toNumber, toTitleCase, type ContractForm } from "@/lib/contracts/form";
import type { ConsentChoice, ContractField } from "@/lib/contracts/types";

export type TripChoice = { tripId: string; date: string | null; hotel: string | null; package: string | null };

type Change = (field: ContractField, value: string) => void;
type FormProps = {
  form: ContractForm;
  /** Fields staff still have to look at after a chat was read. */
  flagged: ReadonlySet<ContractField>;
  onChange: Change;
};

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2.5 border-t border-line px-4 py-4 first:border-t-0">
      <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold text-ink">{title}</h3>{aside}</div>
      {children}
    </section>
  );
}

function Field({ field, label, form, flagged, onChange, money, name, placeholder, className }: FormProps & { field: ContractField; label: string; money?: boolean; name?: boolean; placeholder?: string; className?: string }) {
  const [typing, setTyping] = useState(false);
  const value = form.data[field];
  return (
    <div className={className}>
      <Input
        label={label}
        value={!typing && money && toNumber(value) ? formatMoney(toNumber(value)) : value}
        inputMode={money ? "numeric" : undefined}
        autoComplete="off"
        placeholder={placeholder}
        className={cx("text-ink", flagged.has(field) && "border-warning! bg-warning-soft")}
        onFocus={() => setTyping(true)}
        onBlur={() => { setTyping(false); if (name && toTitleCase(value) !== value) onChange(field, toTitleCase(value)); }}
        onChange={(event) => onChange(field, money ? event.target.value.replace(/[^\d.,\s]/g, "") : event.target.value)}
      />
    </div>
  );
}

/** Trip by name, then its departure days; the day's fares follow by themselves. */
export function TripPicker({ trips, failed, choice, fares, onPick, onRetry }: {
  trips: ContractTripOption[] | null;
  failed: boolean;
  choice: TripChoice | null;
  fares: ContractFares | null;
  onPick: (choice: TripChoice | null) => void;
  onRetry: () => void;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const trip = trips?.find((option) => option.id === choice?.tripId) ?? null;
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (trips ?? []).filter((option) => words.every((word) => option.name.toLowerCase().includes(word)));

  if (failed) {
    return <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-ink">Аяллын жагсаалт уншигдсангүй. <button type="button" className="font-semibold text-brand underline" onClick={onRetry}>Дахин оролдох</button> эсвэл доор гараар бичнэ үү.</p>;
  }
  return (
    <div className="space-y-2">
      {trip ? (
        <div className="flex items-start justify-between gap-2 rounded-lg bg-brand-soft px-3 py-2">
          <div className="min-w-0"><p className="text-sm font-semibold text-ink">{trip.name}</p>{trip.duration && <p className="text-[13px] text-ink">{trip.duration}</p>}</div>
          <button type="button" aria-label="Өөр аялал сонгох" title="Өөр аялал сонгох" onClick={() => { onPick(null); setSearch(""); }} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink hover:bg-surface"><Icons.close size={14} /></button>
        </div>
      ) : (
        <div onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
          <Input placeholder={trips ? "Аяллын нэрээр хайх…" : "Аяллуудыг ачаалж байна…"} aria-label="Аялал хайх" disabled={!trips} value={search} onFocus={() => setOpen(true)} onChange={(event) => { setSearch(event.target.value); setOpen(true); }} />
          {open && trips && (
            <ul className="mt-1 max-h-64 overflow-y-auto rounded-lg border border-line bg-surface py-1 shadow-sm">
              {matches.map((option) => (
                <li key={option.id}>
                  <button type="button" className="w-full px-3 py-2 text-left text-[13px] text-ink hover:bg-brand-soft" onClick={() => { setOpen(false); onPick({ tripId: option.id, date: null, hotel: null, package: null }); }}>
                    <span className="font-semibold">{option.name}</span>{option.duration && <span> · {option.duration}</span>}
                  </button>
                </li>
              ))}
              {!matches.length && <li className="px-3 py-2 text-[13px] text-ink">Ийм нэртэй аялал алга. Доор гараар бичиж болно.</li>}
            </ul>
          )}
        </div>
      )}
      {trip && choice && (
        <Select aria-label="Явах өдөр" value={choice.date ?? ""} onChange={(event) => onPick({ ...choice, date: event.target.value || null })}>
          <option value="">Явах өдөр сонгох…</option>
          {choice.date && !trip.dates.some((day) => day.date === choice.date) && <option value={choice.date}>{choice.date}</option>}
          {trip.dates.map((day) => <option key={day.date} value={day.date}>{day.label}{day.closed ? ` · ${day.closed}` : ""}</option>)}
        </Select>
      )}
      {choice?.date && fares && (fares.hotels.length > 0 || fares.packages.length > 0 || choice.hotel || choice.package) && (
        <Select aria-label="Буудал, багц" value={choice.hotel ?? choice.package ?? ""} onChange={(event) => onPick({ ...choice, ...(fares.packages.length ? { package: event.target.value || null } : { hotel: event.target.value || null, package: null }) })}>
          <option value="">{fares.packages.length ? "Багц сонгох…" : "Буудал сонгох…"}</option>
          {[...new Set([...(choice.hotel ? [choice.hotel] : []), ...(choice.package ? [choice.package] : []), ...fares.hotels, ...fares.packages])].map((option) => <option key={option} value={option}>{option}</option>)}
        </Select>
      )}
      {fares?.closed && <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-ink">Энэ өдөр: {fares.closed}.</p>}
      {fares?.status === "none" && <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-ink">Энэ өдрийн үнэ системд алга. Гараар бичнэ үү.</p>}
      {fares && fares.others.length > 0 && <p className="text-[13px] text-ink">Хүүхдийн өөр үнэ: {fares.others.map((fare) => `${fare.label || "хүүхэд"} ${formatMoney(fare.amount)}₮`).join(", ")}</p>}
    </div>
  );
}

export function ContractFormPanel({ customer, picker, ages, fares, onAutoTotal, onConsent, ...props }: FormProps & {
  /** Whose contract it is on Facebook. */
  customer: ReactNode;
  picker: ReactNode;
  ages: ReactNode;
  fares: ContractFares | null;
  onAutoTotal: () => void;
  onConsent: (choice: ConsentChoice) => void;
}) {
  const { form, flagged } = props;
  const { data, auto } = form;
  const total = contractTotal(data);
  return (
    <div>
      <Section title="Facebook хэрэглэгч">{customer}</Section>

      <Section title="Аялал">
        {picker}
        <div className="grid grid-cols-[6rem_1fr] gap-2">
          <Field {...props} field="tripCountry" label="Улс" />
          <Field {...props} field="tripDestination" label="Чиглэл (гэрээнд)" />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Field {...props} field="tripYear" label="Он" /><Field {...props} field="tripMonth" label="Сар" /><Field {...props} field="tripDay" label="Өдөр" />
        </div>
      </Section>

      <Section title="Жуулчин">
        <label className="block text-[13px] font-semibold text-ink">
          Овог нэр, регистр
          <textarea
            rows={Math.min(8, Math.max(2, Math.ceil(data.touristName.length / 34)))}
            value={data.touristName}
            onChange={(event) => props.onChange("touristName", event.target.value.replace(/\n/g, " "))}
            onBlur={() => { if (toTitleCase(data.touristName) !== data.touristName) props.onChange("touristName", toTitleCase(data.touristName)); }}
            className={cx("mt-1 w-full resize-y rounded-md border bg-surface px-3 py-2 text-sm font-normal text-ink", flagged.has("touristName") ? "border-warning bg-warning-soft" : "border-line-strong")}
          />
        </label>
        <p className="text-[13px] text-ink">Эхний хүний нэр, регистр доод гарын үсгийн хэсэгт өөрөө бөглөгдөнө.</p>
        <div className="grid grid-cols-2 gap-2">
          <Field {...props} field="travelerFullName" label="Гарын үсэг зурах хүн" name />
          <Field {...props} field="travelerRegister" label="Регистр" />
          <Field {...props} field="travelerPhone" label="Утас" />
          <Field {...props} field="travelerAddress" label="Хаяг" />
        </div>
      </Section>

      <Section title="Насны шалгалт">
        {ages}
        <Field {...props} field="childAges" label="Паспортгүй хүүхдийн нас эсвэл төрсөн өдөр" placeholder="13, 2019.05.02, 8 сар" />
      </Section>

      <Section title="Төлбөр">
        <div className="space-y-1.5">
          <div className="grid grid-cols-[1fr_3.75rem_7.5rem] gap-2 text-[13px] font-semibold text-ink"><span /><span>Тоо</span><span>Нэг хүний үнэ</span></div>
          {TIERS.map((tier) => {
            const label = tier.label.charAt(0).toUpperCase() + tier.label.slice(1);
            const age = fares?.tiers[({ adultCount: "adult", childCount: "child", smallChildCount: "smallChild", infantCount: "infant" } as const)[tier.count]]?.label;
            return (
              <div key={tier.count} className="grid grid-cols-[1fr_3.75rem_7.5rem] items-center gap-2">
                <span className="text-[13px] leading-tight text-ink">{label}{age && <span className="block text-[12px]">{age}</span>}</span>
                {([tier.count, tier.price] as const).map((field, index) => (
                  <PlainField key={field} {...props} field={field} label={`${label}: ${index ? "үнэ" : "тоо"}`} money={index === 1} />
                ))}
              </div>
            );
          })}
        </div>
        {([["extraCost", "extraPer", "extraCostNote", "Нэмэх (+)", "Нийт дүн дээр", "Хүн бүр дээр", "Юуны нэмэлт"], ["discount", "discountPer", "discountNote", "Хасах (−)", "Нийт дүнгээс", "Хүн бүрээс", "Хасах шалтгаан"]] as const).map(([amount, per, note, label, once, each, reason]) => (
          <div key={amount} className="space-y-2 rounded-lg border border-line p-2.5">
            <div className="grid grid-cols-2 items-end gap-2">
              <Field {...props} field={amount} label={label} money />
              <Select aria-label={`${label}: хэнээс`} value={data[per]} onChange={(event) => props.onChange(per, event.target.value)}>
                <option value="">{once}</option>
                <option value="person">{each}</option>
              </Select>
            </div>
            {toNumber(data[amount]) > 0 && data[per] === "person" && <p className="text-[13px] text-ink">{formatMoney(toNumber(data[amount]))}₮ × {payingPeople(data)} хүн = <strong>{formatMoney(adjustment(data, amount))}₮</strong></p>}
            {(toNumber(data[amount]) > 0 || data[note].trim()) && <Field {...props} field={note} label={reason} />}
          </div>
        ))}
        <Field {...props} field="totalPrice" label="Нийт төлөх дүн" money />
        {moneyWarnings(data).map((text) => <p key={text} role="alert" className="rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-ink">{text}</p>)}
        {!auto.total && total > 0 && toNumber(data.totalPrice) !== total && (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-ink">
            Тооцоогоор {formatMoney(total)}₮ гарч байна. <button type="button" onClick={onAutoTotal} className="font-semibold text-brand underline">Автоматаар бодох</button>
          </p>
        )}
      </Section>

      <Section title="Гэрээ">
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Field {...props} field="contractNumberSuffix" label={`Дугаар: ${data.contractNumberPrefix}`} />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Field {...props} field="contractYear" label="Гэрээний он" /><Field {...props} field="contractMonth" label="Сар" /><Field {...props} field="contractDay" label="Өдөр" />
          <Field {...props} field="startYear" label="Эхлэх он" /><Field {...props} field="startMonth" label="Сар" /><Field {...props} field="startDay" label="Өдөр" />
          <Field {...props} field="endYear" label="Дуусах он" /><Field {...props} field="endMonth" label="Сар" /><Field {...props} field="endDay" label="Өдөр" />
        </div>
        <Field {...props} field="duration" label="Хугацаа" />
      </Section>

      <Section title="Сошиал зөвшөөрөл">
        <div className="grid grid-cols-2 gap-2">
          {([["yes", "Зөвшөөрнө"], ["no", "Зөвшөөрөхгүй"]] as const).map(([choice, label]) => (
            <button key={choice} type="button" aria-pressed={data.socialConsent === choice} onClick={() => onConsent(data.socialConsent === choice ? "" : choice)}
              className={cx("h-10 rounded-md border text-sm font-medium", data.socialConsent === choice ? "border-brand bg-brand-soft text-brand" : "border-line-strong bg-surface text-ink hover:border-brand")}>{label}</button>
          ))}
        </div>
      </Section>
    </div>
  );
}

/** A box without its own label, for the price table. */
function PlainField({ field, label, form, flagged, onChange, money }: FormProps & { field: ContractField; label: string; money?: boolean }) {
  const [typing, setTyping] = useState(false);
  const value = form.data[field];
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      autoComplete="off"
      value={!typing && money && toNumber(value) ? formatMoney(toNumber(value)) : value}
      onFocus={() => setTyping(true)}
      onBlur={() => setTyping(false)}
      onChange={(event) => onChange(field, event.target.value.replace(/[^\d.,\s]/g, ""))}
      className={cx("h-10 w-full rounded-md border px-2.5 text-right text-sm tabular-nums text-ink", flagged.has(field) ? "border-warning bg-warning-soft" : "border-line-strong bg-surface")}
    />
  );
}
