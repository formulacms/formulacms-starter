import type { HeadingWarning } from "@/lib/blocks/authoring/admission-feedback"
import { createRequire } from "node:module"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import axe from "axe-core"
import { HtmlValidate } from "html-validate"
import { DefaultBlockBodyContent } from "@/components/blocks/_shared/default-block-body"
import {
  createSampleRelationCards,
  createSampleBlock,
} from "@/lib/blocks/sample"
import { buildPMDocForContract } from "@/convex/lib/richtext/build"
import type { Block } from "@/convex/lib/blocks"

// Keep this dependency in developer scripts: public rendering must never load
// axe or JSDOM. Use the installed JSDOM without adding a second type package.
const require = createRequire(import.meta.url)
const { JSDOM } = require("jsdom") as {
  JSDOM: new (
    html: string,
    options: { runScripts: "outside-only" }
  ) => {
    window: {
      document: Document
      eval(source: string): void
      axe: typeof axe
      close(): void
    }
  }
}

export type BlockAccessibilityResult = {
  failures: string[]
  warnings: string[]
  checkedLocales: string[]
  headingWarnings: HeadingWarning[]
}

function refusal(prefix: string, tool: string, rule: string, selector: string, fix: string, standard: string, undecided = false): string {
  return `${prefix}: ${tool} ${rule}${undecided ? " could not decide" : ""} (${selector}): ${fix} Standard: ${standard}`
}

function headingFailures(document: Document, warnings: string[], flags: Set<HeadingWarning>): string[] {
  const failures: string[] = []
  const headings = Array.from(
    document.querySelectorAll("h1,h2,h3,h4,h5,h6,[role='heading']")
  )
  const levelOf = (heading: Element): number =>
    /^H[1-6]$/.test(heading.tagName)
      ? Number(heading.tagName.slice(1))
      : Number(heading.getAttribute("aria-level"))
  const firstLevelCount = headings.filter(
    (heading) => levelOf(heading) === 1
  ).length
  if (document.querySelectorAll("h1").length !== 1 || firstLevelCount !== 1) {
    flags.add("count")
    warnings.push(
      `expected exactly one h1; found ${firstLevelCount} level-one headings`
    )
  }
  let previousLevel = 0
  for (const heading of headings) {
    const level = levelOf(heading)
    if (level > previousLevel + 1) {
      flags.add("order")
      warnings.push(
        `heading order skips from level ${previousLevel} to ${level}`
      )
    }
    if (Number.isInteger(level) && level >= 1 && level <= 6)
      previousLevel = level
    if (heading.closest("button,a,[role='button'],[role='link']")) {
      failures.push("heading inside button or link")
    }
  }
  return failures
}

export function renderBlockAccessibilityDocument(type: Block["type"], locale: string): string {
  const sample = createSampleBlock(type)
  const blocks = [sample]
  const title =
    locale === "fr" ? "Page de vérification" : "Verification page"
  return renderToStaticMarkup(
    createElement(
      "html",
      { lang: locale },
      createElement("head", null, createElement("title", null, title)),
      createElement(
    "body",
    null,
    createElement(
      "main",
      null,
      createElement(DefaultBlockBodyContent, {
        content: { title, heading: JSON.stringify(buildPMDocForContract(title, { contract: "title" })), blocks },
        blocks,
        ctx: {
      locale,
      defaultLocale: "en",
      pagePaths: {},
      relationCards: createSampleRelationCards(blocks),
        },
      })
    )
      )
    )
  )
}

/** Offline semantic check of the registered fixture in both public languages.
 * This is a simulated page, not a styled browser or an application-shell audit.
 */
export async function verifyBlockAccessibility(
  type: Block["type"]
): Promise<BlockAccessibilityResult> {
  const failures: string[] = []
  const warnings = [
    "accessibility: semantic checks only (JSDOM); contrast, layout and interactive browser states require a visual/browser check.",
  ]
  const checkedLocales: string[] = []
  const headingWarnings = new Set<HeadingWarning>()
  for (const locale of ["en", "fr"]) {
    let dom: InstanceType<typeof JSDOM> | undefined
    const prefix = `accessibility(${locale})`
    const before = failures.length
    try {
      const html = renderBlockAccessibilityDocument(type, locale)
      const validator = new HtmlValidate({
        extends: ["html-validate:standard"],
        elements: ["html5", { link: { attributes: { href: { required: false } } }, form: { attributes: { action: { enum: [
          "/^javascript:throw new Error\\(.+React form unexpectedly submitted\\..*\\)$/",
          "/^(?!javascript:).*/",
        ] } } } }],
      })
      const report = await validator.validateString(`<!doctype html>${html}`)
      for (const result of report.results) for (const finding of result.messages) {
        failures.push(refusal(prefix, "html-validate", finding.ruleId ?? "unknown", finding.selector ?? `line ${finding.line}`, `Fix the HTML: ${finding.message}`, finding.ruleUrl ?? `https://html-validate.org/rules/${finding.ruleId}.html`))
      }
      // JSDOM loads no subresources by default and does not execute fixture
      // scripts. Evaluate only the locally installed axe bundle in its realm.
      dom = new JSDOM(`<!doctype html>${html}`, { runScripts: "outside-only" })
      const { window } = dom
      for (const link of window.document.querySelectorAll("link:not([href])")) {
        const imagePreload = (link.getAttribute("rel") ?? "").toLowerCase().split(/\s+/).includes("preload") &&
          link.getAttribute("as")?.toLowerCase() === "image" &&
          link.hasAttribute("imagesrcset")
        if (!imagePreload) {
          failures.push(refusal(prefix, "html-validate", "element-required-attributes", "link:not([href])", "Add an href; only image preloads may use imagesrcset instead.", "https://html.spec.whatwg.org/multipage/semantics.html#attr-link-imagesrcset"))
        }
      }
      failures.push(
        ...headingFailures(window.document, warnings, headingWarnings).map(
          (failure) => `${prefix}: ${failure}`
        )
      )
      window.eval(axe.source)
      const result = await window.axe.run(window.document, {
        runOnly: {
          type: "tag",
          values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
        },
        // axe v4.13.0 documents that contrast is unsupported in JSDOM.
        rules: { "color-contrast": { enabled: false } },
        preload: false,
        resultTypes: ["violations", "incomplete"],
      })
      for (const violation of result.violations) {
        for (const node of violation.nodes) failures.push(refusal(prefix, "axe", violation.id, node.target.join(" "), node.failureSummary ?? violation.help, violation.helpUrl))
      }
      for (const incomplete of result.incomplete) {
        for (const node of incomplete.nodes) failures.push(refusal(prefix, "axe", incomplete.id, node.target.join(" "), "check it by hand in the block lab (pnpm check:blocks:render), or change the block so the rule can decide.", `${incomplete.helpUrl}.`, true))
      }
      if (failures.length === before) checkedLocales.push(locale)
    } catch (error) {
      failures.push(
        `${prefix}: check failed: ${error instanceof Error ? error.message : String(error)}`
      )
    } finally {
      dom?.window.close()
    }
  }
  return { failures, warnings, checkedLocales, headingWarnings: (["count", "order"] as const).filter((flag) => headingWarnings.has(flag)) }
}
