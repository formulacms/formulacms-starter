/**
 * The factory gate (ADR-0059, amendment 2026-11-21 (6)). Read-only: it runs
 * every factory check, reports every failure with its repair and exits 1 on
 * any failure. The starter `pnpm build` runs it before `next build`, and
 * `pnpm check:preflight` runs the same checks.
 *
 * It also runs the site check (ownership boundary design, section 5.4): it
 * refuses what would break the site's `site/` folder and prints warnings for
 * the rest. A warning never changes the exit code, and the check writes nothing.
 *
 *   pnpm check:factories
 */
import { factoryChecksReport, runFactoryCheck, runFactoryChecks } from "../lib/factories/gate"
import { checkSite, siteRefusalText, siteWarningsText, type SiteCheckResult } from "../lib/site/site-check"

let site: SiteCheckResult = { refusals: [], warnings: [] }
const checks = await runFactoryChecks()
checks.push(
  await runFactoryCheck("Site folder", () => {
    site = checkSite()
    return siteRefusalText(site)
  })
)

const warnings = siteWarningsText(site)
if (warnings) console.warn(warnings)
const { passed, text } = factoryChecksReport(checks)
if (passed) {
  console.log(text)
} else {
  console.error(text)
  process.exit(1)
}
