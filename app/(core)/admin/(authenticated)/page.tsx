import { Suspense } from "react";
import { connection } from "next/server";
import { api } from "@/convex/_generated/api";
import { fetchAuthQuery } from "@/lib/auth/server";
import Link from "next/link";
import { FileText, Image, PlusCircle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { adminContentTypeSingularMessageKey } from "@/lib/admin/content-types";
import { formatLocalDate } from "@/lib/i18n/local-date-format";
import { getFormatter, getTranslations } from "next-intl/server";
import { RefreshPartLoadError } from "@/components/admin/part-load-error";
import { VersionNotice } from "@/components/admin/version-notice";

const DASHBOARD_QUERY_TIMEOUT_MS = 1_500;

/** `null` when the read failed or ran past the timeout: unknown, not empty
 *  (admin UI pattern 12: never show a zero that is not real). */
async function readWithinTimeout<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await Promise.race([
      promise,
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), DASHBOARD_QUERY_TIMEOUT_MS);
      }),
    ]);
  } catch {
    return null;
  }
}

export default async function AdminDashboardPage() {
  await connection();

  const [pages, media, t, format, tType, tStatus] = await Promise.all([
    // `listSummaries`, not `list`: the dashboard needs a count plus ten titles,
    // and `list` ships full page documents (every block body, every locale) to
    // do it. Same rows, a fraction of the payload.
    readWithinTimeout(fetchAuthQuery(api.cms.pages.listSummaries, {})),
    readWithinTimeout(fetchAuthQuery(api.cms.media.list, { limit: 1000 })),
    getTranslations("dashboard"),
    getFormatter(),
    getTranslations("sidebar.contentType"),
    getTranslations("pages.list.status"),
  ]);

  const recentPages = pages
    ?.toSorted((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 10);

  const stats = [
    { label: t("stats.pages"), count: pages?.length, icon: FileText, href: "/admin/pages" },
    { label: t("stats.mediaFiles"), count: media?.length, icon: Image, href: "/admin/media" },
  ];

  return (
    <div className="space-y-8 max-w-5xl">
      <div>
        <h1 className="text-2xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground mt-1">{t("subtitle")}</p>
      </div>

      {/* Loaded apart: the page never waits for GitHub. */}
      <Suspense fallback={null}>
        <VersionNotice />
      </Suspense>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {stats.map((stat) =>
          stat.count === undefined ? (
            // No link around it: Try again is a button.
            <Card key={stat.label}>
              <CardContent className="flex items-center gap-4 pt-6">
                <div className="p-2.5 rounded-lg bg-primary/10">
                  <stat.icon className="size-5 text-primary" />
                </div>
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">{stat.label}</p>
                  <RefreshPartLoadError />
                </div>
              </CardContent>
            </Card>
          ) : (
            <Link key={stat.label} href={stat.href}>
              <Card className="hover:bg-accent/30 transition-colors">
                <CardContent className="flex items-center gap-4 pt-6">
                  <div className="p-2.5 rounded-lg bg-primary/10">
                    <stat.icon className="size-5 text-primary" />
                  </div>
                  <div>
                    <p className="text-2xl font-bold">{format.number(stat.count)}</p>
                    <p className="text-sm text-muted-foreground">{stat.label}</p>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ),
        )}
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base font-medium">{t("quickActions")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Link
            href="/admin/pages/new"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
          >
            <PlusCircle className="size-4" />
            {t("actions.newPage")}
          </Link>
          <Link
            href="/admin/media"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-sm font-medium hover:bg-accent transition-colors"
          >
            {t("actions.uploadMedia")}
          </Link>
          <Link
            href="/admin/settings"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-sm font-medium hover:bg-accent transition-colors"
          >
            {t("actions.settings")}
          </Link>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base font-medium">{t("recentlyUpdated")}</CardTitle>
          {recentPages && recentPages.length > 0 && (
            <Link href="/admin/pages" className="text-xs text-muted-foreground hover:text-foreground">
              {t("viewAll")}
            </Link>
          )}
        </CardHeader>
        <CardContent>
          {recentPages === undefined ? (
            <RefreshPartLoadError />
          ) : recentPages.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">
              {t("noPages")}{" "}
              <Link href="/admin/pages/new" className="underline">
                {t("createFirstPage")}
              </Link>
            </p>
          ) : (
            <div className="divide-y">
              {recentPages.map((page) => {
                // Was hardcoded to en/fr/ar, so a page authored only in any
                // other enabled locale rendered as "Untitled". `localizedTitles`
                // is locale-agnostic — take the first non-empty title.
                const [titleLocale, shownTitle] =
                  Object.entries(page.localizedTitles).find(([, value]) =>
                    value?.trim(),
                  ) ?? [];
                const title = shownTitle || t("untitled");
                // F17 sweep: open the language whose title is shown, not
                // the admin language the page may not have.
                const href = titleLocale
                  ? `/admin/pages/${page._id}?locale=${encodeURIComponent(titleLocale)}`
                  : `/admin/pages/${page._id}`;
                const contentTypeKey = adminContentTypeSingularMessageKey(
                  page.pageType,
                );
                return (
                  <div key={page._id} className="flex items-center justify-between py-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Link
                        href={href}
                        className="text-sm font-medium truncate hover:underline"
                      >
                        {title}
                      </Link>
                      <Badge variant="outline" className="text-xs shrink-0">
                        {contentTypeKey !== null && tType.has(contentTypeKey) ? tType(contentTypeKey) : page.pageType}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 ml-4">
                      <Badge
                        variant={page.status === "published" ? "default" : "secondary"}
                        className="text-xs"
                      >
                        {tStatus.has(page.status) ? tStatus(page.status) : page.status}
                      </Badge>
                      <span className="text-xs text-muted-foreground hidden sm:block">
                        {formatLocalDate(format, page.updatedAt)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
