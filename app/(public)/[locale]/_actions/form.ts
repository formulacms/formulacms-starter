"use server"

// Takes what a visitor sends with a form of its own inputs to the public `submitForm` mutation. It knows no question: the
// mutation reads the form and the published page or the main menu, and decides.

import { refresh, updateTag } from "next/cache"
import { fetchMutation, fetchQuery } from "convex/nextjs"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { readBlock, withUniqueBlockRenderIds } from "@/convex/lib/blocks/identity"
import { readBlockDefinition, type Block } from "@/convex/lib/blocks"
import type { StoredBlock } from "@/convex/lib/blocks/keptFields"
import { panelBlocks } from "@/convex/lib/menu"
import { withPublicFormTexts } from "@/convex/lib/blocks/current"
import { questionsOf } from "@/convex/lib/blocks/formInputs"
import { CMS_TAGS } from "@/lib/cms/cache"
import { readPublicMenu } from "@/lib/cms/public-menu"
import { readPublicPage } from "@/lib/cms/public-page"
import { answersIn, OWN_FIELDS, TRAP, writeMarks, type FormRefusal, type FormState } from "@/lib/forms/answers"
import { failedCallKind, visitorProof } from "@/lib/forms/visitor-proof"

// react-doctor-disable-next-line react-doctor/server-auth-actions -- Anonymous public form by design; Form module state, server proof and send limits authorize inside Convex (https://nextjs.org/docs/app/guides/server-actions#security).
export async function sendFormAction(_prev: FormState, data: FormData): Promise<FormState> {
  const answers = answersIn(data)
  const own = (name: string) => { const value = data.get(name); return typeof value === "string" ? value : "" }
  const menu = own(OWN_FIELDS.menu) || undefined, pageId = menu ? undefined : own(OWN_FIELDS.page), blockId = own(OWN_FIELDS.block), locale = own(OWN_FIELDS.locale), marks = own(OWN_FIELDS.marks)
  const refuse = (refusal: FormRefusal): FormState => ({ status: "refused", refusal, values: Object.fromEntries(answers), marks })
  try {
    const visitor = await visitorProof()
    if (!visitor) return refuse({ kind: "unavailable" })
    const refusal = await fetchMutation(api.cms.formSubmissions.submitForm, {
      formId: own(OWN_FIELDS.form), menu, pageId, blockId, locale, marks,
      key: own(OWN_FIELDS.key) || undefined,
      trap: own(TRAP),
      answers: [...answers].flatMap(([name, given]) => given.map((value) => ({ name, value }))),
      ...visitor,
    })
    if (refusal?.kind === "updated") await drawAgain({ menu, pageId, blockId, locale, marks })
    return refusal ? refuse(refusal) : { status: "sent" }
  } catch (error) {
    // Never echo an error of Convex: it can hold what the visitor wrote.
    return refuse({ kind: failedCallKind(error) })
  }
}

/**
 * The visitor has an old page or menu: the same answer brings the new one. When the stored copy has the old questions too, it is older
 * than what is published; it is dropped, or the visitor would be refused again. A call with invented questions drops nothing.
 */
async function drawAgain({ menu, pageId, blockId, locale, marks }: Record<"blockId" | "locale" | "marks", string> & { menu?: string; pageId?: string }) {
  const { languageVersion } = await fetchQuery(api.cms.settings.getSiteConfig, {})
  const blocks: readonly (Block | StoredBlock)[] | undefined = menu
    ? panelBlocks((await readPublicMenu("primary", locale, languageVersion))?.nav.find(({ id }) => id === menu)?.panel)
    : ((await readPublicPage(pageId as Id<"pages">, locale, languageVersion))?.content as Record<string, { blocks?: Block[] }> | undefined)?.[locale]?.blocks
  const block = withUniqueBlockRenderIds(blocks ?? []).map((one) => readBlock(one)).find(({ id }) => id === blockId)
  const inputs = block && readBlockDefinition(block.type)?.inputs
  if (inputs && writeMarks(questionsOf(inputs, withPublicFormTexts(block, locale).primary as Record<string, unknown>)) === marks) updateTag(menu ? CMS_TAGS.menus : CMS_TAGS.pages)
  refresh()
}
