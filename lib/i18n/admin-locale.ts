import { cache } from "react";
import { fetchAuthQuery } from "@/lib/auth/server";
import { api } from "@/convex/_generated/api";
import { getCachedSiteConfig } from "./site-config";
import { SUPPORTED_LOCALES, FALLBACK_LOCALE, type Locale } from "./config";
import { hasAdminDictionary, unsetAdminLocaleFor } from "./admin-dictionaries";

import { isValidTimeZone } from "./time-zone";
import { resolveTimePreferences } from "./time-preferences";

const VALID_LOCALES = SUPPORTED_LOCALES as readonly string[];
const REQUEST_FALLBACK_TIMEOUT_MS = 750;

function coerce(value: string | null | undefined): Locale | null {
  if (!value) return null;
  return VALID_LOCALES.includes(value) ? value : null;
}

function withRequestFallbackTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      setTimeout(
        () => reject(new Error("Admin locale lookup timed out")),
        REQUEST_FALLBACK_TIMEOUT_MS,
      );
    }),
  ]);
}

/**
 * Resolve admin language and time preferences together for this request:
 *
 *   1. The signed-in user's stored `adminLocale` preference (userPreferences).
 *      A saved preference is independent of the site language and survives
 *      every site-language change. If its dictionary has not shipped, the
 *      effective admin locale is English without changing the saved value.
 *   2. `siteSettings.defaultLocale`, only when an admin dictionary exists for it.
 *   3. `FALLBACK_LOCALE` ("en").
 *
 * Read by `i18n/request.ts` and Account; React cache shares the owner query.
 * Unauthenticated requests skip step 1; failures bubble down
 * the chain rather than throwing so the admin can still boot if Convex is slow.
 */
export const resolveAdminPreferences = cache(async () => {
  try {
    const saved = await withRequestFallbackTimeout(
      fetchAuthQuery(api.cms.userPreferences.getAdminPreferences, {}),
    );
    if (saved) {
      return {
        locale: saved.adminLocale != null
          ? (hasAdminDictionary(saved.adminLocale) ? saved.adminLocale : FALLBACK_LOCALE)
          : unsetAdminLocaleFor(coerce(saved.siteLocale)),
        ...resolveTimePreferences(saved, saved.siteTimeZone),
        savedTimeZone: isValidTimeZone(saved.timeZone) ? saved.timeZone : null,
        // A stored site zone this runtime does not know reads as none, so
        // Account never formats with it (review 2026-12-04).
        siteTimeZone: isValidTimeZone(saved.siteTimeZone) ? saved.siteTimeZone : null,
      };
    }
  } catch {
    // Unauthenticated, timed out or deploying: use the existing site fallback.
  }
  try {
    const site = await withRequestFallbackTimeout(getCachedSiteConfig());
    return {
      locale: unsetAdminLocaleFor(coerce(site.defaultLocale)),
      ...resolveTimePreferences(null, site.timezone),
      savedTimeZone: null,
      siteTimeZone: isValidTimeZone(site.timezone) ? site.timezone : null,
    };
  } catch {
    return {
      locale: FALLBACK_LOCALE,
      ...resolveTimePreferences(null, null),
      savedTimeZone: null,
      siteTimeZone: null,
    };
  }
});

export async function resolveAdminLocale(): Promise<Locale> {
  return (await resolveAdminPreferences()).locale;
}
