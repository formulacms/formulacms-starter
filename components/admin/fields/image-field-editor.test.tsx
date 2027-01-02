import { useState } from "react"
import { act, fireEvent, screen } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"
import type { ImageField } from "@/convex/lib/blocks"
import { image } from "@/convex/lib/blocks/primitives"
import { render } from "@/test-utils/admin-i18n"
import { FieldsEditor } from "./field-editor"
import {
  ImageFieldEditor,
  ImageFieldLocaleProvider,
} from "./image-field-editor"

type PickerProps = {
  open: boolean
  locale?: string
  onSelect: (image: ImageField) => void
}
type TransformProps = {
  open: boolean
  image: ImageField | undefined
  onApply: (image: ImageField) => void
}
const seams = vi.hoisted(() => ({
  picker: vi.fn<(props: PickerProps) => void>(),
  transform: vi.fn<(props: TransformProps) => void>(),
}))

vi.mock("../media-picker", () => ({
  MediaPicker: (props: PickerProps) => {
    seams.picker(props)
    return null
  },
}))
vi.mock("../media-image-editor", () => ({
  ImageTransformEditorDialog: (props: TransformProps) => {
    seams.transform(props)
    return null
  },
}))

const initial: ImageField = {
  url: "/source.jpg",
  alt: "Façade",
  width: 1600,
  height: 900,
  crop: { x: 25, y: 0, width: 50, height: 100 },
  cropSize: { width: 800, height: 900 },
  focal: { x: 40, y: 60 },
}

function mount(locale?: string) {
  const onChange = vi.fn()
  function Harness() {
    const [image, setImage] = useState<ImageField | undefined>(initial)
    return (
      <ImageFieldLocaleProvider locale="fr">
        <ImageFieldEditor
          label="Cover"
          value={image}
          locale={locale}
          onChange={(next) => {
            onChange(next)
            setImage(next)
          }}
        />
        <output aria-label="Image draft">
          {JSON.stringify(image ?? null)}
        </output>
      </ImageFieldLocaleProvider>
    )
  }
  render(<Harness />)
  return onChange
}

beforeEach(() => vi.clearAllMocks())

test("alt, reset and clear callbacks preserve unrelated metadata without an implicit edit", () => {
  const changed = mount()
  expect(changed).not.toHaveBeenCalled()
  fireEvent.change(screen.getByRole("textbox", { name: "Alt text" }), {
    target: { value: "Façade <north>" },
  })
  expect(changed).toHaveBeenLastCalledWith({
    ...initial,
    alt: "Façade <north>",
  })
  fireEvent.click(screen.getByRole("button", { name: "Reset framing" }))
  expect(changed).toHaveBeenLastCalledWith({
    ...initial,
    alt: "Façade <north>",
    crop: undefined,
    cropSize: undefined,
    focal: undefined,
  })
  expect(screen.getByLabelText("Image draft")).toHaveTextContent(
    JSON.stringify({
      url: initial.url,
      alt: "Façade <north>",
      width: initial.width,
      height: initial.height,
    })
  )
  fireEvent.click(screen.getByRole("button", { name: "Remove image" }))
  expect(changed).toHaveBeenLastCalledWith(undefined)
  expect(
    screen.getByRole("button", { name: "Choose image" })
  ).toBeInTheDocument()
  expect(screen.getByLabelText("Image draft")).toHaveTextContent("null")
})

test("the existing transform callback receives and returns the complete image draft", () => {
  const changed = mount()
  fireEvent.click(screen.getByRole("button", { name: "Edit crop & focal" }))
  const transform = seams.transform.mock.lastCall![0]
  expect(transform).toMatchObject({ open: true, image: initial })
  const applied = {
    ...initial,
    crop: { x: 0, y: 0, width: 50, height: 100 },
    focal: { x: 25, y: 75 },
  }
  act(() => transform.onApply(applied))
  expect(changed).toHaveBeenCalledExactlyOnceWith(applied)
  expect(screen.getByLabelText("Image draft")).toHaveTextContent(
    JSON.stringify(applied)
  )
})

test.each([
  { locale: undefined, expected: "fr" },
  { locale: "en", expected: "en" },
])(
  "replacement routes locale $expected, retains alt and replaces old framing",
  ({ locale, expected }) => {
    const changed = mount(locale)
    fireEvent.click(screen.getByRole("button", { name: "Replace image" }))
    const picker = seams.picker.mock.lastCall![0]
    expect(picker).toMatchObject({ open: true, locale: expected })
    const picked = { url: "/replacement.jpg", width: 800, height: 600 }
    act(() => picker.onSelect(picked))
    expect(changed).toHaveBeenCalledExactlyOnceWith({
      ...picked,
      alt: initial.alt,
    })
    expect(screen.getByLabelText("Image draft")).toHaveTextContent(
      JSON.stringify({ ...picked, alt: initial.alt })
    )
    expect(screen.queryByRole("button", { name: "Reset framing" })).toBeNull()
  }
)

test.each([
  ["en", "Choose image", "Placeholder image: choose a real one"],
  ["fr", "Choisir une image", "Image provisoire : choisissez une vraie image"],
] as const)("placeholder stays unchanged and never offers crop controls (%s)", (locale, choose, description) => {
  const changed = vi.fn()
  const value: ImageField = { url: "/block-placeholders/placeholder.png", crop: { x: 0, y: 0, width: 100, height: 100 } }
  const { container } = render(<ImageFieldEditor label="Image" value={value} onChange={changed} />, { locale })
  const button = screen.getByRole("button", { name: choose })
  expect(button).toHaveAccessibleDescription(description)
  // The placeholder shows as a decorative thumbnail with a warning line (owner, 2026-11-29).
  const thumbnail = container.querySelector("img")
  expect(thumbnail).toHaveAttribute("src", "/block-placeholders/placeholder.png")
  expect(thumbnail).toHaveAttribute("alt", "")
  expect(screen.getByText(description)).toHaveClass("text-amber-700")
  expect(seams.transform).not.toHaveBeenCalled()
  // Choose and Remove.
  expect(screen.getAllByRole("button")).toHaveLength(2)
  expect(changed).not.toHaveBeenCalled()
  fireEvent.click(button)
  const picker = seams.picker.mock.lastCall![0]
  expect(picker.open).toBe(true)
  act(() => picker.onSelect({ url: "/chosen.jpg", alt: "Chosen" }))
  expect(changed).toHaveBeenCalledOnce()
  expect(value.url).toBe("/block-placeholders/placeholder.png")
})

test("a grey picture has Remove, and a removed picture says that visitors see nothing", () => {
  function Harness() {
    const [value, setValue] = useState<Record<string, unknown>>({ logo: image().default })
    return <FieldsEditor fields={{ logo: image() }} value={value} onChange={setValue} basePath="primary" locale="en" />
  }
  render(<Harness />)
  expect(screen.queryByText("Removed: visitors see nothing here.")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Remove image" }))
  expect(screen.getByRole("button", { name: "Choose image" })).toHaveAccessibleDescription("Removed: visitors see nothing here.")
  expect(screen.queryByText("Placeholder image: choose a real one")).toBeNull()
  expect(screen.queryByRole("button", { name: "Remove image" })).toBeNull()
})
