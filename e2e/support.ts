import { expect, type Browser, type Page } from "playwright/test"
import { ConvexHttpClient } from "convex/browser"
import { createTranslator } from "next-intl"
// Playwright loads specs as ES modules here ("type": "module"), and Node
// refuses a JSON import without this attribute.
import en from "../messages/admin/en.json" with { type: "json" }
import fr from "../messages/admin/fr.json" with { type: "json" }
import {
  INSTALLED_BLOCK_TYPES,
  isEditorialTextPrimitive,
  readInstalledBlockDefinition,
  type Primitive,
} from "../convex/lib/blocks"
import { createSampleBlock } from "../convex/lib/blocks/sample"

export type AdminLocale = "en" | "fr"

/** The admin bundle the page resolved, read from `<html lang>`. */
export async function adminLocale(page: Page): Promise<AdminLocale> {
  return (await page.locator("html").getAttribute("lang")) === "fr" ? "fr" : "en"
}

export function adminMessages(locale: AdminLocale): typeof en {
  return locale === "fr" ? fr : en
}

/** Formats admin copy exactly as next-intl renders it (ICU placeholders and plurals). */
export function adminTranslator(locale: AdminLocale) {
  return createTranslator({ locale, messages: adminMessages(locale) })
}

export function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is required for this E2E scenario`)
  return value
}

export function localOrigin(): string {
  return new URL(process.env.PUBLIC_BASE_URL ?? "http://127.0.0.1:3000").origin
}

export function localPath(name: string): string {
  const path = required(name)
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new Error(`${name} must be an app-local absolute path`)
  }
  return path
}

/** Signs in by username through the sign-in form (it posts to /auth/signin). */
async function signIn(page: Page, username: string, password: string) {
  await page.goto("/sign-in")
  const messages = adminMessages(await adminLocale(page))
  await expect(page.getByRole("heading", { name: messages.auth.signIn.form.title })).toBeVisible()
  await page.getByLabel(messages.auth.signIn.form.usernameLabel).fill(username)
  await page.getByLabel(messages.auth.signIn.form.passwordLabel).fill(password)
  await page.getByRole("button", { name: messages.auth.signIn.form.submit }).click()
  await expect(page).toHaveURL(/\/admin(?:\/|$)/)
}

export async function ownerPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: localOrigin() })
  const page = await context.newPage()
  await signIn(page, required("FR6_E2E_OWNER_USERNAME"), required("FR6_E2E_OWNER_PASSWORD"))
  return page
}

function localConvexClient() {
  const url = new URL(required("NEXT_PUBLIC_CONVEX_URL"))
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) {
    throw new Error("NEXT_PUBLIC_CONVEX_URL must identify the local test backend")
  }
  return new ConvexHttpClient(url.origin)
}

// Convex Auth access tokens live 60 seconds (convex/auth.ts), shorter than
// most specs. The client asks the sign-in refresh route for a new one when
// the current one is half spent.
const TOKEN_REFRESH_AFTER_MS = 30_000

/**
 * A Convex client signed in as the page's session. It refreshes through
 * `/auth/refresh` with the page's own cookie jar, so the browser and the
 * client keep one rotating refresh token. When the session has ended (signed
 * out or revoked), later calls run signed out.
 */
export async function clientFor(page: Page): Promise<ConvexHttpClient> {
  const request = page.context().request
  let token: string | null = null
  let mintedAt = 0
  const refresh = async () => {
    const response = await request.post(`${localOrigin()}/auth/refresh`, {
      headers: { Origin: localOrigin(), "content-type": "application/json" },
      data: {},
      failOnStatusCode: false,
    })
    const body = (await response.json().catch(() => null)) as {
      tokens?: { accessToken?: unknown } | null
    } | null
    const accessToken = body?.tokens?.accessToken
    token = response.ok() && typeof accessToken === "string" ? accessToken : null
    mintedAt = Date.now()
  }
  await refresh()
  if (token === null) throw new Error("The authenticated session did not receive a Convex token")
  const url = localConvexClient().url
  return new ConvexHttpClient(url, {
    fetch: async (input, init) => {
      if (token !== null && Date.now() - mintedAt > TOKEN_REFRESH_AFTER_MS) await refresh()
      const headers = new Headers(init?.headers)
      if (token === null) headers.delete("Authorization")
      else headers.set("Authorization", `Bearer ${token}`)
      return fetch(input, { ...init, headers })
    },
  })
}

/** A block the preview click-timing spec seeds, and the field paths it clicks. */
export type ClickSeed = { type: string; field: string }

const twoWords = (text: string | undefined) => /\S+\s+\S/.test(text ?? "")

/**
 * The blocks the preview click-timing spec seeds, picked from the installed
 * block registry by capability, so the spec names no block type and fits any
 * starter. Only blocks the picker offers with "Add example" count (installed,
 * no module needed). `titled`: the first block with a title field and a
 * one-line plain text field of at least two words in its example; `below` is
 * its first other rich text field. `body`: the first other block with a rich text field that
 * holds several paragraphs (contract `basic` or `full`); the spec writes the
 * two paragraphs it clicks, since an example may have only one.
 * Undefined when no installed block has the capability.
 */
export function clickTimingSeeds() {
  const seeds: {
    titled?: ClickSeed & { title: string; below?: string }
    body?: ClickSeed
  } = {}
  for (const type of INSTALLED_BLOCK_TYPES) {
    const definition = readInstalledBlockDefinition(type)
    if (definition.requiresModule) continue
    const fields = Object.entries(definition.primary.config.fields as Record<string, Primitive>)
    const example = createSampleBlock(type).primary as Record<string, unknown>
    const value = (key: string) => (typeof example[key] === "string" ? (example[key] as string) : "")
    const title = fields.find(
      ([key, field]) =>
        field.kind === "richText" &&
        field.config.contract === "title" &&
        value(key) !== ""
    )
    if (title && !seeds.titled) {
      const line = fields.find(
        ([key, field]) =>
          isEditorialTextPrimitive(field) &&
          field.kind === "text" &&
          field.config.multiline !== true &&
          twoWords(value(key))
      )
      const below = fields.find(
        ([, field]) =>
          field.kind === "richText" && field.config.contract !== "title"
      )
      if (line)
        seeds.titled = {
          type,
          title: `primary.${title[0]}`,
          field: `primary.${line[0]}`,
          ...(below ? { below: `primary.${below[0]}` } : {}),
        }
    }
    if (type !== seeds.titled?.type && !seeds.body) {
      const body = fields.find(
        ([, field]) =>
          field.kind === "richText" &&
          (field.config.contract === "basic" || field.config.contract === "full")
      )
      if (body) seeds.body = { type, field: `primary.${body[0]}` }
    }
  }
  return seeds
}
