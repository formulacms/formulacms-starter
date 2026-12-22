import { isBlockNameError } from "./name-reservation"
import { asBlockWriteRefusal } from "../../place"
import { blockWriteMessage, BLOCK_WRITE_ERROR_PREFIX } from "./write-messages"
import { ADMISSION_CAUSES, type AdmissionRefusal, type BlockNameRefusal } from "./admission-feedback"

/** Catch only known admission causes, after the writer has restored its snapshot. */
export async function admissionRefusal(error: unknown): Promise<AdmissionRefusal | undefined> {
  const { BlockAdmissionError } = await import("./factory-policy")
  if (!(error instanceof BlockAdmissionError) || !error.causeCode ||
      ADMISSION_CAUSES[error.causeCode] !== error.rule) return undefined
  return { status: "refused", reason: "admission", rule: error.rule, cause: error.causeCode }
}

export async function withBlockAdmissionResult<T>(run: () => Promise<T>): Promise<T | AdmissionRefusal> {
  try { return await run() } catch (error) {
    const refusal = await admissionRefusal(error)
    if (refusal) return refusal
    throw error
  }
}


/** Server Actions preserve Error.message in local development. Carry only the
 * finite refusal, never arbitrary server diagnostics, through that boundary. */
export async function withBlockWriteAction<T>(
  run: () => Promise<T>,
  plainText = false
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    const message = plainText && await blockNameAdminMessage(error)
    if (message) throw new Error(message)
    const refusal = asBlockWriteRefusal(error)
    if (refusal) {
      if (plainText) throw new Error((await blockWriteAdminMessage(refusal))!)
      throw new Error(
        `${BLOCK_WRITE_ERROR_PREFIX}${JSON.stringify(refusal.data())}`
      )
    }
    throw error
  }
}

export async function blockNameAdminMessage(error: unknown) {
  if (!isBlockNameError(error))
    return undefined
  const { getTranslations } = await import("next-intl/server")
  const translate = await getTranslations("blocks")
  return translate(error.key, { name: error.type })
}

/** A name refusal is an answer for the screen, not a failure to retry. */
export async function withBlockNameResult<T>(run: () => Promise<T>): Promise<T | BlockNameRefusal> {
  try { return await run() } catch (error) {
    const message = await blockNameAdminMessage(error)
    if (message) return { status: "refused", reason: "name", message }
    throw error
  }
}

/** Lab actions return an error string instead of throwing to useCaughtError. */
export async function blockWriteAdminMessage(
  error: unknown
): Promise<string | undefined> {
  const refusal = asBlockWriteRefusal(error)
  if (!refusal) return undefined
  const { getLocale, getTranslations } = await import("next-intl/server")
  try {
    const [locale, translate] = await Promise.all([
      getLocale(),
      getTranslations("blocks"),
    ])
    return blockWriteMessage(refusal.problem, translate, locale)
  } catch {
    // Non-request callers (focused filesystem tests) keep the terminal English.
    return refusal.message
  }
}

/** Existing creator/model areas already display returned text directly. */
export function withBlockWriteTextAction<T>(run: () => Promise<T>): Promise<T> {
  return withBlockWriteAction(run, true)
}
