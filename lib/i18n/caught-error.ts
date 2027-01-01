import { ConvexError } from "convex/values"
import { humanize } from "@/lib/humanize"

// Only stable, explicitly allowed codes can select owner-visible copy.
const ERROR_KEYS = {
  SITE_TIMEZONE_REQUIRED: "siteTimezoneRequired",
  SITE_PAUSED: "sitePaused",
  AI_JOB_REQUIRED_FIELDS_MISSING: "aiJobRequiredFieldsMissing",
  MODEL_UNAVAILABLE: "aiModelUnavailable",
  BLOCK_TYPE_ARCHIVED: "aiBlockArchived",
  AI_JOB_BLOCK_MODULE_OFF: "aiBlockModuleOff",
  AI_MODEL_NO_LONGER_AVAILABLE: "aiModelUnavailable",
  PAGE_LOCALE_DRAFT_REQUIRED: "pageLocaleDraftRequired",
  PAGE_NOT_FOUND: "pageCopySourceMissing",
  PAGE_PUBLICATION_LIFECYCLE_STALE: "pageCopyLifecycleStale",
  PAGE_PURGE_IN_PROGRESS: "pagePurgeInProgress",
  PUBLISHED_SNAPSHOT_AUTHORITY_REQUIRED: "snapshotAuthorityRequired",
  PUBLISHED_SNAPSHOT_CUTOVER_INVALID: "snapshotCutoverInvalid",
  PAGE_PUBLICATION_PAGE_STATE_INVALID: "pageCopyStateInvalid",
  PAGE_SHARED_DRAFT_INVALID: "pageCopyStateInvalid",
  PAGE_ADDRESS_STATE_INVALID: "pageCopyStateInvalid",
  PAGE_LOCALE_PUBLICATION_STATE_INVALID: "pageCopyStateInvalid",
  PUBLISHED_SNAPSHOT_INTEGRITY_INVALID: "pageCopyStateInvalid",
  PAGE_LOCALE_DRAFT_STALE: "pageLocaleDraftStale",
  LOCALE_NOT_ENABLED: "localeNotEnabled",
  SITE_LANGUAGE_AUTHORITY_INVALID: "siteLanguageAuthorityInvalid",
  SITE_LANGUAGE_FRESHNESS_INVALID: "siteLanguageAuthorityInvalid",
  UNAUTHENTICATED: "copySignInRequired",
  CMS_OWNER_REQUIRED: "copyOwnerRequired",
  CMS_OWNER_NOT_ESTABLISHED: "copyOwnerNotEstablished",
  CMS_OWNER_STATE_INVALID: "copyOwnerStateInvalid",
  CMS_OWNER_BINDING_INVALID: "copyOwnerStateInvalid",
  BLOCK_PRESENTATION_SETTINGS_INVALID: "copyBlockStateInvalid",
  BLOCK_OCCURRENCE_EPOCH_INVALID: "copyBlockStateInvalid",
  BLOCK_OCCURRENCE_SOURCE_INVALID: "copyBlockStateInvalid",
  BLOCK_OCCURRENCE_COUNTER_INVALID: "copyBlockStateInvalid",
  BLOCK_OCCURRENCE_MEMBERSHIP_INVALID: "copyBlockStateInvalid",
  BLOCK_OCCURRENCE_REFCOUNT_INVALID: "copyBlockStateInvalid",
  BLOCK_OCCURRENCE_INTEGRITY_INVALID: "copyBlockStateInvalid",
  BLOCK_OCCURRENCE_MAINTENANCE_ACTIVE: "copyBlockMaintenanceActive",
  TITLE_HTML_REQUIRES_EDITOR_ADOPTION: "copyTitleAdoptionRequired",
  PUBLISHED_SNAPSHOT_PAYLOAD_TOO_LARGE: "copySnapshotTooLarge",

  BLOCK_FIELDS_CHANGED: "blockFieldsChanged",
  ENTRY_TAGS_TOO_MANY: "entryTagsTooMany",
  ENTRY_TAG_NAME_TOO_LONG: "entryTagNameTooLong",
  ENTRY_TAG_NAME_TAKEN: "entryTagNameTaken",
  ENTRY_TAGS_LIMIT: "entryTagsLimit",
  SLUG_TAKEN: "slugTaken",
  PAGE_ADDRESS_LOOKUP_LIMIT: "pageAddressLookupLimit",
  PAGE_COPY_LIMIT: "pageCopyLimit",
  PAGE_COPY_TYPE_UNSUPPORTED: "pageCopyTypeUnsupported",
  PAGE_PARENT_UNAVAILABLE: "pageParentUnavailable",
  MEDIA_FETCH_FAILED: "mediaFetchFailed",
  MEDIA_NOT_IMAGE: "mediaNotImage",
  MEDIA_TRASHED: "mediaTrashed",
  MEDIA_TOO_LARGE: "mediaTooLarge",
  FOLDER_NAME_REQUIRED: "folderNameRequired",
  FOLDER_EXISTS: "folderExists",
  REDIRECT_DESTINATION_EXTERNAL: "redirectDestinationExternal",
  REDIRECT_DESTINATION_REQUIRED: "redirectDestinationRequired",
  REDIRECT_DESTINATION_AMBIGUOUS: "redirectDestinationAmbiguous",
  REDIRECT_SAME_PATH: "redirectSamePath",
  REDIRECT_EXISTS: "redirectExists",
  REDIRECT_LOOP: "redirectLoop",
  REDIRECT_LOCALE_REQUIRED: "redirectLocaleRequired",
  REDIRECT_LOCALE_DISABLED: "redirectLocaleDisabled",
  REDIRECT_TARGET_UNAVAILABLE: "redirectTargetUnavailable",
  REDIRECT_SOURCE_PUBLISHED: "redirectSourcePublished",
  REDIRECT_SOURCE_RESERVED: "redirectSourceReserved",
  REDIRECT_SOURCE_INVALID: "redirectSourceInvalid",
  MENU_TARGET_UNAVAILABLE: "menuTargetUnavailable",
  MENU_IMAGE_UNAVAILABLE: "menuImageUnavailable",
  MENU_CHANGED: "menuChanged",
  REDIRECT_CHAIN_TOO_LONG: "redirectChainTooLong",
  PILOT_PAGE_LIMIT: "pilotPageLimit",
  REVALIDATION_UNCONFIGURED: "revalidationUnconfigured",
  SITE_DESCRIPTION_LOCALE_NOT_ENABLED: "siteDescriptionLocaleNotEnabled",
  SITE_NAME_REQUIRED: "siteNameRequired",
  SITE_URL_INVALID: "siteUrlInvalid",
  INVALID_EMAIL_OR_PASSWORD: "invalidCredentials",
  INVALID_PASSWORD: "invalidPassword",
  INVALID_EMAIL: "invalidEmail",
  PASSWORD_TOO_SHORT: "passwordTooShort",
  PASSWORD_TOO_LONG: "passwordTooLong",
  USER_ALREADY_EXISTS: "accountExists",
  invalid_url: "invalidUrl",
  forbidden_scheme: "urlScheme",
  forbidden_port: "urlPort",
  credentials: "urlCredentials",
  local_hostname: "urlLocal",
  non_global_ip: "urlIp",
  redirect_location_missing: "urlRedirectMissing",
  redirect_status_unsupported: "urlRedirectUnsupported",
  redirect_limit: "urlRedirectLimit",
} as const

const IMAGE_REASON_KEYS = {
  unsupported_mime: "imageUnsupported",
  mime_mismatch: "imageMimeMismatch",
  truncated: "imageTruncated",
  malformed: "imageMalformed",
  dimensions_missing: "imageDimensionsMissing",
  invalid_dimensions: "imageDimensionsInvalid",
  scan_limit: "imageScanLimit",
} as const

export type CaughtErrorKey =
  | (typeof ERROR_KEYS)[keyof typeof ERROR_KEYS]
  | (typeof IMAGE_REASON_KEYS)[keyof typeof IMAGE_REASON_KEYS]
  | "copyContentTypeArchived" | "copyContentTypeInactive" | "copyBlockArchived"
  | "copyBlockUnavailable" | "copyContentInvalid" | "restoreChoiceGone" | "sitePausedPublish"

function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[name]
    : undefined
}

/** Never display server/provider messages; unknown failures use the caller's translated fallback. */
export function caughtErrorMessage(
  error: unknown,
  translate: (key: CaughtErrorKey, values?: { code: string; block?: string; field?: string; choice?: string }) => string,
  fallback: string,
  includeUnknownCode = false,
  publishing = false
): string {
  const data: unknown = error instanceof ConvexError ? error.data : error
  if (field(data, "category") === "MODEL_UNAVAILABLE") return translate("aiModelUnavailable")
  const code = typeof data === "string" ? data : field(data, "code")
  if (code === "RESTORE_CHOICE_GONE") {
    const [block, name] = ["blockType", "field"].map((key) => humanize(String(field(data, key)).split(".").at(-1)!))
    return translate("restoreChoiceGone", { code, block, field: name, choice: String(field(data, "choice")) })
  }
  // A Duplicate fallback may expose a stable code, never arbitrary diagnostic prose.
  const unknownFallback = includeUnknownCode && typeof code === "string" && /^[A-Z][A-Z0-9_]{1,100}$/.test(code)
    ? `${fallback} (${code})` : fallback
  if (includeUnknownCode && typeof data === "string") {
    // These older guards return prose rather than codes. Recognize their known
    // shapes without ever showing block paths, content, or provider diagnostics.
    if (/^Content Type "[a-z0-9-]+" is archived and cannot be used for new documents\. Restore it before creating or duplicating documents\.$/.test(data))
      return translate("copyContentTypeArchived", { code: "PAGE_COPY_CONTENT_TYPE_ARCHIVED" })
    if (/^Content Type "[a-z0-9-]+" is not active in this starter and cannot be used to create documents\.$/.test(data))
      return translate("copyContentTypeInactive", { code: "PAGE_COPY_CONTENT_TYPE_INACTIVE" })
    if (/^Archived Block Type "[^"\n]+" cannot be added to a Page\.$/.test(data))
      return translate("copyBlockArchived", { code: "PAGE_COPY_BLOCK_ARCHIVED" })
    if (data.startsWith("Cannot create content because installed block code is unavailable at ") || data.startsWith("Cannot create content because Block presentation "))
      return translate("copyBlockUnavailable", { code: "PAGE_COPY_BLOCK_UNAVAILABLE" })
    if (data.startsWith("Invalid rich-text content: ") || data.startsWith("Invalid title: ") || data === "Each block on a page must have its own non-empty ID. Refresh the editor and save again.")
      return translate("copyContentInvalid", { code: "PAGE_COPY_CONTENT_INVALID" })
  }
  if (code === "INVALID_IMAGE_DIMENSIONS") {
    const reason = field(data, "reason")
    if (
      typeof reason === "string" &&
      Object.hasOwn(IMAGE_REASON_KEYS, reason)
    ) {
      return translate(
        IMAGE_REASON_KEYS[reason as keyof typeof IMAGE_REASON_KEYS]
      )
    }
    return unknownFallback
  }
  if (publishing && code === "SITE_PAUSED") return translate("sitePausedPublish")
  if (typeof code === "string" && Object.hasOwn(ERROR_KEYS, code)) {
    return translate(ERROR_KEYS[code as keyof typeof ERROR_KEYS], { code })
  }
  return unknownFallback
}

/** Stable AI refusal identity; translated labels never decide model availability. */
export function isUnavailableModelError(error: unknown): boolean {
  const data: unknown = error instanceof ConvexError ? error.data : error
  return data === "AI_MODEL_NO_LONGER_AVAILABLE" || field(data, "category") === "MODEL_UNAVAILABLE"
}
