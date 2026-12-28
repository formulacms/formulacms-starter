import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import { toast } from "@/lib/toast"
import { NextIntlClientProvider } from "next-intl"
import { PublicSurface } from "./public-surface"
import { PublicSurface as SiteSurface, Toaster } from "@/lib/site/parts.generated"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
} from "./dialog"
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "./sheet"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select"
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip"
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog"

// JSDOM has no layout/scroll implementation. Only provide the browser method
// required to mount our Select seam; its scrolling behavior is not under test.
const originalScrollIntoView = Element.prototype.scrollIntoView
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {}
})
afterAll(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView
})
afterEach(cleanup)
const overlays: Array<[string, () => ReactNode]> = [
  [
    "dialog",
    () => (
      <Dialog defaultOpen>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent data-testid="overlay" showCloseButton={false}>
          <DialogTitle>Dialog</DialogTitle>
        </DialogContent>
      </Dialog>
    ),
  ],
  [
    "alert dialog",
    () => (
      <AlertDialog defaultOpen>
        <AlertDialogTrigger>Open</AlertDialogTrigger>
        <AlertDialogContent data-testid="overlay">
          <AlertDialogTitle>Alert</AlertDialogTitle>
          <AlertDialogDescription>Sure?</AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>
    ),
  ],
  [
    "sheet",
    () => (
      <Sheet defaultOpen>
        <SheetTrigger>Open</SheetTrigger>
        <SheetContent data-testid="overlay" showCloseButton={false}>
          <SheetTitle>Sheet</SheetTitle>
        </SheetContent>
      </Sheet>
    ),
  ],
  [
    "popover",
    () => (
      <Popover defaultOpen>
        <PopoverTrigger>Open</PopoverTrigger>
        <PopoverContent data-testid="overlay">Popover</PopoverContent>
      </Popover>
    ),
  ],
  [
    "dropdown",
    () => (
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent data-testid="overlay">
          <DropdownMenuItem>Item</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    ),
  ],
  [
    "select",
    () => (
      <Select defaultOpen>
        <SelectTrigger>
          <SelectValue placeholder="Select" />
        </SelectTrigger>
        <SelectContent data-testid="overlay">
          <SelectItem value="one">One</SelectItem>
        </SelectContent>
      </Select>
    ),
  ],
  [
    "tooltip",
    () => (
      <Tooltip defaultOpen>
        <TooltipTrigger>Open</TooltipTrigger>
        <TooltipContent data-testid="overlay">Tooltip</TooltipContent>
      </Tooltip>
    ),
  ],
]
function Locale({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider
      locale="en"
      messages={{ accessibility: { close: "Close" } }}
    >
      {children}
    </NextIntlClientProvider>
  )
}

// Release 0.5.8, unit A: the surface of the site is another file than the one of the
// admin. Both keep the same promises, and a menu or dialog of formulacms opens inside each.
describe.each([
  ["formulacms", PublicSurface],
  ["the site", SiteSurface],
])("the public surface of %s", (_owner, Surface) => {
  test("forwards a design-system binding to its existing native host", () => {
    render(
      <Surface data-register="editorial" className="owner-class">
        Content
      </Surface>
    )
    const host = screen.getByText("Content")
    expect(host.tagName).toBe("DIV")
    expect(host).toHaveAttribute("data-public-ui", "")
    expect(host).toHaveAttribute("data-register", "editorial")
    expect(host).toHaveClass("owner-class")
  })
  test.each(overlays)(
    "%s stays in the public surface's same document",
    async (_name, overlay) => {
      render(
        <Locale>
          <Surface data-testid="public">{overlay()}</Surface>
        </Locale>
      )
      const content = await screen.findByTestId("overlay")
      expect(content.ownerDocument).toBe(document)
      expect(content.closest("[data-public-ui]")).toBe(
        screen.getByTestId("public")
      )
    }
  )
  test("a nested themed public region owns its portal instead of escaping into its parent", async () => {
    render(
      <Surface data-testid="outer">
        <Surface className="dark" data-testid="inner">
          <Popover defaultOpen>
            <PopoverTrigger>Open</PopoverTrigger>
            <PopoverContent data-testid="overlay">Content</PopoverContent>
          </Popover>
        </Surface>
      </Surface>
    )
    await waitFor(() =>
      expect(screen.getByTestId("overlay").closest("[data-public-ui]")).toBe(
        screen.getByTestId("inner")
      )
    )
  })
})

describe("public overlay container seam", () => {
  test("a message on the public site takes the colours and corners of the site", async () => {
    render(<Toaster theme="light" />)
    act(() => void toast("Saved"))
    const toaster = (await screen.findByText("Saved")).closest<HTMLElement>(
      "[data-sonner-toaster]"
    )
    expect(toaster?.style.getPropertyValue("--normal-bg")).toBe("var(--popover)")
    expect(toaster?.style.getPropertyValue("--border-radius")).toBe(
      "var(--radius)"
    )
  })
  test.each(overlays)(
    "%s keeps the existing admin portal default",
    async (_name, overlay) => {
      render(<Locale>{overlay()}</Locale>)
      const content = await screen.findByTestId("overlay")
      expect(document.body.contains(content)).toBe(true)
      expect(content.closest("[data-public-ui]")).toBeNull()
    }
  )
  test("a tap beside the sheet can close it on iOS Safari: the overlay has its own onclick (radix-ui/primitives 4207)", async () => {
    render(
      <Sheet defaultOpen>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>Sheet</SheetTitle>
        </SheetContent>
      </Sheet>
    )
    await screen.findByRole("dialog", { name: "Sheet" })
    expect(
      document.querySelector<HTMLElement>("[data-slot=sheet-overlay]")?.onclick
    ).toBeInstanceOf(Function)
  })
  test("shared dialog footers keep their base layout without sticky overrides", async () => {
    for (const alert of [false, true]) {
      const Root = alert ? AlertDialog : Dialog
      const Content = alert ? AlertDialogContent : DialogContent
      const Title = alert ? AlertDialogTitle : DialogTitle
      const Footer = alert ? AlertDialogFooter : DialogFooter
      render(
        <Locale>
          <Root defaultOpen>
            <Content data-testid="scroll-dialog" aria-describedby={undefined}>
              <Title>Actions</Title>
              <Footer data-testid="dialog-footer">
                <button>Save</button>
              </Footer>
            </Content>
          </Root>
        </Locale>
      )
      const footer = await screen.findByTestId("dialog-footer")
      for (const override of [
        "sticky",
        "bottom-0",
        "z-10",
        "-mx-6",
        "-mb-6",
        "bg-popover",
        "px-6",
        "pb-6",
      ]) {
        expect(footer).not.toHaveClass(override)
      }
      cleanup()
    }
  })
})
