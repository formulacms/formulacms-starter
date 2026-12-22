"use client"

import { useLayoutEffect, useRef, type ReactNode, type RefObject } from "react"
import { catchError, type ErrorInfo } from "next/error"
import { useTranslations } from "next-intl"
import { useRouter } from "next/navigation"

// Keyboard focus after "Try again" (WCAG 2.2 SC 2.4.3, B162 fix round 5).
// While a read runs again, useResilientQuery keeps its error, so this element
// and its button stay and keep focus; a failure moves nothing. Only content
// removes it: when its button had focus, the nearest parent left in the
// document takes focus once.
function focusSurvivingParent(parents: HTMLElement[]) {
  // A focus move by the same commit (a new element took it) wins.
  if (document.activeElement !== null && document.activeElement !== document.body) return
  const parent = parents.find((element) => element.isConnected)
  if (parent === undefined) return
  if (!parent.hasAttribute("tabindex")) {
    // Temporary target. Chromium drops focus to <body> when the attribute
    // leaves a focused element, so it leaves only once focus has moved on (a
    // window switch also blurs, but the parent stays the active element).
    parent.setAttribute("tabindex", "-1")
    const onBlur = () => {
      if (document.activeElement === parent) return
      parent.removeAttribute("tabindex")
      parent.removeEventListener("blur", onBlur)
    }
    parent.addEventListener("blur", onBlur)
  }
  parent.focus({ preventScroll: true })
}

/**
 * The admin error pattern (app/(core)/admin/(authenticated)/error.tsx), inline
 * and compact: one part of a screen could not load, the rest stays usable.
 * `showChangesSafe` is true only where unsaved input exists.
 */
export function PartLoadError({
  onRetry,
  showChangesSafe,
  retryPressedRef,
}: {
  onRetry(): void
  showChangesSafe: boolean
  /** PartErrorBoundary only: set by its own Try again, consumed once. */
  retryPressedRef?: RefObject<boolean>
}) {
  const t = useTranslations("inventory.adminError")
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const own = button.current
    // A render error remounts the boundary's error element. Its new Try again
    // takes focus only when its own Try again was pressed and that button
    // still had focus when the retry committed; the press is used up here.
    if (retryPressedRef?.current) {
      retryPressedRef.current = false
      const active = document.activeElement
      if (active === null || active === document.body) own?.focus({ preventScroll: true })
    }
    const parents: HTMLElement[] = []
    for (
      let element = root.current?.parentElement ?? null;
      element !== null && element !== document.body;
      element = element.parentElement
    )
      parents.push(element)
    // Layout cleanups run before React removes the nodes, so the button still
    // holds focus here if the owner left it there. A press counts only while
    // its button has focus: once focus moved on, it is void at once, before a
    // new Try again (a boundary that failed again) mounts in this commit. The
    // commit is synchronous: a microtask runs once it is done, so every node
    // it removes is gone and a new Try again has already taken focus.
    return () => {
      const focused = own !== null && document.activeElement === own
      if (!focused && retryPressedRef) retryPressedRef.current = false
      queueMicrotask(() => {
        if (retryPressedRef) retryPressedRef.current = false
        if (focused) focusSurvivingParent(parents)
      })
    }
  }, [retryPressedRef])
  return (
    <div
      ref={root}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm"
    >
      <div role="alert" className="min-w-0">
        <p className="font-medium">{t("partFailed")}</p>
        {showChangesSafe && (
          <p className="text-muted-foreground">{t("changesSafe")}</p>
        )}
      </div>
      <button
        ref={button}
        type="button"
        onClick={onRetry}
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        {t("retry")}
      </button>
    </div>
  )
}

/** For a Server Component part whose read failed: Try again renders the
 *  route again on the server (the Dashboard counts). */
export function RefreshPartLoadError() {
  const router = useRouter()
  return <PartLoadError onRetry={() => router.refresh()} showChangesSafe={false} />
}

function PartErrorFallback(
  {
    showChangesSafe,
    retryPressedRef,
  }: { showChangesSafe: boolean; retryPressedRef: RefObject<boolean> },
  { retry }: ErrorInfo
) {
  return (
    <PartLoadError
      onRetry={() => {
        retryPressedRef.current = true
        retry()
      }}
      showChangesSafe={showChangesSafe}
      retryPressedRef={retryPressedRef}
    />
  )
}

const Boundary = catchError(PartErrorFallback)

/** Backstop for a render error in one pane; the state above it survives. */
export function PartErrorBoundary({
  children,
  showChangesSafe = false,
}: {
  children: ReactNode
  showChangesSafe?: boolean
}) {
  const retryPressedRef = useRef(false)
  return (
    <Boundary showChangesSafe={showChangesSafe} retryPressedRef={retryPressedRef}>
      {children}
    </Boundary>
  )
}
