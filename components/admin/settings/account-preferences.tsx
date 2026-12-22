"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useNow, useTranslations } from "next-intl"
import { useMutation } from "convex/react"
import { Loader2, Save } from "lucide-react"
import { api } from "@/convex/_generated/api"
import { Button } from "@/components/ui/button"
import { SearchListPicker } from "@/components/admin/search-list-picker"
import { matchesTimeZone, timeZoneLabel } from "@/lib/i18n/time-zone-search"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { timePreferenceSamples } from "@/lib/i18n/local-date-format"
import type { Clock, DateStyle } from "@/lib/i18n/time-preferences"
import { toast } from "@/lib/toast"

type Preferences = { adminLocale: string; timeZone: string | null; clock: Clock; dateStyle: DateStyle }

/**
 * The Account Preferences tab: admin language, time zone, clock and date
 * format behind one Save (owner, 2026-12-04: "this page need one save
 * button"). Controls and save feedback copy the former language picker.
 */
export function AccountPreferences({ current, localeOptions, siteTimeZone, timeZones }: {
  current: Preferences
  localeOptions: Array<{ code: string; label: string }>
  siteTimeZone: string | null
  timeZones: string[]
}) {
  const router = useRouter()
  const locale = useLocale()
  const now = useNow({ updateInterval: 60_000 })
  const t = useTranslations("settings.account")
  const common = useTranslations("settings.common")
  const [selected, setSelected] = useState(current)
  const [saving, setSaving] = useState(false)
  const [pending, startTransition] = useTransition()
  const save = useMutation(api.cms.userPreferences.setAdminPreferences)
  const busy = saving || pending
  const languageChanged = selected.adminLocale !== current.adminLocale
  const changed = languageChanged || selected.timeZone !== current.timeZone ||
    selected.clock !== current.clock || selected.dateStyle !== current.dateStyle
  const zone = selected.timeZone ?? siteTimeZone ?? undefined
  const samples = timePreferenceSamples(locale, now, zone)
  // No "Default" row (owner, 2026-12-04: "remove default . it's misleading term
  // there no defaut timezone!"). With no saved choice the site zone's own row is
  // selected; picking that row saves no personal choice (null), so the account
  // keeps following the site zone, as before.
  const shownZone = selected.timeZone ?? siteTimeZone ?? ""
  const zones = [...new Set([selected.timeZone, siteTimeZone].filter((zone): zone is string => !!zone))]
    .filter((zone) => !timeZones.includes(zone)).concat(timeZones)
  const options = zones.map((value) => ({ value, ...timeZoneLabel(value, now), hint: `· ${value}` }))
    .sort((a, b) => a.city.localeCompare(b.city, locale) || a.value.localeCompare(b.value, locale))
  const selectedOption = options.find((option) => option.value === shownZone)

  async function apply() {
    if (!changed || busy) return
    setSaving(true)
    try {
      await save({
        ...(languageChanged && { adminLocale: selected.adminLocale }),
        timeZone: selected.timeZone,
        clock: selected.clock,
        dateStyle: selected.dateStyle,
      })
      // A language change reloads the page in the new language, as before.
      startTransition(() => router.refresh())
    } catch {
      toast.error(common("failedSave"))
    } finally {
      setSaving(false)
    }
  }

  return <div className="space-y-4">
    <div>
      <h2 className="text-sm font-medium mb-1">{t("adminLanguage")}</h2>
      <p className="text-xs text-muted-foreground mb-3">{t("adminLanguageDescription")}</p>
      <Select value={selected.adminLocale} onValueChange={(adminLocale) => setSelected({ ...selected, adminLocale })} disabled={busy}>
        <SelectTrigger className="w-64" aria-label={t("adminLanguage")}><SelectValue /></SelectTrigger>
        <SelectContent aria-label={t("adminLanguage")}><SelectGroup>
          {localeOptions.map(({ code, label }) => <SelectItem key={code} value={code}>{label}</SelectItem>)}
        </SelectGroup></SelectContent>
      </Select>
    </div>
    <div>
      <h2 className="text-sm font-medium mb-1">{t("timeZone")}</h2>
      <SearchListPicker
        value={shownZone}
        options={options}
        onChange={(value) => setSelected({ ...selected, timeZone: value && value !== siteTimeZone ? value : null })}
        match={(option, query) => matchesTimeZone(option.value, option.label, query, "offset" in option ? String(option.offset) : undefined)}
        triggerText={selectedOption ? `${selectedOption.label} · ${selectedOption.value}` : ""}
        ariaLabel={t("timeZone")}
        searchPlaceholder={t("searchTimeZones")}
        noMatchText={t("noTimeZoneMatches")}
        disabled={busy}
        triggerClassName="sm:w-80 max-w-full"
        contentClassName="w-80"
      />
    </div>
    <div>
      <h2 className="text-sm font-medium mb-1">{t("clock")}</h2>
      <Select value={selected.clock} onValueChange={(clock: Clock) => setSelected({ ...selected, clock })} disabled={busy}>
        <SelectTrigger className="w-64" aria-label={t("clock")}><SelectValue /></SelectTrigger>
        <SelectContent aria-label={t("clock")}><SelectGroup>
          <SelectItem value="h23">{t("clock24", { sample: samples.h23 })}</SelectItem>
          <SelectItem value="h12">{t("clock12", { sample: samples.h12 })}</SelectItem>
        </SelectGroup></SelectContent>
      </Select>
    </div>
    <div>
      <h2 className="text-sm font-medium mb-1">{t("dateFormat")}</h2>
      <Select value={selected.dateStyle} onValueChange={(dateStyle: DateStyle) => setSelected({ ...selected, dateStyle })} disabled={busy}>
        <SelectTrigger className="w-64" aria-label={t("dateFormat")}><SelectValue /></SelectTrigger>
        <SelectContent aria-label={t("dateFormat")}><SelectGroup>
          <SelectItem value="short">{t("dateShort", { sample: samples.short })}</SelectItem>
          <SelectItem value="medium">{t("dateMedium", { sample: samples.medium })}</SelectItem>
          <SelectItem value="long">{t("dateLong", { sample: samples.long })}</SelectItem>
        </SelectGroup></SelectContent>
      </Select>
    </div>
    <Button onClick={apply} disabled={busy || !changed}>
      {busy ? <Loader2 data-icon="inline-start" className="animate-spin" /> : <Save data-icon="inline-start" />}
      {busy ? common("saving") : common("save")}
    </Button>
  </div>
}
