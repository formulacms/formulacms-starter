"use client"

import { catchError } from "next/error"

/** Keeps a fault in the header or the footer of the site away from the page: the place of the faulty part stays empty. React writes the error to the log. */
export const ChromeBoundary = catchError(function EmptyPlace() {
  return null
})
