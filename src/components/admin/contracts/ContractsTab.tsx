import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, cx, IconButton, Icons, Input, Modal, Spinner, useToast } from "@/components/ui";
import { checkAges, countsByAge, departureDay, type ContractPassport } from "@/lib/contracts/ages";
import { touristLine, type FillDraft, type FillTraveller } from "@/lib/contracts/draft";
import type { ContractFares, ContractTripOption } from "@/lib/contracts/fares";
import { autoTitle, autoTitleOwner, changeField, fileNameOf, formatMoney, newContractForm, patchForm, savedAuto, type ContractForm } from "@/lib/contracts/form";
import { contractNumberOf, EMPTY_SETTINGS, type ConsentChoice, type ContractData, type ContractField, type ContractRecord, type ContractSettings } from "@/lib/contracts/types";
import { ageWarning, ContractAges } from "./ContractAges";
import { ContractFillDialog, ContractReview, CustomerPicker, openFlags, type FillCustomer, type Review } from "./ContractFill";
import { ContractFormPanel, TripPicker, type TripChoice } from "./ContractFormPanel";
import { ContractSendDialog } from "./ContractSendDialog";
import { ContractPaper, ContractPrintCopy } from "./ContractPaper";
import { ContractSettingsDialog } from "./ContractSettingsDialog";

type NextNumber = { prefix: string; suffix: string };
type Open = {
  id: string | null;
  title: string;
  senderId: string | null;
  customerName: string;
  form: ContractForm;
  trip: TripChoice | null;
  review: Review | null;
  /** Nobody has typed a headcount yet: it follows the ages that are known. */
  autoCounts: boolean;
  /** Something typed since the last save. */
  dirty: boolean;
};
type NumberTaken = { number: string; takenBy: string; next: string };

const blank = (number: NextNumber): Open => ({ id: null, title: "", senderId: null, customerName: "", form: newContractForm(number), trip: null, review: null, autoCounts: true, dirty: false });

// The contract being written stays while staff look something up in another tab. In memory only: it holds personal data.
let kept: Open | null = null;

const when = (iso: string) => new Date(iso).toLocaleString("mn-MN", { timeZone: "Asia/Ulaanbaatar", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

/** The fares of the picked day, as form fields. A line the trip has no fare for keeps what staff typed. */
function farePatch(fares: ContractFares): Partial<ContractData> {
  const { adult, child, smallChild, infant } = fares.tiers;
  return {
    ...(adult && { adultPrice: formatMoney(adult.amount) }), ...(child && { childPrice: formatMoney(child.amount) }),
    ...(smallChild && { smallChildPrice: formatMoney(smallChild.amount) }), ...(infant && { infantPrice: formatMoney(infant.amount) }),
  };
}

const COUNT_FIELDS: ReadonlySet<ContractField> = new Set<ContractField>(["adultCount", "childCount", "smallChildCount", "infantCount"]);
/** A headcount nobody typed follows the people whose age is known. */
const recount = (open: Open, passports: ContractPassport[], fares: ContractFares | null): Open => {
  const counts = open.autoCounts ? countsByAge(open.form.data, passports, fares) : null;
  return counts ? { ...open, form: patchForm(open.form, counts) } : open;
};

/** The trip on sale a saved contract is for: the same name and departure day, when only one fits. */
function tripOf(data: ContractData, trips: ContractTripOption[]): TripChoice | null {
  const date = departureDay(data);
  const found = trips.filter((trip) => trip.name.toLowerCase() === data.tripDestination.trim().toLowerCase() && trip.dates.some((day) => day.date === date));
  return found.length === 1 ? { tripId: found[0].id, date, hotel: null, package: null } : null;
}
const NO_PASSPORTS: ContractPassport[] = [];

export function ContractsTab({ apiFetch, startFrom, onStarted, openId, onOpened }: {
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Opened from a customer's passports («Гэрээ үүсгэх»). */
  startFrom: FillCustomer | null;
  onStarted: () => void;
  /** Opened from «Бүртгэл». */
  openId: string | null;
  onOpened: () => void;
}) {
  const toast = useToast();
  const [panel, setPanel] = useState<"list" | "form">(kept ? "form" : "list");
  const [contracts, setContracts] = useState<ContractRecord[] | null>(null);
  const [search, setSearch] = useState("");
  const [nextNumber, setNextNumber] = useState<NextNumber | null>(null);
  const [settings, setSettings] = useState<ContractSettings | null>(null);
  const [trips, setTrips] = useState<ContractTripOption[] | null>(null);
  const [tripsFailed, setTripsFailed] = useState(false);
  const [fares, setFares] = useState<ContractFares | null>(null);
  const [open, setOpen] = useState<Open | null>(kept);
  const [saving, setSaving] = useState(false);
  const [numberTaken, setNumberTaken] = useState<NumberTaken | null>(null);
  const [filling, setFilling] = useState<{ preset: FillCustomer | null } | null>(startFrom ? { preset: startFrom } : null);
  const [sending, setSending] = useState<ContractRecord | null>(null);
  const [editingSettings, setEditingSettings] = useState(false);
  const [removed, setRemoved] = useState<ContractRecord | null>(null);
  const [loadError, setLoadError] = useState("");
  const [choosingCustomer, setChoosingCustomer] = useState(false);
  const [sent, setSent] = useState<{ senderId: string; passports: ContractPassport[] } | null>(null);
  /** One more each time a contract is opened: its trip and fares are looked up once. */
  const [shown, setShown] = useState(1);
  const lookedUp = useRef(0);
  const fareRequest = useRef(0);
  const panelBox = useRef<HTMLDivElement>(null);
  const listRequest = useRef(0);

  const call = useCallback(async <T,>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; json: T & { error?: string } }> => {
    const response = await apiFetch(url, init?.body ? { ...init, headers: { "Content-Type": "application/json" } } : init);
    return { ok: response.ok, status: response.status, json: (await response.json().catch(() => ({}))) as T & { error?: string } };
  }, [apiFetch]);

  const loadList = useCallback(async (query: string) => {
    const request = ++listRequest.current;
    try {
      const { ok, json } = await call<{ contracts?: ContractRecord[]; nextNumber?: NextNumber }>(`/api/admin/contracts?q=${encodeURIComponent(query)}`);
      if (request !== listRequest.current) return;
      if (!ok) throw new Error(json.error);
      setContracts(json.contracts ?? []);
      if (json.nextNumber) setNextNumber(json.nextNumber);
      setLoadError("");
    } catch (error) {
      if (request === listRequest.current) setLoadError((error instanceof Error && error.message) || "Гэрээнүүдийг ачаалж чадсангүй.");
    }
  }, [call]);

  const loadTrips = useCallback(async () => {
    setTripsFailed(false);
    const result = await call<{ trips?: ContractTripOption[] }>("/api/admin/contract-trips").catch(() => null);
    if (result?.ok && result.json.trips) setTrips(result.json.trips);
    else setTripsFailed(true);
  }, [call]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadList(search), search ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [loadList, search]);

  useEffect(() => {
    let live = true;
    call<{ settings?: ContractSettings }>("/api/admin/contracts?settings=1")
      .then(({ ok, json }) => { if (live) { if (ok && json.settings) setSettings(json.settings); else setLoadError(json.error || "Тохиргоог ачаалж чадсангүй."); } })
      .catch(() => { if (live) setLoadError("Холболт тасарлаа. Хуудсыг дахин ачаална уу."); });
    call<{ trips?: ContractTripOption[] }>("/api/admin/contract-trips")
      .then(({ ok, json }) => { if (live) { if (ok && json.trips) setTrips(json.trips); else setTripsFailed(true); } })
      .catch(() => { if (live) setTripsFailed(true); });
    return () => { live = false; };
  }, [call]);

  useEffect(() => { kept = open; }, [open]);

  const senderId = open?.senderId ?? null;
  const passports = sent && sent.senderId === senderId ? sent.passports : NO_PASSPORTS;
  useEffect(() => {
    if (!senderId) return;
    let live = true;
    call<{ passports?: ContractPassport[] }>(`/api/admin/contract-fill?passportsOf=${encodeURIComponent(senderId)}`)
      .then(({ ok, json }) => { if (live && ok && json.passports) setSent({ senderId, passports: json.passports }); })
      .catch(() => null);
    return () => { live = false; };
  }, [call, senderId]);
  useEffect(() => { if (startFrom) onStarted(); }, [startFrom, onStarted]);
  const dirty = Boolean(open?.dirty);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const title = open ? open.title.trim() || autoTitle(open.form.data, open.customerName) : "";

  // The browser names the PDF after the page's title, however printing was started (button or Ctrl+P).
  const fileName = fileNameOf(title);
  useEffect(() => {
    if (!open) return;
    let before = "";
    const start = () => { before = document.title; document.title = fileName; };
    const end = () => { if (before) document.title = before; };
    window.addEventListener("beforeprint", start);
    window.addEventListener("afterprint", end);
    return () => { window.removeEventListener("beforeprint", start); window.removeEventListener("afterprint", end); };
  }, [open, fileName]);

  const edit = useCallback((change: (current: Open) => Open) => setOpen((current) => (current ? { ...change(current), dirty: true } : current)), []);
  const onField = useCallback((field: ContractField, value: string) => edit((current) => {
    const next = { ...current, autoCounts: current.autoCounts && !COUNT_FIELDS.has(field), form: changeField(current.form, field, value) };
    return recount(next, passports, fares);
  }), [edit, passports, fares]);
  const onConsent = useCallback((socialConsent: ConsentChoice) => edit((current) => ({ ...current, form: patchForm(current.form, { socialConsent }) })), [edit]);

  const mayLeave = () => !open?.dirty || window.confirm("Хадгалаагүй өөрчлөлт байна. Хадгалахгүйгээр үргэлжлүүлэх үү?");

  function show(next: Open) {
    fareRequest.current += 1;
    setFares(null);
    setOpen(next);
    setPanel("form");
    setShown((count) => count + 1);
    // From the top: a list scrolled far down must not open a contract with its checks out of sight.
    window.requestAnimationFrame(() => panelBox.current?.scrollTo(0, 0));
  }

  function startNew() {
    if (nextNumber && mayLeave()) show(blank(nextNumber));
  }

  function openContract(contract: ContractRecord) {
    if (contract.id !== open?.id && !mayLeave()) return;
    if (contract.id === open?.id && open.dirty) return setPanel("form");
    // A title nobody changed by hand keeps following the contract (it is the PDF's name).
    const owner = autoTitleOwner(contract.title, contract.data);
    show({ id: contract.id, title: owner === null ? contract.title : "", senderId: contract.senderId, customerName: owner ?? "", form: { data: contract.data, auto: savedAuto(contract.data) }, trip: null, review: null, autoCounts: false, dirty: false });
  }

  useEffect(() => {
    if (!openId || !contracts) return;
    const wanted = contracts.find((contract) => contract.id === openId);
    onOpened();
    if (wanted) openContract(wanted); else toast.error("Энэ гэрээ олдсонгүй.");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- openContract is made again on every render
  }, [openId, contracts, onOpened, toast]);

  const loadFares = useCallback(async (choice: TripChoice): Promise<ContractFares | null> => {
    const request = ++fareRequest.current;
    setFares(null);
    if (!choice.date) return null;
    const query = new URLSearchParams({ tripId: choice.tripId, date: choice.date, ...(choice.hotel && { hotel: choice.hotel }), ...(choice.package && { package: choice.package }) });
    const result = await call<{ fares?: ContractFares }>(`/api/admin/contract-trips?${query}`).catch(() => null);
    if (request !== fareRequest.current) return null;
    if (!result?.ok || !result.json.fares) { toast.error("Энэ өдрийн үнийг уншиж чадсангүй. Гараар бичиж болно."); return null; }
    setFares(result.json.fares);
    return result.json.fares;
  }, [call, toast]);

  // The fares and ages of the contract just opened: for the age check only, nothing on the paper changes.
  useEffect(() => {
    if (!trips || !open || lookedUp.current === shown) return;
    lookedUp.current = shown;
    const choice = open.trip ?? tripOf(open.form.data, trips);
    if (!choice?.date) return;
    const timer = window.setTimeout(() => {
      if (!open.trip) setOpen((current) => (current && current.id === open.id && !current.trip ? { ...current, trip: choice } : current));
      void loadFares(choice);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [trips, open, shown, loadFares]);

  async function pickTrip(choice: TripChoice | null) {
    if (!choice) { fareRequest.current += 1; setFares(null); return edit((current) => ({ ...current, trip: null })); }
    const trip = trips?.find((option) => option.id === choice.tripId);
    const [tripYear, tripMonth, tripDay] = choice.date?.split("-") ?? [];
    // Only the hotel was chosen after a chat was read, or in a saved contract: a price already agreed stays, empty ones are filled.
    const sameDay = open?.trip?.tripId === choice.tripId && open.trip.date === choice.date;
    const keepPromised = Boolean(sameDay && (open?.review || (open?.id && !open.trip?.hotel && !open.trip?.package)));
    edit((current) => ({
      ...current, trip: choice,
      // A saved contract opens with nothing automatic; a trip picked in it must still carry the total and the term along.
      form: patchForm(current.form, { ...(trip && { tripDestination: trip.name }), ...(choice.date && { tripYear, tripMonth: String(Number(tripMonth)), tripDay: String(Number(tripDay)) }) }, { total: true, end: true, duration: true }),
    }));
    const dayFares = await loadFares(choice);
    if (dayFares) edit((current) => {
      const prices = Object.entries(farePatch(dayFares)).filter(([field]) => !keepPromised || !current.form.data[field as ContractField].trim());
      return recount({ ...current, form: patchForm(current.form, Object.fromEntries(prices)) }, passports, dayFares);
    });
  }

  function applyDraft(draft: FillDraft, customer: FillCustomer) {
    if (!nextNumber) return;
    const fresh = blank(nextNumber);
    show({
      ...fresh, senderId: customer.senderId, customerName: draft.customerName || customer.name, trip: draft.trip, autoCounts: false, dirty: true,
      form: patchForm(fresh.form, draft.patch),
      review: { flags: draft.flags.map((flag) => ({ ...flag, done: false })), travellers: draft.travellers },
    });
    setFilling(null);
  }

  const changeTravellers = (travellers: FillTraveller[]) => edit((current) => {
    const gone = (current.review?.travellers ?? []).flatMap(({ documentId }) => (documentId && !travellers.some((person) => person.documentId === documentId) ? [documentId] : []));
    const notTravelling = [...current.form.data.notTravelling.split(",").filter(Boolean), ...gone].join(",");
    return { ...current, review: current.review && { ...current.review, travellers }, form: patchForm(current.form, { touristName: touristLine(travellers), notTravelling }, { signer: true }) };
  });

  const ages = useMemo(() => (open ? checkAges(open.form.data, passports, fares) : null), [open, passports, fares]);
  const ageText = ageWarning(ages);
  const fixCounts = () => { if (ages?.fix) edit((current) => ({ ...current, autoCounts: false, form: patchForm(current.form, ages.fix!) })); };
  const leaveOut = (documentId: number) => edit((current) => recount({ ...current, form: patchForm(current.form, { notTravelling: [...current.form.data.notTravelling.split(",").filter(Boolean), documentId].join(",") }) }, passports, fares));

  function chooseCustomer(customer: FillCustomer) {
    setChoosingCustomer(false);
    edit((current) => ({ ...current, senderId: customer.senderId, customerName: customer.name, form: current.senderId === customer.senderId ? current.form : patchForm(current.form, { notTravelling: "" }) }));
  }

  /** The saved contract, or null when it was not saved (staff are told why). */
  async function save(options: { keepNumber?: boolean; suffix?: string } = {}): Promise<ContractRecord | null> {
    if (!open || saving) return null;
    const form = options.suffix ? patchForm(open.form, { contractNumberSuffix: options.suffix }) : open.form;
    const { id, senderId } = open;
    setNumberTaken(null);
    setSaving(true);
    try {
      const { ok, json } = await call<{ contract?: ContractRecord; numberTaken?: NumberTaken }>("/api/admin/contracts", {
        method: "POST", body: JSON.stringify({ id, title, senderId, data: form.data, keepNumber: options.keepNumber === true }),
      });
      if (json.numberTaken) { setNumberTaken(json.numberTaken); return null; }
      if (!ok || !json.contract) throw new Error(json.error);
      const saved = json.contract;
      // Anything typed while the save was on its way stays on screen and still counts as unsaved.
      setOpen((current) => current && current.form === open.form
        ? { ...current, id: saved.id, form: { ...form, data: saved.data }, dirty: false }
        : current && { ...current, id: saved.id });
      toast.success("Гэрээ хадгалагдлаа.");
      void loadList(search);
      return saved;
    } catch (error) {
      toast.error((error instanceof Error && error.message) || "Хадгалж чадсангүй. Дахин оролдоно уу.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function remove(contract: ContractRecord) {
    if (!window.confirm(`«${contract.title}» гэрээг устгах уу?`)) return;
    const result = await call<object>(`/api/admin/contracts?id=${contract.id}`, { method: "DELETE" }).catch(() => null);
    if (!result?.ok) return toast.error("Устгаж чадсангүй.");
    setRemoved(contract);
    if (open?.id === contract.id) setOpen(null);
    void loadList(search);
  }

  async function restore(contract: ContractRecord) {
    const result = await call<object>("/api/admin/contracts", { method: "PATCH", body: JSON.stringify({ id: contract.id, restore: true }) }).catch(() => null);
    if (!result?.ok) return toast.error("Сэргээж чадсангүй.");
    setRemoved(null);
    toast.success("Гэрээ сэргээгдлээ.");
    void loadList(search);
  }

  const unchecked = openFlags(open?.review ?? null);
  const ready = Boolean(settings?.organizer.companyName && settings.organizer.signerName);
  const mayExport = () => {
    if (!ready) { toast.error("Эхлээд «Манай талын мэдээлэл»-ийг бөглөнө үү."); return false; }
    const left = [ageText, unchecked.length ? `Шалгаагүй ${unchecked.length} зүйл үлдсэн байна.` : ""].filter(Boolean).join("\n\n");
    return !left || window.confirm(`${left}\n\nТэгсэн ч файл болгох уу?`);
  };

  function printPdf() {
    if (mayExport()) window.print();
  }

  /** What the customer gets is what is saved, so it is saved first. */
  async function startSending() {
    if (!open) return;
    if (!ready) return toast.error("Эхлээд «Манай талын мэдээлэл»-ийг бөглөнө үү.");
    const saved = open.id && !open.dirty ? contracts?.find((contract) => contract.id === open.id) ?? null : null;
    const contract = saved ?? await save();
    if (contract) setSending(contract);
  }

  async function downloadWord() {
    if (!open || !settings || !mayExport()) return;
    try {
      const { buildContractDocx } = await import("@/lib/contracts/docx");
      const url = URL.createObjectURL(await buildContractDocx(open.form.data, settings.organizer));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${fileName}.docx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      toast.error("Word файл үүсгэж чадсангүй.");
    }
  }

  async function saveSettings(next: ContractSettings): Promise<string | null> {
    const result = await call<{ settings?: ContractSettings }>("/api/admin/contracts", { method: "POST", body: JSON.stringify({ settings: next }) }).catch(() => null);
    if (!result?.ok || !result.json.settings) return result?.json.error || "Хадгалж чадсангүй.";
    setSettings(result.json.settings);
    toast.success("Тохиргоо хадгалагдлаа.");
    void loadList(search);
    return null;
  }

  const flagged = useMemo(() => new Set<ContractField>([
    ...(open?.review?.flags ?? []).flatMap((flag) => (flag.field && !flag.done ? [flag.field] : [])),
    ...(ages?.fix ? [...COUNT_FIELDS].filter((field) => field in ages.fix! && ages.fix![field] !== open?.form.data[field].trim()) : []),
  ]), [open, ages]);

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <aside className="flex min-h-0 shrink-0 flex-col border-b border-line bg-surface max-lg:max-h-[55vh] lg:w-[23rem] lg:border-b-0 lg:border-r">
        <div className="space-y-2 border-b border-line p-3">
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" onClick={() => setFilling({ preset: null })} disabled={!nextNumber}><Icons.ai size={15} /> Чатаас бөглөх</Button>
            <Button size="sm" variant="secondary" onClick={startNew} disabled={!nextNumber}><Icons.plus size={15} /> Шинэ гэрээ</Button>
          </div>
          <div className="flex items-center gap-2">
            <div role="tablist" className="grid flex-1 grid-cols-2 rounded-md border border-line-strong bg-surface-sunken p-0.5">
              {([["list", "Гэрээнүүд"], ["form", "Бөглөх"]] as const).map(([key, label]) => (
                <button key={key} type="button" role="tab" aria-selected={panel === key} disabled={key === "form" && !open} onClick={() => setPanel(key)}
                  className={cx("rounded-[6px] py-1.5 text-[13px] font-semibold text-ink disabled:opacity-50", panel === key && "bg-surface shadow-xs")}>
                  {label}{key === "form" && unchecked.length > 0 && <span className="ml-1.5 rounded-full bg-warning px-1.5 text-[11px] text-white">{unchecked.length}</span>}
                </button>
              ))}
            </div>
            <IconButton label="Манай талын мэдээлэл, гарын үсэг, тамга" onClick={() => setEditingSettings(true)} disabled={!settings}><Icons.settings size={17} /></IconButton>
          </div>
        </div>

        <div ref={panelBox} className="scroll-area min-h-0 flex-1 overflow-y-auto">
          {panel === "form" && open ? (
            <>
              {open.review && <ContractReview review={open.review} onFlags={(flags) => setOpen((current) => current && { ...current, review: current.review && { ...current.review, flags } })} onTravellers={changeTravellers} onClose={() => setOpen((current) => current && { ...current, review: null })} />}
              <ContractFormPanel
                form={open.form} flagged={flagged} fares={fares} onChange={onField} onConsent={onConsent}
                onAutoTotal={() => edit((current) => ({ ...current, form: patchForm(current.form, {}, { total: true }) }))}
                customer={
                  <div className="flex items-center justify-between gap-2 text-[13px] text-ink">
                    <span className="min-w-0 truncate">{open.senderId ? <strong className="text-sm">{open.customerName || "Сонгосон"}</strong> : "Сонговол нэр нь гэрээний нэрэнд орж, паспортын нас шалгагдана."}</span>
                    <button type="button" className="shrink-0 font-semibold text-brand underline" onClick={() => setChoosingCustomer(true)}>{open.senderId ? "Солих" : "Сонгох"}</button>
                  </div>
                }
                ages={ages && <ContractAges check={ages} counted={open.autoCounts && ages.people.some((person) => person.source === "passport" && person.months !== null)} onRemove={leaveOut} onFix={fixCounts} />}
                picker={<TripPicker trips={trips} failed={tripsFailed} choice={open.trip} fares={fares} onPick={(choice) => void pickTrip(choice)} onRetry={() => void loadTrips()} />}
              />
            </>
          ) : (
            <div className="space-y-2 p-3">
              <Input aria-label="Гэрээ хайх" placeholder="Нэр, дугаар, утас, регистрээр хайх…" value={search} onChange={(event) => setSearch(event.target.value)} />
              {removed && (
                <p className="flex items-center justify-between gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-ink"><span className="truncate">Устгалаа: {removed.title}</span><button type="button" className="shrink-0 font-semibold text-brand underline" onClick={() => void restore(removed)}>Буцаах</button></p>
              )}
              {loadError && <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">{loadError} <button type="button" className="font-semibold underline" onClick={() => void loadList(search)}>Дахин</button></p>}
              {!contracts && !loadError && <div className="flex justify-center py-8"><Spinner className="h-6 w-6 text-brand" /></div>}
              {contracts?.map((contract) => (
                <div key={contract.id} className={cx("flex items-start rounded-lg border", contract.id === open?.id ? "border-brand bg-brand-soft" : "border-line bg-surface hover:border-brand")}>
                  <button type="button" onClick={() => openContract(contract)} className="min-w-0 flex-1 px-3 py-2 text-left text-ink">
                    <span className="block break-words text-[13.5px] font-semibold leading-snug">{contract.title}</span>
                    <span className="mt-0.5 block text-[13px]">{contract.contractNumber} · {when(contract.updatedAt)}</span>
                    {contract.sent && <span className="mt-0.5 block text-[13px] font-semibold text-brand">{contract.sent.status === "unknown" ? "Илгээсэн эсэх тодорхойгүй" : "Илгээсэн"} · {when(contract.sent.at)}</span>}
                  </button>
                  <button type="button" aria-label={`Устгах: ${contract.title}`} title="Устгах" onClick={() => void remove(contract)} className="m-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink hover:bg-danger-soft hover:text-danger"><Icons.trash size={14} /></button>
                </div>
              ))}
              {contracts && !contracts.length && <p className="py-6 text-center text-sm text-ink">{search ? "Ийм гэрээ олдсонгүй." : "Хадгалсан гэрээ алга."}</p>}
            </div>
          )}
        </div>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {open ? (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
              <input aria-label="Гэрээний нэр (PDF-ийн нэр болно)" title="Гэрээний нэр: PDF, Word файл энэ нэрээр хадгалагдана" value={open.title} placeholder={title} onChange={(event) => { const { value } = event.target; edit((current) => ({ ...current, title: value })); }}
                className="h-10 min-w-48 flex-1 rounded-md border border-transparent bg-transparent px-2 text-[15px] font-semibold text-ink placeholder:text-ink! hover:border-line-strong focus:border-brand" />
              {open.dirty && <span className="text-[13px] font-medium text-warning">Хадгалаагүй</span>}
              <Button size="sm" onClick={() => void save()} loading={saving}>Хадгалах</Button>
              <Button size="sm" variant="secondary" onClick={() => void startSending()} disabled={saving}><Icons.send size={15} /> Чатаар илгээх</Button>
              <Button size="sm" variant="secondary" onClick={printPdf}><Icons.download size={15} /> PDF</Button>
              <Button size="sm" variant="secondary" onClick={() => void downloadWord()}><Icons.download size={15} /> Word</Button>
            </div>
            {ageText && (
              <div className={cx("flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-2.5 text-sm text-ink", ages?.result === "wrong" ? "bg-danger-soft" : "bg-warning-soft")}>
                <Icons.alert size={16} className="shrink-0" />
                <p className="min-w-0 flex-1 font-medium">{ageText}</p>
                {ages?.fix && <Button size="sm" onClick={fixCounts}>Засах</Button>}
                {!ages?.fix && panel !== "form" && <Button size="sm" variant="secondary" onClick={() => setPanel("form")}>Нас бичих</Button>}
              </div>
            )}
            <div className="scroll-area min-h-0 flex-1 overflow-auto bg-surface-sunken p-5">
              {settings ? (
                <>
                  {!ready && <p className="mb-3 rounded-lg bg-warning-soft px-3 py-2 text-sm text-ink">Манай талын мэдээлэл хоосон байна. Тохиргоо (араа) дээр дарж бөглөнө үү.</p>}
                  <ContractPaper data={open.form.data} settings={settings} onChange={onField} onConsent={onConsent} />
                  <ContractPrintCopy data={open.form.data} settings={settings} />
                </>
              ) : <div className="flex justify-center py-16"><Spinner className="h-7 w-7 text-brand" /></div>}
            </div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <p className="max-w-md text-[15px] text-ink">Хэрэглэгчийн чатаас гэрээг бөглүүлэх, эсвэл аялал, өдрөө сонгоод гараар бичнэ үү. Хадгалсан гэрээг зүүн талаас нээнэ.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={() => setFilling({ preset: null })} disabled={!nextNumber}><Icons.ai size={16} /> Чатаас бөглөх</Button>
              <Button variant="secondary" onClick={startNew} disabled={!nextNumber}><Icons.plus size={16} /> Шинэ гэрээ</Button>
            </div>
          </div>
        )}
      </section>

      {filling && nextNumber && <ContractFillDialog apiFetch={apiFetch} preset={filling.preset} onClose={() => setFilling(null)} onDraft={(draft, customer) => { if (mayLeave()) applyDraft(draft, customer); else setFilling(null); }} />}
      {sending && settings && (
        <ContractSendDialog
          apiFetch={apiFetch} contract={sending} note={settings.sendNote} unchecked={unchecked.length} ageWarning={ageText}
          onClose={() => setSending(null)}
          onSent={(text) => { setSending(null); toast.success(text); void loadList(search); }}
          onChanged={() => void loadList(search)}
        />
      )}
      <Modal open={choosingCustomer} onClose={() => setChoosingCustomer(false)} title="Facebook хэрэглэгч" description="Нэр нь гэрээ, файлын нэрийн эхэнд орно. Явуулсан паспортоор нь нас шалгана.">
        {choosingCustomer && <CustomerPicker apiFetch={apiFetch} chosen={open?.senderId ?? null} onChoose={chooseCustomer} />}
      </Modal>
      {editingSettings && <ContractSettingsDialog settings={settings ?? EMPTY_SETTINGS} onSave={saveSettings} onClose={() => setEditingSettings(false)} />}
      <Modal
        open={Boolean(numberTaken)}
        onClose={() => setNumberTaken(null)}
        title={`${numberTaken?.number ?? ""} дугаар өөр гэрээнд байна`}
        description={numberTaken ? `«${numberTaken.takenBy}»` : undefined}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => void save({ keepNumber: true })}>Энэ дугаараар үлдээх</Button>
            <Button onClick={() => void save({ suffix: numberTaken?.next })}>{numberTaken?.next} дугаар авах</Button>
          </div>
        }
      >
        <p className="text-sm text-ink">Хоёр гэрээ нэг дугаартай болохоос сэргийлж зогсоолоо. Дараагийн сул дугаар: <strong>{open ? contractNumberOf({ ...open.form.data, contractNumberSuffix: numberTaken?.next ?? "" }) : ""}</strong>.</p>
      </Modal>
    </div>
  );
}
