export function stampTweakLocations(
  source: string,
  file: string,
  options?: {
    locations?: boolean
    /** The folder of the site: the marks then follow a part into its own file. */
    root?: string
    onFile?: (file: string) => void
  }
): string
