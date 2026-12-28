// Root-level not-found: displayed when Next.js cannot match any route segment
// and there is no closer not-found boundary. This page lives outside the public
// and core route-group layouts, so it must own its HTML shell and imports
// site.css directly to load fonts and design tokens.

import Link from "next/link";
import { HydrationExtensionAttributeCleanup } from "@/components/hydration-extension-attribute-cleanup";
import { ThemeProvider } from "@/components/theme-provider";
import { getRootNotFoundMessages } from "@/lib/i18n/public-messages";
import { fixedSiteMode, SITE_THEME_STORAGE_KEY } from "@/lib/site-mode";
import "./site.css";

export default function RootNotFound() {
  const mode = fixedSiteMode();
  const { title, body, home } = getRootNotFoundMessages();
  const page = (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-8 text-center">
      <span className="text-sm text-muted-foreground uppercase tracking-widest">
        404
      </span>

      <h1 className="text-3xl font-semibold tracking-tight">
        {title}
      </h1>

      <p className="text-muted-foreground max-w-sm">
        {body}
      </p>

      <Link
        href="/"
        className="mt-2 inline-flex items-center justify-center rounded-md bg-primary px-6 py-3 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {home}
      </Link>
    </main>
  );

  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={mode ?? undefined}
      style={mode ? { colorScheme: mode } : undefined}
    >
      <body
        data-public-ui=""
        suppressHydrationWarning
        className="min-h-screen bg-background text-foreground antialiased"
      >
        <title>{title}</title>
        <HydrationExtensionAttributeCleanup />
        {mode ? (
          page
        ) : (
          <ThemeProvider storageKey={SITE_THEME_STORAGE_KEY}>{page}</ThemeProvider>
        )}
      </body>
    </html>
  );
}
