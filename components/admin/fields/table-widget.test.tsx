import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { screen, fireEvent, within } from "@testing-library/react"
import { render } from "@/test-utils/admin-i18n"
import type { Primitive } from "@/convex/lib/blocks"
import { table } from "@/convex/lib/blocks/primitives"
import { FieldsEditor } from "./field-editor"

vi.mock("convex/react", () => ({ useQuery: () => undefined }))

// Release 0.5.4 week 1 unit P1: the table field editor never cuts columns.
// The width is the largest of the minimum, the header and the longest row; a
// column limit only switches "Add column" off. Every test edits a stored table
// through the real FieldsEditor and checks the complete emitted value.

type TableValue = { headerRow?: string[]; rows: string[][] }

function header(width: number, prefix = "h"): string[] {
  return Array.from({ length: width }, (_, c) => `${prefix}${c + 1}`)
}

function body(rowCount: number, width: number, prefix = "r"): string[][] {
  return Array.from({ length: rowCount }, (_, r) =>
    Array.from({ length: width }, (_, c) => `${prefix}${r + 1}c${c + 1}`)
  )
}

function pad(row: string[], width: number): string[] {
  return Array.from({ length: width }, (_, c) => row[c] ?? "")
}

function setupTable(field: Primitive, initial: TableValue) {
  const emitted: TableValue[] = []
  function Harness() {
    const [value, setValue] = useState<Record<string, unknown>>({ grid: initial })
    return (
      <FieldsEditor
        fields={{ grid: field }}
        value={value}
        onChange={(next) => {
          emitted.push(next.grid as TableValue)
          setValue(next)
        }}
        basePath="test"
        locale="en"
      />
    )
  }
  const view = render(<Harness />)
  return { view, emitted, last: () => emitted[emitted.length - 1] }
}

function cell(row: number, column: number): HTMLElement {
  return screen.getByRole("textbox", {
    name: new RegExp(`row ${row} column ${column}$`),
  })
}

function headerCell(column: number): HTMLElement {
  return screen.getByRole("textbox", {
    name: new RegExp(`header column ${column}$`),
  })
}

function headerInputs(): HTMLElement[] {
  return screen.queryAllByRole("textbox", { name: /header column \d+$/ })
}

function bodyInputs(): HTMLElement[] {
  return screen.queryAllByRole("textbox", { name: /row \d+ column \d+$/ })
}

function addColumnButton(): HTMLElement {
  return screen.getByRole("button", { name: "Column" })
}

function type(input: HTMLElement, value: string) {
  fireEvent.change(input, { target: { value } })
}

function expectRendered(value: TableValue) {
  const width = Math.max(
    value.headerRow?.length ?? 0,
    ...value.rows.map((row) => row.length)
  )
  expect(headerInputs()).toHaveLength(value.headerRow ? width : 0)
  expect(bodyInputs()).toHaveLength(value.rows.length * width)
  value.headerRow?.forEach((text, c) =>
    expect(headerCell(c + 1)).toHaveValue(text)
  )
  value.rows.forEach((row, r) =>
    row.forEach((text, c) => expect(cell(r + 1, c + 1)).toHaveValue(text))
  )
}

describe("table field editor keeps every column (release 0.5.4 P1)", () => {
  it("case 1: a 15-column table keeps all 15 columns through cell, header and row edits, and after a remount", () => {
    const head = header(15)
    let rows = body(3, 15)
    const { view, last } = setupTable(table(), { headerRow: head, rows })
    expectRendered({ headerRow: head, rows })

    type(cell(1, 1), "edited 1-1")
    rows = rows.map((row, r) =>
      r === 0 ? row.map((v, c) => (c === 0 ? "edited 1-1" : v)) : row
    )
    expect(last()).toEqual({ headerRow: head, rows })

    type(cell(2, 15), "edited 2-15")
    rows = rows.map((row, r) =>
      r === 1 ? row.map((v, c) => (c === 14 ? "edited 2-15" : v)) : row
    )
    expect(last()).toEqual({ headerRow: head, rows })

    type(headerCell(15), "edited head 15")
    const nextHead = head.map((v, c) => (c === 14 ? "edited head 15" : v))
    expect(last()).toEqual({ headerRow: nextHead, rows })

    fireEvent.click(screen.getByRole("button", { name: "Row" }))
    rows = [...rows, Array(15).fill("")]
    expect(last()).toEqual({ headerRow: nextHead, rows })

    fireEvent.click(screen.getAllByRole("button", { name: "Remove row" })[1])
    rows = rows.filter((_, r) => r !== 1)
    expect(last()).toEqual({ headerRow: nextHead, rows })
    expect(last().rows.every((row) => row.length === 15)).toBe(true)

    const saved = last()
    view.unmount()
    setupTable(table(), saved)
    expectRendered(saved)
  })

  it("case 2a: the header alone is the widest; body rows are padded, never cut", () => {
    const head = header(14)
    const rows = body(2, 3)
    const { last } = setupTable(table(), { headerRow: head, rows })
    expect(headerInputs()).toHaveLength(14)
    expect(bodyInputs()).toHaveLength(2 * 14)

    type(cell(1, 14), "new far cell")
    expect(last()).toEqual({
      headerRow: head,
      rows: [
        [...pad(rows[0], 13), "new far cell"],
        pad(rows[1], 14),
      ],
    })
  })

  it("case 2b: a later body row alone is the widest; it keeps every cell", () => {
    const head = header(3)
    const rows = [...body(2, 3), body(1, 14, "wide")[0]]
    const { last } = setupTable(table(), { headerRow: head, rows })
    expect(headerInputs()).toHaveLength(14)
    expect(cell(3, 14)).toHaveValue("wide1c14")

    type(headerCell(1), "edited head 1")
    expect(last()).toEqual({
      headerRow: ["edited head 1", ...pad(head, 14).slice(1)],
      rows: [pad(rows[0], 14), pad(rows[1], 14), rows[2]],
    })
  })

  it("case 2c: a table without a header keeps all 13 columns", () => {
    let rows = body(2, 13)
    const { last } = setupTable(table(), { rows })
    expectRendered({ rows })

    type(cell(2, 13), "edited 2-13")
    rows = rows.map((row, r) =>
      r === 1 ? row.map((v, c) => (c === 12 ? "edited 2-13" : v)) : row
    )
    expect(last()).toEqual({ rows })
    expect(last()).not.toHaveProperty("headerRow")
  })

  it("case 3a: below an explicit maximum, Add column adds one column", () => {
    const { last } = setupTable(table({ maxColumns: 4 }), {
      headerRow: header(3),
      rows: body(2, 3),
    })
    expect(addColumnButton()).toBeEnabled()
    fireEvent.click(addColumnButton())
    expect(last()).toEqual({
      headerRow: [...header(3), ""],
      rows: body(2, 3).map((row) => [...row, ""]),
    })
    expect(addColumnButton()).toBeDisabled()
  })

  it("case 3b: at an explicit maximum, Add column is off", () => {
    setupTable(table({ maxColumns: 4 }), {
      headerRow: header(4),
      rows: body(2, 4),
    })
    expect(addColumnButton()).toBeDisabled()
    expect(headerInputs()).toHaveLength(4)
  })

  it("case 3c: above an explicit maximum, the table is shown and saved in full; removing a middle column removes exactly that column", () => {
    const head = header(6)
    let rows = body(2, 6)
    const { last } = setupTable(table({ maxColumns: 4 }), {
      headerRow: head,
      rows,
    })
    expect(addColumnButton()).toBeDisabled()
    expectRendered({ headerRow: head, rows })

    type(cell(2, 6), "edited 2-6")
    rows = rows.map((row, r) =>
      r === 1 ? row.map((v, c) => (c === 5 ? "edited 2-6" : v)) : row
    )
    expect(last()).toEqual({ headerRow: head, rows })

    const headRow = screen.getAllByRole("columnheader")
    fireEvent.click(
      within(headRow[2]).getByRole("button", { name: "Remove column" })
    )
    expect(last()).toEqual({
      headerRow: head.filter((_, c) => c !== 2),
      rows: rows.map((row) => row.filter((_, c) => c !== 2)),
    })
    expect(headerInputs()).toHaveLength(5)
    expect(addColumnButton()).toBeDisabled()
  })

  it("case 4: minColumns pads a narrow table and Remove column stops at the minimum", () => {
    const { last } = setupTable(table({ minColumns: 3 }), {
      headerRow: ["h1"],
      rows: [["r1c1"]],
    })
    expect(headerInputs()).toHaveLength(3)
    for (const button of screen.getAllByRole("button", { name: "Remove column" })) {
      expect(button).toBeDisabled()
    }

    type(cell(1, 2), "added")
    expect(last()).toEqual({
      headerRow: ["h1", "", ""],
      rows: [["r1c1", "added", ""]],
    })

    fireEvent.click(addColumnButton())
    expect(last().headerRow).toHaveLength(4)
    const removes = screen.getAllByRole("button", { name: "Remove column" })
    expect(removes[0]).toBeEnabled()
    fireEvent.click(removes[3])
    expect(last()).toEqual({
      headerRow: ["h1", "", ""],
      rows: [["r1c1", "added", ""]],
    })
    for (const button of screen.getAllByRole("button", { name: "Remove column" })) {
      expect(button).toBeDisabled()
    }
  })

  it("case 5: with no maximum set, a 12-column table gets a 13th and a 14th column", () => {
    const { last } = setupTable(table(), {
      headerRow: header(12),
      rows: body(1, 12),
    })
    expect(addColumnButton()).toBeEnabled()
    fireEvent.click(addColumnButton())
    expect(last()).toEqual({
      headerRow: [...header(12), ""],
      rows: [[...body(1, 12)[0], ""]],
    })
    expect(addColumnButton()).toBeEnabled()
    fireEvent.click(addColumnButton())
    expect(last().headerRow).toHaveLength(14)
    expect(last().rows[0]).toHaveLength(14)
  })

  it("case 6: switching the header off and on keeps all 15 columns in every body row", () => {
    const rows = body(2, 15)
    const { last } = setupTable(table(), { headerRow: header(15), rows })
    const toggle = screen.getByRole("checkbox", { name: "Header row" })

    fireEvent.click(toggle)
    expect(last()).toEqual({ rows })
    expect(headerInputs()).toHaveLength(0)
    expect(bodyInputs()).toHaveLength(2 * 15)

    fireEvent.click(screen.getByRole("checkbox", { name: "Header row" }))
    expect(last()).toEqual({ headerRow: Array(15).fill(""), rows })
    expect(headerInputs()).toHaveLength(15)
  })
})
