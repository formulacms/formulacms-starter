import { describe, expect, it } from "vitest"
import { ConvexError } from "convex/values"
import { createTranslator } from "next-intl"
import en from "@/messages/admin/en.json"
import fr from "@/messages/admin/fr.json"
import { BOUNDED_PILOT_MAX_PAGE_COUNT } from "@/convex/lib/pilotEnvelope"
import { caughtErrorMessage } from "./caught-error"

const codeKeys = {
  SITE_TIMEZONE_REQUIRED: "siteTimezoneRequired",
  SITE_PAUSED: "sitePaused",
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
const reasons = {
  unsupported_mime: "imageUnsupported",
  mime_mismatch: "imageMimeMismatch",
  truncated: "imageTruncated",
  malformed: "imageMalformed",
  dimensions_missing: "imageDimensionsMissing",
  invalid_dimensions: "imageDimensionsInvalid",
  scan_limit: "imageScanLimit",
} as const

// Every recognized Duplicate refusal: stable server codes plus legacy prose shapes.
const duplicateRefusals = [
  ...Object.entries(codeKeys)
    .filter(([code]) => /^(PAGE_|PUBLISHED_SNAPSHOT_|SITE_LANGUAGE_|CMS_OWNER_|PILOT_PAGE_LIMIT|UNAUTHENTICATED|LOCALE_|BLOCK_|TITLE_)/.test(code))
    .map(([code, key]) => [code, key, code
] as const),
      ['Content Type "page" is archived and cannot be used for new documents. Restore it before creating or duplicating documents.', "copyContentTypeArchived", "PAGE_COPY_CONTENT_TYPE_ARCHIVED"],
      ['Content Type "page" is not active in this starter and cannot be used to create documents.', "copyContentTypeInactive", "PAGE_COPY_CONTENT_TYPE_INACTIVE"],
      ['Archived Block Type "hero" cannot be added to a Page.', "copyBlockArchived", "PAGE_COPY_BLOCK_ARCHIVED"],
      ["Cannot create content because installed block code is unavailable at PRIVATE.", "copyBlockUnavailable", "PAGE_COPY_BLOCK_UNAVAILABLE"],
      ["Cannot create content because Block presentation unavailable at PRIVATE.", "copyBlockUnavailable", "PAGE_COPY_BLOCK_UNAVAILABLE"],
      ["Invalid rich-text content: PRIVATE", "copyContentInvalid", "PAGE_COPY_CONTENT_INVALID"],
      ["Invalid title: PRIVATE", "copyContentInvalid", "PAGE_COPY_CONTENT_INVALID"],
      ["Each block on a page must have its own non-empty ID. Refresh the editor and save again.", "copyContentInvalid", "PAGE_COPY_CONTENT_INVALID"],

] as const

for (const [locale, messages] of [
  ["en", en],
  ["fr", fr],
] as const) {
  describe(`caught error translated display ${locale}`, () => {
    const t = createTranslator({ locale, messages, namespace: "caughtErrors" })
    const fallback =
      locale === "fr"
        ? "Impossible d’effectuer cette action."
        : "Could not complete this action."
    for (const [code, key] of Object.entries(codeKeys)) {
      it(`translates ${code} without diagnostic prose`, () => {
        expect(
          caughtErrorMessage(
            new ConvexError({ code, message: "PRIVATE SERVER DETAIL" }),
            t,
            fallback
          )
        ).toBe(t(key as keyof typeof messages.caughtErrors, { code }))
        expect(
          caughtErrorMessage(
            { code, message: "PRIVATE PROVIDER DETAIL" },
            t,
            fallback
          )
        ).toBe(t(key as keyof typeof messages.caughtErrors, { code }))
      })
    }
    it("translates the plain MEDIA_TRASHED refusal", () => {
      expect(caughtErrorMessage(new ConvexError("MEDIA_TRASHED"), t, fallback))
        .toBe(t("mediaTrashed", { code: "MEDIA_TRASHED" }))
      expect(t("mediaTrashed", { code: "MEDIA_TRASHED" })).toContain("(MEDIA_TRASHED)")
    })
    it.each(duplicateRefusals)("renders a code and action for every Duplicate refusal: %s", (error, key, code) => {
      const message = caughtErrorMessage(new ConvexError(error), t, fallback, true)
      expect(message).toBe(t(key, { code }))
      expect(message).toContain(`(${code})`)
      expect(message).not.toBe(fallback)
      expect(message).not.toContain("PRIVATE")
      expect(message.split(".").length).toBeGreaterThan(2)
    })
    it("includes an unknown structured or Convex code only when requested", () => {
      for (const error of [new ConvexError("NEW_COPY_REFUSAL"), new ConvexError({ code: "NEW_COPY_REFUSAL", message: "PRIVATE" }), { code: "NEW_COPY_REFUSAL" }]) {
        expect(caughtErrorMessage(error, t, fallback, true)).toBe(`${fallback} (NEW_COPY_REFUSAL)`)
      }
      expect(caughtErrorMessage(new Error("PRIVATE"), t, fallback, true)).toBe(fallback)
      expect(caughtErrorMessage(new ConvexError("PRIVATE diagnostic"), t, fallback, true)).toBe(fallback)
    })
    for (const [reason, key] of Object.entries(reasons)) {
      it(`translates existing image reason ${reason}`, () => {
        expect(
          caughtErrorMessage(
            new ConvexError({
              code: "INVALID_IMAGE_DIMENSIONS",
              reason,
              message: "PNG diagnostic",
            }),
            t,
            fallback
          )
        ).toBe(t(key as keyof typeof messages.caughtErrors))
      })
    }
    it.each([
      new Error("Provider secret detail"),
      new ConvexError("Unknown server detail"),
      new ConvexError({ code: "UNKNOWN", message: "secret" }),
      { message: "secret" },
      null,
      undefined,
      { code: "constructor" },
      { code: "toString" },
      { code: "INVALID_IMAGE_DIMENSIONS", reason: "constructor" },
      { code: "INVALID_IMAGE_DIMENSIONS", reason: "unknown" },
      { code: "INVALID_IMAGE_DIMENSIONS" },
    ])("uses only operation fallback for unknown error %#", (error) => {
      expect(caughtErrorMessage(error, t, fallback)).toBe(fallback)
    })
    it("accepts a stable Convex string code without displaying other strings", () => {
      expect(
        caughtErrorMessage(new ConvexError("SLUG_TAKEN"), t, fallback)
      ).toBe(t("slugTaken"))
      expect(
        caughtErrorMessage(new ConvexError("PAGE_ADDRESS_LOOKUP_LIMIT"), t, fallback)
      ).toBe(t("pageAddressLookupLimit"))
    })
    it("the page limit message names the server's limit", () => {
      expect(t("pilotPageLimit").match(/\d+/g)).toEqual([
        String(BOUNDED_PILOT_MAX_PAGE_COUNT),
      ])
    })
    it("does not match a code embedded in arbitrary prose", () => {
      expect(
        caughtErrorMessage(new Error("secret SLUG_TAKEN secret"), t, fallback)
      ).toBe(fallback)
    })
  })
}

it.each([["en", en], ["fr", fr]] as const)("removed model copy is localized in %s", (locale, messages) => {
  const t = createTranslator({ locale, messages, namespace: "caughtErrors" })
  expect(caughtErrorMessage(new ConvexError({ category: "MODEL_UNAVAILABLE" }), t, "fallback")).toBe(messages.caughtErrors.aiModelUnavailable)
})

it.each([["en", en], ["fr", fr]] as const)("local removed-model refusal stays localized after serialization in %s", (locale, messages) => {
  const t = createTranslator({ locale, messages, namespace: "caughtErrors" })
  expect(caughtErrorMessage(new ConvexError("AI_MODEL_NO_LONGER_AVAILABLE"), t, "fallback")).toBe(messages.caughtErrors.aiModelUnavailable)
})

it.each([["en", en, "This page is out of date. Reload it to continue."],
  ["fr", fr, "Cette page n’est plus à jour. Rechargez-la pour continuer."]] as const)(
  "a refused Save from a page that is out of date says what to do in %s", (locale, messages, expected) => {
  const t = createTranslator({ locale, messages, namespace: "caughtErrors" })
  expect(caughtErrorMessage(new ConvexError({ code: "BLOCK_FIELDS_CHANGED", blockType: "event", field: "days.subTitle" }), t, "fallback")).toBe(expected)
})

it.each([["en", en, "This version was not restored. The field \"Day\" of the block \"Event\" has no choice \"Tuesday\" now. Put the choice back in the code of the block, then restore the version again."],
  ["fr", fr, "Cette version n’a pas été restaurée. Le champ « Day » du bloc « Event » n’a plus le choix « Tuesday ». Remettez ce choix dans le code du bloc, puis restaurez de nouveau la version."]] as const)(
  "a refused Restore names the block, the field and the choice in %s", (locale, messages, expected) => {
  const t = createTranslator({ locale, messages, namespace: "caughtErrors" })
  expect(caughtErrorMessage(new ConvexError({ code: "RESTORE_CHOICE_GONE", blockType: "event", field: "shifts.day", choice: "Tuesday" }), t, "fallback")).toBe(expected)
})
