import { fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { describe, expect, test, vi } from "vitest"
import { FieldsEditor } from "@/components/admin/fields/field-editor"
import { group, image, list, text } from "@/convex/lib/blocks/primitives"
import { render as renderAdmin } from "@/test-utils/admin-i18n"
import { moveItem, useDragReorder } from "./use-drag-reorder"

function Harness() {
  const [items, setItems] = useState(["One", "Two", "Three"])
  const drag = useDragReorder(
    (from, to) => setItems(moveItem(items, from, to)),
    {
      count: items.length,
      announce: (action, from, to) => `${action}:${from}:${to}`,
    }
  )
  return (
    <>
      <p>{items.join(",")}</p>
      <div role="status">{drag.announcement}</div>
      {items.map((item, index) => (
        <button key={item} {...drag.keyboardHandlers(index)}>
          {item}
        </button>
      ))}
    </>
  )
}

test("keyboard move previews, drops once, and preserves focus on the moved handle", () => {
  render(<Harness />)
  const handle = screen.getByRole("button", { name: "One" })
  handle.focus()
  fireEvent.keyDown(handle, { key: " " })
  expect(handle).toHaveAttribute("aria-pressed", "true")
  fireEvent.keyDown(handle, { key: "ArrowDown" })
  expect(screen.getByRole("status")).toHaveTextContent("movePosition:0:1")
  expect(screen.getByText("One,Two,Three")).toBeTruthy()
  fireEvent.keyDown(handle, { key: " " })
  expect(screen.getByText("Two,One,Three")).toBeTruthy()
  expect(screen.getByRole("status")).toHaveTextContent("drop:0:1")
  expect(handle).toHaveFocus()
})

test("keyboard cancel and boundary moves leave the original list unchanged", () => {
  render(<Harness />)
  const handle = screen.getByRole("button", { name: "One" })
  fireEvent.keyDown(handle, { key: " " })
  fireEvent.keyDown(handle, { key: "ArrowUp" })
  expect(screen.getByRole("status")).toHaveTextContent("movePosition:0:0")
  fireEvent.keyDown(handle, { key: "ArrowDown" })
  fireEvent.keyDown(handle, { key: "Escape" })
  expect(screen.getByText("One,Two,Three")).toBeTruthy()
  expect(screen.getByRole("status")).toHaveTextContent("cancel:0:0")
})

// Real case: a team section with three teams, each with its own people.
describe("a list inside a list row", () => {
  const person = (name: string) => ({
    itemId: name,
    name,
    photo: { url: "/media/person.jpg", alt: `Photo of ${name}` },
  })
  const team = (name: string, people: string[]) => ({
    itemId: name,
    name,
    people: people.map(person),
  })
  const design = team("Design", ["Dana Okafor", "Priya Raman"])
  const engineering = team("Engineering", ["Marcus Bell", "Leah Lindqvist"])
  const support = team("Support", ["Amara Nwosu"])

  /** Keeps the teams as the page editor does; returns the latest teams. */
  function renderTeams() {
    const onChange = vi.fn()
    let latest: unknown = [design, engineering, support]
    function PageEditor() {
      const [value, setValue] = useState<Record<string, unknown>>({
        teams: [design, engineering, support],
      })
      return (
        <FieldsEditor
          fields={{
            teams: list(
              group({
                name: text(),
                people: list(group({ name: text(), photo: image() })),
              })
            ),
          }}
          value={value}
          basePath="primary"
          locale="en"
          onChange={(next) => {
            onChange()
            latest = next.teams
            setValue(next)
          }}
        />
      )
    }
    renderAdmin(<PageEditor />)
    return { onChange, teams: () => latest }
  }

  const rowOf = (name: string) =>
    screen
      .getByDisplayValue(name)
      .closest<HTMLElement>('[draggable="true"]')!

  /** One mouse drag: the browser starts it at the innermost draggable row. */
  function drag(from: HTMLElement, to: HTMLElement) {
    fireEvent.dragStart(from)
    fireEvent.dragEnter(to)
    fireEvent.dragOver(to)
    fireEvent.drop(to)
    fireEvent.dragEnd(from)
  }

  test.each(["Engineering", "Marcus Bell"])(
    "a person dropped on another team (at %s) moves no team and no person",
    (target) => {
      const { onChange, teams } = renderTeams()
      drag(rowOf("Dana Okafor"), rowOf(target))
      expect(teams()).toEqual([design, engineering, support])
      expect(onChange).not.toHaveBeenCalled()
    }
  )

  test("a team dropped on a person of another team changes places with that team", () => {
    const { teams } = renderTeams()
    drag(rowOf("Design"), rowOf("Marcus Bell"))
    expect(teams()).toEqual([engineering, design, support])
  })

  test("a person moves inside its own team and the teams stay", () => {
    const { teams } = renderTeams()
    drag(rowOf("Marcus Bell"), rowOf("Leah Lindqvist"))
    expect(teams()).toEqual([
      design,
      team("Engineering", ["Leah Lindqvist", "Marcus Bell"]),
      support,
    ])
  })

  test("a person dragged by the photo moves inside its team and never moves the teams", () => {
    const { teams } = renderTeams()
    const photo = screen.getByRole("img", { name: "Photo of Marcus Bell" })
    expect(photo).not.toHaveAttribute("draggable")
    drag(photo, rowOf("Leah Lindqvist"))
    const moved = [
      design,
      team("Engineering", ["Leah Lindqvist", "Marcus Bell"]),
      support,
    ]
    expect(teams()).toEqual(moved)
    drag(
      screen.getByRole("img", { name: "Photo of Marcus Bell" }),
      rowOf("Design")
    )
    expect(teams()).toEqual(moved)
  })
})
