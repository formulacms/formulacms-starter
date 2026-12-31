import { expect, it } from "vitest"
import { isPlainArbitraryClass } from "./plain-class"

// The classes of real pastes (KC-1, KC-2, KC-8), each beside a form that says something else than a plain value.
it("takes a plain value in brackets, and refuses an address, a variable, a selector and a broken value", () => {
  const kept = [
    "ring-indigo-500 divide-gray-200 dark:ring-[#abc] divide-[#334455]",
    "bg-linear-to-r from-indigo-500 via-purple-500 to-pink-500",
    "dark:from-[#123456] via-[#abc] dark:to-[#fedcba]",
    "@container @md:flex", "@container/card @min-md/card:flex @max-lg:hidden",
    "bg-[#1e293b] text-[16px]", "skew-x-[28deg]", "dark:bg-[oklch(40%_0.2_20deg)]",
    "dark:text-neutral-400", "@min-md:flex", "@max-md:hidden", "@md/card:flex",
    "min-h-[35vh]", "md:min-h-[75vh]", "w-[1.5rem]", "w-[.5em]", "w-[12dvw]",
    "opacity-[0.5]", "w-[75%]", "bg-[#abc]", "bg-[#abcd]", "bg-[#1e293bff]",
    "bg-[rgb(255_0_0/50%)]", "bg-[rgba(1,2,3,0.5)]", "bg-[hsl(210_50%_50%)]",
    "bg-[hsla(210,50%,50%,.5)]", "bg-[oklch(40%_0.2_20deg)]", "bg-[oklab(50%_0_0)]",
    "rotate-[28deg]", "skew-y-[28deg]", "after:-translate-x-[0.5px]",
    "text-white", "border-black", "text-blue-600",
    "[clip-path:circle(50%)]", "grid-cols-[24px_1fr]", "shadow-[0_4px_9px_-4px_rgba(51,45,45,0.7)]", "w-[calc(100%-1rem)]",
    "rounded-[inherit]",
  ]
  // Tailwind scans test files, so assemble the local URL class only at runtime.
  const backgroundUrl = ["bg-[", "url(x)]"].join("")
  const refused = [
    "[&>p]:mt-2", backgroundUrl, "[--x:1px]", "w-[var(--x)]", "w-[calc(100%-var(--x))]", "drop-shadow-[0_1px_2px_#000]", "scroll-p-[calc(1px+1rem)]",
    "min-[400px]:flex", "data-[x]:hidden", "@[400px]:grid", "text-[rgb(var(--x))]",
    "w-[16/9]", "w-[28deg]", "w-[inherit]", "rounded-[initial]",
    "bg-[rgb(255_0_0/0.5/0.5)]", "bg-[rgb(255_0_0//50%)]", "bg-[#abc/def]", "aspect-[16/9/2]",
    "bg-[rgb(/50%)]", "bg-[rgb(255_0_0/)]",
  ]
  const names = kept.flatMap(line => line.split(" "))
  expect(names.filter(name => !isPlainArbitraryClass(name))).toEqual([])
  expect(refused.filter(isPlainArbitraryClass)).toEqual([])
})
