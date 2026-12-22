import { createElement } from "react"
export { getImageProps } from "next/image.js"

function Image({ src, alt, className, style, width, height }) {
  return createElement("img", {
    src,
    alt: alt ?? "",
    className,
    style,
    width,
    height,
  })
}

export default Image
