import Link from "next/link"
import { getTranslations } from "next-intl/server"
import { Button } from "@/components/ui/button"

export default async function NotFound() {
  const t = await getTranslations("pageNotFound")
  return (
    <div className="rounded-lg border border-dashed p-10 text-center">
      <h1 className="text-sm text-muted-foreground">{t("title")}</h1>
      <div className="mt-4 flex justify-center gap-4">
        <Button variant="link" size="sm" className="h-auto p-0" asChild>
          <Link href="/admin/pages">{t("content")}</Link>
        </Button>
        <Button variant="link" size="sm" className="h-auto p-0" asChild>
          <Link href="/admin/trash">{t("trash")}</Link>
        </Button>
      </div>
    </div>
  )
}
