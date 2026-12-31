import { pastedIconFile } from "@/convex/lib/blocks/pastedIcon"

const maskOf = (url: string) => {
  const mask = `url("${url}")`
  return {
    maskImage: mask, WebkitMaskImage: mask,
    maskMode: "alpha",
    maskPosition: "center", WebkitMaskPosition: "center",
    maskSize: "contain", WebkitMaskSize: "contain",
    maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat",
  } as const
}

/**
 * The shape of an icon that takes the colour of the text (`textColour`): an <img> would draw it black. Undefined for
 * every other value, and for an address that is neither a file in Media nor a drawing that passes its own check.
 */
export function textColourMask(value: unknown): import("react").CSSProperties | undefined {
  if (!value || typeof value !== "object" || !("textColour" in value) || value.textColour !== true || !("url" in value) || typeof value.url !== "string") return
  if (value.url.startsWith("data:") ? pastedIconFile(value) !== undefined : /^https?:\/\/[\w.:-]+\/api\/storage\/[\w-]+$/.test(value.url)) return maskOf(value.url)
}

export function iconMaskStyle({ dark, url, iconColour }: {
  dark: boolean; url: unknown; iconColour?: unknown
}): import("react").CSSProperties | undefined {
  if (!dark || typeof url !== "string" || url.length > 2_048 ||
    /[^A-Za-z0-9:/?&=._%~-]/.test(url) || !iconColour ||
    typeof iconColour !== "object" || !("one" in iconColour) ||
    iconColour.one !== true || !("light" in iconColour) ||
    typeof iconColour.light !== "string" || !/^#[0-9a-f]{6}$/i.test(iconColour.light)) return
  try {
    const source = new URL(url)
    const hosted = source.protocol === "https:" && !source.port &&
      /^(?:[a-z0-9-]+\.)+convex\.(?:cloud|site)$/.test(source.hostname)
    const local = source.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(source.hostname)
    const legacy = source.protocol === "https:" && !source.port &&
      source.hostname === "storage.convex.dev" && source.pathname === "/file" &&
      /^\?storageId=[A-Za-z0-9_-]+$/.test(source.search)
    if (source.username || source.password || source.hash ||
      (!legacy && (!(hosted || local) || source.search ||
        !/^\/api\/storage\/[A-Za-z0-9_-]+$/.test(source.pathname)))) return
    return { backgroundColor: iconColour.light, ...maskOf(url) }
  } catch { return }
}
