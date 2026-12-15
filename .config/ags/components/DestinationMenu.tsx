import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import GdkPixbuf from "gi://GdkPixbuf"
import GLib from "gi://GLib"
import cairo from "cairo"
import {
  destinationVisible, setDestinationVisible, setPeriodicTableVisible,
  toggleBar, toggleGalaxy, toggleSettings,
} from "../state"
import { px } from "../scale"
import { paletteOf, type Palette } from "../colors"

// Background image path
const BG_IMAGE_PATH = `${GLib.get_user_config_dir()}/ags/assets/director/nebula2.jpg`

// One launchable thing: a shell-less command line (a leading ~/ is expanded
// here, since nothing else will) or an in-process action. `needs` lists every
// program the command depends on; it is re-checked each time the navigator
// opens, and an entry whose programs are missing is drawn disabled and says so
// instead of closing the navigator on nothing.
type Run = string | (() => void)

interface SubItem {
  id: string
  label: string
  icon: string
  run: Run
  needs?: string[]
  confirm?: boolean   // destructive: goes through the CONFIRM / CANCEL page
}

interface Destination {
  id: string
  label: string
  icon: string
  x: number
  y: number
  size: number
  run?: Run
  needs?: string[]
  ringStyle: "planet" | "icon" | "central"
  subItems?: SubItem[]
}

const settingsPage = (page: string) => () => toggleSettings(page) // a page always opens, never toggles shut

// NB: array order is load-bearing — the parallax depth of the unnamed
// destinations comes from their index.
const DESTINATIONS: Destination[] = [
  // === LARGE PLANETS (corners) ===
  {
    id: "apps", label: "APPS", icon: "", x: 0.14, y: 0.14, size: 4.8, ringStyle: "planet",
    subItems: [
      { id: "launcher", label: "LAUNCHER", icon: "\u{f002}", run: "~/.config/hypr/scripts/launcher.sh", needs: ["~/.config/hypr/scripts/launcher.sh"] },
      { id: "blender", label: "BLENDER", icon: "\u{f00ab}", run: "blender", needs: ["blender"] },
      { id: "armorpaint", label: "ARMORPAINT", icon: "\u{f03d8}", run: "~/.local/bin/armorpaint", needs: ["~/.local/bin/armorpaint"] },
    ]
  },
  {
    id: "code", label: "CODE", icon: "", x: 0.80, y: 0.20, size: 3.0, ringStyle: "planet",
    subItems: [
      { id: "nvim", label: "NEOVIM", icon: "\u{e7c5}", run: "foot -e nvim", needs: ["foot", "nvim"] },
      { id: "github", label: "GITHUB", icon: "\u{f09b}", run: "firefox https://github.com", needs: ["firefox"] },
    ]
  },
  {
    id: "files", label: "FILES", icon: "", x: 0.18, y: 0.78, size: 2.0, ringStyle: "planet",
    subItems: [
      { id: "home-dir", label: "HOME", icon: "\u{f015}", run: "nemo ~/", needs: ["nemo"] },
      { id: "downloads", label: "DOWNLOADS", icon: "\u{f019}", run: "nemo ~/Downloads", needs: ["nemo"] },
      { id: "projects", label: "PROJECTS", icon: "\u{f07b}", run: "nemo ~/projects", needs: ["nemo"] },
    ]
  },
  // Bottom centre, half cut off
  { id: "terminal", label: "TERMINAL", icon: "", x: 0.50, y: 1.0, size: 5.0, ringStyle: "planet", run: "foot", needs: ["foot"] },

  // === CENTER - TOWER: shows / hides the bar ===
  { id: "home", label: "TOWER", icon: "", x: 0.50, y: 0.58, size: 1.6, ringStyle: "central", run: toggleBar },

  // === MEDIUM DESTINATIONS ===
  {
    id: "browser", label: "BROWSER", icon: "", x: 0.52, y: 0.08, size: 1.2, ringStyle: "planet",
    subItems: [
      { id: "firefox", label: "FIREFOX", icon: "\u{f269}", run: "firefox", needs: ["firefox"] },
      { id: "zen", label: "ZEN", icon: "\u{f059f}", run: "~/.local/bin/zen-overlay", needs: ["~/.local/bin/zen-overlay", "zen-browser"] },
      { id: "private", label: "PRIVATE", icon: "\u{f05f9}", run: "firefox --private-window", needs: ["firefox"] },
    ]
  },
  {
    id: "tools", label: "TOOLS", icon: "", x: 0.76, y: 0.56, size: 1.0, ringStyle: "icon",
    subItems: [
      // toggleGalaxy closes the navigator itself, so from here it only ever opens
      { id: "galaxy", label: "GALAXY", icon: "\u{25ef}", run: toggleGalaxy },
      { id: "periodic", label: "PERIODIC", icon: "\u{f0394}", run: () => setPeriodicTableVisible(true) },
    ]
  },
  {
    id: "system", label: "SYSTEM", icon: "", x: 0.85, y: 0.68, size: 1.1, ringStyle: "icon",
    subItems: [
      { id: "overview", label: "OVERVIEW", icon: "\u{f013}", run: settingsPage("system") },
      { id: "display", label: "DISPLAY", icon: "\u{f0379}", run: settingsPage("display") },
      { id: "audio", label: "AUDIO", icon: "\u{f057e}", run: settingsPage("audio") },
      { id: "nvidia", label: "NVIDIA", icon: "\u{f0fb2}", run: "nvidia-settings", needs: ["nvidia-settings"] },
    ]
  },

  // === LEFT SIDEBAR QUICK ICONS ===
  {
    id: "music", label: "MUSIC", icon: "\u{f001}", x: 0.04, y: 0.35, size: 0.7, ringStyle: "icon",
    subItems: [
      { id: "player", label: "PLAYER", icon: "\u{f075a}", run: "foot -e ncmpcpp", needs: ["foot", "ncmpcpp"] },
      { id: "youtube-music", label: "YT MUSIC", icon: "\u{f167}", run: "firefox https://music.youtube.com", needs: ["firefox"] },
    ]
  },
  {
    id: "settings", label: "CONFIG", icon: "\u{f013}", x: 0.04, y: 0.45, size: 0.7, ringStyle: "icon",
    subItems: [
      { id: "theme", label: "THEME", icon: "\u{f03d8}", run: settingsPage("theme") },
      { id: "bar", label: "BAR", icon: "\u{f0569}", run: settingsPage("bar") },
      { id: "bluetooth", label: "BLUETOOTH", icon: "\u{f00af}", run: settingsPage("bluetooth") },
    ]
  },
  { id: "network", label: "NETWORK", icon: "\u{f05a9}", x: 0.04, y: 0.55, size: 0.7, ringStyle: "icon", run: settingsPage("network") },
  {
    id: "power", label: "POWER", icon: "\u{23fb}", x: 0.04, y: 0.65, size: 0.7, ringStyle: "icon",
    subItems: [
      { id: "suspend", label: "SUSPEND", icon: "\u{f0904}", run: "systemctl suspend" },
      // hyprlang session: `dispatch exit`; Lua session (0.55+): `dispatch 'hl.dsp.exit()'` — whichever applies exits.
      { id: "logout", label: "LOGOUT", icon: "\u{f0343}", confirm: true, run: "sh -c \"hyprctl dispatch exit; hyprctl dispatch 'hl.dsp.exit()'\"" },
      { id: "reboot", label: "REBOOT", icon: "\u{f0453}", confirm: true, run: "systemctl reboot" },
      { id: "shutdown", label: "SHUTDOWN", icon: "\u{23fb}", confirm: true, run: "systemctl poweroff" },
    ]
  },
]

const HOME_DIR = GLib.get_home_dir()
const expandHome = (s: string) => s.replace(/(^|\s)~\//g, `$1${HOME_DIR}/`)

function programExists(name: string): boolean {
  if (name.startsWith("~/") || name.startsWith("/")) {
    return GLib.file_test(expandHome(name), GLib.FileTest.IS_EXECUTABLE)
  }
  return GLib.find_program_in_path(name) !== null
}

// A hit target as it was last drawn. Input is tested against these, so a click
// always lands on what is on screen (the tiles drift with the parallax).
interface Target {
  id: string
  x: number
  y: number
  r: number
  rect?: [number, number, number, number]  // the label, when it sits outside the circle
  lx: number  // resting position (no parallax) — arrow keys navigate on these
  ly: number
}

interface Star {
  x: number
  y: number
  z: number  // depth layer for parallax
  size: number
  brightness: number
  twinklePhase: number
}

function generateStars(count: number): Star[] {
  const stars: Star[] = []
  for (let i = 0; i < count; i++) {
    stars.push({
      x: Math.random(),
      y: Math.random(),
      z: Math.random() * 0.8 + 0.2,  // 0.2 to 1.0 depth
      size: Math.random() * 1.5 + 0.5,
      brightness: Math.random() * 0.4 + 0.2,
      twinklePhase: Math.random() * Math.PI * 2,
    })
  }
  return stars
}

function createCircleCursor(display: Gdk.Display, hovered: boolean, P: Palette): Gdk.Cursor | null {
  const size = 64
  const surface = new cairo.ImageSurface(cairo.Format.ARGB32, size, size)
  const cr = new cairo.Context(surface)

  const centerX = size / 2
  const centerY = size / 2
  const outerRadius = hovered ? 26 : 28
  const innerRadius = hovered ? 16 : 18

  if (hovered) {
    // Hovered cursor - brighter, filled center
    cr.setSourceRGBA(...P.accent, 0.95)
    cr.setLineWidth(4)
    cr.arc(centerX, centerY, outerRadius, 0, 2 * Math.PI)
    cr.stroke()

    // Bright filled center
    cr.setSourceRGBA(...P.accent, 0.9)
    cr.arc(centerX, centerY, innerRadius, 0, 2 * Math.PI)
    cr.fill()

    // Inner glow ring
    cr.setSourceRGBA(...P.fg_bright, 0.8)
    cr.setLineWidth(2)
    cr.arc(centerX, centerY, innerRadius, 0, 2 * Math.PI)
    cr.stroke()

    // Center dot
    cr.setSourceRGBA(...P.fg_bright, 1.0)
    cr.arc(centerX, centerY, 3, 0, 2 * Math.PI)
    cr.fill()
  } else {
    // Normal cursor
    cr.setSourceRGBA(...P.fg_dim, 0.9)
    cr.setLineWidth(6)
    cr.arc(centerX, centerY, outerRadius, 0, 2 * Math.PI)
    cr.stroke()

    cr.setSourceRGBA(...P.bg_dark, 0.95)
    cr.arc(centerX, centerY, innerRadius, 0, 2 * Math.PI)
    cr.fill()

    cr.setSourceRGBA(...P.gray, 0.5)
    cr.setLineWidth(2)
    cr.arc(centerX, centerY, innerRadius, 0, 2 * Math.PI)
    cr.stroke()
  }

  const pixbuf = Gdk.pixbuf_get_from_surface(surface, 0, 0, size, size)
  if (pixbuf) {
    return Gdk.Cursor.new_from_pixbuf(display, pixbuf, size / 2, size / 2)
  }
  return null
}

export default function DestinationMenu() {
  let mouseX = 0
  let mouseY = 0
  let smoothMouseX = 0
  let smoothMouseY = 0
  const SMOOTH_FACTOR = 0.18  // Balance between smooth and responsive
  let animTime = 0
  const stars = generateStars(150)

  // Load background image
  let bgPixbuf: GdkPixbuf.Pixbuf | null = null
  let scaledBg: GdkPixbuf.Pixbuf | null = null
  let lastWidth = 0
  let lastHeight = 0
  try {
    bgPixbuf = GdkPixbuf.Pixbuf.new_from_file(BG_IMAGE_PATH)
  } catch (e) {
    print(`Failed to load background: ${e}`)
  }

  // Cursor state
  let normalCursor: Gdk.Cursor | null = null
  let hoverCursor: Gdk.Cursor | null = null
  let currentCursorHovered = false

  // ── Navigation state ──
  // main → sub (a destination's items) → confirm (destructive items only).
  // Back always goes exactly one step up; from main it closes.
  let page: "main" | "sub" | "confirm" = "main"
  let selectedDestination: Destination | null = null
  let pendingItem: SubItem | null = null
  let transitionProgress = 0   // 0 = main page, 1 = sub-menu
  let transitionDirection: "in" | "out" | null = null
  let targets: Target[] = []   // what the last frame drew; empty mid-transition, so input is inert then
  let selected: string | null = null
  let pointerLive = false      // the pointer owns the selection (it moved since opening / the last key press)
  let missing = new Set<string>()
  let notice = ""
  let noticeUntil = 0
  let timer = 0
  let enterHeld = false        // Enter acts once per press: auto-repeat must not walk through pages

  const itemKey = (dest: Destination, item: SubItem) => `${dest.id}/${item.id}`
  const destDisabled = (dest: Destination) =>
    dest.subItems ? dest.subItems.every((i) => missing.has(itemKey(dest, i))) : missing.has(dest.id)

  function checkPrograms() {
    missing = new Set()
    const absent = (needs?: string[]) => (needs ?? []).some((n) => !programExists(n))
    for (const dest of DESTINATIONS) {
      if (absent(dest.needs)) missing.add(dest.id)
      for (const item of dest.subItems ?? []) if (absent(item.needs)) missing.add(itemKey(dest, item))
    }
  }

  // Every way of closing lands here on the next open, so it always starts clean.
  function reset() {
    page = "main"
    selectedDestination = null
    pendingItem = null
    transitionProgress = 0
    transitionDirection = null
    targets = []
    selected = null
    pointerLive = false
    notice = ""
    enterHeld = false
    checkPrograms()
  }

  function say(text: string) {
    notice = text
    noticeUntil = animTime + 90  // ~3s
    canvas.queue_draw()
  }

  function hitTest(x: number, y: number): Target | null {
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i]
      if ((x - t.x) ** 2 + (y - t.y) ** 2 < t.r ** 2) return t
      if (t.rect && x >= t.rect[0] && x <= t.rect[0] + t.rect[2] && y >= t.rect[1] && y <= t.rect[1] + t.rect[3]) return t
    }
    return null
  }

  function launch(run: Run, label: string) {
    if (typeof run === "function") {
      run()
    } else {
      try {
        GLib.spawn_command_line_async(expandHome(run))
      } catch (e) {
        print(`destination: ${label} failed: ${e}`)
        say(`${label}: FAILED TO START`)
        return
      }
    }
    setDestinationVisible(false)
  }

  function goBack(): boolean {
    if (transitionDirection) return true
    if (page === "confirm") {
      selected = pointerLive ? null : pendingItem?.id ?? null
      pendingItem = null
      page = "sub"
    } else if (page === "sub") {
      transitionDirection = "out"
      transitionProgress = 1
    } else {
      return false
    }
    targets = []
    canvas.queue_draw()
    return true
  }

  function activate(id: string) {
    if (transitionDirection) return
    if (page === "main") {
      const dest = DESTINATIONS.find((d) => d.id === id)
      if (!dest) return
      if (destDisabled(dest)) return say(`${dest.label}: NOT INSTALLED`)
      if (dest.subItems) {
        selectedDestination = dest
        transitionDirection = "in"
        transitionProgress = 0
        targets = []
        selected = null
      } else if (dest.run) {
        launch(dest.run, dest.label)
      }
    } else if (page === "sub") {
      if (id === "back") { goBack(); return }
      const dest = selectedDestination
      const item = dest?.subItems?.find((i) => i.id === id)
      if (!dest || !item) return
      if (missing.has(itemKey(dest, item))) return say(`${item.label}: NOT INSTALLED`)
      if (item.confirm) {
        pendingItem = item
        page = "confirm"
        targets = []
        selected = pointerLive ? null : "cancel"  // Enter held down lands on CANCEL, never on CONFIRM
      } else {
        launch(item.run, item.label)
      }
    } else if (page === "confirm") {
      if (id === "cancel") goBack()
      else if (id === "confirm" && pendingItem) launch(pendingItem.run, pendingItem.label)
    }
    canvas.queue_draw()
  }

  // ── Keyboard ──
  function defaultSelection(): string | null {
    if (page === "main") return "home"
    if (page === "confirm") return "cancel"
    return targets.find((t) => t.id !== "back")?.id ?? null
  }

  function cycle(step: number) {
    const ids = targets.map((t) => t.id)
    if (!ids.length) return
    const i = selected ? ids.indexOf(selected) : -1
    selected = i < 0 ? (step > 0 ? defaultSelection() : ids[ids.length - 1]) : ids[(i + step + ids.length) % ids.length]
  }

  function move(dx: number, dy: number) {
    const cur = targets.find((t) => t.id === selected)
    if (!cur) { selected = defaultSelection(); return }
    let best: Target | null = null
    let bestScore = Infinity
    for (const t of targets) {
      if (t === cur) continue
      const along = (t.lx - cur.lx) * dx + (t.ly - cur.ly) * dy
      if (along <= 1) continue
      const across = Math.abs((t.lx - cur.lx) * dy) + Math.abs((t.ly - cur.ly) * dx)
      const score = along + across * 2
      if (score < bestScore) { bestScore = score; best = t }
    }
    if (best) selected = best.id
  }

  // Returns true when the key was handled. Escape on the main page closes.
  function onKey(keyval: number): boolean {
    const K = Gdk
    if (keyval === K.KEY_Escape) {
      if (!goBack()) setDestinationVisible(false)
      return true
    }
    if (keyval === K.KEY_BackSpace) { goBack(); return true }

    const nav: Record<number, () => void> = {
      [K.KEY_Left]: () => move(-1, 0), [K.KEY_Right]: () => move(1, 0),
      [K.KEY_Up]: () => move(0, -1), [K.KEY_Down]: () => move(0, 1),
      [K.KEY_Tab]: () => cycle(1), [K.KEY_ISO_Left_Tab]: () => cycle(-1),
    }
    if (nav[keyval]) {
      pointerLive = false
      nav[keyval]()
      canvas.queue_draw()
      return true
    }
    if (keyval === K.KEY_Return || keyval === K.KEY_KP_Enter || keyval === K.KEY_space) {
      if (enterHeld) return true
      enterHeld = true
      pointerLive = false
      if (selected) activate(selected)
      return true
    }
    if (page === "sub" && !transitionDirection && keyval >= K.KEY_1 && keyval <= K.KEY_9) {
      const item = selectedDestination?.subItems?.[keyval - K.KEY_1]
      if (item) { pointerLive = false; selected = item.id; activate(item.id) }
      return true
    }
    return false
  }

  function onKeyRelease(keyval: number): boolean {
    if (keyval === Gdk.KEY_Return || keyval === Gdk.KEY_KP_Enter || keyval === Gdk.KEY_space) enterHeld = false
    return false
  }

  const canvas = new Gtk.DrawingArea()
  canvas.set_hexpand(true)
  canvas.set_vexpand(true)
  canvas.add_events(
    Gdk.EventMask.POINTER_MOTION_MASK |
    Gdk.EventMask.BUTTON_PRESS_MASK |
    Gdk.EventMask.LEAVE_NOTIFY_MASK |
    Gdk.EventMask.ENTER_NOTIFY_MASK
  )
  // Theme palette, refreshed every draw so a theme switch repaints in the new colours.
  let P: Palette = paletteOf(canvas)

  canvas.connect("realize", () => {
    const gdkWindow = canvas.get_window()
    if (gdkWindow) {
      const display = gdkWindow.get_display()
      P = paletteOf(canvas)
      normalCursor = createCircleCursor(display, false, P)
      hoverCursor = createCircleCursor(display, true, P)
      if (normalCursor) {
        gdkWindow.set_cursor(normalCursor)
      }
    }
  })

  canvas.connect("leave-notify-event", () => {
    if (pointerLive) selected = null
    pointerLive = false
    canvas.queue_draw()
    return false
  })

  canvas.connect("motion-notify-event", (_w, event) => {
    mouseX = event.get_coords()[1]
    mouseY = event.get_coords()[2]
    pointerLive = true
    selected = hitTest(mouseX, mouseY)?.id ?? null
    canvas.queue_draw()
    return false
  })

  // Tested against what is on screen at the press position, so a touch tap or a
  // click with no preceding motion still hits the right tile.
  canvas.connect("button-press-event", (_w, event) => {
    const button = event.get_button()[1]
    mouseX = event.get_coords()[1]
    mouseY = event.get_coords()[2]
    if (button === 3) { goBack(); return true }
    if (button !== 1) return false
    pointerLive = true
    const hit = hitTest(mouseX, mouseY)
    selected = hit?.id ?? null
    if (hit) activate(hit.id)
    return true
  })

  canvas.connect("draw", (_w, cr) => {
    P = paletteOf(canvas)
    const allocation = canvas.get_allocation()
    const width = allocation.width
    const height = allocation.height
    const centerX = width / 2
    const centerY = height / 2
    const minDim = Math.min(width, height)
    const baseSize = minDim * 0.055

    // Smooth mouse interpolation for parallax
    smoothMouseX += (mouseX - smoothMouseX) * SMOOTH_FACTOR
    smoothMouseY += (mouseY - smoothMouseY) * SMOOTH_FACTOR

    // Parallax offset based on smoothed mouse position (inverted for depth effect)
    const parallaxX = -(smoothMouseX - centerX) / centerX
    const parallaxY = -(smoothMouseY - centerY) / centerY

    // Draw background image with parallax
    if (bgPixbuf) {
      // Scale image to cover canvas (with extra for parallax movement)
      const scalePadding = 60  // Extra pixels for parallax
      const targetW = width + scalePadding * 2
      const targetH = height + scalePadding * 2

      // Only rescale if dimensions changed
      if (lastWidth !== width || lastHeight !== height) {
        const imgW = bgPixbuf.get_width()
        const imgH = bgPixbuf.get_height()
        const scale = Math.max(targetW / imgW, targetH / imgH)  // Cover mode
        scaledBg = bgPixbuf.scale_simple(
          Math.ceil(imgW * scale),
          Math.ceil(imgH * scale),
          GdkPixbuf.InterpType.BILINEAR
        )
        lastWidth = width
        lastHeight = height
      }

      if (scaledBg) {
        const bgOffsetX = -scalePadding + parallaxX * 50
        const bgOffsetY = -scalePadding + parallaxY * 50
        Gdk.cairo_set_source_pixbuf(cr, scaledBg, bgOffsetX, bgOffsetY)
        cr.paint()
      }
    } else {
      // Fallback solid background
      cr.setSourceRGBA(...P.bg_dark, 0.97)
      cr.paint()
    }

    // Dark overlay for better readability
    cr.setSourceRGBA(...P.bg_dark, 0.4)
    cr.paint()

    // Stars with parallax (on top of background)
    stars.forEach(star => {
      const twinkle = Math.sin(animTime * 0.015 + star.twinklePhase) * 0.3 + 0.7
      const sx = (star.x * width) + (parallaxX * 120 * star.z)
      const sy = (star.y * height) + (parallaxY * 120 * star.z)
      cr.setSourceRGBA(...P.fg_bright, star.brightness * twinkle * 0.6)
      cr.arc(sx, sy, star.size * star.z, 0, 2 * Math.PI)
      cr.fill()
    })

    // Handle transitions
    if (transitionDirection === "in") {
      transitionProgress += 0.08
      if (transitionProgress >= 1) {
        transitionProgress = 1
        transitionDirection = null
        page = "sub"
        // keyboard-driven: land on the first item
        selected = pointerLive ? null : selectedDestination?.subItems?.[0]?.id ?? null
      }
    } else if (transitionDirection === "out") {
      transitionProgress -= 0.08
      if (transitionProgress <= 0) {
        transitionProgress = 0
        transitionDirection = null
        page = "main"
        // keyboard-driven: land back on the destination we came from
        selected = pointerLive ? null : selectedDestination?.id ?? null
        selectedDestination = null
      }
    }

    const live = !transitionDirection
    const drawn: Target[] = []

    if (page === "main" || transitionDirection) {
      // Draw main destinations with parallax
      const mainAlpha = transitionDirection ? 1 - transitionProgress : 1
      const mainScale = transitionDirection ? 1 - transitionProgress * 0.3 : 1

      DESTINATIONS.forEach((dest, idx) => {
        // Left sidebar items (x < 0.1) stay fixed - no parallax
        const isLeftSidebar = dest.x < 0.1
        let depthFactor: number
        if (isLeftSidebar) {
          depthFactor = 0  // Sidebar items stay fixed on screen
        } else if (dest.ringStyle === "central") {
          depthFactor = 1.2  // Tower has more parallax
        } else if (dest.id === "terminal") {
          depthFactor = 1.1  // Terminal moves with Tower, more parallax
        } else if (dest.id === "files") {
          depthFactor = 1.0  // Files has more parallax
        } else if (dest.id === "browser") {
          depthFactor = 0.38  // Browser moves slightly more than background (bg=50, this=57)
        } else {
          depthFactor = 0.4 + (idx % 3) * 0.25
        }
        const dx = (dest.x * width) + (parallaxX * 150 * depthFactor)
        const dy = (dest.y * height) + (parallaxY * 150 * depthFactor)
        const pSize = baseSize * dest.size * mainScale

        const isSelected = live && page === "main" && selected === dest.id
        const rect = drawDestination(cr, dest, dx, dy, pSize, isSelected, destDisabled(dest), mainAlpha, baseSize)
        if (live && page === "main") {
          drawn.push({ id: dest.id, x: dx, y: dy, r: pSize, rect, lx: dest.x * width, ly: dest.y * height })
        }
      })
    }

    if (page === "sub" || transitionDirection) {
      const subScale = 0.7 + transitionProgress * 0.3
      if (selectedDestination?.subItems) {
        drawSubMenu(cr, selectedDestination, width, height, baseSize * subScale, transitionProgress, parallaxX, parallaxY, live ? drawn : null)
      }
    }

    if (page === "confirm" && pendingItem) {
      drawConfirm(cr, pendingItem, width, height, baseSize, parallaxX, parallaxY, drawn)
    }

    targets = drawn
    // The tiles drift under a still pointer, so keep its selection honest.
    if (pointerLive && live) selected = hitTest(mouseX, mouseY)?.id ?? null

    // Corner decorations with parallax
    drawCornerDecor(cr, width, height, parallaxX, parallaxY)
    drawFooter(cr, height)

    // Update cursor based on hover state
    const isHovering = pointerLive && selected !== null
    if (isHovering !== currentCursorHovered) {
      currentCursorHovered = isHovering
      const gdkWindow = canvas.get_window()
      if (gdkWindow) {
        gdkWindow.set_cursor(isHovering ? hoverCursor : normalCursor)
      }
    }

    return false
  })

  // Returns the label's rectangle so the text is clickable too.
  function drawDestination(cr: any, dest: Destination, x: number, y: number, size: number, isSelected: boolean, disabled: boolean, alphaIn: number, baseSize: number): [number, number, number, number] {
    const actualSize = size
    const alpha = alphaIn * (disabled ? 0.35 : 1)

    // Reset path to prevent lines connecting between destinations
    cr.newPath()

    // Outer decorative ring
    cr.setSourceRGBA(...P.gray, 0.3 * alpha)
    cr.setLineWidth(1)
    cr.arc(x, y, actualSize + 10, 0, 2 * Math.PI)
    cr.stroke()

    // Tick marks
    const tickCount = dest.ringStyle === "central" ? 12 : 8
    for (let i = 0; i < tickCount; i++) {
      const angle = (i / tickCount) * Math.PI * 2
      const innerR = actualSize + 5
      const outerR = actualSize + 14
      cr.setSourceRGBA(...P.accent, 0.4 * alpha)
      cr.setLineWidth(1)
      cr.moveTo(x + Math.cos(angle) * innerR, y + Math.sin(angle) * innerR)
      cr.lineTo(x + Math.cos(angle) * outerR, y + Math.sin(angle) * outerR)
      cr.stroke()
    }

    // Main circle fill
    if (dest.ringStyle === "central") {
      cr.setSourceRGBA(...P.bg_lighter, 0.85 * alpha)
    } else if (dest.ringStyle === "planet") {
      cr.setSourceRGBA(...P.bg_light, 0.8 * alpha)
    } else {
      cr.setSourceRGBA(...P.bg_dark, 0.75 * alpha)
    }
    cr.arc(x, y, actualSize, 0, 2 * Math.PI)
    cr.fill()

    // Main border — solid and thicker when selected
    cr.setSourceRGBA(...P.accent, (isSelected ? 1 : 0.7) * alpha)
    cr.setLineWidth(isSelected ? 4 : 2)
    cr.arc(x, y, actualSize, 0, 2 * Math.PI)
    cr.stroke()

    // Inner ring
    cr.setSourceRGBA(...P.accent, (isSelected ? 0.6 : 0.2) * alpha)
    cr.setLineWidth(1)
    cr.arc(x, y, actualSize * 0.65, 0, 2 * Math.PI)
    cr.stroke()

    // Brackets on the small tiles (the big planets run off screen)
    if (isSelected && actualSize < baseSize * 2) drawHoverBrackets(cr, x, y, actualSize + 22, alpha)

    const isLeftSidebar = dest.x < 0.1
    if (isLeftSidebar) {
      // Icon
      cr.setSourceRGBA(...P.fg_bright, 0.85 * alpha)
      cr.selectFontFace("JetBrainsMono Nerd Font", cairo.FontSlant.NORMAL, cairo.FontWeight.NORMAL)
      cr.setFontSize(actualSize * 0.5)
      const iconExtents = cr.textExtents(dest.icon)
      cr.moveTo(x - iconExtents.width / 2 - (iconExtents.xBearing ?? 0), y + iconExtents.height / 3)
      cr.showText(dest.icon)

      // Small label below the icon
      cr.setSourceRGBA(...(isSelected ? P.accent : P.fg_bright), 0.95 * alpha)
      cr.selectFontFace("JetBrainsMono Nerd Font", cairo.FontSlant.NORMAL, cairo.FontWeight.BOLD)
      cr.setFontSize(px(10))
      const labelExtents = cr.textExtents(dest.label)
      const labelY = y + actualSize + 18
      cr.moveTo(x - labelExtents.width / 2, labelY)
      cr.showText(dest.label)
      return [x - labelExtents.width / 2, labelY - px(12), labelExtents.width, px(16)]
    }

    // Large labels with wide letter spacing, light weight
    cr.setSourceRGBA(...(isSelected ? P.accent : P.fg), (isSelected ? 1 : 0.75) * alpha)
    cr.selectFontFace("JetBrainsMono Nerd Font", cairo.FontSlant.NORMAL, cairo.FontWeight.NORMAL)
    const fontSize = px(32)
    cr.setFontSize(fontSize)

    // Calculate total width with wide letter spacing
    const letterSpacing = 22
    const chars = dest.label.split('')
    let totalWidth = 0
    chars.forEach(ch => {
      totalWidth += cr.textExtents(ch).width + letterSpacing
    })
    totalWidth -= letterSpacing // Remove last spacing

    // Position label based on destination
    let labelX = x - totalWidth / 2
    let labelY = y + 12  // default: centered on sphere

    if (dest.id === "terminal") {
      // TERMINAL: label lower (visible above cut-off sphere)
      labelY = y - actualSize + 200
    } else if (dest.id === "browser") {
      // BROWSER: label below
      labelY = y + actualSize + 40
    } else if (dest.id === "tools") {
      // TOOLS: label above
      labelY = y - actualSize - 15
    } else if (dest.id === "system") {
      // SYSTEM: label below
      labelY = y + actualSize + 40
    } else if (dest.id === "home") {
      // TOWER: label to the left
      labelX = x - actualSize - totalWidth - 20
      labelY = y + 12
    }

    const rect: [number, number, number, number] = [labelX - 8, labelY - fontSize, totalWidth + 16, fontSize * 1.4]
    chars.forEach(ch => {
      cr.moveTo(labelX, labelY)
      cr.showText(ch)
      labelX += cr.textExtents(ch).width + letterSpacing
    })
    return rect
  }

  interface TileLook { icon: string, label: string, alpha: number, danger?: boolean, disabled?: boolean, digit?: number }

  // A sub-menu / confirm tile. Registers itself as a hit target when `out` is given.
  function drawTile(cr: any, id: string, x: number, y: number, r: number, look: TileLook, out: Target[] | null) {
    const isSelected = out !== null && selected === id
    const alpha = look.alpha * (look.disabled ? 0.35 : 1)
    const edge = look.danger ? P.red : P.accent
    cr.newPath()

    // Outer ring
    cr.setSourceRGBA(...P.gray, 0.35 * alpha)
    cr.setLineWidth(1)
    cr.arc(x, y, r + 8, 0, 2 * Math.PI)
    cr.stroke()

    // Ticks
    for (let t = 0; t < 8; t++) {
      const ta = (t / 8) * Math.PI * 2
      cr.setSourceRGBA(...edge, 0.4 * alpha)
      cr.setLineWidth(1)
      cr.moveTo(x + Math.cos(ta) * (r + 4), y + Math.sin(ta) * (r + 4))
      cr.lineTo(x + Math.cos(ta) * (r + 12), y + Math.sin(ta) * (r + 12))
      cr.stroke()
    }

    // Fill
    cr.setSourceRGBA(...P.bg_light, 0.8 * alpha)
    cr.arc(x, y, r, 0, 2 * Math.PI)
    cr.fill()

    // Border — solid and thicker when selected
    cr.setSourceRGBA(...edge, (isSelected ? 1 : 0.7) * alpha)
    cr.setLineWidth(isSelected ? 4 : 2)
    cr.arc(x, y, r, 0, 2 * Math.PI)
    cr.stroke()
    if (isSelected) drawHoverBrackets(cr, x, y, r + 22, alpha)

    // Icon
    cr.setSourceRGBA(...P.fg_bright, 0.85 * alpha)
    cr.selectFontFace("JetBrainsMono Nerd Font", cairo.FontSlant.NORMAL, cairo.FontWeight.NORMAL)
    cr.setFontSize(r * 0.5)
    const iExt = cr.textExtents(look.icon)
    cr.moveTo(x - iExt.width / 2 - (iExt.xBearing ?? 0), y + iExt.height / 3)
    cr.showText(look.icon)

    // Label
    cr.setSourceRGBA(...(isSelected ? edge : P.fg), (isSelected ? 1 : 0.75) * alpha)
    cr.selectFontFace("JetBrainsMono Nerd Font", cairo.FontSlant.NORMAL, cairo.FontWeight.BOLD)
    cr.setFontSize(px(10))
    const lExt = cr.textExtents(look.label)
    const labelY = y + r + 20
    cr.moveTo(x - lExt.width / 2, labelY)
    cr.showText(look.label)

    if (look.disabled) {
      cr.setSourceRGBA(...P.fg_dim, look.alpha * 0.8)
      cr.setFontSize(px(8))
      const nExt = cr.textExtents("NOT INSTALLED")
      cr.moveTo(x - nExt.width / 2, labelY + px(13))
      cr.showText("NOT INSTALLED")
    }

    // Number key that picks this item
    if (look.digit) {
      cr.setSourceRGBA(...P.fg_dim, look.alpha * 0.9)
      cr.setFontSize(px(10))
      const d = String(look.digit)
      const dExt = cr.textExtents(d)
      cr.moveTo(x - dExt.width / 2, y - r - 18)
      cr.showText(d)
    }

    out?.push({ id, x, y, r, rect: [x - lExt.width / 2 - 6, labelY - px(12), lExt.width + 12, px(18)], lx: x, ly: y })
  }

  function drawHeading(cr: any, title: string, subtitle: string, centerX: number, alpha: number) {
    cr.setSourceRGBA(...P.fg_bright, alpha)
    cr.selectFontFace("JetBrainsMono Nerd Font", cairo.FontSlant.NORMAL, cairo.FontWeight.BOLD)
    cr.setFontSize(px(24))
    const titleExtents = cr.textExtents(title)
    cr.moveTo(centerX - titleExtents.width / 2, 90)
    cr.showText(title)

    cr.setSourceRGBA(...P.fg_dim, alpha * 0.7)
    cr.setFontSize(px(12))
    const subExtents = cr.textExtents(subtitle)
    cr.moveTo(centerX - subExtents.width / 2, 115)
    cr.showText(subtitle)
  }

  function drawSubMenu(cr: any, dest: Destination, width: number, height: number, baseSize: number, alpha: number, parallaxX: number, parallaxY: number, out: Target[] | null) {
    const items = dest.subItems!
    const centerX = width / 2
    const centerY = height / 2

    drawHeading(cr, dest.label, "SELECT DESTINATION", centerX + parallaxX * 5, alpha)

    // Back button
    drawTile(cr, "back", 80 + parallaxX * 10, height / 2 + parallaxY * 10, baseSize * 0.8,
      { icon: "\u{f004d}", label: "BACK", alpha }, out)

    // Items on an arc over the centre; the step tightens so any count fits
    const itemCount = items.length
    const radius = Math.min(width, height) * 0.28
    const angleStep = Math.min(0.6, 2.6 / Math.max(1, itemCount - 1))
    const startAngle = -Math.PI / 2 - (itemCount - 1) * angleStep / 2

    items.forEach((item, i) => {
      const angle = startAngle + i * angleStep
      const ix = centerX + Math.cos(angle) * radius + parallaxX * 15
      const iy = centerY + Math.sin(angle) * radius * 0.8 + 40 + parallaxY * 15
      drawTile(cr, item.id, ix, iy, baseSize * 1.1, {
        icon: item.icon, label: item.label, alpha,
        danger: item.confirm, disabled: missing.has(itemKey(dest, item)), digit: i + 1,
      }, out)
    })
  }

  // Destructive items stop here: a separate CONFIRM target, CANCEL the default.
  function drawConfirm(cr: any, item: SubItem, width: number, height: number, baseSize: number, parallaxX: number, parallaxY: number, out: Target[]) {
    const centerX = width / 2
    const cy = height / 2 + 20 + parallaxY * 15
    const gap = baseSize * 2.4
    drawHeading(cr, `${item.label}?`, "THIS ENDS YOUR SESSION", centerX + parallaxX * 5, 1)
    drawTile(cr, "cancel", centerX - gap + parallaxX * 15, cy, baseSize * 1.1, { icon: "\u{f0156}", label: "CANCEL", alpha: 1 }, out)
    drawTile(cr, "confirm", centerX + gap + parallaxX * 15, cy, baseSize * 1.1, { icon: item.icon, label: item.label, alpha: 1, danger: true }, out)
  }

  // What the keys do right now, plus the last problem (a tile that could not start).
  function drawFooter(cr: any, height: number) {
    const hint = page === "main"
      ? "ARROWS / TAB  MOVE   ·   ENTER  SELECT   ·   ESC  CLOSE"
      : page === "sub"
        ? "1-9  PICK   ·   ENTER  SELECT   ·   ESC / RIGHT-CLICK  BACK"
        : "ENTER  SELECT   ·   ESC / RIGHT-CLICK  CANCEL"
    cr.selectFontFace("JetBrainsMono Nerd Font", cairo.FontSlant.NORMAL, cairo.FontWeight.BOLD)
    cr.setFontSize(px(10))
    cr.setSourceRGBA(...P.fg_dim, 0.9)
    cr.moveTo(46, height - 44)
    cr.showText(hint)

    if (notice && animTime < noticeUntil) {
      cr.setFontSize(px(12))
      cr.setSourceRGBA(...P.red, 1)
      cr.moveTo(46, height - 66)
      cr.showText(notice)
    }
  }

  function drawHoverBrackets(cr: any, cx: number, cy: number, dist: number, alpha: number) {
    const sz = 10
    cr.setSourceRGBA(...P.accent, alpha)
    cr.setLineWidth(2)

    cr.moveTo(cx - dist, cy - dist + sz)
    cr.lineTo(cx - dist, cy - dist)
    cr.lineTo(cx - dist + sz, cy - dist)
    cr.stroke()

    cr.moveTo(cx + dist - sz, cy - dist)
    cr.lineTo(cx + dist, cy - dist)
    cr.lineTo(cx + dist, cy - dist + sz)
    cr.stroke()

    cr.moveTo(cx - dist, cy + dist - sz)
    cr.lineTo(cx - dist, cy + dist)
    cr.lineTo(cx - dist + sz, cy + dist)
    cr.stroke()

    cr.moveTo(cx + dist - sz, cy + dist)
    cr.lineTo(cx + dist, cy + dist)
    cr.lineTo(cx + dist, cy + dist - sz)
    cr.stroke()
  }

  function drawCornerDecor(cr: any, width: number, height: number, parallaxX: number, parallaxY: number) {
    cr.setSourceRGBA(...P.gray, 0.3)
    cr.setLineWidth(1)

    const m = 30
    const len = 70
    const pxOff = parallaxX * 8
    const pyOff = parallaxY * 8

    cr.moveTo(m + pxOff, height - m + pyOff)
    cr.lineTo(m + pxOff, height - m - len + pyOff)
    cr.stroke()
    cr.moveTo(m + pxOff, height - m + pyOff)
    cr.lineTo(m + len + pxOff, height - m + pyOff)
    cr.stroke()

    cr.moveTo(width - m + pxOff, height - m + pyOff)
    cr.lineTo(width - m + pxOff, height - m - len + pyOff)
    cr.stroke()
    cr.moveTo(width - m + pxOff, height - m + pyOff)
    cr.lineTo(width - m - len + pxOff, height - m + pyOff)
    cr.stroke()
  }

  // Animate only while the navigator is on screen; every open starts from the
  // main page whichever way it was closed (Escape, SUPER+A, workspace change,
  // Galaxy opening, a launch).
  destinationVisible.subscribe(() => {
    if (destinationVisible.get()) {
      reset()
      if (!timer) {
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
          animTime += 1
          canvas.queue_draw()
          return GLib.SOURCE_CONTINUE
        })
      }
    } else if (timer) {
      GLib.source_remove(timer)
      timer = 0
    }
  })
  reset()

  canvas.show_all()

  return {
    widget: (
      <box name="destination-menu" expand hexpand vexpand>
        {canvas}
      </box>
    ) as Gtk.Widget,
    onKey,
    onKeyRelease,
  }
}
