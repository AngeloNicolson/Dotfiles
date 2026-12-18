import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk"
import GdkPixbuf from "gi://GdkPixbuf"
import { Astal } from "ags/gtk3"
import app from "ags/gtk3/app"
import { readFile, writeFile } from "ags/file"
import GLib from "gi://GLib"
import { createState } from "ags"
import { syncConnected, syncPeerCount, pendingChangeRequests, syncDialogVisible, setSyncDialogVisible } from "../state"
import { lastSyncedFile, lastSyncTime, generateInvite, acceptInvite, getPeers } from "./SyncIndicator"
import { U } from "../scale"
import Pomodoro from "./Pomodoro"
import { navScroll } from "./vimNav"

const PLANS_DIR = GLib.get_home_dir() + "/.config/plans"

function gtkRGBA(r: number, g: number, b: number, a: number = 1) {
  const c = new Gdk.RGBA()
  c.red = r; c.green = g; c.blue = b; c.alpha = a
  return c
}

// Resolve a theme colour (a @define-color key from theme.ts, e.g. "fg_bright")
// through the widget's style context so forced colours follow the active theme.
// Looked up at call time: the card-detail modal rebuilds on open, so a theme
// switch is picked up the next time it is shown.
function themeRGBA(w: Gtk.Widget, name: string): Gdk.RGBA {
  const [ok, c] = w.get_style_context().lookup_color(name)
  return ok ? c : gtkRGBA(1, 1, 1)
}


function forceColor(w: Gtk.Widget, fg?: string, bg?: string) {
  if (fg) w.override_color(Gtk.StateFlags.NORMAL, themeRGBA(w, fg))
  if (bg) w.override_background_color(Gtk.StateFlags.NORMAL, themeRGBA(w, bg))
}

const START_H = 4
const END_H = 22
// Row heights scale with the display, so the calendar keeps the same fraction
// of the panel on any screen. START_H/END_H are clock hours, not px. The px
// values are computed per Planner instance (below) because each sidebar is
// built for its own monitor's size factor.

const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"]
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]

function pad2(n: number): string { return String(n).padStart(2, "0") }

function getDateStr(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function formatDate(date: Date): string {
  return `${DAYS[date.getDay()]} ${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
}

function formatTime(min: number): string {
  return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`
}

function dirExists(path: string): boolean {
  return GLib.file_test(path, GLib.FileTest.IS_DIR)
}

function loadPlanFiles(): string[] {
  if (!dirExists(PLANS_DIR)) return []
  try {
    const dir = GLib.Dir.open(PLANS_DIR, 0)
    const files: string[] = []
    let name: string | null
    while ((name = dir.read_name()) !== null) {
      if (name.endsWith(".plan")) files.push(name)
    }
    files.sort()
    return files
  } catch (e) {
    print(`Error reading plans dir: ${e}`)
    return []
  }
}

interface PlanEvent {
  startMin: number
  endMin: number
  desc: string
  color?: string
  recurring?: boolean
  fromSchedule?: boolean
}

function parseEventLine(text: string): PlanEvent | null {
  const rangeMatch = text.match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s+(.+)$/)
  if (rangeMatch) {
    const [h1, m1] = rangeMatch[1].split(":").map(Number)
    const [h2, m2] = rangeMatch[2].split(":").map(Number)
    const { desc, color } = extractColor(rangeMatch[3])
    return { startMin: h1 * 60 + m1, endMin: h2 * 60 + m2, desc, color }
  }
  const singleMatch = text.match(/^(\d{1,2}:\d{2})\s+(.+)$/)
  if (singleMatch) {
    const [h, m] = singleMatch[1].split(":").map(Number)
    const sm = h * 60 + m
    const { desc, color } = extractColor(singleMatch[2])
    return { startMin: sm, endMin: sm + 15, desc, color }
  }
  return null
}

function extractColor(text: string): { desc: string, color?: string } {
  const match = text.match(/^(.+?)\s+(#[0-9a-fA-F]{6})\s*$/)
  if (match) return { desc: match[1].trim(), color: match[2] }
  return { desc: text }
}

function parsePlanFile(dateStr: string): PlanEvent[] {
  const path = `${PLANS_DIR}/${dateStr}.plan`
  if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return []
  try {
    const content = readFile(path)
    if (!content) return []
    const events: PlanEvent[] = []
    for (const line of content.split("\n")) {
      const trimmed = line.trim()
      if (trimmed === "" || trimmed.startsWith("#")) continue
      const ev = parseEventLine(trimmed)
      if (ev) events.push(ev)
    }
    return events
  } catch { return [] }
}

interface ScheduleSection {
  selector: string
  events: PlanEvent[]
  additions: PlanEvent[]
  removals: PlanEvent[]
}

const ROUTINE_FILE = `${PLANS_DIR}/routine.plan`
const SCHEDULE_FILE = `${PLANS_DIR}/schedule.plan`

function parsePlanSections(filePath: string): ScheduleSection[] {
  if (!GLib.file_test(filePath, GLib.FileTest.EXISTS)) return []
  try {
    const content = readFile(filePath)
    if (!content) return []
    const sections: ScheduleSection[] = []
    let current: ScheduleSection | null = null
    for (const line of content.split("\n")) {
      const trimmed = line.trim()
      if (trimmed === "" || trimmed.startsWith("#")) continue
      const selectorMatch = trimmed.match(/^@(.+)$/)
      if (selectorMatch) {
        current = { selector: selectorMatch[1].trim(), events: [], additions: [], removals: [] }
        sections.push(current)
        continue
      }
      if (!current) continue
      if (trimmed.startsWith("-")) {
        const ev = parseEventLine(trimmed.slice(1).trim())
        if (ev) current.removals.push(ev)
      } else {
        const raw = trimmed.startsWith("+") ? trimmed.slice(1).trim() : trimmed
        const ev = parseEventLine(raw)
        if (ev) {
          const isDateSection = /^\d{4}-\d{2}-\d{2}$/.test(current.selector)
          if (isDateSection) {
            current.additions.push(ev)
          } else {
            ev.recurring = true
            current.events.push(ev)
          }
        }
      }
    }
    return sections
  } catch { return [] }
}

function parseScheduleFile(): ScheduleSection[] {
  return [...parsePlanSections(ROUTINE_FILE), ...parsePlanSections(SCHEDULE_FILE)]
}

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]

function matchesDate(selector: string, date: Date): boolean {
  const sel = selector.toLowerCase().trim()
  if (sel === "daily") return true

  // Exact date: YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(sel)) {
    return sel === getDateStr(date)
  }

  const dow = date.getDay() // 0=sun..6=sat

  // Range: mon-fri
  const rangeMatch = sel.match(/^([a-z]{3})-([a-z]{3})$/)
  if (rangeMatch) {
    const start = DAY_NAMES.indexOf(rangeMatch[1])
    const end = DAY_NAMES.indexOf(rangeMatch[2])
    if (start < 0 || end < 0) return false
    if (start <= end) return dow >= start && dow <= end
    // Wraps: fri-mon means fri,sat,sun,mon
    return dow >= start || dow <= end
  }

  // List: mon,wed,fri
  if (sel.includes(",")) {
    const days = sel.split(",").map(s => DAY_NAMES.indexOf(s.trim()))
    return days.includes(dow)
  }

  // Single day name
  const single = DAY_NAMES.indexOf(sel)
  if (single >= 0) return dow === single

  return false
}

function eventMatchesRemoval(ev: PlanEvent, removal: PlanEvent): boolean {
  if (ev.startMin !== removal.startMin) return false
  if (ev.desc.toLowerCase() !== removal.desc.toLowerCase()) return false
  // If removal specifies a range, also match endMin
  if (removal.endMin - removal.startMin > 15 && ev.endMin !== removal.endMin) return false
  return true
}

function getScheduleEventsForDate(sections: ScheduleSection[], dateStr: string, date: Date): PlanEvent[] {
  // Phase 1: collect recurring events from non-date selectors
  let events: PlanEvent[] = []
  for (const sec of sections) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(sec.selector)) continue
    if (matchesDate(sec.selector, date)) {
      events.push(...sec.events.map(e => ({ ...e, recurring: true, fromSchedule: true })))
    }
  }

  // Phase 2: apply date-specific variations
  for (const sec of sections) {
    if (sec.selector !== dateStr) continue
    // Remove cancelled events (explicit -)
    events = events.filter(ev => !sec.removals.some(r => eventMatchesRemoval(ev, r)))
    // Date additions coexist with recurring events (shown side by side)
    events.push(...sec.additions)
  }

  return events
}

function isToday(date: Date): boolean {
  const now = new Date()
  return date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
}

const PLAN_HEADER = [
  "# ── .plan format ──────────────────────",
  "#",
  "# Daily:   ~/.config/plans/YYYY-MM-DD.plan",
  "# Weekly:  ~/.config/plans/schedule.plan",
  "#",
  "# EVENTS",
  "#   HH:MM-HH:MM  Description    (time range)",
  "#   HH:MM  Description           (15-min slot)",
  "#",
  "# SCHEDULE.PLAN",
  "#   @daily              every day",
  "#   @mon @tue ...        weekday",
  "#   @YYYY-MM-DD          specific date override",
  "#   Events auto-replace recurring at same time.",
  "#   -HH:MM-HH:MM  Desc  explicit removal",
  "#",
  "# Lines starting with # are comments.",
  "# Daily .plan events override schedule.",
  "#",
].join("\n")

function generateTemplate(): string {
  return PLAN_HEADER + "\n"
}

function createPlansDir() {
  GLib.mkdir_with_parents(PLANS_DIR, 0o755)
  writeFile(`${PLANS_DIR}/template.plan`, generateTemplate())
}

export default function Planner() {
  // This sidebar's size factor, captured at build time (app.tsx builds each
  // bar inside withU(monitor factor)). Everything below — including layout
  // recomputed later from timers/signals — sizes with it, matching the
  // per-monitor stylesheet copy this window gets.
  const planU = U
  const px = (n: number) => Math.round(n * planU)
  const DEFAULT_ROW_H = px(72)
  const MIN_ROW_H = px(24)
  const MAX_ROW_H = px(120)
  const [plansExist, setPlansExist] = createState(dirExists(PLANS_DIR))
  const [currentDate, setCurrentDate] = createState(new Date())
  const [events, setEvents] = createState<PlanEvent[]>([])
  const [fileList, setFileList] = createState<string[]>([])
  const [rowH, setRowH] = createState(DEFAULT_ROW_H)

  const [activeInnerTab, setActiveInnerTab] = createState<"calendar" | "pomodoro">("calendar")

  // Interaction state
  let dragStartMin = -1
  let isDragging = false
  let activeEntry: Gtk.Entry | null = null
  let gridOverlay: Gtk.Overlay | null = null
  let scrollableRef: Gtk.Widget | null = null
  let eventOverlays: Gtk.Widget[] = []
  let nowLineWidget: Gtk.Widget | null = null

  function loadEventsForDate(date: Date): PlanEvent[] {
    const dateStr = getDateStr(date)
    const sections = parseScheduleFile()
    const scheduleEvents = getScheduleEventsForDate(sections, dateStr, date)
    const dateEvents = parsePlanFile(dateStr)
    return [...scheduleEvents, ...dateEvents]
  }

  function reload() {
    const exists = dirExists(PLANS_DIR)
    setPlansExist(exists)
    if (exists) {
      setFileList(loadPlanFiles())
      setEvents(loadEventsForDate(currentDate.get()))
    } else {
      setEvents([])
    }
  }

  // ── Task-switch notification: fire a system notification when the current calendar event changes ──
  let lastActiveTaskDesc = ""

  function getCurrentTaskDesc(): string {
    if (!isToday(currentDate.get())) return ""
    const now = new Date()
    const nowMin = now.getHours() * 60 + now.getMinutes()
    const evList = events.get()
    for (const ev of evList) {
      if (nowMin >= ev.startMin && nowMin < ev.endMin) return ev.desc
    }
    return ""
  }

  function checkTaskSwitch() {
    const desc = getCurrentTaskDesc()
    if (desc && desc !== lastActiveTaskDesc) {
      lastActiveTaskDesc = desc
      if (startupDone) {
        try {
          GLib.spawn_command_line_async(
            `notify-send -a Planner -i x-office-calendar "Up next" ${GLib.shell_quote(desc)}`
          )
        } catch (e) {
          print(`Planner notify-send failed: ${e}`)
        }
      }
    } else if (!desc) {
      lastActiveTaskDesc = ""
    }
  }

  // Suppress notification during startup — wait for events to settle
  let startupDone = false
  lastActiveTaskDesc = getCurrentTaskDesc()

  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
    lastActiveTaskDesc = getCurrentTaskDesc()
    startupDone = true
    return GLib.SOURCE_REMOVE
  })

  // Check every 30 seconds
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30000, () => {
    checkTaskSwitch()
    return GLib.SOURCE_CONTINUE
  })

  // Also re-check when events change (e.g. file edit)
  events.subscribe(() => { if (startupDone) checkTaskSwitch() })

  // Y coordinate to minutes (snapped to 15min)
  function yToMin(y: number): number {
    const h = rowH.get()
    const rowWithLine = h + 1
    const hourIdx = Math.floor(y / rowWithLine)
    const frac = Math.max(0, (y - hourIdx * rowWithLine - 1) / h)
    const raw = (START_H + hourIdx) * 60 + frac * 60
    return Math.round(Math.max(START_H * 60, Math.min(END_H * 60, raw)) / 15) * 15
  }

  // Minutes to Y coordinate (sub-hour precision)
  function minToY(min: number): number {
    const h = rowH.get()
    const hourIdx = Math.floor(min / 60) - START_H
    const frac = (min % 60) / 60
    return hourIdx * (h + 1) + 1 + frac * h
  }

  function formatEventLine(startMin: number, endMin: number, desc: string): string {
    if (endMin - startMin <= 15) return `${formatTime(startMin)}  ${desc}`
    return `${formatTime(startMin)}-${formatTime(endMin)}  ${desc}`
  }

  function findScheduleDateSection(lines: string[], dateStr: string): { start: number, end: number } | null {
    const header = `@${dateStr}`
    let start = -1
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim() === header) { start = i; break }
    }
    if (start < 0) return null
    let end = start + 1
    while (end < lines.length) {
      if (lines[end].trim().startsWith("@")) break
      end++
    }
    return { start, end }
  }

  function addNewEvent(startMin: number, endMin: number, desc: string) {
    const dateStr = getDateStr(currentDate.get())
    if (!GLib.file_test(SCHEDULE_FILE, GLib.FileTest.EXISTS)) return
    const content = readFile(SCHEDULE_FILE) || ""
    const lines = content.split("\n")
    const newLine = formatEventLine(startMin, endMin, desc)

    const section = findScheduleDateSection(lines, dateStr)
    if (section) {
      lines.splice(section.end, 0, newLine)
    } else {
      // Insert new @date section in chronological order among existing date sections
      const datePattern = /^@(\d{4}-\d{2}-\d{2})$/
      let insertBefore = -1
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i].trim().match(datePattern)
        if (m && m[1] > dateStr) { insertBefore = i; break }
      }
      if (insertBefore >= 0) {
        lines.splice(insertBefore, 0, `@${dateStr}`, newLine, "")
      } else {
        while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop()
        lines.push("", `@${dateStr}`, newLine)
      }
    }
    writeFile(SCHEDULE_FILE, lines.join("\n") + "\n")
    reload()
  }

  function updateExistingEvent(oldEv: PlanEvent, newStartMin: number, newEndMin: number, newDesc: string) {
    const dateStr = getDateStr(currentDate.get())
    if (!GLib.file_test(SCHEDULE_FILE, GLib.FileTest.EXISTS)) return
    const content = readFile(SCHEDULE_FILE) || ""
    const lines = content.split("\n")
    const newLine = formatEventLine(newStartMin, newEndMin, newDesc)

    const section = findScheduleDateSection(lines, dateStr)
    if (!section) return
    for (let i = section.start + 1; i < section.end; i++) {
      const trimmed = lines[i].trim()
      if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("-")) continue
      const raw = trimmed.startsWith("+") ? trimmed.slice(1).trim() : trimmed
      const parsed = parseEventLine(raw)
      if (parsed && parsed.startMin === oldEv.startMin && parsed.endMin === oldEv.endMin && parsed.desc === oldEv.desc) {
        lines[i] = newLine
        break
      }
    }
    writeFile(SCHEDULE_FILE, lines.join("\n"))
    reload()
  }

  function deleteEvent(ev: PlanEvent) {
    const dateStr = getDateStr(currentDate.get())
    if (!GLib.file_test(SCHEDULE_FILE, GLib.FileTest.EXISTS)) return
    const content = readFile(SCHEDULE_FILE) || ""
    const lines = content.split("\n")

    const section = findScheduleDateSection(lines, dateStr)
    if (!section) return
    for (let i = section.start + 1; i < section.end; i++) {
      const trimmed = lines[i].trim()
      if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("-")) continue
      const raw = trimmed.startsWith("+") ? trimmed.slice(1).trim() : trimmed
      const parsed = parseEventLine(raw)
      if (parsed && parsed.startMin === ev.startMin && parsed.endMin === ev.endMin && parsed.desc === ev.desc) {
        lines.splice(i, 1)
        break
      }
    }
    writeFile(SCHEDULE_FILE, lines.join("\n"))
    reload()
  }

  function hideEntry() {
    if (activeEntry && gridOverlay) {
      gridOverlay.remove(activeEntry)
      activeEntry.destroy()
    }
    activeEntry = null
  }

  function showEntry(startMin: number, endMin: number, desc: string, isNew: boolean, existingEv?: PlanEvent) {
    hideEntry()
    if (!gridOverlay) return

    let committed = false
    const entry = new Gtk.Entry()
    entry.set_name("plan-entry")
    entry.set_hexpand(true)
    entry.set_valign(Gtk.Align.START)
    entry.set_halign(Gtk.Align.FILL)

    const y = minToY(startMin)
    entry.set_margin_top(Math.round(y))
    entry.set_margin_start(px(39))
    entry.set_margin_end(px(4))

    const placeholder = `${formatTime(startMin)}-${formatTime(endMin)} Event`
    entry.set_placeholder_text(placeholder)

    if (desc) {
      entry.set_text(desc)
    }

    function commit() {
      if (committed) return
      committed = true
      let text = ""
      try { text = entry.get_text().trim() } catch { hideEntry(); return }
      if (!text) {
        // Empty text: delete event if editing existing daily event
        if (!isNew && existingEv && !existingEv.fromSchedule) {
          deleteEvent(existingEv)
        } else {
          hideEntry()
        }
        return
      }

      let finalStart = startMin
      let finalEnd = endMin
      let finalDesc = text

      const rangeMatch = text.match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s+(.+)$/)
      const singleMatch = text.match(/^(\d{1,2}:\d{2})\s+(.+)$/)
      if (rangeMatch) {
        const [h1, m1] = rangeMatch[1].split(":").map(Number)
        const [h2, m2] = rangeMatch[2].split(":").map(Number)
        finalStart = h1 * 60 + m1
        finalEnd = h2 * 60 + m2
        finalDesc = rangeMatch[3]
      } else if (singleMatch) {
        const [h, m] = singleMatch[1].split(":").map(Number)
        finalStart = h * 60 + m
        finalEnd = finalStart + 15
        finalDesc = singleMatch[2]
      }

      if (isNew) {
        addNewEvent(finalStart, finalEnd, finalDesc)
      } else if (existingEv) {
        if (finalStart === existingEv.startMin && finalEnd === existingEv.endMin && finalDesc === existingEv.desc) {
          hideEntry()
          return
        }
        updateExistingEvent(existingEv, finalStart, finalEnd, finalDesc)
      }
    }

    let focusReady = false
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
      focusReady = true
      return GLib.SOURCE_REMOVE
    })

    entry.connect("activate", () => commit())
    entry.connect("focus-out-event", () => {
      if (committed || !focusReady) return false
      committed = true
      hideEntry()
      return false
    })
    entry.connect("key-press-event", (_w: any, ev: any) => {
      const keyval = ev.get_keyval()[1]
      if (keyval === Gdk.KEY_Escape) {
        committed = true
        hideEntry()
        return true
      }
      return false
    })

    activeEntry = entry
    gridOverlay.add_overlay(entry)
    entry.show()

    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
      entry.grab_focus()
      return GLib.SOURCE_REMOVE
    })
  }

  // Set cursor on a widget's GdkWindow
  function setCursor(widget: Gtk.Widget, name: string | null) {
    const win = widget.get_window()
    if (!win) return
    if (name) {
      const display = Gdk.Display.get_default()
      const cursor = Gdk.Cursor.new_from_name(display!, name)
      win.set_cursor(cursor)
    } else {
      win.set_cursor(null)
    }
  }

  // Compute column layout for overlapping events (earlier start → left)
  function computeEventColumns(evList: PlanEvent[]): { col: number, total: number }[] {
    const n = evList.length
    if (n === 0) return []
    const result: { col: number, total: number }[] = new Array(n)

    // Sort indices by start time, longer events first on ties
    const indices = evList.map((_, i) => i)
      .sort((a, b) => evList[a].startMin - evList[b].startMin ||
        (evList[b].endMin - evList[b].startMin) - (evList[a].endMin - evList[a].startMin))

    // Greedy column assignment
    const colEnds: number[] = []
    const colAssign: number[] = new Array(n).fill(0)

    for (const i of indices) {
      const ev = evList[i]
      let col = -1
      for (let c = 0; c < colEnds.length; c++) {
        if (colEnds[c] <= ev.startMin) { col = c; break }
      }
      if (col === -1) { col = colEnds.length; colEnds.push(0) }
      colEnds[col] = ev.endMin
      colAssign[i] = col
    }

    // Group overlapping events into clusters to determine total columns
    let groupStart = 0
    let groupEnd = evList[indices[0]].endMin

    for (let gi = 1; gi <= indices.length; gi++) {
      const ev = gi < indices.length ? evList[indices[gi]] : null
      if (!ev || ev.startMin >= groupEnd) {
        // Finalize group [groupStart, gi)
        const maxCol = Math.max(...indices.slice(groupStart, gi).map(j => colAssign[j]))
        for (let k = groupStart; k < gi; k++) {
          result[indices[k]] = { col: colAssign[indices[k]], total: maxCol + 1 }
        }
        groupStart = gi
        if (ev) groupEnd = ev.endMin
      } else {
        groupEnd = Math.max(groupEnd, ev.endMin)
      }
    }
    return result
  }

  // Drag guide lines
  let guideLines: Gtk.Widget[] = []

  function ensureGuideLines() {
    if (!gridOverlay) return
    if (guideLines.length > 0 && guideLines[0].get_parent()) return
    guideLines.forEach(l => { try { l.destroy() } catch {} })
    guideLines = []
    for (let i = 0; i < 2; i++) {
      const line = (<box name="plan-drag-guide" hexpand={true} />) as Gtk.Widget
      line.set_valign(Gtk.Align.START)
      line.set_halign(Gtk.Align.FILL)
      line.set_size_request(-1, 1)
      line.set_no_show_all(true)
      line.hide()
      gridOverlay.add_overlay(line)
      guideLines.push(line)
    }
  }

  function showGuide(idx: number, minVal: number) {
    ensureGuideLines()
    const line = guideLines[idx]
    if (!line) return
    line.set_margin_top(Math.round(minToY(minVal)))
    line.show()
  }

  function hideGuides() {
    for (const l of guideLines) { try { l.hide() } catch {} }
  }

  // Remove old event overlay widgets and place new ones
  function placeEventOverlays() {
    if (!gridOverlay) return

    for (const w of eventOverlays) {
      gridOverlay.remove(w)
      w.destroy()
    }
    eventOverlays = []

    const evList = events.get()
    const columns = computeEventColumns(evList)

    // Available width for column calculations
    const overlayW = gridOverlay.get_allocation().width
    const cellW = overlayW > 50 ? overlayW - px(41) : px(220)
    const COL_GAP = px(2)
    const EDGE = px(8)

    for (let idx = 0; idx < evList.length; idx++) {
      const ev = evList[idx]
      const { col, total } = columns[idx]
      const topY = Math.round(minToY(ev.startMin)) + 2
      const botY = Math.round(minToY(ev.endMin)) - 2
      const cardH = Math.max(px(18), botY - topY)
      const duration = ev.endMin - ev.startMin

      const timeStr = duration <= 15
        ? formatTime(ev.startMin)
        : `${formatTime(ev.startMin)}-${formatTime(ev.endMin)}`

      // Ref for live time updates during drag
      let timeLabelRef: any = null

      // Build popover with imperative widgets (avoids JSX tracking context errors)
      function buildEventPopover(relativeTo: Gtk.Widget): Gtk.Popover {
        const popover = new Gtk.Popover({ relative_to: relativeTo, position: Gtk.PositionType.BOTTOM })
        popover.set_name("planner-popover")
        const menu = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL })
        menu.set_name("planner-popover-menu")

        const editBtn = new Gtk.Button()
        editBtn.set_name("planner-popover-item")
        const editLabel = new Gtk.Label({ label: "Edit" })
        editLabel.set_halign(Gtk.Align.START)
        editBtn.add(editLabel)
        editBtn.connect("clicked", () => {
          popover.popdown()
          GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            showEntry(ev.startMin, ev.endMin, ev.desc, false, ev)
            return GLib.SOURCE_REMOVE
          })
        })
        menu.pack_start(editBtn, false, false, 0)

        const delBtn = new Gtk.Button()
        delBtn.set_name("planner-popover-item-danger")
        const delLabel = new Gtk.Label({ label: "Delete" })
        delLabel.set_halign(Gtk.Align.START)
        delBtn.add(delLabel)
        delBtn.connect("clicked", () => { popover.popdown(); deleteEvent(ev) })
        menu.pack_start(delBtn, false, false, 0)

        popover.add(menu)
        menu.show_all()
        return popover
      }

      const cardVisual = (<box name="plan-event" vertical hexpand={true}>
        <box>
          <label name="plan-event-time" label={timeStr} halign={1} valign={1} $={(self) => {
            timeLabelRef = self
          }} />
          <box hexpand={true} />
          {!ev.fromSchedule ? (
            <button name="planner-dots-btn" $={(self) => {
              const popover = buildEventPopover(self)
              self.connect("clicked", () => popover.popup())
            }}>
              <label label="..." />
            </button>
          ) : <box />}
        </box>
        <label name="plan-event-text" label={ev.desc} halign={1} valign={1} hexpand={true} $={(self) => {
          self.set_ellipsize(3)
        }} />
      </box>) as Gtk.Widget
      cardVisual.set_size_request(-1, cardH)
      cardVisual.set_hexpand(true)
      if (ev.fromSchedule && !ev.color) cardVisual.get_style_context().add_class("schedule")
      if (ev.color) {
        // Glass tile tinted with the event's own colour.
        const provider = new Gtk.CssProvider()
        provider.load_from_data(`#plan-event { border-color: alpha(${ev.color}, 0.85); background: alpha(${ev.color}, 0.22); }`)
        cardVisual.get_style_context().add_provider(provider, Gtk.STYLE_PROVIDER_PRIORITY_USER)
      }

      // Clip container — prevents GTK from expanding card beyond cardH
      const clipScroll = new Gtk.ScrolledWindow({
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        vscrollbar_policy: Gtk.PolicyType.NEVER,
      })
      clipScroll.set_size_request(-1, cardH)
      clipScroll.add(cardVisual)

      // EventBox — visible_window for own GdkWindow (events + cursor)
      const eb = new Gtk.EventBox({ visible_window: true })
      const rgba = new Gdk.RGBA()
      rgba.red = 0; rgba.green = 0; rgba.blue = 0; rgba.alpha = 0
      eb.override_background_color(Gtk.StateFlags.NORMAL, rgba)
      eb.set_valign(Gtk.Align.START)
      eb.set_halign(Gtk.Align.FILL)
      eb.set_hexpand(true)
      eb.set_margin_top(topY)
      eb.set_size_request(-1, cardH)

      // Column positioning
      if (total > 1) {
        const colW = (cellW - COL_GAP * (total - 1)) / total
        const colStart = px(39) + col * (colW + COL_GAP)
        eb.set_margin_start(Math.round(colStart))
        eb.set_margin_end(Math.max(2, Math.round(overlayW - colStart - colW)))
      } else {
        eb.set_margin_start(px(39))
        eb.set_margin_end(px(2))
      }

      eb.add(clipScroll)
      eb.add_events(
        Gdk.EventMask.BUTTON_PRESS_MASK |
        Gdk.EventMask.BUTTON_RELEASE_MASK |
        Gdk.EventMask.POINTER_MOTION_MASK |
        Gdk.EventMask.ENTER_NOTIFY_MASK |
        Gdk.EventMask.LEAVE_NOTIFY_MASK
      )

      type DragMode = "none" | "move" | "resize-top" | "resize-bottom"
      let mode: DragMode = "none"
      let pressRootY = 0
      let hasMoved = false

      function zoneAtY(localY: number): "top" | "bottom" | "middle" {
        if (localY <= EDGE && cardH > 24) return "top"
        if (localY >= cardH - EDGE) return "bottom"
        return "middle"
      }

      function updateCursorForZone(zone: string) {
        if (zone === "top" || zone === "bottom") setCursor(eb, "ns-resize")
        else setCursor(eb, "grab")
      }

      // Convert root-Y delta (pixels) to snapped delta minutes
      function rootDeltaToMins(rootY: number): number {
        const h = rowH.get()
        const pixPerMin = h / 60
        return Math.round((rootY - pressRootY) / pixPerMin / 15) * 15
      }

      // Show guide lines + update label from delta minutes
      function updateDragPreview(deltaMins: number) {
        if (mode === "resize-bottom") {
          let newEnd = ev.endMin + deltaMins
          newEnd = Math.max(ev.startMin + 15, Math.min(END_H * 60, newEnd))
          showGuide(0, newEnd)
          guideLines[1]?.hide()
          if (timeLabelRef) timeLabelRef.set_label(`${formatTime(ev.startMin)}-${formatTime(newEnd)}`)
        } else if (mode === "resize-top") {
          let newStart = ev.startMin + deltaMins
          newStart = Math.max(START_H * 60, Math.min(ev.endMin - 15, newStart))
          showGuide(0, newStart)
          guideLines[1]?.hide()
          if (timeLabelRef) timeLabelRef.set_label(`${formatTime(newStart)}-${formatTime(ev.endMin)}`)
        } else if (mode === "move") {
          const dur = ev.endMin - ev.startMin
          let newStart = ev.startMin + deltaMins
          newStart = Math.max(START_H * 60, Math.min(END_H * 60 - dur, newStart))
          showGuide(0, newStart)
          showGuide(1, newStart + dur)
          if (timeLabelRef) timeLabelRef.set_label(`${formatTime(newStart)}-${formatTime(newStart + dur)}`)
        }
      }

      eb.connect("enter-notify-event", (_w: any, enterEv: any) => {
        const [, , localY] = enterEv.get_coords()
        updateCursorForZone(zoneAtY(localY))
        return false
      })

      eb.connect("leave-notify-event", () => {
        if (mode === "none") setCursor(eb, null)
        return false
      })

      eb.connect("button-press-event", (_w: any, cardEv: any) => {
        if (activeEntry) {
          activeEntry.activate()
          return true
        }
        // Schedule events are read-only
        if (ev.fromSchedule) return true

        const [, , localY] = cardEv.get_coords()
        const [, , rootY] = cardEv.get_root_coords()
        pressRootY = rootY
        hasMoved = false

        const zone = zoneAtY(localY)
        if (zone === "top") {
          mode = "resize-top"
          setCursor(eb, "ns-resize")
        } else if (zone === "bottom") {
          mode = "resize-bottom"
          setCursor(eb, "ns-resize")
        } else {
          mode = "move"
          setCursor(eb, "grabbing")
        }
        eb.grab_add()
        return true
      })

      eb.connect("motion-notify-event", (_w: any, cardEv: any) => {
        if (mode === "none") {
          const [, , localY] = cardEv.get_coords()
          updateCursorForZone(zoneAtY(localY))
          return false
        }
        const [, , rootY] = cardEv.get_root_coords()
        const deltaMins = rootDeltaToMins(rootY)
        if (deltaMins !== 0) hasMoved = true
        if (hasMoved) updateDragPreview(deltaMins)
        return true
      })

      eb.connect("button-release-event", (_w: any, cardEv: any) => {
        if (mode === "none") return true
        eb.grab_remove()
        hideGuides()
        const currentMode = mode
        mode = "none"
        setCursor(eb, "grab")

        // Restore original time label in case commit doesn't happen
        if (timeLabelRef) timeLabelRef.set_label(timeStr)

        if (!hasMoved) {
          return true
        }

        const [, , rootY] = cardEv.get_root_coords()
        const deltaMins = rootDeltaToMins(rootY)
        if (deltaMins === 0) return true

        if (currentMode === "resize-bottom") {
          let newEnd = ev.endMin + deltaMins
          newEnd = Math.max(ev.startMin + 15, Math.min(END_H * 60, newEnd))
          if (newEnd !== ev.endMin) updateExistingEvent(ev, ev.startMin, newEnd, ev.desc)
        } else if (currentMode === "resize-top") {
          let newStart = ev.startMin + deltaMins
          newStart = Math.max(START_H * 60, Math.min(ev.endMin - 15, newStart))
          if (newStart !== ev.startMin) updateExistingEvent(ev, newStart, ev.endMin, ev.desc)
        } else if (currentMode === "move") {
          const dur = ev.endMin - ev.startMin
          let newStart = ev.startMin + deltaMins
          newStart = Math.max(START_H * 60, Math.min(END_H * 60 - dur, newStart))
          if (newStart !== ev.startMin) updateExistingEvent(ev, newStart, newStart + dur, ev.desc)
        }
        return true
      })

      eventOverlays.push(eb)
      gridOverlay.add_overlay(eb)
    }

    gridOverlay.show_all()
  }

  function placeNowLine() {
    if (!gridOverlay) return
    if (nowLineWidget) {
      gridOverlay.remove(nowLineWidget)
      nowLineWidget.destroy()
      nowLineWidget = null
    }
    if (!isToday(currentDate.get())) return
    const now = new Date()
    const nowMin = now.getHours() * 60 + now.getMinutes()
    const y = Math.round(minToY(nowMin))
    const line = (<box name="plan-now-line" hexpand={true} $={(self) => {
      self.set_size_request(-1, px(2))
      self.set_valign(Gtk.Align.START)
      self.set_margin_top(y)
    }} />) as Gtk.Widget
    nowLineWidget = line
    gridOverlay.add_overlay(line)
    gridOverlay.show_all()
  }

  function buildGrid(): Gtk.Widget {
    const grid = (<box vertical name="plan-grid" $={(gridSelf) => {
      let buildVersion = 0
      let isFirstBuild = true

      // Grid-level mouse events for click-to-add and drag-to-create
      gridSelf.add_events(
        Gdk.EventMask.BUTTON_PRESS_MASK |
        Gdk.EventMask.BUTTON_RELEASE_MASK |
        Gdk.EventMask.POINTER_MOTION_MASK
      )
      gridSelf.connect("button-press-event", (_w: any, ev: any) => {
        if (activeEntry) {
          activeEntry.activate()
          dragStartMin = -1
          return true
        }
        const [, , y] = ev.get_coords()
        dragStartMin = yToMin(y)
        isDragging = false
        return false
      })
      gridSelf.connect("motion-notify-event", (_w: any, ev: any) => {
        if (dragStartMin < 0) return false
        const [, , y] = ev.get_coords()
        const curMin = yToMin(y)
        if (Math.abs(curMin - dragStartMin) >= 15) {
          isDragging = true
        }
        return false
      })
      gridSelf.connect("button-release-event", (_w: any, ev: any) => {
        if (dragStartMin < 0) return false
        const [, , y] = ev.get_coords()
        const endMin = yToMin(y)
        if (isDragging) {
          const lo = Math.min(dragStartMin, endMin)
          const hi = Math.max(dragStartMin, endMin)
          showEntry(lo, Math.max(hi, lo + 15), "", true)
        } else {
          showEntry(dragStartMin, dragStartMin + 60, "", true)
        }
        dragStartMin = -1
        isDragging = false
        return false
      })

      function rebuild() {
        buildVersion++
        const thisVersion = buildVersion

        // Save scroll position before destroying children
        let savedScroll = -1
        if (!isFirstBuild && scrollableRef) {
          const vadj = (scrollableRef as any).get_vadjustment()
          if (vadj) savedScroll = vadj.get_value()
        }

        gridSelf.get_children().forEach((c: Gtk.Widget) => c.destroy())

        const today = isToday(currentDate.get())
        const now = new Date()
        const nowHour = now.getHours()
        const h = rowH.get()
        let scrollTarget: Gtk.Widget | null = null

        for (let hr = START_H; hr <= END_H; hr++) {
          const gridLine = (<box name="plan-gridline" />) as Gtk.Widget
          gridSelf.pack_start(gridLine, false, false, 0)

          // Hour row — no events here, just the time label + empty cell
          const rowContent = (
            <box name="plan-row">
              <label name="plan-hour-label" label={pad2(hr)} />
              <box name="plan-divider" />
              <box name="plan-cell" hexpand={true} />
            </box>
          ) as Gtk.Widget
          rowContent.set_size_request(-1, h)

          const rowOverlay = new Gtk.Overlay()
          rowOverlay.set_size_request(-1, h)
          rowOverlay.add(rowContent)
          const halfLine = (<box name="plan-halfline" hexpand={true} $={(self) => {
            self.set_valign(Gtk.Align.START)
            self.set_margin_top(Math.round(h / 2))
            self.set_margin_start(px(38))
          }} />) as Gtk.Widget
          rowOverlay.add_overlay(halfLine)
          rowOverlay.show_all()
          const row = rowOverlay as Gtk.Widget

          gridSelf.pack_start(row, false, false, 0)
          if (today && hr === nowHour) {
            scrollTarget = row
          }
        }

        const lastLine = (<box name="plan-gridline" />) as Gtk.Widget
        gridSelf.pack_start(lastLine, false, false, 0)
        gridSelf.show_all()

        // Defer event overlay placement until after allocation
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
          if (buildVersion !== thisVersion) return GLib.SOURCE_REMOVE
          placeEventOverlays()
          placeNowLine()
          return GLib.SOURCE_REMOVE
        })

        // Scroll: first build → scroll to now; subsequent → restore position
        if (isFirstBuild && scrollTarget) {
          const target = scrollTarget
          isFirstBuild = false
          GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            if (buildVersion !== thisVersion) return GLib.SOURCE_REMOVE
            try {
              const alloc = target.get_allocation()
              if (scrollableRef) {
                const vadj = (scrollableRef as any).get_vadjustment()
                if (vadj) {
                  const viewH = vadj.get_page_size()
                  vadj.set_value(Math.max(0, alloc.y - viewH / 3))
                }
              }
            } catch {}
            return GLib.SOURCE_REMOVE
          })
        } else if (savedScroll >= 0) {
          isFirstBuild = false
          GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            if (buildVersion !== thisVersion) return GLib.SOURCE_REMOVE
            if (scrollableRef) {
              const vadj = (scrollableRef as any).get_vadjustment()
              if (vadj) vadj.set_value(savedScroll)
            }
            return GLib.SOURCE_REMOVE
          })
        } else {
          isFirstBuild = false
        }
      }

      events.subscribe(rebuild)
      rowH.subscribe(rebuild)
      rebuild()

      // Update now-line every 60 seconds
      const timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60000, () => {
        placeNowLine()
        return GLib.SOURCE_CONTINUE
      })
      gridSelf.connect("destroy", () => GLib.source_remove(timerId))
    }} />) as Gtk.Widget

    return grid
  }

  function handleCreate() { createPlansDir(); reload() }
  function prevDay() {
    const d = new Date(currentDate.get()); d.setDate(d.getDate() - 1)
    setCurrentDate(d); setEvents(loadEventsForDate(d))
  }
  function nextDay() {
    const d = new Date(currentDate.get()); d.setDate(d.getDate() + 1)
    setCurrentDate(d); setEvents(loadEventsForDate(d))
  }

  const innerStack = new Gtk.Stack({
    transition_type: Gtk.StackTransitionType.CROSSFADE,
    transition_duration: 200,
  })

  const emptyView = (
    <box vertical name="planner-page">
      <box name="planner-header">
        <label name="section-header" label="//PLANNER" />
      </box>
      <box name="planner-panel" vertical>
        <box name="planner-empty" vertical halign={3}>
          <label name="planner-empty-title" label="No .plan directory" />
          <label name="planner-empty-path" label="~/.config/plans/" />
          <label name="planner-empty-hint" label="Create daily plans as" />
          <label name="planner-empty-hint" label="YYYY-MM-DD.plan files" />
          <label name="planner-empty-hint" label="Edit with neovim" />
          <button name="planner-create-btn" onClicked={handleCreate}>
            <label label="Create folder" />
          </button>
        </box>
      </box>
    </box>
  ) as Gtk.Widget

  let infoPanelRef: Gtk.Widget | null = null

  // ── Calendar pane (extracted from old contentView) ──
  const calendarPane = (<box vertical vexpand={true}>
    <scrollable hscroll={1} vscroll={0} vexpand={true} $={(self) => {
      scrollableRef = self
      // a vim stop of its own: j / k scroll the day by an hour
      navScroll(self as Gtk.ScrolledWindow, () => rowH.get())
      self.add_events(Gdk.EventMask.SCROLL_MASK)
      self.connect("scroll-event", (_w: any, ev: any) => {
        const [, , state] = ev.get_state()
        if (!(state & Gdk.ModifierType.CONTROL_MASK)) return false
        const dir = ev.get_scroll_direction()[1]
        const cur = rowH.get()
        if (dir === Gdk.ScrollDirection.UP) {
          setRowH(Math.min(MAX_ROW_H, cur + px(8)))
        } else if (dir === Gdk.ScrollDirection.DOWN) {
          setRowH(Math.max(MIN_ROW_H, cur - px(8)))
        }
        return true
      })

      const overlay = new Gtk.Overlay()
      gridOverlay = overlay
      let lastAllocW = 0
      overlay.connect("size-allocate", (_w: any, alloc: any) => {
        const newW = alloc.width
        if (newW > 50 && newW !== lastAllocW) {
          lastAllocW = newW
          GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            placeEventOverlays()
            placeNowLine()
            return GLib.SOURCE_REMOVE
          })
        }
      })
      const grid = buildGrid()
      overlay.add(grid)
      self.add(overlay)
      overlay.show_all()
    }} />

  </box>) as Gtk.Widget

  // ── Inner stack (calendar / pomodoro) ──
  const contentInnerStack = new Gtk.Stack({
    transition_type: Gtk.StackTransitionType.SLIDE_LEFT_RIGHT,
    transition_duration: 200,
  })
  contentInnerStack.add_named(calendarPane, "calendar")
  contentInnerStack.add_named(<Pomodoro /> as Gtk.Widget, "pomodoro")
  contentInnerStack.show_all()

  const syncTab = () => contentInnerStack.set_visible_child_name(activeInnerTab.get())
  activeInnerTab.subscribe(syncTab)
  syncTab()

  // ── Inner tab bar (in header) ──
  const innerTabBar = (<box name="planner-inner-tabs" homogeneous hexpand>
    {(["calendar", "pomodoro"] as const).map(tab => {
      const label = tab === "calendar" ? "Calendar" : "Pomodoro"
      return (
        <button name="planner-inner-tab" onClicked={() => setActiveInnerTab(tab)} $={(self) => {
          function update() {
            const ctx = self.get_style_context()
            if (activeInnerTab.get() === tab) ctx.add_class("active")
            else ctx.remove_class("active")
          }
          activeInnerTab.subscribe(update)
          update()
        }}>
          <label label={label} />
        </button>
      )
    })}
  </box>) as Gtk.Widget

  // ── Date nav (calendar tab only) ──
  const calNav = (<box name="planner-date-nav">
    <button name="planner-nav-btn" onClicked={prevDay}>
      <label label="‹" />
    </button>
    <label name="planner-date" hexpand $={(self) => {
      function update() { self.set_label(formatDate(currentDate.get())) }
      currentDate.subscribe(update)
      update()
    }} />
    <button name="planner-nav-btn" onClicked={nextDay}>
      <label label="›" />
    </button>
  </box>) as Gtk.Widget

  calNav.set_no_show_all(true)
  const syncNav = () => calNav.set_visible(activeInnerTab.get() === "calendar")
  activeInnerTab.subscribe(syncNav)
  syncNav()

  const contentView = (
    <box vertical name="planner-page" vexpand={true}>
      <box name="planner-header">
        {innerTabBar}
      </box>

      <box name="planner-info-panel" vertical $={(self) => {
        infoPanelRef = self
        self.set_no_show_all(true)
        self.set_visible(false)
      }}>
        <label name="planner-info-text" halign={1} $={(self) => {
          self.set_markup(PLAN_HEADER.replace(/^# ?/gm, "").trim())
          self.set_selectable(true)
        }} />
      </box>

      {calNav}
      <box name="planner-card" vexpand $={(self) => {
        // the pomodoro brings its own cards: no card around them
        const sync = () => {
          const ctx = self.get_style_context()
          if (activeInnerTab.get() === "pomodoro") ctx.add_class("bare"); else ctx.remove_class("bare")
        }
        activeInnerTab.subscribe(sync)
        sync()
      }}>{contentInnerStack as Gtk.Widget}</box>

      <box name="planner-footer-bar">
        <label name="planner-footer" $={(self) => {
          function update() { self.set_label(`${fileList.get().length} plans`) }
          fileList.subscribe(update)
          update()
        }} />
        <box hexpand={true} />
        <button name="planner-sync-btn" onClicked={() => setSyncDialogVisible(true)} $={(self) => {
          function update() {
            const connected = syncConnected.get()
            const peerCount = syncPeerCount.get()
            const crs = pendingChangeRequests.get()
            const lbl = self.get_children()[0] as Gtk.Label
            if (crs > 0) lbl.set_label(`S(${crs})`)
            else if (connected) lbl.set_label(`S·${peerCount}`)
            else lbl.set_label("S")
          }
          syncConnected.subscribe(update)
          syncPeerCount.subscribe(update)
          pendingChangeRequests.subscribe(update)
          update()
        }}>
          <label label="S" />
        </button>
        <button name="planner-info-btn" onClicked={() => {
          if (infoPanelRef) infoPanelRef.set_visible(!infoPanelRef.get_visible())
        }}>
          <label label="i" />
        </button>
        <button name="planner-reload-btn" onClicked={() => reload()}>
          <label label="R" />
        </button>
      </box>
    </box>
  ) as Gtk.Widget

  // ── Sync dialog modal ──
  let syncInviteURI = ""
  let syncInviteQR = ""

  function closeSyncDialog() { setSyncDialogVisible(false) }

  const syncDialog = (
    <window
      visible={syncDialogVisible}
      monitor={0}
      anchor={Astal.WindowAnchor.TOP | Astal.WindowAnchor.LEFT | Astal.WindowAnchor.BOTTOM | Astal.WindowAnchor.RIGHT}
      exclusivity={Astal.Exclusivity.IGNORE}
      keymode={Astal.Keymode.EXCLUSIVE}
      application={app}
      layer={Astal.Layer.OVERLAY}
      onKeyPressEvent={(_: any, event: any) => {
        if (event.get_keyval()[1] === Gdk.KEY_Escape) { closeSyncDialog(); return true }
        return false
      }}
    >
      <box name="sync-modal-backdrop" expand hexpand vexpand $={(self) => {
        const eb = new Gtk.EventBox({ visible_window: false })
        eb.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
        eb.connect("button-press-event", () => { closeSyncDialog(); return true })

        const center = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER })
        const modalEB = new Gtk.EventBox({ visible_window: true })
        modalEB.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
        modalEB.connect("button-press-event", () => true)
        forceColor(modalEB, undefined, "bg_dark")

        const modal = (<box name="sync-modal" vertical $={(modalSelf) => {
          function rebuild() {
            modalSelf.get_children().forEach((c: Gtk.Widget) => c.destroy())
            forceColor(modalEB, undefined, "bg_dark")

            // Title
            const title = new Gtk.Label({ label: "PLANSYNC" })
            title.set_name("sync-modal-title")
            forceColor(title, "fg_bright")
            modalSelf.pack_start(title as Gtk.Widget, false, false, 8)

            // Status
            const statusLabel = new Gtk.Label()
            statusLabel.set_name("sync-modal-status")
            function updateStatus() {
              const connected = syncConnected.get()
              const count = syncPeerCount.get()
              statusLabel.set_label(connected ? `Connected · ${count} peer${count !== 1 ? "s" : ""}` : "No peers connected")
              forceColor(statusLabel, connected ? "green" : "fg_dim")
            }
            syncConnected.subscribe(updateStatus)
            syncPeerCount.subscribe(updateStatus)
            updateStatus()
            modalSelf.pack_start(statusLabel as Gtk.Widget, false, false, 4)

            // Last sync info
            const syncInfoLabel = new Gtk.Label()
            syncInfoLabel.set_name("sync-modal-info")
            forceColor(syncInfoLabel, "fg_dim")
            function updateSyncInfo() {
              const file = lastSyncedFile.get()
              const time = lastSyncTime.get()
              syncInfoLabel.set_label(file ? `Last: ${file} at ${time}` : "No syncs yet")
            }
            lastSyncedFile.subscribe(updateSyncInfo)
            lastSyncTime.subscribe(updateSyncInfo)
            updateSyncInfo()
            modalSelf.pack_start(syncInfoLabel as Gtk.Widget, false, false, 4)

            // Separator
            modalSelf.pack_start(new Gtk.Separator() as Gtk.Widget, false, false, 8)

            // Generate invite section
            const inviteTitle = new Gtk.Label({ label: "PAIR DEVICE" })
            inviteTitle.set_halign(Gtk.Align.START)
            forceColor(inviteTitle, "fg_bright")
            modalSelf.pack_start(inviteTitle as Gtk.Widget, false, false, 4)

            const inviteRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 })

            const genPairedBtn = new Gtk.Button()
            genPairedBtn.set_name("sync-gen-btn")
            genPairedBtn.add(new Gtk.Label({ label: "Invite (Paired)" }))
            genPairedBtn.connect("clicked", () => {
              generateInvite("paired").then((resp: any) => {
                if (resp && resp.ok && resp.data) {
                  syncInviteURI = resp.data.uri
                  syncInviteQR = resp.data.qr || ""
                  rebuild()
                }
              })
            })
            inviteRow.pack_start(genPairedBtn as Gtk.Widget, false, false, 0)

            const genViewerBtn = new Gtk.Button()
            genViewerBtn.set_name("sync-gen-btn")
            genViewerBtn.add(new Gtk.Label({ label: "Invite (Viewer)" }))
            genViewerBtn.connect("clicked", () => {
              generateInvite("viewer").then((resp: any) => {
                if (resp && resp.ok && resp.data) {
                  syncInviteURI = resp.data.uri
                  syncInviteQR = resp.data.qr || ""
                  rebuild()
                }
              })
            })
            inviteRow.pack_start(genViewerBtn as Gtk.Widget, false, false, 0)
            modalSelf.pack_start(inviteRow as Gtk.Widget, false, false, 4)

            // Show invite URI if generated
            if (syncInviteURI) {
              const uriLabel = new Gtk.Label({ label: syncInviteURI })
              uriLabel.set_name("sync-uri-label")
              uriLabel.set_selectable(true)
              uriLabel.set_line_wrap(true)
              uriLabel.set_max_width_chars(60)
              forceColor(uriLabel, "accent")
              modalSelf.pack_start(uriLabel as Gtk.Widget, false, false, 4)

              // QR code image if available
              if (syncInviteQR) {
                try {
                  const pixbufLoader = new GdkPixbuf.PixbufLoader()
                  pixbufLoader.write(GLib.base64_decode(syncInviteQR))
                  pixbufLoader.close()
                  const pixbuf = pixbufLoader.get_pixbuf()
                  if (pixbuf) {
                    const qrImage = Gtk.Image.new_from_pixbuf(pixbuf)
                    qrImage.set_name("sync-qr-image")
                    modalSelf.pack_start(qrImage as Gtk.Widget, false, false, 8)
                  }
                } catch {
                  // QR display failed silently
                }
              }
            }

            // Separator
            modalSelf.pack_start(new Gtk.Separator() as Gtk.Widget, false, false, 8)

            // Accept invite section
            const acceptTitle = new Gtk.Label({ label: "ACCEPT INVITE" })
            acceptTitle.set_halign(Gtk.Align.START)
            forceColor(acceptTitle, "fg_bright")
            modalSelf.pack_start(acceptTitle as Gtk.Widget, false, false, 4)

            const acceptRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 })
            const acceptEntry = new Gtk.Entry()
            acceptEntry.set_name("sync-accept-entry")
            acceptEntry.set_placeholder_text("plansync://pair?...")
            acceptEntry.set_hexpand(true)

            const acceptBtn = new Gtk.Button()
            acceptBtn.set_name("sync-accept-btn")
            acceptBtn.add(new Gtk.Label({ label: "Accept" }))
            acceptBtn.connect("clicked", () => {
              const uri = acceptEntry.get_text().trim()
              if (uri) {
                acceptInvite(uri).then((resp: any) => {
                  if (resp && resp.ok) {
                    acceptEntry.set_text("")
                    rebuild()
                  }
                })
              }
            })
            acceptEntry.connect("activate", () => acceptBtn.clicked())

            acceptRow.pack_start(acceptEntry as Gtk.Widget, true, true, 0)
            acceptRow.pack_start(acceptBtn as Gtk.Widget, false, false, 0)
            modalSelf.pack_start(acceptRow as Gtk.Widget, false, false, 4)

            // Separator
            modalSelf.pack_start(new Gtk.Separator() as Gtk.Widget, false, false, 8)

            // Peers list
            const peersTitle = new Gtk.Label({ label: "PEERS" })
            peersTitle.set_halign(Gtk.Align.START)
            forceColor(peersTitle, "fg_bright")
            modalSelf.pack_start(peersTitle as Gtk.Widget, false, false, 4)

            getPeers().then((resp: any) => {
              if (resp && resp.ok && Array.isArray(resp.data)) {
                for (const peer of resp.data) {
                  const peerRow = new Gtk.Box({ orientation: Gtk.Orientation.HORIZONTAL, spacing: 8 })
                  const idLabel = new Gtk.Label({ label: peer.device_id })
                  forceColor(idLabel, "fg_bright")
                  const roleLabel = new Gtk.Label({ label: `[${peer.role}]` })
                  forceColor(roleLabel, "fg_dim")
                  const statusDot = new Gtk.Label({ label: peer.connected ? "●" : "○" })
                  forceColor(statusDot, peer.connected ? "green" : "fg_dim")
                  peerRow.pack_start(statusDot as Gtk.Widget, false, false, 0)
                  peerRow.pack_start(idLabel as Gtk.Widget, false, false, 0)
                  peerRow.pack_start(roleLabel as Gtk.Widget, false, false, 0)
                  modalSelf.pack_start(peerRow as Gtk.Widget, false, false, 2)
                }
                if (resp.data.length === 0) {
                  const noPeers = new Gtk.Label({ label: "No peers yet" })
                  forceColor(noPeers, "fg_dim")
                  modalSelf.pack_start(noPeers as Gtk.Widget, false, false, 2)
                }
              }
              modalSelf.show_all()
            })

            // Close button
            const closeBtn = new Gtk.Button()
            closeBtn.set_name("sync-close-btn")
            closeBtn.add(new Gtk.Label({ label: "Close" }))
            closeBtn.connect("clicked", closeSyncDialog)
            modalSelf.pack_start(closeBtn as Gtk.Widget, false, false, 8)

            modalSelf.show_all()
          }

          syncDialogVisible.subscribe((visible: boolean) => { if (visible) rebuild() })
        }} />) as Gtk.Widget

        modalEB.add(modal)
        center.pack_start(modalEB as Gtk.Widget, false, false, 0)
        eb.add(center)
        self.pack_start(eb as Gtk.Widget, true, true, 0)
        self.show_all()
      }} />
    </window>
  )

  innerStack.add_named(emptyView, "empty")
  innerStack.add_named(contentView, "content")
  innerStack.show_all()

  function syncView() {
    innerStack.set_visible_child_name(plansExist.get() ? "content" : "empty")
  }
  plansExist.subscribe(syncView)
  syncView()
  reload()

  return innerStack
}
