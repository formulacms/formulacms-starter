"use client"

import Link from "next/link"
import { Plus } from "lucide-react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { useModuleGate } from "./admin-module-state-provider"

export function AiAddBlockEntry() {
  const gate = useModuleGate("ai")
  const t = useTranslations("blocks.catalog")
  if (gate.state === "loading" || gate.state === "error") return null

  return (
    <Button asChild data-testid="add-block">
      <Link href="/admin/blocks/create">
        <Plus /> {t("addBlock")}
      </Link>
    </Button>
  )
}
