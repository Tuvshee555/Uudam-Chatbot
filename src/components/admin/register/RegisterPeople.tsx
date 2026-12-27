import { useRef, useState } from "react";
import { Button, cx, IconButton, Icons, Input, Modal } from "@/components/ui";
import { CopyRow, copyText } from "@/components/admin/CustomerDocumentCard";
import { ConsentAlarm } from "@/components/admin/ConsentAlarm";
import { PhotoCopy } from "@/components/admin/PhotoCopy";
import { linesOf } from "@/lib/register/insurance";
import { ageOf, consentOf, issuesOf, peopleState, sheetLines } from "@/lib/register/people";
import type { Booking, FoundPassport, PersonFields, Traveller } from "@/lib/register/types";
import { ArrivalPackButton } from "./ArrivalPack";
import { Section } from "./RegisterParts";
import { toneClass, type Change } from "./registerUi";

/** Opens the photo in a new tab: a signed, expiring link of our own server, so next/image cannot cache it. */
function Photo({ url, name }: { url: string; name: string }) {
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noreferrer" title="Томоор харах" className="shrink-0">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={`Паспортын зураг: ${name}`} loading="lazy" className="h-20 w-28 rounded-sm border border-line object-cover" />
    </a>
  );
}
const link = "text-[13px] font-semibold text-brand underline disabled:opacity-60";
const nameOf = (person: Traveller) => person.name || person.cyrillicName || "Нэр уншигдаагүй";

/** One person: a line, and everything on their passport once it is pressed. */
function Person({ person, newId, booking, number, left, busy, onChange, onEdit, onReread }: {
  person: Traveller; /** The row they get if they have none yet: one id for a note, «явахгүй» and a correction, or they would become two people. */ newId: () => string; booking: Booking; number: number; /** The trip has left: nobody is asked for a passport any more. */ left: boolean; busy: boolean; onChange: Change; onEdit: () => void; onReread: (documentId: number) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const consent = left ? null : consentOf(person, booking);
  const issues = left ? [] : issuesOf(person, booking).filter((issue) => issue.text !== consent?.text);
  /** Said on the passport, for every screen; without a photo it is written in the note. */
  const withMother = (on: boolean) => {
    if (person.documentIds.length) return onChange({ action: "withMother", documentIds: person.documentIds, on }, on ? `${nameOf(person)}: ээжтэйгээ яваа.` : undefined);
    const words = [person.note, "Ээжтэйгээ яваа"].filter(Boolean).join("; ");
    return onChange(person.rowId ? { action: "personNote", bookingId: booking.id, documentIds: [], personIds: person.rowIds, note: words } : { action: "person", id: newId(), bookingId: booking.id, person: typed, note: words }, `${nameOf(person)}: ээжтэйгээ яваа.`);
  };
  const line = linesOf(booking).find((item) => item.person.key === person.key);
  const insured = line?.state === "done" ? "Даатгуулсан" : line?.state === "sent" ? "Даатгалд илгээсэн" : "";
  const missing = !left && !person.documentIds.length && !person.passportNumber;
  const typed: PersonFields = { surname: person.surname, givenName: person.givenName, register: person.cyrillicRegister || person.register, passportNumber: person.passportNumber, birthDate: person.birthDate, expiryDate: person.expiryDate, sex: person.sex };
  async function saveNote() {
    if (note === null) return;
    if (note.trim() !== person.note) {
      const saved = person.documentIds.length || person.rowId
        ? await onChange({ action: "personNote", bookingId: booking.id, documentIds: person.documentIds, personIds: person.rowIds, note }, undefined, true)
        : await onChange({ action: "person", id: newId(), bookingId: booking.id, person: typed, note }, undefined, true);
      if (!saved) return;
    }
    // What was typed while it was being saved stays.
    setNote((now) => (now === note ? null : now));
  }
  const leave = () => onChange(person.documentIds.length || person.rowId
    ? { action: "passportPlace", bookingId: booking.id, documentIds: person.documentIds, personIds: person.rowIds, away: true }
    : { action: "person", id: newId(), bookingId: booking.id, person: typed, away: true }, `${nameOf(person)}: энэ аялалд явахгүй.`);
  return (
    <li className="text-ink">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cx("flex min-h-8 w-full items-start gap-1.5 px-1.5 py-1.5 text-left hover:bg-surface-sunken", missing && toneClass("pink"))}>
        <span className="w-5 shrink-0 text-[13px] tabular-nums">{number}.</span>
        <span className="min-w-0 flex-1">
          <span className="break-words text-[13px] font-semibold">{nameOf(person)}</span>
          <span className="block text-[12.5px] empty:hidden">{[ageOf(person, booking), consent?.settled && "Ээжтэйгээ яваа", insured, person.note].filter(Boolean).join(" · ")}</span>
          {issues.map((issue) => <span key={issue.text} className={cx("block text-[12.5px] font-semibold", issue.grave && !missing && "text-danger")}>{issue.text}</span>)}
        </span>
        <span aria-hidden="true" className={cx("mt-0.5 shrink-0", open && "rotate-90")}><Icons.chevronRight size={16} /></span>
      </button>
      {consent && !consent.settled && <div className="mb-1.5 ml-8 mr-1.5"><ConsentAlarm text={consent.text} busy={busy} onSettle={() => void withMother(true)} /></div>}
      {open && (
        <div className="space-y-2 bg-surface-sunken px-2.5 py-2">
          <div className="flex gap-3">
            <Photo url={person.photoUrl} name={nameOf(person)} />
            <div className="min-w-0 flex-1">
              {person.surname && person.givenName ? <><CopyRow label="Овог" value={person.surname} /><CopyRow label="Нэр" value={person.givenName} /></> : <CopyRow label="Овог нэр" value={person.name} />}
            </div>
          </div>
          <div>
            {person.cyrillicName && person.cyrillicName !== person.name && <CopyRow label="Гэрээнд" value={person.cyrillicName} />}
            <CopyRow label="Регистр" value={person.register} mono />
            {person.cyrillicRegister && person.cyrillicRegister !== person.register && <CopyRow label="Кирилл" value={person.cyrillicRegister} mono />}
            <CopyRow label="Паспорт" value={person.passportNumber} mono />
            <CopyRow label="Төрсөн" value={person.birthDate} mono />
            <CopyRow label="Дуусах" value={person.expiryDate} mono />
          </div>
          <Input dense label="Өрөө, вагон, тэмдэглэл" value={note ?? person.note} placeholder="2 ортой өрөө, купе…" onChange={(event) => setNote(event.target.value)} onBlur={() => void saveNote()} />
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <button type="button" className={link} disabled={busy} onClick={onEdit}>Засах</button>
            {consent?.settled && <button type="button" className={link} disabled={busy} onClick={() => void withMother(false)}>«Ээжтэйгээ яваа» буцаах</button>}
            {person.canReread && <button type="button" className={link} disabled={busy} title="AI зургийг нэг удаа дахин уншина" onClick={() => void onReread(person.documentIds[0])}>Зургаас дахин унших</button>}
            {!person.documentIds.length && person.rowId && !person.inContract
              ? <button type="button" className={link} disabled={busy} onClick={() => void onChange({ action: "removePerson", ids: person.rowIds }, `${nameOf(person)}: хаслаа.`)}>Хасах</button>
              : <button type="button" className={link} disabled={busy} onClick={() => void leave()}>Энэ аялалд явахгүй</button>}
          </div>
        </div>
      )}
    </li>
  );
}

/** «Зорчигчид»: whose passport is here, whose is missing, and what to copy into the land company's list. */
export function RegisterPeople({ booking, left, busy, onChange, onFind, onDownload, onInsure, onReread }: {
  booking: Booking;
  left: boolean;
  busy: boolean;
  onChange: Change;
  onFind: (search: string) => Promise<FoundPassport[] | null>;
  onDownload: () => void;
  onInsure: () => void;
  onReread: (documentId: number) => Promise<void>;
}) {
  const [editing, setEditing] = useState<Traveller | "new" | null>(null);
  const [showAway, setShowAway] = useState(false);
  const [copied, setCopied] = useState(false);
  const newIds = useRef(new Map<string, string>());
  const idOf = (key: string) => {
    if (!newIds.current.has(key)) newIds.current.set(key, crypto.randomUUID());
    return newIds.current.get(key)!;
  };
  const state = peopleState(booking);
  const [going, away, ask] = (["going", "away", "ask"] as const).map((status) => booking.people.filter((person) => person.status === status));
  const place = (person: Traveller, awayNow: boolean, done?: string) => onChange({ action: "passportPlace", bookingId: booking.id, documentIds: person.documentIds, personIds: person.rowIds, away: awayNow }, done);
  const unnamed = left ? 0 : state.missing - going.filter((person) => !person.documentIds.length && !person.passportNumber).length;

  return (
    <Section title="Зорчигчид" aside={!left && state.need > 0 && <span className={cx("rounded px-1.5 py-0.5", state.complete ? toneClass("green") : state.missing ? toneClass("pink") : toneClass("paleYellow"))}>Паспорт {state.passports} / {state.need}</span>}>
      {!left && !booking.senderId && state.missing > 0 && <p className="text-[13px] text-ink">Чат нь холбогдоогүй тул паспорт өөрөө орж ирэхгүй. «Хүн нэмэх» дээр дарж нэрээр нь хайна уу.</p>}
      {!left && state.extra > 0 && <p className="rounded-sm bg-warning-soft px-2.5 py-1.5 text-[13px] text-ink">Гэрээнд {state.need} хүн, энд {state.going} байна. Явахгүй хүнийг хасах, эсвэл гэрээний тоог засна уу.</p>}
      {ask.length > 0 && (
        <div className="space-y-2 rounded-sm bg-warning-soft px-2.5 py-1.5 text-[13px] text-ink">
          <p className="font-semibold">Эдгээр паспорт энэ аялалд хамаарах уу?</p>
          {ask.map((person) => (
            <div key={person.key} className="flex items-center gap-3">
              <Photo url={person.photoUrl} name={nameOf(person)} />
              <div className="min-w-0 flex-1"><p className="break-words font-semibold">{nameOf(person)}</p>
                <p className="flex gap-4"><button type="button" className={link} disabled={busy} onClick={() => void place(person, false)}>Явна</button><button type="button" className={link} disabled={busy} onClick={() => void place(person, true)}>Биш</button></p>
              </div>
            </div>
          ))}
        </div>
      )}
      {going.length > 0 && <ol className="divide-y divide-line border-y border-line">{going.map((person, index) => <Person key={person.key} person={person} newId={() => idOf(person.key)} booking={booking} number={index + 1} left={left} busy={busy} onChange={onChange} onReread={onReread} onEdit={() => setEditing(person)} />)}</ol>}
      {unnamed > 0 && <p className={cx("rounded-sm px-2.5 py-1.5 text-[13px] font-semibold text-ink", toneClass("pink"))}>{unnamed} хүний паспорт ирээгүй</p>}
      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant="secondary" onClick={() => setEditing("new")}><Icons.plus size={14} /> Хүн нэмэх</Button>
        {going.length > 0 && <Button size="xs" variant="secondary" title="Овог, нэр, регистр, паспорт, төрсөн, дуусах: Excel-д шууд буулгана" onClick={() => void copyText(sheetLines(booking.people)).then((done) => { if (done) { setCopied(true); window.setTimeout(() => setCopied(false), 1500); } })}>{copied ? <Icons.check size={14} /> : <Icons.copy size={14} />} {copied ? "Хуулагдлаа" : "Бүгдийг хуулах"}</Button>}
        {going.length > 0 && <Button size="xs" variant="secondary" onClick={onDownload}><Icons.download size={14} /> Excel</Button>}
        <PhotoCopy photos={going.filter((person) => person.photoUrl).map((person) => ({ url: person.photoUrl, name: nameOf(person) }))} />
        {!left && going.length > 0 && <Button size="xs" variant="secondary" onClick={onInsure}>Даатгал</Button>}
        {!left && <ArrivalPackButton booking={booking} />}
      </div>
      {away.length > 0 && (
        <div className="text-[13px] text-ink">
          <button type="button" className={link} aria-expanded={showAway} onClick={() => setShowAway(!showAway)}>Энэ аялалд явахгүй: {away.length}</button>
          {showAway && away.map((person) => <p key={person.key} className="mt-1 flex items-center justify-between gap-2"><span className="min-w-0 break-words">{nameOf(person)}</span><button type="button" className={cx(link, "shrink-0")} disabled={busy} onClick={() => void place(person, false)}>Буцаах</button></p>)}
        </div>
      )}
      {editing && <PersonDialog person={editing === "new" ? null : editing} newId={() => idOf(editing === "new" ? "new" : editing.key)} booking={booking} busy={busy} onChange={onChange} onFind={onFind} onClose={() => setEditing(null)} />}
    </Section>
  );
}

const FIELDS: Array<[keyof PersonFields, string, string]> = [["surname", "Овог", "text"], ["givenName", "Нэр", "text"], ["register", "Регистр", "text"], ["passportNumber", "Паспорт №", "text"], ["birthDate", "Төрсөн өдөр", "date"], ["expiryDate", "Паспорт дуусах өдөр", "date"]];
const EMPTY: PersonFields = { surname: "", givenName: "", register: "", passportNumber: "", birthDate: "", expiryDate: "", sex: "" };
const dateOr = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");

/** Adds somebody (a photo from another chat, or typed), or corrects what was read from a photo. */
function PersonDialog({ person, newId, booking, busy, onChange, onFind, onClose }: {
  person: Traveller | null; newId: () => string; booking: Booking; busy: boolean; onChange: Change; onFind: (search: string) => Promise<FoundPassport[] | null>; onClose: () => void;
}) {
  const [fields, setFields] = useState<PersonFields>(person ? { surname: person.givenName ? person.surname : "", givenName: person.givenName || person.name, register: (person.documentIds.length ? "" : person.cyrillicRegister) || person.register, passportNumber: person.passportNumber, birthDate: dateOr(person.birthDate), expiryDate: dateOr(person.expiryDate), sex: person.sex } : EMPTY);
  const [ownId] = useState(() => crypto.randomUUID());
  // The contract is where this number is written: another one here would be another person.
  const locked = person !== null && person.inContract && !person.documentIds.length;
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<FoundPassport[] | null>(null);
  const [error, setError] = useState("");
  const here = new Set(booking.people.filter((item) => item.status === "going").flatMap((item) => item.documentIds));

  async function save() {
    if (!fields.surname.trim() && !fields.givenName.trim()) return setError("Нэрийг нь бичнэ үү.");
    const documentId = person?.documentIds[0];
    if (await onChange(documentId ? { action: "passportFix", documentId, person: fields } : { action: "person", id: person ? person.rowId ?? newId() : ownId, bookingId: booking.id, person: fields }, "Хадгалагдлаа.")) onClose();
  }
  async function find() {
    if (search.trim().length < 3) return setError("Нэр, дугаарын 3-аас дээш үсэг бичнэ үү.");
    setError("");
    setFound(await onFind(search));
  }
  return (
    <Modal open onClose={onClose} title={person ? "Зорчигчийн мэдээлэл засах" : "Хүн нэмэх"} description={person?.documentIds.length ? "Паспортын зургийн уншилтыг засна. «Ирсэн зургууд» дээр ч мөн адил засагдана." : undefined}
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Болих</Button><Button loading={busy} onClick={() => void save()}>{person ? "Хадгалах" : "Гараар бичсэнийг нэмэх"}</Button></div>}>
      <div className="space-y-4 text-ink">
        {!person && (
          <div className="space-y-2">
            <form className="flex items-end gap-2" onSubmit={(event) => { event.preventDefault(); void find(); }}>
              <span className="min-w-0 flex-1"><Input label="Чатаар ирсэн паспортоос хайх" placeholder="BOLD, E1234567, чатны нэр…" value={search} onChange={(event) => setSearch(event.target.value)} /></span>
              <Button type="submit" variant="secondary">Хайх</Button>
            </form>
            {found?.length === 0 && <p className="text-sm">Олдсонгүй. Паспортынх шиг латинаар бичиж үзнэ үү, эсвэл доор гараар бичнэ үү.</p>}
            {found && found.length > 0 && <ul className="scroll-area max-h-72 space-y-2 overflow-y-auto">{found.map((item) => (
              <li key={item.documentId} className="flex items-center gap-3 rounded-lg border border-line-strong p-2">
                <Photo url={item.photoUrl} name={item.name} />
                <span className="min-w-0 flex-1 text-sm"><strong className="block break-words">{item.name || "Нэр уншигдаагүй"}</strong>{[item.register, item.passportNumber].filter(Boolean).join(" · ")}<span className="block">{item.senderName}, {item.receivedOn}</span></span>
                {here.has(item.documentId) ? <span className="text-sm font-semibold">Нэмсэн</span> : <IconButton label={`${item.name} нэмэх`} disabled={busy} onClick={() => void onChange({ action: "passportPlace", bookingId: booking.id, documentIds: [item.documentId], away: false }, `${item.name || "Паспорт"} нэмэгдлээ.`)}><Icons.plus size={18} /></IconButton>}
              </li>
            ))}</ul>}
          </div>
        )}
        {person?.photoUrl && <Photo url={person.photoUrl} name={nameOf(person)} />}
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map(([key, label, type]) => <Input key={key} label={label} type={type} value={fields[key]} disabled={locked && key === "register"} hint={locked && key === "register" ? "Регистрийг гэрээн дээр нь засна." : undefined} onChange={(event) => { setFields({ ...fields, [key]: event.target.value }); setError(""); }} />)}
        </div>
        {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      </div>
    </Modal>
  );
}
