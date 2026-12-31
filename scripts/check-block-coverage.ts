/**
 * Block field coverage (ADR-0059, amendment 2026-11-21 (7)). Read-only: it
 * renders each registered block presentation once with populated sample
 * content and checks that every text, rich text and image field carries its
 * page-editor click marker. `pnpm build` runs it after `pnpm check:factories`
 * and before `next build`.
 *
 * Exit 1 when a completed render shows a field without its marker, and when a
 * block cannot load or render: then it is reported as unverified.
 *
 *   pnpm check:blocks:coverage
 */
import { coverageReport } from "../lib/blocks/authoring/coverage-report"
import { registerBlockStubs } from "./verify-block-stubs"

registerBlockStubs()

let report: ReturnType<typeof coverageReport>
try {
  const { checkBlockFieldCoverage } =
    await import("../lib/blocks/authoring/verify-coverage")
  report = coverageReport(await checkBlockFieldCoverage())
} catch (error) {
  report = coverageReport({
    catalogError: error instanceof Error ? error.message : String(error),
  })
}
if (report.passed) {
  console.log(report.text)
} else {
  console.error(report.text)
  process.exit(1)
}
