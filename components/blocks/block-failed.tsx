import { adminBlockMetadata } from "@/lib/i18n/admin-metadata"
import { getPublicMessages } from "@/lib/i18n/public-messages"

/** Stands in the place of a block that fails, in a preview only. Visitors see nothing there. */
export function BlockFailed({ type, locale }: { type: string; locale: string }) {
  const label = adminBlockMetadata(type, locale)?.label ?? type
  return (
    <span role="alert" className="mx-auto block w-[calc(100%-2rem)] max-w-2xl rounded-md border border-dashed px-6 py-4 text-sm text-muted-foreground">
      {getPublicMessages(locale).chrome.blockFailed.replace("{block}", () => label)}
    </span>
  )
}
