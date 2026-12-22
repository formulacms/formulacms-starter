import { getLocale, getTranslations } from "next-intl/server";
import { AccountPreferences } from "@/components/admin/settings/account-preferences";
import { resolveAdminPreferences } from "@/lib/i18n/admin-locale";
import { getTimeZones } from "@/lib/i18n/time-zone";
import { ChangePassword } from "@/components/admin/settings/change-password";
import { getLocaleDisplayName } from "@/lib/i18n/config";
import { ADMIN_DICTIONARY_LOCALES } from "@/lib/i18n/admin-dictionaries";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

// Two tabs (owner, 2026-12-04: "use tabs!!"), laid out like Trash: the
// preferences share one Save; the password form keeps its own button.
export default async function AccountSettingsPage() {
  const [currentLocale, t, preferences] = await Promise.all([
    getLocale(),
    getTranslations("settings.account"),
    resolveAdminPreferences(),
  ]);
  const localeOptions = ADMIN_DICTIONARY_LOCALES.map((code) => ({
    code,
    label: getLocaleDisplayName(code),
  }));

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-1">{t("subtitle")}</p>
      </div>

      <Tabs defaultValue="preferences" className="space-y-4">
        <TabsList>
          <TabsTrigger value="preferences">{t("tabPreferences")}</TabsTrigger>
          <TabsTrigger value="password">{t("tabPassword")}</TabsTrigger>
        </TabsList>
        <TabsContent value="preferences">
          <AccountPreferences
            key={`${currentLocale}:${preferences.savedTimeZone}:${preferences.clock}:${preferences.dateStyle}`}
            current={{
              adminLocale: currentLocale,
              timeZone: preferences.savedTimeZone,
              clock: preferences.clock,
              dateStyle: preferences.dateStyle,
            }}
            localeOptions={localeOptions}
            siteTimeZone={preferences.siteTimeZone}
            timeZones={getTimeZones()}
          />
        </TabsContent>
        <TabsContent value="password">
          <ChangePassword />
        </TabsContent>
      </Tabs>
    </div>
  );
}
