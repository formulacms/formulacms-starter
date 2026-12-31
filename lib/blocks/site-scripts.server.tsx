import "server-only"
import { siteScripts } from "@/lib/site/scripts.generated"
import { SitePart, type Part } from "./site-part.server"

/** The file of a site may lack one of the two, and may have other exports. */
const { SiteScripts, PageScripts }: {
  SiteScripts?: Part<object>
  PageScripts?: Part<{ path: string }>
  [name: string]: unknown
} = siteScripts

const FAULT = "The scripts of the site do not run, because they have an error."

/** The scripts of every public page. Only the public layout draws them, and not in a draft preview. */
export function SiteScriptsPlace() {
  return SiteScripts ? <SitePart part={SiteScripts} props={{}} fault={FAULT} /> : null
}

/** The scripts of one page, by its public address. Only the public page route draws them, and not in a draft preview. */
export function PageScriptsPlace({ path }: { path: string }) {
  return PageScripts ? <SitePart part={PageScripts} props={{ path }} fault={FAULT} /> : null
}
