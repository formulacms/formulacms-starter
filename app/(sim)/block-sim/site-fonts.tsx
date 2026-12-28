import type { ReactNode } from "react"
import { fontClassName } from "@/lib/site/fonts.generated"

/** The fonts of the site round what a frame shows. The controls round it keep those of the admin, which the layout
 * sets. No box of its own: https://developer.mozilla.org/en-US/docs/Web/CSS/display#contents. */
export function SiteFonts({ children }: { children: ReactNode }) {
  return <div className={fontClassName} style={{ display: "contents" }}>{children}</div>
}
