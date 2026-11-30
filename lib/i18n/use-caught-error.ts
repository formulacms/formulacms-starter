"use client"

import { useTranslations } from "next-intl"
import { caughtErrorMessage } from "./caught-error"
import { assistantProviderName, assistantTitleKey, setupRecovery } from "@/lib/assistant-readiness"

export function useCaughtError() {
  const t = useTranslations("caughtErrors")
  const settings = useTranslations("settings.aiScreen")
  return (error: unknown, fallback: string, includeUnknownCode = false) => {
    const recovery = setupRecovery(error)
    if (recovery) return settings(`recovery.${recovery.action}`, {
      provider: settings(`names.${assistantProviderName(recovery.provider)}`),
      // `setupRecovery` refuses a choose-provider step without its assistant.
      assistant: recovery.assistant ? settings(assistantTitleKey(recovery.assistant)) : "",
    })
    return caughtErrorMessage(error, t, fallback, includeUnknownCode)
  }
}
