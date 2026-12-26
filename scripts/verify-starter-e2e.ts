import {
  chromium,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "playwright"
import { slugify } from "../convex/lib/contentTypes/routing"
import { getPublicMessages } from "../lib/i18n/public-messages"
import {
  adminMessagesForResolvedLocale,
  setupMessagesForResolvedLocale,
} from "./lib/browser-admin-messages"
import { assertAuthoritativeSetupComplete } from "./lib/browser-setup-authority"
import { main as createOwnerRecoveryLink } from "./owner-recover"

const CREATED_PAGE_URL = /\/admin\/pages\/(?!new\b)[^/?#]+(?:\?[^#]*)?$/

const baseUrl = normalizeBaseUrl(
  process.env.PUBLIC_BASE_URL ?? "http://localhost:3000"
)
const onboardingMode = parseOnboardingMode(
  process.env.STARTER_E2E_ONBOARDING ?? "skip"
)
const navigationTimeoutMs = Number(
  process.env.STARTER_E2E_NAV_TIMEOUT_MS ?? 60_000
)
const secrets = new Set<string>()

/**
 * Keeps a credential out of every log: GitHub Actions masks it, and
 * `redact` removes it from every error this script prints.
 */
function secret<T extends string | undefined>(value: T): T {
  if (value && !secrets.has(value)) {
    secrets.add(value)
    if (process.env.GITHUB_ACTIONS === "true") {
      console.log(`::add-mask::${value}`)
    }
  }
  return value
}

/** `text` with every credential (plain or URL-encoded) replaced. */
export function redact(text: string) {
  let result = text
  for (const value of secrets) {
    for (const form of new Set([value, encodeURIComponent(value)])) {
      result = result.replaceAll(form, "<redacted>")
    }
  }
  return result
}

const unique = `${Date.now()}-${Math.random().toString(16).slice(2)}`
// The env can choose the owner, so a later run can sign in as it.
const ownerUsername =
  process.env.STARTER_E2E_OWNER_USERNAME ?? `starter-e2e-${unique}`
const ownerPassword = secret(
  process.env.STARTER_E2E_OWNER_PASSWORD ?? "starter-e2e-password"
)
const ownerClaim = secret(process.env.STARTER_E2E_OWNER_CLAIM)
// The account that takes the site over through the recovery link.
const recoveredUsername = secret(
  process.env.STARTER_E2E_RECOVERED_USERNAME ?? `starter-e2e-recovered-${unique}`
)
const recoveredPassword = secret(
  process.env.STARTER_E2E_RECOVERED_PASSWORD ?? `recovered-${unique}`
)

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
    published.or(warning).first(),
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

const noindexMeta =
  /<meta[^>]+name=["']robots["'][^>]+noindex|<meta[^>]+content=["'][^"']*noindex/

/**
 * Retries `check` on a short interval until it returns null, then fails with
 * its last problem at the deadline. Public pages and the sitemap may lag
 * behind a publish, an unpublish or a sign-out, so checks never use a fixed
 * sleep. Each attempt gets the time left: its requests and navigations stop
 * at the deadline, and an answer after the deadline fails too.
 */
export async function retryUntil(
  what: string,
  check: (timeLeft: { ms: number; signal: AbortSignal }) => Promise<string | null>,
  timeoutMs = 60_000
) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    // At least 1 ms: Playwright reads a timeout of 0 as no timeout.
    const ms = Math.max(1, deadline - Date.now())
    let problem: string | null
    try {
      problem = await check({ ms, signal: AbortSignal.timeout(ms) })
    } catch (error) {
      if (!(error instanceof Error && error.name === "TimeoutError")) throw error
      problem = "no answer before the deadline"
    }
    if (Date.now() > deadline) {
      throw new Error(
        `${what}: ${problem ?? "answered only after the deadline"} (still after ${timeoutMs / 1000} s).`
      )
    }
    if (problem === null) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

/** Fetches a public address with no cookies, as a signed-out visitor. */
async function waitForPublic(
  path: string,
  problem: (status: number, body: string) => string | null
) {
  await retryUntil(path, async ({ signal }) => {
    const response = await fetch(url(path), { redirect: "manual", signal })
    return problem(response.status, await response.text())
  })
}

function notFoundWithNoindex(status: number, body: string) {
  if (status !== 404) return `returned ${status}; expected 404`
  return noindexMeta.test(body) ? null : "404 without a robots noindex meta"
}

/**
 * The page paths in the child sitemaps that /sitemap.xml (an index) lists, or
 * a problem. A child of a superseded version answers 404, so a non-200 answer
 * is retried like any other lag.
 */
async function sitemapPaths(signal: AbortSignal): Promise<string[] | string> {
  const locations = (body: string) =>
    [...body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1])
  const index = await fetch(url("/sitemap.xml"), { signal })
  if (index.status !== 200) return `/sitemap.xml returned ${index.status}`
  const paths: string[] = []
  for (const child of locations(await index.text())) {
    const childPath = new URL(child).pathname
    const response = await fetch(url(childPath), { signal })
    if (response.status !== 200) return `${childPath} returned ${response.status}`
    paths.push(...locations(await response.text()).map((page) => new URL(page).pathname))
  }
  return paths
}

/** Waits until the sitemap lists `path` (or, with `listed` false, no longer does). */
async function waitForSitemap(path: string, listed: boolean) {
  await retryUntil("The sitemap", async ({ signal }) => {
    const paths = await sitemapPaths(signal)
    if (typeof paths === "string") return paths
    if (paths.includes(path) === listed) return null
    return listed ? `does not list ${path}` : `still lists ${path}`
  })
}

/**
 * The preview tab must show the draft at `path`. No page prints its own name,
 * and the tab title comes from published content only, so neither can prove
 * it. The preview bar can: only a page that was found prints it, its exit link
 * holds that page's address, and it says that the content is a draft. "Page
 * not found", an error and the sign-in page have no such bar.
 */
async function assertDraftPreview(preview: Page, path: string) {
  try {
    await preview
      .locator(`a[href="/api/preview/exit?path=${encodeURIComponent(path)}"]`)
      .waitFor()
    const { chrome } = getPublicMessages(await pageLocale(preview))
    await preview
      .getByText(chrome.previewShowing.replace("{status}", chrome.draft), {
        exact: true,
      })
      .waitFor({ timeout: 5_000 })
    if (new URL(preview.url()).pathname !== path) throw new Error()
  } catch {
    const address = new URL(preview.url()).pathname
    const tab = await preview.title().catch(() => "")
    throw new Error(
      `The owner's preview did not show the draft page ${path}. It shows ${address} with the tab title "${tab}".`
    )
  }
}

/**
 * The page's life cycle, as a signed-out visitor sees it: a draft is private,
 * preview is owner-only, publish makes it public and listed, a later draft
 * stays private, and Unpublish removes it. Public checks use cookie-less
 * requests, so the owner's preview (Draft Mode) cookies never leak into them.
 * CI serves the production build with next start.
 */
async function runPagePublication(page: Page) {
  await runOwnerSignIn(page)
  await page.goto(url("/admin/pages/new?type=page"))
  const messages = adminMessagesForResolvedLocale(await pageLocale(page))
  const { editor } = messages
  const type = messages.sidebar.contentType.page.singular.toLowerCase()
  const title = `Starter E2E page ${unique}`
  await page.getByLabel(messages.pages.newForm.nameLabel).fill(title)
  await page.getByRole("button", {
    name: messages.pages.newForm.create.replace("{type}", type),
    exact: true,
  }).click()
  await page.waitForURL(CREATED_PAGE_URL, { timeout: 20_000 })

  const path = `/${slugify(title)}`
  await waitForPublic(path, notFoundWithNoindex)
  await waitForSitemap(path, false)
  await waitForPublic(`/starter-e2e-missing-${unique}`, notFoundWithNoindex)

  // The owner's preview shows the draft; the same preview address sends a
  // signed-out visitor to sign in.
  const previewRequest = page.context().waitForEvent("request", {
    predicate: (request) => new URL(request.url()).pathname === "/api/preview",
  })
  const [preview] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByRole("button", { name: editor.page.preview, exact: true }).click(),
  ])
  await assertDraftPreview(preview, path)
  await preview.close()
  const signedOut = await fetch((await previewRequest).url(), {
    redirect: "manual",
  })
  const location = signedOut.headers.get("location") ?? ""
  if (
    signedOut.status !== 307 ||
    new URL(location, baseUrl).pathname !== "/sign-in"
  ) {
    throw new Error(
      `A signed-out preview request returned ${signedOut.status}; expected 307 to /sign-in.`
    )
  }

  await publishThroughWarnings(page)
  await waitForPublic(path, (status, body) =>
    status !== 200
      ? `returned ${status}; expected 200`
      : body.includes(title)
        ? null
        : "does not show the published title"
  )
  await waitForSitemap(path, true)

  // A later draft stays private: the public page keeps the published name.
  const draftName = `Draft name ${unique}`
  await page
    .getByLabel(editor.page.pageName, { exact: true })
    .first()
    .fill(draftName)
  await page.getByRole("button", { name: editor.page.save, exact: true }).click()
  await assertVisible(
    page.getByText(editor.pageSave.saved, { exact: true }).first(),
    "The second draft was not saved."
  )
  await waitForPublic(path, (status, body) =>
    status !== 200
      ? `returned ${status}; expected 200`
      : !body.includes(title)
        ? "lost the published title"
        : body.includes(draftName)
          ? "shows the unpublished draft name"
          : null
  )

  await page.getByRole("button", { name: editor.page.moreActions }).click()
  await page.getByRole("menuitem", { name: editor.page.unpublish, exact: true }).click()
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: messages.pages.list.unpublish.confirm, exact: true })
    .click()
  await assertVisible(
    page.getByText(editor.pageSave.unpublished, { exact: true }),
    "The page did not unpublish."
  )
  await waitForPublic(path, notFoundWithNoindex)
  await waitForSitemap(path, false)
}

/**
 * The status of the app's own session refresh (POST /auth/refresh) from
 * `context`'s cookies: 200 while its session lives, 401 once it is gone.
 * The reply carries an access token, so only the status is read.
 */
async function refreshStatus(context: BrowserContext, timeout: number) {
  const response = await context.request.post(url("/auth/refresh"), {
    headers: { origin: new URL(baseUrl).origin },
    timeout,
  })
  return response.status()
}

/**
 * Owner recovery (ADR-0056 rule 4), the last owner step: the link from
 * `pnpm owner:recover` hands the site to a new account, and the old owner's
 * session ends. `ownerPage` is a browser already signed in as the owner.
 * The link and its token never reach a log or an error message.
 */
async function runOwnerRecovery(browser: Browser, ownerPage: Page) {
  await ownerPage.goto(url("/admin"))
  if (new URL(ownerPage.url()).pathname !== "/admin") {
    throw new Error("The owner did not reach /admin before recovery.")
  }
  // The old owner's page stops, so nothing else uses its session; the
  // refresh check runs once now, while the session lives.
  await ownerPage.goto("about:blank")
  const oldSession = ownerPage.context()
  const before = await refreshStatus(oldSession, navigationTimeoutMs)
  if (before !== 200) {
    throw new Error(`The owner's session refresh returned ${before} before recovery; expected 200.`)
  }
  // What the server answers the old session on /admin, read with no browser:
  // - "refused": a redirect to /sign-in, as a 3xx or as the refresh meta tag
  //   that Next.js streams inside a 200.
  // - "served": a 200 with no refresh meta tag.
  // - "other": any other status or redirect.
  // - "unasked": the time ran out before the request could start.
  // Only the status, the redirect address and the refresh meta tags are read.
  // The old session's cookies go back after each request.
  const probeAdmin = async (
    timeout: number
  ): Promise<{ verdict: "refused" | "served" | "other" | "unasked"; status: number }> => {
    const end = Date.now() + timeout
    const cookies = await oldSession.cookies()
    // One clock read: the request gets the time left, and none means no request.
    const left = end - Date.now()
    if (left < 1) return { verdict: "unasked", status: 0 }
    const toSignIn = (address: string) => {
      try {
        return new URL(address, url("/admin")).pathname === "/sign-in"
      } catch {
        return false
      }
    }
    try {
      const response = await oldSession.request.get(url("/admin"), {
        maxRedirects: 0,
        timeout: left,
      })
      const status = response.status()
      if (status >= 300 && status < 400) {
        const location = response.headers()["location"]
        return { verdict: location && toSignIn(location) ? "refused" : "other", status }
      }
      if (status !== 200) return { verdict: "other", status }
      const html = await response.text()
      const refreshTags = (html.match(/<meta\b[^>]*>/gi) ?? []).filter((tag) =>
        /\shttp-equiv\s*=\s*["']refresh["']/i.test(tag)
      )
      if (refreshTags.length === 0) return { verdict: "served", status }
      const refused = refreshTags.some((tag) => {
        const content = tag.match(/\scontent\s*=\s*["']\s*\d+\s*;\s*url\s*=\s*([^"']+)["']/i)
        return content !== null && toSignIn(content[1].trim())
      })
      return { verdict: refused ? "refused" : "other", status }
    } finally {
      await oldSession.clearCookies()
      await oldSession.addCookies(cookies)
    }
  }
  // Control: the probe must see the admin served while the session lives.
  const control = await probeAdmin(navigationTimeoutMs)
  if (control.verdict !== "served") {
    throw new Error(
      `The /admin probe did not see the admin before recovery. Verdict: ${control.verdict}, status ${control.status}.`
    )
  }

  const link = (await createOwnerRecoveryLink([]))[1] ?? ""
  let token = ""
  try {
    const parsed = new URL(link)
    token = secret(parsed.searchParams.get("token") ?? "")
    if (parsed.origin !== new URL(baseUrl).origin || !token) throw new Error()
  } catch {
    throw new Error(
      `pnpm owner:recover did not print a recovery link for ${new URL(baseUrl).origin}.`
    )
  }

  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(navigationTimeoutMs)
    page.setDefaultTimeout(navigationTimeoutMs)
    await page.goto(link)
    await waitForSettled(page)
    const messages = adminMessagesForResolvedLocale(await pageLocale(page))
    const recover = messages.auth.recover
    await page.getByLabel(recover.usernameLabel, { exact: true }).fill(recoveredUsername)
    await page.getByLabel(recover.passwordLabel, { exact: true }).fill(recoveredPassword)
    await page.getByLabel(recover.confirmLabel, { exact: true }).fill(recoveredPassword)
    await page.getByRole("button", { name: recover.submit, exact: true }).click()
    await assertVisible(
      page.getByText(recover.success.replace("{username}", recoveredUsername)),
      "The recovery link did not hand the site to the new account.",
      20_000
    )
    await page
      .getByRole("button", { name: messages.setup.actions.openAdmin, exact: true })
      .click()
    await page.waitForURL((address) => address.pathname === "/admin", {
      timeout: 20_000,
    })
  } catch (error) {
    // Playwright errors quote the page address (with the token) and the
    // values it failed to fill.
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Owner recovery: ${redact(message)}`)
  } finally {
    await context.close()
  }

  // The refresh check proves the old session is revoked.
  // The server check proves /admin refuses that session.
  // The browser check proves the old owner reaches /sign-in. All share 90 s.
  const deadline = Date.now() + 90_000
  // A refused refresh clears the session cookies; they go back afterwards,
  // so the browser check below still runs with the old session.
  const oldCookies = await oldSession.cookies()
  await retryUntil(
    "The old owner's session",
    async ({ ms }) =>
      (await refreshStatus(oldSession, ms)) === 401
        ? null
        : "still refreshes after recovery",
    deadline - Date.now()
  )
  await oldSession.clearCookies()
  await oldSession.addCookies(oldCookies)
  // The server check passes only on "refused". It keeps the last answer it
  // saw: when the attempt that ends at the deadline gets no answer, the
  // failure still says what the server did, not "no answer before the deadline".
  let serverProblem: string | null = null
  await retryUntil(
    "The old owner's server page",
    async ({ ms }) => {
      let answer: Awaited<ReturnType<typeof probeAdmin>>
      try {
        answer = await probeAdmin(ms)
      } catch (error) {
        if (serverProblem && error instanceof Error && error.name === "TimeoutError") {
          return serverProblem
        }
        throw error
      }
      if (answer.verdict === "refused") return null
      if (answer.verdict === "unasked") return serverProblem ?? "no answer before the deadline"
      return (serverProblem =
        answer.verdict === "served"
          ? "server still serves /admin after recovery"
          : `server still serves /admin after recovery (status ${answer.status})`)
    },
    deadline - Date.now()
  )
  let browserProblem: string | null = null
  await retryUntil(
    "The old owner's browser",
    async ({ ms }) => {
      if (browserProblem) return browserProblem
      const end = Date.now() + ms
      await ownerPage.goto(url("/admin"), { timeout: ms })
      const remaining = end - Date.now()
      if (remaining <= 0) {
        return new URL(ownerPage.url()).pathname === "/sign-in"
          ? null
          : (browserProblem = "still opens /admin after recovery")
      }
      try {
        await ownerPage.waitForURL((u) => u.pathname === "/sign-in", {
          timeout: remaining,
        })
      } catch (error) {
        if (error instanceof Error && error.name === "TimeoutError") {
          return (browserProblem = "still opens /admin after recovery")
        }
        throw error
      }
      return null
    },
    deadline - Date.now()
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
      await withPage(browser, async (page) => {
        await runPagePublication(page)
        await runOwnerRecovery(browser, page)
      })
    }
    await withPage(browser, runRefusedSignIn)
  } finally {
    await browser.close()
  }

  const onboarding =
    onboardingMode === "skip"
      ? "onboarding skipped"
      : "single onboarding, page publication and owner recovery"
  console.log(`✓ Starter e2e passed (${onboarding}, sign-in).`)
}

const invokedPath = process.argv[1]?.replaceAll("\\", "/")
if (invokedPath?.endsWith("/scripts/verify-starter-e2e.ts")) {
  main().catch((error) => {
    console.error(redact(error instanceof Error ? error.message : String(error)))
    process.exit(1)
  })
}
