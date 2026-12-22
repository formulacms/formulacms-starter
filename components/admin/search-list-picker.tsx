"use client"

import { useId, useRef, useState } from "react"
import { Check, ChevronsUpDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export type SearchListOption = { value: string; label: string; hint?: string }

/** Shared button-triggered, searchable listbox; focus stays on the search input. */
export function SearchListPicker({ value, options, onChange, match, triggerText, ariaLabel, searchPlaceholder, noMatchText, disabled, placeholder, triggerClassName, contentClassName }: {
  value: string
  options: readonly SearchListOption[]
  onChange: (value: string) => void
  match: (option: SearchListOption, query: string) => boolean
  triggerText: string
  ariaLabel: string
  searchPlaceholder: string
  noMatchText: string
  disabled?: boolean
  placeholder?: boolean
  triggerClassName?: string
  contentClassName?: string
}) {
  const listId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const matches = options.filter((option) => match(option, query))
  const activeIndex = Math.min(active, Math.max(matches.length - 1, 0))
  const optionId = (option: SearchListOption) => `${listId}-option-${options.indexOf(option)}`

  function move(index: number) {
    if (matches.length === 0) return
    const next = (index + matches.length) % matches.length
    setActive(next)
    document
      .getElementById(optionId(matches[next]!))
      ?.scrollIntoView?.({ block: "nearest" })
  }

  function pick(option: SearchListOption) {
    onChange(option.value)
    setOpen(false)
    setQuery("")
    triggerRef.current?.focus()
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) setActive(0)
        else setQuery("")
      }}
    >
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn("w-full min-w-0 justify-between font-normal sm:w-64", triggerClassName)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault()
              setOpen(true)
              setActive(0)
            }
          }}
        >
          <span className={cn("min-w-0 truncate", placeholder && "text-muted-foreground")}>
            {triggerText}
          </span>
          <ChevronsUpDown aria-hidden className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={ariaLabel} align="start" className={cn("w-64 max-w-[var(--radix-popover-content-available-width)] p-2", contentClassName)}>
        <input
          type="text"
          role="combobox"
          aria-expanded
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={
            matches.length > 0 ? optionId(matches[activeIndex]!) : undefined
          }
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
            if (listRef.current) listRef.current.scrollTop = 0
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === "ArrowDown") {
              event.preventDefault()
              move(activeIndex + 1)
            } else if (event.key === "ArrowUp") {
              event.preventDefault()
              move(activeIndex - 1)
            } else if (event.key === "Home") {
              event.preventDefault()
              move(0)
            } else if (event.key === "End") {
              event.preventDefault()
              move(matches.length - 1)
            } else if (event.key === "Enter") {
              event.preventDefault()
              const option = matches[activeIndex]
              if (option !== undefined) pick(option)
            } else if (event.key === "Escape") {
              event.preventDefault()
              setOpen(false)
              setQuery("")
              triggerRef.current?.focus()
            }
          }}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="mb-2 h-9 w-full rounded-md border bg-transparent px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        />
        <div
          id={listId}
          ref={listRef}
          role="listbox"
          aria-label={ariaLabel}
          className="max-h-[min(15rem,calc(var(--radix-popover-content-available-height)-3.75rem))] overflow-y-auto"
        >
          {matches.length === 0 ? (
            <p className="px-2 py-1.5 text-sm text-muted-foreground">
              {noMatchText}
            </p>
          ) : (
            matches.map((option, index) => (
              // Options are never focused: the search field drives them with
              // the keyboard (aria-activedescendant), so the click handler
              // needs no key listener of its own.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <div
                key={option.value}
                id={optionId(option)}
                role="option"
                tabIndex={-1}
                aria-selected={option.value === value}
                data-active={index === activeIndex ? "true" : undefined}
                className="flex w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent data-[active=true]:bg-accent"
                onClick={() => pick(option)}
                onMouseMove={() => setActive(index)}
              >
                <span>{option.label}</span>
                {option.hint && <span className="text-xs text-muted-foreground">{option.hint}</span>}
                {option.value === value && (
                  <Check aria-hidden className="ml-auto size-4" />
                )}
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
