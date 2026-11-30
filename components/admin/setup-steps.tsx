"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Check, Copy } from "lucide-react"
import { Button } from "@/components/ui/button"

function CopyButton({ text, what, testId, disabled }: { text: string; what: string; testId: string; disabled?: boolean }) {
  const t = useTranslations("settings.aiScreen.redesign.steps")
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle")
  const [copies, setCopies] = useState(0)
  useEffect(() => {
    if (copies === 0) return
    const timer = window.setTimeout(() => setState((current) => current === "copied" ? "idle" : current), 2000)
    return () => window.clearTimeout(timer)
  }, [copies])
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable")
      await navigator.clipboard.writeText(text)
      setState("copied")
      setCopies((current) => current + 1)
    } catch { setState("failed") }
  }
  return <>
    <Button type="button" variant="outline" size="sm" data-testid={testId} data-copy-state={state} disabled={disabled} onClick={copy}>
      {state === "copied" ? <><Check aria-hidden data-icon="inline-start" />{t("copied")}</> : <><Copy aria-hidden data-icon="inline-start" />{t("copy")}<span className="sr-only"> {what}</span></>}
    </Button>
    <span role="status" className={state === "failed" ? "text-xs text-destructive" : "sr-only"}>{state === "copied" ? t("copied") : state === "failed" ? t("copyFailed") : ""}</span>
  </>
}

export function Steps({ testId, intro, code, after, link, children, line, disabled, wrap = false }: { testId: string; intro: ReactNode; code: string | string[]; after?: ReactNode; link?: ReactNode; children?: ReactNode; line?: boolean; disabled?: boolean; wrap?: boolean }) {
  const t = useTranslations("settings.aiScreen.redesign.steps")
  const commands = typeof code === "string" ? [code] : code
  return <div id={testId} tabIndex={-1} role="group" aria-labelledby={`${testId}-intro`} aria-describedby={after ? `${testId}-after` : undefined} data-testid={testId} className={`space-y-2 rounded-md border bg-muted/40 p-3 text-sm ${disabled ? "text-muted-foreground" : "text-foreground"}`}>
    <p id={`${testId}-intro`}>{intro}</p>
    {commands.map((command, index) => {
      const rowId = index === 0 ? testId : `${testId}-${index + 1}`
      return <div key={command} className="@container/step flex flex-wrap items-center gap-2">
        <code data-testid={`${rowId}-code`} className={`block min-w-0 basis-full @md/step:flex-1 ${wrap ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "overflow-x-auto whitespace-pre"} rounded-md border bg-background px-2 py-1.5 font-mono text-xs`}>{command}</code>
        <CopyButton key={command} text={command} what={typeof code === "string" ? t(line ? "line" : "command") : `${t("command")}: ${command}`} testId={`${rowId}-copy`} disabled={disabled} />{link}
      </div>
    })}
    {after && <p id={`${testId}-after`} data-testid={`${testId}-after`}>{after}</p>}{children}
  </div>
}

