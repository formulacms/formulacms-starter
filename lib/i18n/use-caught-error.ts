"use client"

import { useLocale, useTranslations } from "next-intl"
import {
  blockWriteMessage,
  blockWriteProblem,
} from "@/lib/blocks/authoring/write-messages"
import { caughtErrorMessage } from "./caught-error"
import {
  assistantProviderName,
  assistantTitleKey,
  setupRecovery,
} from "@/lib/assistant-readiness"

export function useCaughtError() {
  const t = useTranslations("caughtErrors")
  const blockMessages = useTranslations()
  const locale = useLocale()
  const settings = useTranslations("settings.aiScreen")
  return (error: unknown, fallback: string, includeUnknownCode = false, publishing = false) => {
    const blockProblem = blockWriteProblem(error)
    if (blockProblem)
      return blockWriteMessage(
        blockProblem,
        (key, values) => blockMessages(`blocks.${key}`, values),
        locale
      )
    const recovery = setupRecovery(error)
    if (recovery)
      return settings(`recovery.${recovery.action}`, {
        provider: settings(`names.${assistantProviderName(recovery.provider)}`),
        // `setupRecovery` refuses a choose-provider step without its assistant.
        assistant: recovery.assistant
          ? settings(assistantTitleKey(recovery.assistant))
          : "",
      })
    return caughtErrorMessage(error, t, fallback, includeUnknownCode, publishing)
  }
}
