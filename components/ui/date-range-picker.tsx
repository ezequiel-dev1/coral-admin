"use client"
import * as React from "react"
import { Popover } from "@base-ui/react/popover"
import { DayPicker, type DateRange } from "react-day-picker"
import { enUS, es } from "react-day-picker/locale"
import "react-day-picker/style.css"
import { CalendarDays } from "lucide-react"
import { cn } from "@/lib/utils"

/** Parses "YYYY-MM-DD" as a local date. Returns undefined for empty or malformed values. */
function parseDate(value: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined
}
function formatValue(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

type DateRangePickerProps = {
  id?: string
  /** Start and end as "YYYY-MM-DD", both inclusive. */
  from: string
  to: string
  onChange: (range: { from: string; to: string }) => void
  /** BCP 47 tag such as "es-MX" or "en-US". Picks the calendar language and date format. */
  lang?: string
  placeholder?: string
  className?: string
}

/** One input that opens a calendar for choosing a start and end date. Clicking a single day selects just that day. */
function DateRangePicker({ id, from, to, onChange, lang = "en-US", placeholder, className }: DateRangePickerProps) {
  const [open, setOpen] = React.useState(false)
  const start = parseDate(from)
  const end = parseDate(to)
  const fmt = (d: Date) => d.toLocaleDateString(lang)
  const label = start && end ? (from === to ? fmt(start) : `${fmt(start)} – ${fmt(end)}`) : (placeholder ?? "")
  const selected: DateRange | undefined = start ? { from: start, to: end } : undefined

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        id={id}
        type="button"
        className={cn(
          "flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30",
          className
        )}
      >
        <span className="truncate">{label}</span>
        <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} className="z-[100]">
          <Popover.Popup
            className="rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-md outline-none"
          >
            <DayPicker
              mode="range"
              // Set on the DayPicker root: its stylesheet defines these variables there, so values set on a parent are ignored.
              style={
              {
                "--rdp-accent-color": "var(--primary)",
                "--rdp-accent-background-color": "var(--accent)",
                "--rdp-range_start-color": "var(--primary-foreground)",
                "--rdp-range_end-color": "var(--primary-foreground)",
                "--rdp-day-height": "36px",
                "--rdp-day-width": "36px",
                "--rdp-day_button-height": "34px",
                "--rdp-day_button-width": "34px",
              } as React.CSSProperties
            }


              locale={lang.toLowerCase().startsWith("es") ? es : enUS}
              selected={selected}
              defaultMonth={start}
              onSelect={(range, triggerDate) => {
                // A fresh click after a full range restarts the range at the clicked day.
                if (start && end && from !== to && triggerDate) {
                  onChange({ from: formatValue(triggerDate), to: formatValue(triggerDate) })
                  return
                }
                if (!range?.from) return
                onChange({ from: formatValue(range.from), to: formatValue(range.to ?? range.from) })
                if (range.to && range.to.getTime() !== range.from.getTime()) setOpen(false)
              }}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

export { DateRangePicker }
