// Shared prompt-section builder for source markup (HTML or JSX/TSX) passed into
// the block-authoring agents (ADR-0016). Both authoring paths use it so they
// cannot drift:
//   - the CLI (scripts/generate-block-from-snapshot.ts), which reads --html/--tsx
//   - the in-admin "From code" tab → convex/agents/blockAuthor.ts actions
//
// Markup is the STRUCTURAL SOURCE OF TRUTH (above any screenshot): the author
// agent derives the field set from repeated DOM structures, and the renderer
// agent keeps the source's colours and text sizes (names in classes, values in one block) and
// writes its layout with standard utilities.
// This module is pure string assembly — no Convex or Node runtime imports — so
// it is importable from both the Convex bundle and a plain `tsx` script.
// Colours and text sizes stay as the design writes them: the renderer prompt
// (lib/blocks/authoring/agent-prompts.ts, code input) names them and holds the values.

export type MarkupLang = "html" | "tsx"

/** Upper bound on a single markup payload threaded through a Convex action arg.
 *  Generous enough for a full section component, small enough to stay well under
 *  Convex argument limits and inline-context budgets. */
export const MAX_MARKUP_CHARS = 80_000

// The same rule as OUTER_SECTION_SPACE_RULE in lib/blocks/authoring/agent-prompts.ts
// (owner decision G11); a test checks that the two are equal. It is repeated here, not
// imported, because agent-prompts pulls in the block catalog.
export const OUTER_SECTION_SPACE_RULE =
  "The site's globals.css gives the outer <section> its space. Write a padding or margin class on the outer <section> only for a side whose space the design really shows; a shown 0 counts (a full-width band writes p-0). If the design does not show a side, write nothing for it. Never invent a value. Use standard numeric utilities."

const HTML_SECTION = (html: string) =>
  `\n\n## Source markup (HTML) — STRUCTURAL SOURCE OF TRUTH\n\nThe design's real markup is below. Treat it as authoritative for STRUCTURE and RESPONSIVE INTENT, above the screenshots:\n- Derive the field set from its repeating structures — a \`<dl>\`/\`<ul>\`/\`<ol>\` (or any repeated sibling block) of rows becomes a \`list\` of a \`group\`, one field per distinct child per row; a single labelled region becomes a primary field.\n- KEEP its colours and text sizes exactly as the markup writes them, in a class, a stylesheet or an inline style: do not map them to site tokens and do not invent a value (the renderer step writes them as names plus one block of values). A colour given only as a Tailwind palette class or a colour word (white, black, red...) uses the nearest site colour name and gets no value. Write spacing and layout as block-own names and css values; convert Tailwind scale and container classes to their values. Outer section space: ${OUTER_SECTION_SPACE_RULE.replace("a full-width band writes p-0", "a full-width band sets its padding name to 0").replace("Use standard numeric utilities.", "Use block-own names and css values.")} Do not carry over arbitrary/computed values such as \`w-[57rem]\`, \`tracking-[0.22em]\` or \`leading-[0.9]\`.\n- Preserve the breakpoints the markup already encodes (its \`sm:\`/\`md:\`/\`lg:\` reflow), authored mobile-first.\nThe screenshot(s), when attached, are the visual cross-check.\n\n\`\`\`html\n${html}\n\`\`\`\n`

const TSX_SECTION = (tsx: string) =>
  `\n\n## Source markup (JSX/TSX) — STRUCTURAL SOURCE OF TRUTH\n\nThe design's real React/JSX is below. Apply the same rules as for source HTML: derive fields from its repeating structures and keep its responsive breakpoints. KEEP its colours and text sizes exactly as written, in a class, a stylesheet or an inline style (the renderer step writes them as names plus one block of values); do not map them to site tokens. A colour given only as a Tailwind palette class or a colour word (white, black, red...) uses the nearest site colour name and gets no value. Write spacing and layout as block-own names and css values; convert Tailwind scale and container classes to their values. Outer section space: ${OUTER_SECTION_SPACE_RULE.replace("a full-width band writes p-0", "a full-width band sets its padding name to 0").replace("Use standard numeric utilities.", "Use block-own names and css values.")} Do not copy arbitrary/computed values such as \`w-[...]\`, \`tracking-[...]\` or \`leading-[...]\`. Ignore JS logic, props, and imports — only its rendered structure and classes matter.\n\n\`\`\`tsx\n${tsx}\n\`\`\`\n`

/** Build the shared markup prompt section. Empty/whitespace-only inputs are
 *  dropped. When both are present (CLI can pass both), HTML precedes TSX. The
 *  TSX section is worded to stand alone so it also reads correctly when only TSX
 *  is provided (the in-admin path passes exactly one). Returns "" when neither
 *  is provided. */
export function buildMarkupSection(input: {
  html?: string | null
  tsx?: string | null
}): string {
  const html = input.html?.trim()
  const tsx = input.tsx?.trim()
  let section = ""
  if (html) section += HTML_SECTION(html)
  if (tsx) section += TSX_SECTION(tsx)
  return section
}

/** Convenience for the single-payload UI path: pick the section by language. */
export function buildMarkupSectionForLang(
  markup: string | null | undefined,
  lang: MarkupLang
): string {
  return lang === "html"
    ? buildMarkupSection({ html: markup })
    : buildMarkupSection({ tsx: markup })
}
