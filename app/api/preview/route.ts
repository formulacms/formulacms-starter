import { cookies, draftMode } from "next/headers";
import { redirect } from "next/navigation";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { fetchAuthMutation, safeIsAuthenticated } from "@/lib/auth/server";
import { PREVIEW_SESSION_COOKIE } from "@/lib/preview-session";
import { safeNextPath } from "@/app/(core)/(auth)/sign-in/safe-next-path";

// Refusals that mean "this Page+locale has no draft to show" (archived or
// trashed Page, missing Page, disabled language). They become a plain 404.
const PREVIEW_REFUSAL_CODES = {
  PAGE_NOT_PREVIEWABLE: true,
  PAGE_NOT_FOUND: true,
  LOCALE_NOT_ENABLED: true,
} as const;

function isPreviewRefusal(error: unknown): boolean {
  if (!(error instanceof ConvexError)) return false;
  const data: unknown = error.data;
  const code =
    typeof data === "string"
      ? data
      : data !== null &&
          typeof data === "object" &&
          "code" in data &&
          typeof data.code === "string"
        ? data.code
        : null;
  return code !== null && Object.hasOwn(PREVIEW_REFUSAL_CODES, code);
}

// Enables Next.js Draft Mode so an authenticated editor can view a page that is
// still a draft (the public route hard-404s non-published pages otherwise).
//
// Security: draft mode bypasses the publish gate, so this MUST require auth —
// otherwise /api/preview would expose every unpublished draft to the public.
export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const { searchParams } = requestUrl;
  const path = searchParams.get("path") ?? "/";
  const pageId = searchParams.get("pageId");
  const locale = searchParams.get("locale");

  // Only allow internal, relative redirects — never an open redirect.
  const safePath = safeNextPath(path, requestUrl.origin, "/");

  if (!(await safeIsAuthenticated())) {
    // Resume the server-issued session endpoint after sign-in. Sending the
    // editor straight to the public path would lose Draft Mode and the bound
    // session cookie that this handler has not created yet.
    const resumePreview = `${requestUrl.pathname}${requestUrl.search}`;
    redirect(`/sign-in?next=${encodeURIComponent(resumePreview)}`);
  }

  if (!pageId || !locale) {
    return new Response("Preview requires a Page and locale.", { status: 400 });
  }

  // Guard only the session mutation. Draft Mode, the cookie and redirect()
  // stay outside the try so their errors, including NEXT_REDIRECT, pass through.
  let session: FunctionReturnType<typeof api.cms.preview.createPreviewSession>;
  try {
    session = await fetchAuthMutation(api.cms.preview.createPreviewSession, {
      pageId: pageId as Id<"pages">,
      locale,
    });
  } catch (error) {
    if (isPreviewRefusal(error)) {
      return new Response("Not found", { status: 404 });
    }
    throw error;
  }

  (await draftMode()).enable();
  (await cookies()).set(PREVIEW_SESSION_COOKIE, session.sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: new Date(session.expiresAt),
  });
  redirect(safePath);
}
