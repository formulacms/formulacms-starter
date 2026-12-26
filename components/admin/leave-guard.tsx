"use client"

import {
  createContext,
  use,
  useEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react"

/** Cancel puts the focus on `returnFocusTo`, for a link that is gone by then. */
type ConfirmLeave = (returnFocusTo?: HTMLElement) => Promise<boolean>

/** The leave question of the editor on screen; null when nothing is unsaved. */
const LeaveGuardContext = createContext<RefObject<ConfirmLeave | null> | null>(
  null
)

export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const questionRef = useRef<ConfirmLeave | null>(null)
  return <LeaveGuardContext value={questionRef}>{children}</LeaveGuardContext>
}

/** An editor lends its own leave question to the admin links while it has changes. */
export function useRegisterLeaveGuard(
  hasUnsavedChanges: boolean,
  confirmLeave: ConfirmLeave
) {
  const questionRef = use(LeaveGuardContext)
  useEffect(() => {
    if (!questionRef || !hasUnsavedChanges) return
    questionRef.current = confirmLeave
    return () => {
      questionRef.current = null
    }
  }, [questionRef, hasUnsavedChanges, confirmLeave])
}

export function useLeaveGuard() {
  const questionRef = use(LeaveGuardContext)
  return {
    /** Synchronous, so a link can stop its navigation before it asks. */
    hasUnsavedChanges: () => Boolean(questionRef?.current),
    confirmLeave: async (returnFocusTo?: HTMLElement) =>
      (await questionRef?.current?.(returnFocusTo)) ?? true,
  }
}
