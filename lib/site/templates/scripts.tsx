/**
 * The scripts of the public site, such as an analytics tag. They never run in the previews of the admin.
 *
 * On every page: put them in SiteScripts.
 *
 *   import Script from "next/script"
 *
 *   export function SiteScripts() {
 *     return <Script src="https://example.com/script.js" />
 *   }
 *
 * On some pages only: add PageScripts. `path` is the address of the page, with the language in it.
 *
 *   export function PageScripts({ path }: { path: string }) {
 *     return ["/book", "/fr/reserver"].includes(path) ? <Script src="https://example.com/book.js" /> : null
 *   }
 */
export function SiteScripts() {
  return null
}
