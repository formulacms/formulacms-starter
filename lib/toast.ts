"use client"

import { toast as sonnerToast } from "sonner"

// Resolve every method when called so later Sonner replacements remain visible.
const methods: Pick<typeof sonnerToast, keyof typeof sonnerToast> = {
  success: (...args) => sonnerToast.success(...args),
  info: (...args) => sonnerToast.info(...args),
  message: (...args) => sonnerToast.message(...args),
  loading: (...args) => sonnerToast.loading(...args),
  dismiss: (...args) => sonnerToast.dismiss(...args),
  custom: (...args) => sonnerToast.custom(...args),
  promise: (...args) => sonnerToast.promise(...args),
  getHistory: (...args) => sonnerToast.getHistory(...args),
  getToasts: (...args) => sonnerToast.getToasts(...args),
  error: (message, options) =>
    sonnerToast.error(message, { ...options, duration: options?.duration ?? Infinity }),
  warning: (message, options) =>
    sonnerToast.warning(message, { ...options, duration: options?.duration ?? Infinity }),
}

/** One owner for toast lifetime policy; caller options always take precedence. */
export const toast: typeof sonnerToast = Object.assign(
  (...args: Parameters<typeof sonnerToast>) => sonnerToast(...args),
  methods
)
