import { SITE_MODES } from "@/config/site-modes"

/** The only mode of the public site, or null when the site shows both. */
export function fixedSiteMode(): "light" | "dark" | null {
  return SITE_MODES === "both" ? null : SITE_MODES
}

/** The public pages' own browser storage key: a visit never changes the admin's choice. */
export const SITE_THEME_STORAGE_KEY = "site-theme"
