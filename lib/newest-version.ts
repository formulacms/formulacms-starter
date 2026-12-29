import "server-only"

import manifest from "@/engine.manifest.json"

const RELEASES =
  "https://api.github.com/repos/formulacms/formulacms-starter/releases?per_page=30"
const RELEASE_TAG = /^v(\d+\.\d+\.\d+)$/

/** The version of formulacms in this site, read when the site is built. */
export const siteVersion = manifest.engineVersion

// By number: 0.5.10 comes after 0.5.9.
const compare = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true })

/**
 * The newest released version, when it is newer than this site; else null.
 * Next keeps a good answer for a day. The request says nothing about the site.
 * No network, a refusal or no answer in 1.5 seconds: null, asked again on the
 * next visit.
 */
export async function newerVersion(): Promise<string | null> {
  try {
    const response = await fetch(RELEASES, {
      next: { revalidate: 86_400 },
      signal: AbortSignal.timeout(1_500),
    })
    if (!response.ok) return null
    const releases = (await response.json()) as {
      tag_name: string
      draft: boolean
      prerelease: boolean
    }[]
    const newest = releases
      .filter((release) => !release.draft && !release.prerelease)
      .flatMap((release) => RELEASE_TAG.exec(release.tag_name)?.[1] ?? [])
      .sort(compare)
      .at(-1)
    return newest && compare(newest, siteVersion) > 0 ? newest : null
  } catch {
    return null
  }
}
