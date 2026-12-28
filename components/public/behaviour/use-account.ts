"use client"

import type { FunctionReturnType } from "convex/server"
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import type { api } from "@/convex/_generated/api"

type SessionLabel = FunctionReturnType<typeof api.users.getCurrentUserLabel>

// Public pages are static, so they never read the auth cookie on the server.
// The browser asks this private route for the signed-in label instead
// (ADR-0056 rule 8: the display name only, never the username).
const SESSION_LABEL_ROUTE = "/api/session-label"
const SIGN_OUT_ROUTE = "/auth/signout"
// The header and the phone menu each show the account: a sign-out in one of
// them tells the other (B955). `router.refresh()` keeps their state.
const SIGNED_OUT_EVENT = "formulacms:signed-out"

async function readSessionLabel(): Promise<SessionLabel> {
  try {
    const response = await fetch(SESSION_LABEL_ROUTE, { cache: "no-store" })
    return response.ok ? ((await response.json()) as SessionLabel) : null
  } catch {
    return null
  }
}

/**
 * The account of the visitor: `checking` until the browser knows it, the name
 * (null when the account has none) and the sign-out. `onSignedOut` runs after
 * it, for example to close the phone menu.
 */
export function useAccount(onSignedOut?: () => void) {
  const router = useRouter()
  const [signingOut, setSigningOut] = useState(false)
  // `undefined` while the label loads; `null` when signed out.
  const [user, setUser] = useState<SessionLabel | undefined>(undefined)

  useEffect(() => {
    let active = true
    void readSessionLabel().then((label) => {
      if (active) setUser(label)
    })
    const showSignedOut = () => {
      active = false // A label still on its way is the old account.
      setUser(null)
    }
    window.addEventListener(SIGNED_OUT_EVENT, showSignedOut)
    return () => {
      active = false
      window.removeEventListener(SIGNED_OUT_EVENT, showSignedOut)
    }
  }, [])

  function signOut() {
    setSigningOut(true)
    // The Convex Auth sign-out route ends the session and clears its cookies.
    void fetch(SIGN_OUT_ROUTE, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    })
      .then(() => {
        window.dispatchEvent(new Event(SIGNED_OUT_EVENT))
        onSignedOut?.()
        router.refresh()
      })
      .catch(() => {})
      .finally(() => {
        setSigningOut(false)
      })
  }

  return {
    checking: user === undefined,
    signedIn: Boolean(user),
    name: user?.name?.trim() || null,
    signingOut,
    signOut,
  }
}
