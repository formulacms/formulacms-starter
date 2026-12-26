"use client"

import { useEffect, useId, useRef, useState } from "react"
import { useMutation } from "convex/react"
import { ConvexError } from "convex/values"
import { useTranslations } from "next-intl"
import { useCaughtError } from "@/lib/i18n/use-caught-error"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { toast } from "sonner"
import { Copy, Globe, ImagePlus, Loader2, Save, X } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { getLocaleDisplayName } from "@/lib/i18n/config"
import { ABOUT_SITE_MAX } from "@/lib/site-facts"
import { readSiteDescription } from "@/lib/i18n/site-description"
import { siteAddressError } from "@/lib/site-address"
import Image from "next/image"
import { MediaPicker } from "./media-picker"
import { PublicSiteUpdatesRow } from "./public-site-updates-row"
import { RevalidationDiagnostics } from "./revalidation-diagnostics"
import { useModuleGate } from "./admin-module-state-provider"
import { PinnedPageHeader } from "./pinned-page-header"
import { PartLoadError } from "./part-load-error"
import { useResilientQuery } from "./use-resilient-query"

/**
 * The existing Tooltip around the tab: hover and keyboard focus show the text
 * (WAI tooltip pattern). No text, no tooltip. The trigger is a wrapper span,
 * never the tab itself: Radix Tooltip passes its own `data-state`
 * (closed/delayed-open) down, and Radix Tabs spreads trigger props after its
 * `data-state` (active/inactive), so the tooltip's value would overwrite the
 * tab's selected state. Focus and hover bubble to the span.
 */
function MissingTip({
  text,
  children,
}: {
  text: string | null
  children: React.ReactElement
}) {
  if (!text) return children
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex h-full flex-1">{children}</span>
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  )
}

type Fields = {
  siteName: string
  siteUrl: string
  /** Site description per enabled language (M05 A5); "" means none. */
  siteDescriptions: Record<string, string>
  contactEmail: string
  contactPhone: string
  contactAddress: string
  socialFacebook: string
  socialInstagram: string
  socialX: string
  socialLinkedin: string
  brandVoice: string
  aboutSite: string
}

const BRAND_VOICE_MAX = 400

/** Only the fields that the owner changed, and only the languages whose description changed. */
type Draft = Partial<Fields>

function withChanges<T extends Draft>(base: T, changes: Draft): T {
  return {
    ...base,
    ...changes,
    siteDescriptions: { ...base.siteDescriptions, ...changes.siteDescriptions },
  }
}

const differing = (texts: Record<string, string>, from: Record<string, string>) =>
  Object.fromEntries(Object.entries(texts).filter(([key, text]) => text !== from[key]))

/**
 * What of `draft` still differs from `saved`. The comparison is exact, also
 * for the Site name, which the server stores without outer spaces: a space
 * typed during a save can be the start of the next word.
 */
function unsaved({ siteDescriptions = {}, ...fields }: Draft, { siteDescriptions: savedDescriptions, ...saved }: Fields): Draft {
  const descriptions = differing(siteDescriptions, savedDescriptions)
  return {
    ...differing(fields, saved),
    ...(Object.keys(descriptions).length > 0 && { siteDescriptions: descriptions }),
  }
}

function isRefusal(
  error: unknown,
  code: "SITE_NAME_REQUIRED" | "SITE_URL_INVALID"
): boolean {
  if (!(error instanceof ConvexError)) return false
  const data: unknown = error.data
  return (
    typeof data === "object" &&
    data !== null &&
    (data as Record<string, unknown>).code === code
  )
}

type BrandingSlot = "logo" | "favicon" | "og"

/** Language name written in its own language, first letter capitalised. */
function languageName(code: string): string {
  const name = getLocaleDisplayName(code)
  try {
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1)
  } catch {
    return name
  }
}

export function GeneralSettings() {
  const displayError = useCaughtError()
  const t = useTranslations("settings.general")
  const tCommon = useTranslations("settings.common")
  const tEditor = useTranslations("editor.page")
  const tErrors = useTranslations("caughtErrors")
  const settingsQuery = useResilientQuery(api.cms.settings.getSettings, {})
  const settings = settingsQuery.data
  const brandingQuery = useResilientQuery(api.cms.settings.getBrandingUrls, {})
  const brandingUrls = brandingQuery.data
  const updateSettings = useMutation(api.cms.settings.updateSettings)
  const setBrandingImage = useMutation(api.cms.settings.setBrandingImage)
  // Same rule as Write page with AI. A hidden field keeps its stored value:
  // a save sends only what was changed here.
  const aiGate = useModuleGate("ai")
  const aiOn = aiGate.state === "on" || aiGate.state === "needs_setup"

  const [draft, setDraft] = useState<Draft>({})
  const [saving, setSaving] = useState(false)
  const [descriptionTab, setDescriptionTab] = useState<string | null>(null)
  // Shown under Site name and Site address after a local or server refusal.
  const [siteNameError, setSiteNameError] = useState<string | null>(null)
  const siteNameRef = useRef<HTMLInputElement>(null)
  const siteNameErrorId = useId()
  const aboutHelpId = useId()
  const [siteUrlError, setSiteUrlError] = useState<string | null>(null)
  const siteUrlRef = useRef<HTMLInputElement>(null)
  // A link to #aboutSite puts the cursor in this field.
  const aboutShown = aiOn && Boolean(settings)
  useEffect(() => {
    const about = aboutShown && window.location.hash === "#aboutSite" && document.getElementById("aboutSite")
    if (!about) return
    about.scrollIntoView({ block: "center" })
    about.focus()
  }, [aboutShown])

  if (settings === undefined || settings === null) {
    return (
      <div className="flex flex-col gap-6">
        <PinnedPageHeader title={t("title")} subtitle={t("subtitle")} />
        {settings === undefined && settingsQuery.error ? (
          <div className="rounded-lg border bg-card p-6">
            <PartLoadError onRetry={settingsQuery.retry} showChangesSafe={false} />
          </div>
        ) : (
          <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
            {tCommon(settings === undefined ? "loading" : "notInitialized")}
          </div>
        )}
      </div>
    )
  }

  // Default language first, then the others in their saved order.
  const languages = [
    settings.defaultLocale,
    ...settings.enabledLocales.filter((code) => code !== settings.defaultLocale),
  ]
  const multi = languages.length > 1
  const activeLanguage =
    descriptionTab !== null && languages.includes(descriptionTab)
      ? descriptionTab
      : settings.defaultLocale

  const stored: Fields = {
    siteName: settings.siteName ?? "",
    siteUrl: settings.siteUrl ?? "",
    siteDescriptions: Object.fromEntries(
      languages.map((code) => [code, readSiteDescription(settings, code) ?? ""])
    ),
    contactEmail: settings.contactEmail ?? "",
    contactPhone: settings.contactPhone ?? "",
    contactAddress: settings.contactAddress ?? "",
    socialFacebook: settings.socialFacebook ?? "",
    socialInstagram: settings.socialInstagram ?? "",
    socialX: settings.socialX ?? "",
    socialLinkedin: settings.socialLinkedin ?? "",
    brandVoice: settings.brandVoice ?? "",
    aboutSite: settings.aboutSite ?? "",
  }

  const value = withChanges(stored, draft)
  const dirty = Object.keys(draft).length > 0

  function change(changes: Draft) {
    setDraft((current) => {
      const next = withChanges(current, changes)
      // While a save runs, the old text typed again is a change to what is being saved.
      return saving ? next : unsaved(next, stored)
    })
  }

  function field<K extends Exclude<keyof Draft, "siteDescriptions">>(
    key: K,
    next: string
  ) {
    change({ [key]: next })
  }

  function changeSiteName(next: string) {
    field("siteName", next)
    setSiteNameError(next.trim() ? null : tErrors("siteNameRequired"))
  }

  function changeSiteUrl(next: string) {
    field("siteUrl", next)
    setSiteUrlError(siteAddressError(next) ? tErrors("siteUrlInvalid") : null)
  }

  function setDescription(code: string, next: string) {
    change({ siteDescriptions: { [code]: next } })
  }

  async function save() {
    if (!value.siteName.trim()) {
      setSiteNameError(tErrors("siteNameRequired"))
      siteNameRef.current?.focus()
      return
    }
    if (siteAddressError(value.siteUrl)) {
      setSiteUrlError(tErrors("siteUrlInvalid"))
      siteUrlRef.current?.focus()
      return
    }
    setSaving(true)
    // No `finally`: catch swallows the error; an unconditional cleanup after
    // the try/catch is equivalent and React-Compiler-friendly.
    try {
      // Only the changes: another tab may have saved the other fields since.
      await updateSettings(draft)
      // Keep edits typed while the save was running; a change typed and
      // undone leaves nothing to save, so the stored values show again.
      setDraft((current) => unsaved(current, value))
      toast.success(t("toast.saved"))
    } catch (err) {
      setDraft((current) => unsaved(current, stored))
      if (isRefusal(err, "SITE_NAME_REQUIRED")) {
        setSiteNameError(displayError(err, tCommon("failedSave")))
        siteNameRef.current?.focus()
      } else if (isRefusal(err, "SITE_URL_INVALID")) {
        setSiteUrlError(displayError(err, tCommon("failedSave")))
        siteUrlRef.current?.focus()
      } else toast.error(displayError(err, tCommon("failedSave")))
    }
    setSaving(false)
  }

  async function selectBranding(slot: BrandingSlot, mediaId: Id<"media">) {
    try {
      await setBrandingImage({ slot, mediaId })
      toast.success(t("toast.imageUpdated"))
    } catch (err) {
      toast.error(
        displayError(err, t("toast.failedUpdateImage"))
      )
    }
  }

  async function clearBranding(slot: BrandingSlot) {
    try {
      await setBrandingImage({ slot })
      toast.success(t("toast.imageRemoved"))
    } catch (err) {
      toast.error(
        displayError(err, t("toast.failedRemoveImage"))
      )
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PinnedPageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <>
            {dirty && (
              <span className="text-xs text-amber-700 dark:text-amber-600">
                {tEditor("unsavedChanges")}
              </span>
            )}
            <Button type="button" onClick={save} disabled={!dirty || saving}>
              {saving ? (
                <Loader2 data-icon="inline-start" className="animate-spin" />
              ) : (
                <Save data-icon="inline-start" />
              )}
              {saving ? tCommon("saving") : tCommon("save")}
            </Button>
          </>
        }
      />
      {/* B162: a later failed read keeps the form and says so, with Try again. */}
      {settingsQuery.error && (
        <div className="rounded-lg border bg-card p-4">
          <PartLoadError onRetry={settingsQuery.retry} showChangesSafe={dirty} />
        </div>
      )}
      {/* Site identity */}
      <section className="divide-y rounded-lg border bg-card">
        <div className="p-4">
          <h2 className="text-sm font-medium">{t("identity.heading")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("identity.description")}
          </p>
        </div>
        <div className="space-y-4 p-4">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="siteName">{t("identity.siteName")}</Label>
              {multi && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={t("identity.siteNameShared")}
                      className="inline-flex text-muted-foreground"
                    >
                      <Globe className="size-3.5" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{t("identity.siteNameShared")}</TooltipContent>
                </Tooltip>
              )}
            </div>
            <Input
              id="siteName"
              ref={siteNameRef}
              value={value.siteName}
              onChange={(e) => changeSiteName(e.target.value)}
              placeholder={t("identity.siteNamePlaceholder")}
              aria-invalid={!!siteNameError || undefined}
              aria-describedby={siteNameError ? siteNameErrorId : undefined}
            />
            {siteNameError && (
              <p id={siteNameErrorId} className="text-xs text-destructive" role="alert">
                {siteNameError}
              </p>
            )}
          </div>
          <div className="space-y-2">
            {multi ? (
              <Tabs value={activeLanguage} onValueChange={setDescriptionTab}>
                <div className="flex items-center justify-between gap-2">
                  <Label>{t("identity.siteDescription")}</Label>
                  <TabsList aria-label={t("identity.descriptionLanguages")}>
                    {languages.map((code) => {
                      // Written means saved: the marker clears after Save, not
                      // while the text is being typed.
                      const written =
                        (readSiteDescription(settings, code) ?? "").trim()
                          .length > 0
                      return (
                        <MissingTip
                          key={code}
                          text={written ? null : t("identity.descriptionNotWritten")}
                        >
                          <TabsTrigger
                            value={code}
                            className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
                          >
                            {/* Amber dot only on a tab whose description is not written. */}
                            {!written && (
                              <span
                                aria-hidden={true}
                                className="inline-block size-2 shrink-0 rounded-full bg-amber-500"
                              />
                            )}
                            {languageName(code)}
                            <span className="sr-only">
                              {written
                                ? t("identity.descriptionPresent")
                                : t("identity.descriptionMissing")}
                            </span>
                          </TabsTrigger>
                        </MissingTip>
                      )
                    })}
                  </TabsList>
                </div>
                {languages.map((code) => {
                  const language = languageName(code)
                  return (
                    <TabsContent key={code} value={code} className="space-y-2">
                      <Textarea
                        aria-label={t("identity.descriptionIn", { language })}
                        rows={3}
                        value={value.siteDescriptions[code] ?? ""}
                        onChange={(e) => setDescription(code, e.target.value)}
                        placeholder={t("identity.descriptionPlaceholderIn", {
                          language,
                        })}
                      />
                      {!value.siteDescriptions[code] &&
                        code !== settings.defaultLocale && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setDescription(
                                code,
                                value.siteDescriptions[
                                  settings.defaultLocale
                                ] ?? ""
                              )
                            }
                          >
                            <Copy className="size-3.5" />
                            {t("identity.copyDescriptionFrom", {
                              language: languageName(settings.defaultLocale),
                            })}
                          </Button>
                        )}
                    </TabsContent>
                  )
                })}
              </Tabs>
            ) : (
              <>
                <Label htmlFor="siteDescription">
                  {t("identity.siteDescription")}
                </Label>
                <Textarea
                  id="siteDescription"
                  rows={3}
                  value={value.siteDescriptions[settings.defaultLocale] ?? ""}
                  onChange={(e) =>
                    setDescription(settings.defaultLocale, e.target.value)
                  }
                  placeholder={t("identity.siteDescriptionPlaceholder")}
                />
              </>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="siteUrl">{t("identity.siteUrl")}</Label>
            <Input
              id="siteUrl"
              ref={siteUrlRef}
              type="url"
              value={value.siteUrl}
              onChange={(e) => changeSiteUrl(e.target.value)}
              placeholder={t("identity.siteUrlPlaceholder")}
              aria-invalid={!!siteUrlError || undefined}
              aria-describedby={
                siteUrlError ? "siteUrlHelp siteUrlError" : "siteUrlHelp"
              }
            />
            <p id="siteUrlHelp" className="text-xs text-muted-foreground">
              {t("identity.siteUrlHelp")}
            </p>
            {siteUrlError && (
              <p id="siteUrlError" className="text-xs text-destructive" role="alert">
                {siteUrlError}
              </p>
            )}
          </div>
          <PublicSiteUpdatesRow />
        </div>
      </section>

      {/* Contact */}
      <section className="divide-y rounded-lg border bg-card">
        <div className="p-4">
          <h2 className="text-sm font-medium">{t("contact.heading")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("contact.description")}
          </p>
        </div>
        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="contactEmail">{t("contact.email")}</Label>
              <Input
                id="contactEmail"
                type="email"
                value={value.contactEmail}
                onChange={(e) => field("contactEmail", e.target.value)}
                placeholder={t("contact.emailPlaceholder")}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="contactPhone">{t("contact.phone")}</Label>
              <Input
                id="contactPhone"
                type="tel"
                value={value.contactPhone}
                onChange={(e) => field("contactPhone", e.target.value)}
                placeholder={t("contact.phonePlaceholder")}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="contactAddress">{t("contact.address")}</Label>
            <Textarea
              id="contactAddress"
              rows={2}
              value={value.contactAddress}
              onChange={(e) => field("contactAddress", e.target.value)}
              placeholder={t("contact.addressPlaceholder")}
            />
          </div>
        </div>
      </section>

      {/* Social */}
      <section className="divide-y rounded-lg border bg-card">
        <div className="p-4">
          <h2 className="text-sm font-medium">{t("social.heading")}</h2>
        </div>
        <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="socialFacebook">{t("social.facebook")}</Label>
            <Input
              id="socialFacebook"
              type="url"
              value={value.socialFacebook}
              onChange={(e) => field("socialFacebook", e.target.value)}
              placeholder={t("social.facebookPlaceholder")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="socialInstagram">{t("social.instagram")}</Label>
            <Input
              id="socialInstagram"
              type="url"
              value={value.socialInstagram}
              onChange={(e) => field("socialInstagram", e.target.value)}
              placeholder={t("social.instagramPlaceholder")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="socialX">{t("social.x")}</Label>
            <Input
              id="socialX"
              type="url"
              value={value.socialX}
              onChange={(e) => field("socialX", e.target.value)}
              placeholder={t("social.xPlaceholder")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="socialLinkedin">{t("social.linkedin")}</Label>
            <Input
              id="socialLinkedin"
              type="url"
              value={value.socialLinkedin}
              onChange={(e) => field("socialLinkedin", e.target.value)}
              placeholder={t("social.linkedinPlaceholder")}
            />
          </div>
        </div>
      </section>

      {/* About your site and Brand voice: only AI reads them, so they show while AI is on. */}
      {aiOn && (
        <section className="divide-y rounded-lg border bg-card">
          <div className="p-4">
            <h2 className="text-sm font-medium">{t("aboutSite.heading")}</h2>
          </div>
          <div className="space-y-2 p-4">
            <Label htmlFor="aboutSite">{t("aboutSite.label")}</Label>
            <Textarea
              id="aboutSite"
              rows={5}
              className="min-h-35 md:min-h-30"
              value={value.aboutSite}
              maxLength={ABOUT_SITE_MAX}
              onChange={(e) => field("aboutSite", e.target.value)}
              aria-describedby={aboutHelpId}
            />
            <p id={aboutHelpId} className="text-xs text-muted-foreground">
              {t("aboutSite.description")}
            </p>
            <p className="text-xs text-muted-foreground">
              {value.aboutSite.length}/{ABOUT_SITE_MAX}
            </p>
          </div>
          <div className="space-y-2 p-4">
            <Label htmlFor="brandVoice">{t("brandVoice.label")}</Label>
            <Textarea
              id="brandVoice"
              rows={3}
              value={value.brandVoice}
              maxLength={BRAND_VOICE_MAX}
              onChange={(e) => field("brandVoice", e.target.value)}
              placeholder={t("brandVoice.placeholder")}
            />
            <p className="text-xs text-muted-foreground">
              {t("brandVoice.description")}
            </p>
            <p className="text-xs text-muted-foreground">
              {value.brandVoice.length}/{BRAND_VOICE_MAX}
            </p>
          </div>
        </section>
      )}

      {/* Branding */}
      <section className="divide-y rounded-lg border bg-card">
        <div className="p-4">
          <h2 className="text-sm font-medium">{t("branding.heading")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("branding.description")}
          </p>
        </div>
        {brandingQuery.error && (
          <div className="p-4">
            <PartLoadError onRetry={brandingQuery.retry} showChangesSafe={false} />
          </div>
        )}
        {brandingUrls === undefined && brandingQuery.error ? null : (
          <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-3">
            <BrandingField
              label={t("branding.logo")}
              url={brandingUrls?.logo ?? null}
              onSelect={(mediaId) => selectBranding("logo", mediaId)}
              onClear={() => clearBranding("logo")}
            />
            <BrandingField
              label={t("branding.favicon")}
              url={brandingUrls?.favicon ?? null}
              onSelect={(mediaId) => selectBranding("favicon", mediaId)}
              onClear={() => clearBranding("favicon")}
            />
            <BrandingField
              label={t("branding.og")}
              url={brandingUrls?.og ?? null}
              onSelect={(mediaId) => selectBranding("og", mediaId)}
              onClear={() => clearBranding("og")}
            />
          </div>
        )}
      </section>

      <RevalidationDiagnostics />
    </div>
  )
}

function BrandingField({
  label,
  url,
  onSelect,
  onClear,
}: {
  label: string
  url: string | null
  onSelect: (mediaId: Id<"media">) => void
  onClear: () => void
}) {
  const t = useTranslations("settings.general.branding")
  const [pickerOpen, setPickerOpen] = useState(false)

  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-md border bg-background">
        {url ? (
          <Image
            src={url}
            alt={t("previewAlt", { label })}
            fill
            sizes="(max-width: 768px) 100vw, 480px"
            className="object-contain"
          />
        ) : (
          <span className="text-xs text-muted-foreground">{t("noImage")}</span>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setPickerOpen(true)}
        >
          <ImagePlus className="size-3.5" />
          {url ? t("replace") : t("choose")}
        </Button>
        {url && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClear}
            className="text-muted-foreground hover:text-destructive"
          >
            <X className="size-3.5" />
            {t("remove")}
          </Button>
        )}
      </div>
      <MediaPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        onSelect={(_, media) => onSelect(media._id)}
      />
    </div>
  )
}
