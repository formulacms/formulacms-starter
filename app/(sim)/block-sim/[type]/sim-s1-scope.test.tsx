import { blockProfile } from "@/test-utils/block-profile"
import { StrictMode } from "react"
import { render } from "@testing-library/react"
import { expect, test, vi } from "vitest"
import { VisualTweakProvider } from "./visual-tweak-store"

vi.mock("./actions", () => ({ captureBlockThumbnail: vi.fn() }))
vi.mock("./read-renderer-source", () => ({
  readSampleSourceAction: vi.fn(),
  applySpacingBatchAction: vi.fn(),
  undoSpacingBatchAction: vi.fn(),
}))

test("device scope changes reapply even an empty batch to the persistent frame", blockProfile([]), () => {
  const reapply = vi.fn()
  const event = "formulacms:block-reapply"
  window.addEventListener(event, reapply)
  try {
    const mounted = render(
      <StrictMode>
        <VisualTweakProvider type="hero" view="desktop">
          {null}
        </VisualTweakProvider>
      </StrictMode>
    )
    expect(reapply).not.toHaveBeenCalled()
    for (const view of ["mobile", "tablet", "desktop"] as const) {
      mounted.rerender(
        <StrictMode>
          <VisualTweakProvider type="hero" view={view}>
            {null}
          </VisualTweakProvider>
        </StrictMode>
      )
      expect((reapply.mock.calls.at(-1)?.[0] as CustomEvent).detail).toEqual({
        edits: [],
      })
    }
    expect(reapply).toHaveBeenCalledTimes(3)
  } finally {
    window.removeEventListener(event, reapply)
  }
})
