import "server-only"
import { SiteFooter, SiteHeader } from "@/lib/site/chrome.generated"
import { loadPublicSiteShell } from "./public-site-shell.server"
import { SitePart } from "./site-part.server"

/** The header and the footer of the site, for the slots of `PublicSiteShell`. The public layout and the page preview use the same ones. */
export async function renderPublicSiteChrome(
  ...args: Parameters<typeof loadPublicSiteShell>
) {
  const { header, footer } = await loadPublicSiteShell(...args)
  return {
    header: <SitePart part={SiteHeader} props={header} fault="The header of the site is not shown, because it has an error." />,
    footer: <SitePart part={SiteFooter} props={footer} fault="The footer of the site is not shown, because it has an error." />,
  }
}
