import { Geist_Mono, Inter } from "next/font/google"

// The fonts. In a site, site/fonts.ts has the fonts of the public site and
// lib/fonts.ts those of the admin. A font file of your own, with its path from
// this file:
//   import localFont from "next/font/local"
//   const mine = localFont({ src: "./fonts/mine.woff2", variable: "--font-mine" })
// Next.js reads these calls while it builds, so write each value out, here.
export const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "optional",
  weight: "variable",
  style: "normal",
})

export const fontMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "optional",
  weight: "variable",
  style: "normal",
})

// Class string applied to <html> in every root layout.
export const fontClassName = `antialiased ${fontMono.variable} ${inter.className} ${inter.variable}`
