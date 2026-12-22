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
    const mask = `url("${url}")`
    return {
      backgroundColor: iconColour.light,
      maskImage: mask, WebkitMaskImage: mask,
      maskMode: "alpha",
      maskPosition: "center", WebkitMaskPosition: "center",
      maskSize: "contain", WebkitMaskSize: "contain",
      maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat",
    }
  } catch { return }
}
