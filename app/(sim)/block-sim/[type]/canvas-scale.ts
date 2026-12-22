export interface CanvasScale {
  scale: number
  effective: "1:1" | "fit"
  clipped: boolean
}

/** Keep the frame at full size when it fits, otherwise scale to fit. */
export function resolveCanvasScale({
  availableWidth,
  frameWidth,
}: {
  availableWidth: number
  frameWidth: number
}): CanvasScale {
  const measured = availableWidth > 0
  const fits = !measured || availableWidth >= frameWidth

  if (!fits) {
    return {
      scale: availableWidth / frameWidth,
      effective: "fit",
      clipped: false,
    }
  }
  return { scale: 1, effective: "1:1", clipped: false }
}
