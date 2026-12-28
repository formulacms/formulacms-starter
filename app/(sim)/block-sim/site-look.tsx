"use client"

import dynamic from "next/dynamic"

/** The styles of the site, for a frame that shows a block. The Block editor has the same layout as its frame, so
 * they load only where this stands: https://nextjs.org/docs/app/guides/lazy-loading. */
export const SiteLook = dynamic(() => import("./site-look-styles"))
