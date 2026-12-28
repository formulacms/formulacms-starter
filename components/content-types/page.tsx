import { DefaultBlockBodyContent } from "@/components/blocks/_shared/default-block-body"
import type { BlockBodyRendererProps } from "./types"

/** The frame of a page: its width, its space, and the order of the heading and the blocks. */
export function PageRenderer(props: BlockBodyRendererProps) {
  if (props.page.pageType !== "page") return null
  return (
    <div>
      <DefaultBlockBodyContent {...props}>
        {({ heading, blocks }) => (
          <>
            {heading && <div className="mx-auto max-w-content px-6 pt-6">{heading}</div>}
            {blocks}
          </>
        )}
      </DefaultBlockBodyContent>
    </div>
  )
}
