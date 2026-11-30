"use client"

import { CircleDashed, LogIn, Download, Loader2, CheckCircle2, CirclePlus, CircleAlert, type LucideIcon } from "lucide-react"

import type { ConnectionWord } from "@/lib/assistant-readiness"
export { aiRecoveryAction, assistantRecovery } from "@/lib/assistant-readiness"
export type { ConnectionWord } from "@/lib/assistant-readiness"
export { apiConnectionWord } from "@/lib/assistant-readiness"
export type { ConnectionDetails } from "@/lib/assistant-readiness"
const ICONS: Record<ConnectionWord, LucideIcon> = {
  ready: CheckCircle2, signedOut: LogIn, notInstalled: Download, notSetUp: CircleDashed, notChecked: CircleDashed,
  checking: Loader2, invalidKey: CircleAlert, busy: CircleAlert, unreachable: CircleAlert, noCredit: CircleAlert,
  spendingLimit: CircleAlert, accessRefused: CircleAlert, other: CircleAlert, checkFailed: CircleAlert, identityChanged: CircleAlert,
}
export function ConnectionIcon({ word, className = "size-3.5 shrink-0" }: { word: ConnectionWord; className?: string }) {
  const Icon = ICONS[word]
  return <Icon aria-hidden data-state-icon={word} className={`${className}${word === "checking" ? " animate-spin motion-reduce:animate-none" : ""}`} />
}
export { CirclePlus }
