/** Returns advisory consequences of switching Redirects off; never a blocker. */
import type { Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"

const RULE_LIST_LIMIT = 20
const RULE_COUNT_LIMIT = 1000

export type RedirectRuleIdentity = Readonly<{
  ruleId: Id<"redirects">
  fromPath: string
  locale?: string
}>

export type RedirectRulesConsequence = Readonly<{
  code: "REDIRECT_RULES_PRESENT"
  moduleId: "redirects"
  ruleCount: number
  moreRules: boolean
  rules: readonly RedirectRuleIdentity[]
}>

/** Bounded count: exact through 1,000 rules, otherwise a lower bound. */
export async function readRedirectsSwitchOffConsequences(
  ctx: QueryCtx | MutationCtx
): Promise<RedirectRulesConsequence[]> {
  const rows = await ctx.db.query("redirects").withIndex("by_fromPath").take(RULE_COUNT_LIMIT + 1)
  if (!rows.length) return []
  return [{
    code: "REDIRECT_RULES_PRESENT", moduleId: "redirects",
    ruleCount: rows.length, moreRules: rows.length > RULE_COUNT_LIMIT,
    rules: rows.slice(0, RULE_LIST_LIMIT).map((row) => ({
      ruleId: row._id, fromPath: row.fromPath,
      ...(row.locale === undefined ? {} : { locale: row.locale }),
    })),
  }]
}
