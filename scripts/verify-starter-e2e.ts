import { chromium, type Browser, type Locator, type Page } from "playwright"
import { slugify } from "../convex/lib/contentTypes/routing"
import { getPublicMessages } from "../lib/i18n/public-messages"
import {
  adminMessagesForResolvedLocale,
  setupMessagesForResolvedLocale,
} from "./lib/browser-admin-messages"
import { assertAuthoritativeSetupComplete } from "./lib/browser-setup-authority"

const baseUrl = normalizeBaseUrl(
  process.env.PUBLIC_BASE_URL ?? "http://localhost:3000"
)
const onboardingMode = parseOnboardingMode(
  process.env.STARTER_E2E_ONBOARDING ?? "skip"
)
const navigationTimeoutMs = Number(
  process.env.STARTER_E2E_NAV_TIMEOUT_MS ?? 60_000
)
const unique = `${Date.now()}-${Math.random().toString(16).slice(2)}`
const ownerUsername = `starter-e2e-${unique}`
const ownerPassword = "starter-e2e-password"
const ownerClaim = process.env.STARTER_E2E_OWNER_CLAIM

type OnboardingMode = "skip" | "single"

function normalizeBaseUrl(value: string) {
  return value.replace(/\/+$/, "")
}

function parseOnboardingMode(value: string): OnboardingMode {
  if (value === "skip" || value === "single") {
    return value
  }
  throw new Error("STARTER_E2E_ONBOARDING must be one of: skip, single")
}

function url(path: string) {
  return `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`
}

async function assertServerReachable() {
  try {
    await fetch(baseUrl, { redirect: "manual" })
  } catch {
    throw new Error(
      `Could not reach ${baseUrl}. Start Next and Convex before running check:e2e.`
    )
  }
}

async function waitForSettled(page: Page) {
  await page.waitForLoadState("domcontentloaded")
  await page.waitForLoadState("networkidle").catch(() => null)
}

async function assertVisible(
  locator: Locator,
  message: string,
  timeout = 15_000
) {
  try {
    await locator.waitFor({ state: "visible", timeout })
  } catch {
    throw new Error(message)
  }
}

async function pageLocale(page: Page) {
  const locale = await page.locator("html").getAttribute("lang")
  if (!locale) {
    throw new Error("Browser verification requires a resolved <html lang>.")
  }
  return locale
}

// Match the translated progress template without encoding the step count.
function stepHeading(page: Page, template: string, name: string) {
  const pattern = template
    .replace("{current}", name)
    .replace("{step}", "\\d+")
    .replace("{total}", "\\d+")
  return page.getByText(new RegExp("^" + pattern + "$"))
}

async function runOnboarding(page: Page) {
  if (!ownerClaim) {
    throw new Error(
      "STARTER_E2E_OWNER_CLAIM must match FORMULACMS_OWNER_CLAIM for onboarding verification."
    )
  }
  await page.goto(url("/setup"))
  await waitForSettled(page)
  const setup = setupMessagesForResolvedLocale(await pageLocale(page)).setup

  await assertVisible(
    page.getByRole("heading", { name: setup.wizard.title }),
    "Onboarding e2e requires a fresh deployment where /setup renders the wizard. Run this mode against a reset disposable deployment."
  )

  // Setup opens on the language step: accept the prefilled choices.
  await page.getByRole("button", { name: setup.actions.continue }).click()
  await page.getByLabel(setup.fields.name).fill("Starter E2E")
  await page.getByLabel(setup.fields.username).fill(ownerUsername)
  await page.getByLabel(setup.fields.newPassword).fill(ownerPassword)
  await page.getByLabel(setup.fields.confirmPassword).fill(ownerPassword)
  await page.getByLabel(setup.fields.ownerCode).fill(ownerClaim)
  await page.getByRole("button", { name: setup.actions.createAccount }).click()

  await assertVisible(
    stepHeading(page, setup.wizard.progress, setup.steps.identity),
    "Onboarding did not advance to site identity.",
    20_000
  )
  await page.getByLabel(setup.fields.siteName).fill("Starter E2E")
  await page.getByLabel(setup.fields.siteUrl).fill(baseUrl)
  await page
    .getByLabel(setup.fields.siteDescription)
    .fill("Automated starter verification site.")
  // Setup is one atomic bootstrap: it saves the one site language, creates a
  // published empty home (B52) and marks setup complete. Email and AI live in Settings.
  await page.getByRole("button", { name: setup.actions.finishSetup }).click()
  await page.waitForURL(/\/admin(?:\/)?$/, { timeout: 20_000 })

  // Setup publishes the empty home (B52), which invites the owner to add blocks.
  await page.goto(url("/"))
  await waitForSettled(page)
  const publicMessages = getPublicMessages(await pageLocale(page))
  await assertVisible(
    page.getByText(publicMessages.chrome.homeNoBlocks, { exact: true }),
    "A fresh site's home should show the add-blocks placeholder."
  )
  if (
    (await page
      .getByRole("heading", {
        name: getPublicMessages(await pageLocale(page)).notFound.title,
      })
      .count()) > 0
  ) {
    throw new Error("A fresh site's home should not show the not-found page.")
  }
}

/** Signs in through the sign-in form, which posts to /auth/signin. */
async function submitSignIn(page: Page, username: string, password: string) {
  await page.goto(url("/sign-in"))
  await waitForSettled(page)
  assertAuthoritativeSetupComplete(page.url(), "check:e2e")
  const signIn = adminMessagesForResolvedLocale(await pageLocale(page)).auth
    .signIn
  await assertVisible(
    page.getByRole("heading", { name: signIn.form.title }),
    "Sign-in page heading did not render."
  )
  await page.getByLabel(signIn.form.usernameLabel).fill(username)
  await page.getByLabel(signIn.form.passwordLabel).fill(password)
  await page.getByRole("button", { name: signIn.form.submit }).click()
  return signIn
}

// An unknown username gets the same neutral refusal as a wrong password.
async function runRefusedSignIn(page: Page) {
  const signIn = await submitSignIn(page, `unknown-${unique}`, ownerPassword)
  await assertVisible(
    page.getByText(signIn.errors.invalidCredentials),
    "Sign-in did not refuse an unknown username with the neutral message.",
    20_000
  )
}

// The owner made by onboarding signs in again in a fresh browser.
async function runOwnerSignIn(page: Page) {
  await submitSignIn(page, ownerUsername, ownerPassword)
  await page.waitForURL(/\/admin(?:\/|$)/, { timeout: 20_000 })
}

async function publishThroughWarnings(page: Page) {
  const { editor } = adminMessagesForResolvedLocale(await pageLocale(page))
  await page
    .getByRole("button", { name: editor.page.publish, exact: true })
    .click()
  const published = page.getByText(editor.pageSave.published, { exact: true })
  const warning = page.getByRole("heading", {
    name: editor.page.prePublish.warningsTitle,
  })
  await assertVisible(
    published.or(warning),
    "Publish did not finish or show its warnings."
  )
  if (await warning.isVisible()) {
    await page.getByRole("button", {
      name: editor.page.prePublish.publishAnyway,
      exact: true,
    }).click()
    await assertVisible(
      published,
      "The page did not publish after accepting warnings."
    )
  }
}

/** Real draft/public status checks; CI serves the production build with next start. */
async function runDraftPagePublish(page: Page) {
  await runOwnerSignIn(page)
  await page.goto(url("/admin/pages/new?type=page"))
  const messages = adminMessagesForResolvedLocale(await pageLocale(page))
  const type = messages.sidebar.contentType.page.singular.toLowerCase()
  const title = `Starter E2E page ${unique}`
  await page.getByLabel(messages.pages.newForm.titleLabel).fill(title)
  await page.getByRole("button", {
    name: messages.pages.newForm.create.replace("{type}", type),
    exact: true,
  }).click()
  await page.waitForURL(/\/admin\/pages\/[^/]+$/, { timeout: 20_000 })

  const path = `/${slugify(title)}`
  const draft = await page.request.get(url(path), { maxRedirects: 0 })
  if (draft.status() !== 404) {
    throw new Error(`Draft ${path} returned ${draft.status()}; expected 404.`)
  }
  const missingPath = `/starter-e2e-missing-${unique}`
  const missing = await page.request.get(url(missingPath), { maxRedirects: 0 })
  if (missing.status() !== 404) {
    throw new Error(
      `Missing page ${missingPath} returned ${missing.status()}; expected 404.`
    )
  }

  await publishThroughWarnings(page)
  const published = await page.goto(url(path))
  if (published?.status() !== 200) {
    throw new Error(
      `Published ${path} returned ${published?.status()}; expected 200.`
    )
  }
  await assertVisible(
    page.getByRole("heading", { name: title, exact: true }),
    "The published page did not show its title."
  )
}

async function withPage<T>(
  browser: Browser,
  run: (page: Page) => Promise<T>
): Promise<T> {
  const context = await browser.newContext()
  const page = await context.newPage()
  page.setDefaultNavigationTimeout(navigationTimeoutMs)
  page.setDefaultTimeout(navigationTimeoutMs)
  try {
    return await run(page)
  } finally {
    await context.close()
  }
}

async function main() {
  await assertServerReachable()
  const browser = await chromium.launch({ headless: true })
  try {
    if (onboardingMode === "single") {
      await withPage(browser, runOnboarding)
      await withPage(browser, runOwnerSignIn)
      await withPage(browser, runDraftPagePublish)
    }
    await withPage(browser, runRefusedSignIn)
  } finally {
    await browser.close()
  }

  const onboarding =
    onboardingMode === "skip"
      ? "onboarding skipped"
      : "single onboarding, draft publication and production 404s"
  console.log(`✓ Starter e2e passed (${onboarding}, sign-in).`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
