import { useRef, useState } from "react";
import { mediaUrl, uploadEndpoint } from "@/lib/mediaHost";
import { Badge, Button, Card, Icons, Spinner, Switch, Textarea, cx, useToast } from "@/components/ui";
import type { ControlState, PageControlState, TravelBotSettings } from "@/lib/adminTypes";
import { SectionHeading } from "./AdminShared";
import { ContactInfoCard } from "./ContactInfoCard";
import { contactSettingsOf } from "@/lib/contactReplies";
import { ensureOk, formatTime } from "@/lib/adminUtils";

function greetingEnabled(settings: TravelBotSettings | null): boolean {
  const g = (settings?.extra as Record<string, unknown>)?.greeting;
  if (!g || typeof g !== "object") return true;
  return (g as Record<string, unknown>).enabled !== false;
}

function seasonsEnabled(settings: TravelBotSettings | null): boolean {
  return (settings?.extra as Record<string, unknown>)?.seasons_enabled !== false;
}

function goodbyeEnabled(settings: TravelBotSettings | null): boolean {
  const g = (settings?.extra as Record<string, unknown>)?.goodbye;
  if (!g || typeof g !== "object") return true;
  return (g as Record<string, unknown>).enabled !== false;
}

// Default OFF (opt-in), unlike the toggles above — turning it on changes what
// the bot says, so an admin must deliberately switch it on.
function mimicMyselfEnabled(settings: TravelBotSettings | null): boolean {
  return (settings?.extra as Record<string, unknown>)?.mimic_myself_enabled === true;
}

function reminderEnabled(settings: TravelBotSettings | null): boolean {
  return (settings?.extra as Record<string, unknown>)?.reminder_enabled !== false;
}

function reminderText(settings: TravelBotSettings | null): string {
  const v = (settings?.extra as Record<string, unknown>)?.reminder_text;
  return typeof v === "string" ? v : "";
}

function reminderPhotoUrl(settings: TravelBotSettings | null): string {
  const v = (settings?.extra as Record<string, unknown>)?.reminder_photo_url;
  return typeof v === "string" ? v : "";
}

/** The bot's switches: how it answers, what it sends by itself, and which page is stopped. On «Тохиргоо». */
export function BotSettings({ control, settings, pageControls, pauseReason, setPauseReason, busyKey, apiFetch, onPauseAction, onSettingsChanged }: {
  control: ControlState | null;
  settings: TravelBotSettings | null;
  pageControls: PageControlState[];
  pauseReason: string;
  setPauseReason: (value: string) => void;
  busyKey: string;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onPauseAction: (action: "page_pause" | "page_resume" | "photo_only_enable" | "photo_only_disable", pageId?: string) => void;
  onSettingsChanged: () => void;
}) {
  const stopped = pageControls.some((page) => page.bot_paused);
  return (
    <details open={stopped || undefined} className="group rounded-xl border border-line bg-surface shadow-sm">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block font-semibold text-ink">Ботын ажиллагаа</span>
          <span className="mt-0.5 block text-sm text-ink">Ботыг бүхэлд нь зогсоох, хариулах горим, мэндчилгээ, утасны дугаар.</span>
        </span>
        <Icons.chevronRight className="shrink-0 text-ink transition-transform group-open:rotate-90" />
      </summary>
      <div className="space-y-3 border-t border-line p-3 sm:p-4">
      <Card className="p-4">
        <SectionHeading
          title="Зөвхөн зураг горим"
          description="Идэвхтэй үед бот ямар ч текст хариулт илгээхгүй. Харин тодорхой аялал асуувал тухайн аяллын зургуудыг дуугүйхэн илгээнэ. Зураггүй аяллыг асуувал бот огт хариулахгүй."
        />
        <div className="mt-3 flex items-center gap-3">
          <Switch
            checked={Boolean(control?.photo_only)}
            disabled={busyKey === "photo_only_enable" || busyKey === "photo_only_disable"}
            onChange={() =>
              onPauseAction(control?.photo_only ? "photo_only_disable" : "photo_only_enable")
            }
            label={control?.photo_only ? "Унтраах" : "Асаах"}
            activeClass="bg-warning"
          />
          <span className={cx("text-sm font-medium", control?.photo_only ? "text-warning" : "text-ink-muted")}>
            {control?.photo_only ? "Зөвхөн зураг горим идэвхтэй" : "Унтарсан — бот хэвийн хариулж байна"}
          </span>
        </div>
      </Card>

      <QuickToggleCard
        title="Мэндчилгээний мессеж"
        description="Унтраавал шинэ хэрэглэгчид мэндчилгээ илгээхгүй. Шууд асуултад хариулна."
        enabled={greetingEnabled(settings)}
        busyId="greeting-toggle"
        onToggle={async (next) => {
          const prevGreeting = (settings?.extra as Record<string, unknown>)?.greeting as Record<string, unknown> | undefined;
          await ensureOk(await apiFetch("/api/admin/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { extra: { greeting: { ...prevGreeting, enabled: next } } } }),
          }), "Хадгалж чадсангүй.");
          onSettingsChanged();
        }}
      />

      <QuickToggleCard
        title="Улирлын зургийн альбом"
        description="Унтраавал улирлын зураг (наадам, өвөл гэх мэт) илгээхгүй болно."
        enabled={seasonsEnabled(settings)}
        busyId="seasons-toggle"
        onToggle={async (next) => {
          await ensureOk(await apiFetch("/api/admin/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { extra: { seasons_enabled: next } } }),
          }), "Хадгалж чадсангүй.");
          onSettingsChanged();
        }}
      />

      <QuickToggleCard
        title="Дугаар үлдээх мессеж (идэвхгүй болсны дараа)"
        description={
          '30 минут дуугүй байсны дараа "Манай зөвлөхтэй холбогдох бол..." гэсэн утасны дугаартай мессеж илгээнэ. Унтраавал энэ мессеж илгээхгүй, гэхдээ бот 24 цагийн турш дахин хариулахгүй байх нь өөрчлөгдөхгүй.'
        }
        enabled={goodbyeEnabled(settings)}
        busyId="goodbye-toggle"
        onToggle={async (next) => {
          const prevGoodbye = (settings?.extra as Record<string, unknown>)?.goodbye as Record<string, unknown> | undefined;
          await ensureOk(await apiFetch("/api/admin/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { extra: { goodbye: { ...prevGoodbye, enabled: next } } } }),
          }), "Хадгалж чадсангүй.");
          onSettingsChanged();
        }}
      />

      <QuickToggleCard
        title="Өөрийн өнгө аясаар хариулах"
        description="Асаавал бот таны өөрийн бичдэг Messenger хариултуудыг өнгө аясны жишээ болгон ашиглана (тоо, нэр хуулбарлахгүй, зөвхөн бичих хэв маяг). Унтраавал одоогийнх шиг хэвээр."
        enabled={mimicMyselfEnabled(settings)}
        busyId="mimic-myself-toggle"
        onToggle={async (next) => {
          await ensureOk(await apiFetch("/api/admin/settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fields: { extra: { mimic_myself_enabled: next } } }),
          }), "Хадгалж чадсангүй.");
          onSettingsChanged();
        }}
      />

      <ContactInfoCard key={JSON.stringify(contactSettingsOf(settings?.extra))} settings={settings} apiFetch={apiFetch} onSettingsChanged={onSettingsChanged} />
      <ReminderCard settings={settings} apiFetch={apiFetch} onSettingsChanged={onSettingsChanged} />

      <Card className="p-4">
        <SectionHeading
          title="Хуудас бүрийн төлөв"
          description="Хуудас тус бүрийн ботыг тусад нь зогсоох/сэргээх. Нэг хуудсыг зогсооход нөгөө хуудас үргэлжлүүлэн ажиллана."
        />
        <div className="mt-3 space-y-2">
          <input
            value={pauseReason}
            onChange={(e) => setPauseReason(e.target.value)}
            placeholder="Зогсоох шалтгаан (сонголттой)"
            className="h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink transition-colors placeholder:text-ink-muted focus:border-brand"
          />
        </div>
        <div className="mt-3 space-y-3">
          {pageControls.length === 0 && (
            <p className="text-sm text-ink-muted">
              Тохируулсан хуудас алга байна.
            </p>
          )}
          {pageControls.map((page) => {
            const paused = Boolean(page.bot_paused);
            return (
              <div
                key={page.page_id}
                className="rounded-md border border-line-strong p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">
                      {page.display_name}
                    </p>
                    <span className="text-xs text-ink-muted">
                      {formatTime(page.updated_at)}
                    </span>
                  </div>
                  <Badge tone={paused ? "danger" : "success"} dot>
                    {paused ? "Зогссон" : "Идэвхтэй"}
                  </Badge>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <Switch
                    checked={!paused}
                    disabled={
                      busyKey === `page_pause:${page.page_id}` ||
                      busyKey === `page_resume:${page.page_id}`
                    }
                    onChange={() =>
                      onPauseAction(
                        paused ? "page_resume" : "page_pause",
                        page.page_id,
                      )
                    }
                    label={paused ? "Сэргээх" : "Зогсоох"}
                    activeClass="bg-success"
                  />
                  <span className="text-xs text-ink-muted">
                    {paused ? "Дарж сэргээх" : "Дарж зогсоох"}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </Card>
      </div>
    </details>
  );
}

function ReminderCard({
  settings,
  apiFetch,
  onSettingsChanged,
}: {
  settings: TravelBotSettings | null;
  apiFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onSettingsChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const enabled = reminderEnabled(settings);
  const savedText = reminderText(settings);
  const photoUrl = reminderPhotoUrl(settings);

  const [textDraft, setTextDraft] = useState(savedText);
  const [textDirty, setTextDirty] = useState(false);
  const savedTextRef = useRef(savedText);
  if (savedTextRef.current !== savedText && !textDirty) {
    savedTextRef.current = savedText;
    setTextDraft(savedText);
  }

  async function patchExtra(extra: Record<string, unknown>) {
    setBusy(true);
    try {
      await ensureOk(await apiFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: { extra } }),
      }), "Хадгалж чадсангүй.");
      onSettingsChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Хадгалахад алдаа гарлаа.");
    } finally {
      setBusy(false);
    }
  }

  async function saveText() {
    setBusy(true);
    try {
      await ensureOk(await apiFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: { extra: { reminder_text: textDraft.trim() } } }),
      }), "Хадгалж чадсангүй.");
      savedTextRef.current = textDraft.trim();
      setTextDirty(false);
      onSettingsChanged();
      toast.success("Сануулгын текст хадгалагдлаа.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Хадгалахад алдаа гарлаа.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadPhoto(files: FileList | File[]) {
    const file = Array.from(files)[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Зураг хэт том байна (10MB хүртэл).");
      return;
    }
    setUploading(true);
    try {
      const sigRes = await apiFetch("/api/admin/upload-image", { method: "POST" });
      if (!sigRes.ok) throw new Error("upload not configured");
      const sig = (await sigRes.json()) as {
        signature: string;
        timestamp: number;
        cloudName: string;
        uploadOrigin?: string;
        apiKey: string;
        folder: string;
      };
      const fd = new FormData();
      fd.append("file", file);
      fd.append("api_key", sig.apiKey);
      fd.append("timestamp", String(sig.timestamp));
      fd.append("signature", sig.signature);
      fd.append("folder", sig.folder);
      const up = await fetch(
        uploadEndpoint(sig),
        { method: "POST", body: fd },
      );
      const upJson = (await up.json()) as { secure_url?: string };
      if (!up.ok || !upJson.secure_url) throw new Error("cloudinary failed");
      await patchExtra({ reminder_photo_url: upJson.secure_url });
    } catch {
      toast.error("Зураг оруулж чадсангүй.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">Сануулга (12-24 цаг дуугүй байсны дараа)</p>
          <p className="mt-0.5 text-xs text-ink-muted">
            Хэрэглэгч сүүлийн мессежээс хойш 12-24 цагийн хооронд дуугүй байвал өдөрт нэг удаа
            зураг, дараа нь текст илгээнэ (өдөрт 1 удаа ажилладаг автомат ажилд хамаарна). Идэвхгүй
            болговол зураг, текст хадгалагдсан хэвээр байх ч илгээгдэхгүй.
          </p>
        </div>
        <span className="mt-0.5 shrink-0">
          <Switch
            checked={enabled}
            disabled={busy}
            onChange={() => void patchExtra({ reminder_enabled: !enabled })}
            label={enabled ? "Сануулгыг унтраах" : "Сануулгыг асаах"}
          />
        </span>
      </div>

      <div className="mt-3 space-y-3 rounded-lg border border-line bg-surface-sunken p-3">
        {/* Photo */}
        <div>
          <p className="mb-1.5 text-xs font-medium text-ink-muted">Зураг</p>
          {photoUrl ? (
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={mediaUrl(photoUrl)} alt="" className="h-16 w-16 shrink-0 rounded-md object-cover" />
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  disabled={busy || uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-md border border-line-strong px-2.5 py-1.5 text-xs font-medium text-ink hover:border-brand hover:text-brand disabled:opacity-50"
                >
                  {uploading ? "Оруулж байна…" : "Зураг солих"}
                </button>
                <button
                  type="button"
                  disabled={busy || uploading}
                  onClick={() => void patchExtra({ reminder_photo_url: "" })}
                  className="rounded-md border border-danger/30 px-2.5 py-1.5 text-xs font-medium text-danger hover:bg-danger/10 disabled:opacity-50"
                >
                  Зургийг устгах
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy || uploading}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void uploadPhoto(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={cx(
                "flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed p-4 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                dragging
                  ? "border-brand bg-brand-soft"
                  : "border-line-strong bg-surface hover:border-brand",
              )}
            >
              {uploading ? (
                <span className="flex items-center gap-2 text-xs text-ink-muted">
                  <Spinner className="h-3.5 w-3.5" /> Оруулж байна…
                </span>
              ) : (
                <>
                  <span className="text-xs font-medium text-ink">
                    Зураг чирж оруулах эсвэл дарж сонгох
                  </span>
                  <span className="text-[11px] text-ink-muted">PNG, JPG, WEBP — хамгийн ихдээ 10MB</span>
                </>
              )}
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void uploadPhoto(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        {/* Text */}
        <div>
          <p className="mb-1.5 text-xs font-medium text-ink-muted">Текст</p>
          <Textarea
            label="Сануулгын текст"
            rows={3}
            placeholder="Жишээ: Сайн байна уу! Танд тохирсон аялал байгаа эсэхийг мэдэхийг хүсвэл бидэнтэй холбогдоорой."
            value={textDraft}
            onChange={(e) => {
              setTextDraft(e.target.value);
              setTextDirty(true);
            }}
          />
          <div className="mt-2 flex items-center justify-between">
            <p className="text-xs text-ink-muted">Хоосон орхивол текст илгээгдэхгүй.</p>
            <Button
              onClick={() => void saveText()}
              disabled={busy || !textDirty}
            >
              {busy ? "Хадгалж байна…" : "Хадгалах"}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function QuickToggleCard({
  title,
  description,
  enabled,
  onToggle,
}: {
  title: string;
  description: string;
  enabled: boolean;
  // Kept in the props type: callers pass it as a stable identifier.
  busyId: string;
  onToggle: (next: boolean) => Promise<void>;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function handleToggle() {
    setBusy(true);
    try {
      await onToggle(!enabled);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Хадгалахад алдаа гарлаа.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">{title}</p>
          <p className="mt-0.5 text-xs text-ink-muted">{description}</p>
        </div>
        <span className="mt-0.5 shrink-0">
          <Switch
            checked={enabled}
            disabled={busy}
            onChange={() => void handleToggle()}
            label={`${title}: ${enabled ? "унтраах" : "асаах"}`}
          />
        </span>
      </div>
    </Card>
  );
}
