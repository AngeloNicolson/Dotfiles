import Gtk from "gi://Gtk?version=3.0"
import { scrollStep } from "../scrollStep"
import Gdk from "gi://Gdk?version=3.0"
import GLib from "gi://GLib"
import cairo from "cairo"
import { paletteOf, type Palette, type RGB } from "../colors"
import {
  solarSystem, moonsOf, spacecraft, orbitPath, aphelion, planeBasis, LIGHT_MINUTES_PER_AU,
  type PlanetState, type MoonState, type CraftState, type Vec3,
} from "../ephemeris"
import { STARS } from "../stars"
import { glassGothic, glassSigil, BLACKLETTER } from "../glassTone"
import {
  GOLD, GOLD_LIGHT, GOLD_MID, GOLD_DIM, VIOLET, VIOLET_DEEP, INK, PARCHMENT, FACE,
  sigil, seal, ring as ringLine, disc, dotRing, teeth, band as trimBand, notchLine, tracked, trackedWidth,
} from "../leviArt"

// The Galaxy overlay: a live 3D map of the solar system.
//
// Every body sits at its real position for the moment shown (ephemeris.ts),
// on its real orbit, seen through a tilted camera (drag to rotate, scroll to
// zoom). Distances are compressed (radius ~ distance^0.4, so Eris fits on the
// same screen as Mercury) but directions, orbit shapes and tilts are real.
// Bodies are lit from the Sun with a hard terminator, the star backdrop is the
// real sky, and Shift+scroll moves time.
//
// Two levels: the system, and one planet with its moons (click a body; Escape,
// right-click or a click on empty space steps back out).
//
// A theme with Gothic tracery (Templar) draws it as a map of the heavens in
// grey glass, "Mappa Caeli": the screen in the cut-corner frame, orbits as lead
// came, every body a leaded grey pane (its own colour's lightness), the Sun a
// red rose with the cross, Earth ringed in red, names in blackletter with the
// planets numbered I-VIII, probes as small crosses, and round the system a
// calendar ring: the twelve months in Latin, each where Earth is in that month,
// so Earth's place reads the date. (No zodiac and no astrological signs: the
// user's call.)
//
// A theme with the sigil (Leviathan) draws the same map in gold foil on black
// (leviArt.ts): orbits as gold hairlines, every body a flat gold-toned disc (its
// own colour's lightness) edged in gold, the Sun the emperor's sigil in a seal,
// Earth ringed in violet, probes as small sigils, names in wide-tracked
// capitals, the calendar a fine double ring with a row of teeth, and the screen
// trimmed with the toothed band at head and foot.
//
// Everything underneath - positions, camera, hit testing - is the same for
// all three looks.
//
// Keys: h/l (or k/j) step inward/outward through the bodies, Enter focuses
// the one picked, +/- zoom, Home = now, r = reset the view, Escape steps back.
//
// Rendering: the whole scene is drawn once into an offscreen image and only
// rebuilt when something in it changes (positions, camera, size, theme); hover
// effects are drawn on top of that image, and pointer motion only repaints when
// the hovered object changes. While the camera is moving the scene is drawn
// straight to the window instead, driven by the frame clock.

const DEG = Math.PI / 180
const FONT = "JetBrainsMono Nerd Font"
const SANS = "Adwaita Sans"
const RED: RGB = [0.90, 0.07, 0.125], LEAD: RGB = [0.02, 0.02, 0.03], WHITE: RGB = [1, 1, 1]
const UMBER: RGB = [0.30, 0.235, 0.11]   // Leviathan: the darkest a body's gold goes
const MONTHS_LATIN = ["IAN", "FEB", "MAR", "APR", "MAI", "IVN", "IVL", "AVG", "SEP", "OCT", "NOV", "DEC"]
const ROMAN_PARTS: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]]
function roman(n: number): string {
  let out = ""
  for (const [v, r] of ROMAN_PARTS) while (n >= v) { out += r; n -= v }
  return out
}
const titleCase = (t: string) => t.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())

const DIST_POWER = 0.4          // screen radius ~ distance^0.4
const SYSTEM_RADIUS = 0.40      // farthest aphelion (Eris), fraction of the smaller screen side
const PROBE_RADIUS = 1.1        // probes sit beyond that, in their real direction
const PERSPECTIVE = 4           // camera distance in system radii; larger = flatter
const DEFAULT_PITCH = 55 * DEG  // 0 = straight down onto the ecliptic
const MAX_PITCH = 85 * DEG
const FOCUS_CAMERA_ZOOM = 5     // how far the system camera dives in while focusing
const ZOOM_MS = 450
const REFRESH_SECONDS = 20      // Phobos, the fastest body shown, moves ~0.26 deg in 20 s
const MAX_OFFSET_DAYS = 100 * 365.25
const GANYMEDE_KM = 2634.1      // largest moon, for relative moon sizes
const DRAG_THRESHOLD = 4        // px before a press becomes a drag
const ROTATE_PER_PX = 0.005     // rad

// Drawn size relative to the base size: an ordering by real size, not a scale.
const SIZE_FACTOR: Record<string, number> = {
  mercury: 0.55, venus: 0.8, earth: 0.85, mars: 0.65,
  jupiter: 1.5, saturn: 1.3, uranus: 1.05, neptune: 1.0,
  ceres: 0.4, pluto: 0.45, haumea: 0.42, makemake: 0.42, eris: 0.45,
}

// Dwarf planets that do have moons, just none in JPL's data.
const MOONS_NOT_TRACKED = new Set(["haumea", "makemake"])

// Real colours, flat. Muted slightly toward the theme when drawn.
const BODY_COLOR: Record<string, string> = {
  sun: "#ffcf6b",
  mercury: "#9b9792", venus: "#e2cf9f", earth: "#3d6db4", mars: "#c0522b",
  jupiter: "#d4b08a", saturn: "#dcc48e", uranus: "#a3d6de", neptune: "#4a6fd6",
  ceres: "#8d8a84", pluto: "#cdb79c", haumea: "#d9d9d6", makemake: "#c99470", eris: "#e8e5df",
  moon: "#b4b1aa", phobos: "#8a7d70", deimos: "#9a8d7e",
  io: "#e7d360", europa: "#cdbda3", ganymede: "#958a7b", callisto: "#6f665b",
  mimas: "#c9c7c2", enceladus: "#f1f1ef", tethys: "#dcdad5", dione: "#d2d0cb", rhea: "#c8c6c1",
  titan: "#d8a54c", iapetus: "#9c8d78",
  miranda: "#bdbab4", ariel: "#c9c6c0", umbriel: "#7f7c77", titania: "#b9ab9b", oberon: "#a8998a",
  triton: "#cfc5bc", charon: "#a19a91", styx: "#aaa6a0", nix: "#c8c5bf", kerberos: "#8f8c87", hydra: "#c9c6c1",
  dysnomia: "#8c8984",
}
const DEFAULT_COLOR = "#a8a49c"
const NIGHT: RGB = [0.02, 0.02, 0.03]

// Cloud bands, as latitude (rad) / width (fraction of radius) / colour.
const BANDS: Record<string, { lat: number, w: number, c: string }[]> = {
  jupiter: [
    { lat: 0, w: 0.12, c: "#e8d6b8" },
    { lat: 0.27, w: 0.16, c: "#a8754f" }, { lat: -0.30, w: 0.16, c: "#a8754f" },
    { lat: 0.55, w: 0.08, c: "#b99470" }, { lat: -0.57, w: 0.08, c: "#b99470" },
  ],
  saturn: [{ lat: 0.35, w: 0.12, c: "#c4a873" }, { lat: -0.35, w: 0.12, c: "#c4a873" }],
}

// Ring systems in planet radii. The ring plane is the planet's equator, taken
// from the innermost moon's orbit (which lies within a degree of it).
const RINGS: Record<string, { inner: number, outer: number, gap: number, color: string }> = {
  saturn: { inner: 1.24, outer: 2.27, gap: 1.98, color: "#cdb98f" },
}

// ── Small helpers ───────────────────────────────────────────────────────────

const scale3 = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]
const unit3 = (v: Vec3): Vec3 => scale3(v, 1 / (Math.hypot(v[0], v[1], v[2]) || 1))
const cross3 = (a: Vec3, b: Vec3): Vec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function hexRGB(h: string): RGB {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]
}
const mix = (a: RGB, b: RGB, t: number): RGB =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

// Star colour from its B-V index: blue-white through white to orange.
const STAR_STOPS: [number, RGB][] = [
  [-0.3, [0.66, 0.75, 1]], [0, [0.84, 0.88, 1]], [0.6, [1, 0.96, 0.88]], [1.0, [1, 0.84, 0.64]], [1.6, [1, 0.7, 0.45]],
]
function starColor(bv: number): RGB {
  if (bv <= STAR_STOPS[0][0]) return STAR_STOPS[0][1]
  for (let i = 1; i < STAR_STOPS.length; i++) {
    const [b1, c1] = STAR_STOPS[i]
    if (bv <= b1) {
      const [b0, c0] = STAR_STOPS[i - 1]
      return mix(c0, c1, (bv - b0) / (b1 - b0))
    }
  }
  return STAR_STOPS[STAR_STOPS.length - 1][1]
}

// Direction, dot radius, opacity and colour of every catalogue star.
const STAR_DIRS = (() => {
  const out: { v: Vec3, r: number, a: number, c: RGB }[] = []
  for (let i = 0; i + 3 < STARS.length; i += 4) {
    const lon = STARS[i] * DEG, lat = STARS[i + 1] * DEG, mag = STARS[i + 2]
    out.push({
      v: [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)],
      r: Math.max(0.55, 1.9 - 0.32 * mag),
      a: clamp(1.05 - 0.13 * mag, 0.35, 1),
      c: starColor(STARS[i + 3]),
    })
  }
  return out
})()

// Camera rotation: yaw about the ecliptic pole, then pitch away from looking
// straight down. Returns [screen x, screen y (down), depth (away from viewer)].
type Rot = (v: Vec3) => Vec3
function makeRot(yaw: number, pitch: number): Rot {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch)
  return (v) => {
    const x1 = v[0] * cy - v[1] * sy
    const y1 = v[0] * sy + v[1] * cy
    return [x1, -(y1 * cp + v[2] * sp), y1 * sp - v[2] * cp]
  }
}

function formatLightTime(au: number): string {
  const minutes = au * LIGHT_MINUTES_PER_AU
  return minutes < 90 ? `${minutes.toFixed(1)} light-min` : `${(minutes / 60).toFixed(1)} light-hours`
}

function formatPeriod(years: number): string {
  return years < 1 ? `${Math.round(years * 365.25)} days` : `${years.toFixed(years < 10 ? 2 : 1)} years`
}

function formatDays(days: number): string {
  return days < 1 ? `${(days * 24).toFixed(1)} hours` : `${days.toFixed(days < 10 ? 2 : 1)} days`
}

function formatOffset(days: number): string {
  const a = Math.abs(days), sign = days > 0 ? "+" : "-"
  if (a < 1) return `${sign}${Math.round(a * 24)} H`
  if (a < 365.25) return `${sign}${Math.round(a)} D`
  const y = Math.floor(a / 365.25)
  return `${sign}${y} Y ${Math.round(a - y * 365.25)} D`
}

function thousands(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")
}

const easeInOut = (t: number) => t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2

interface Rect { x0: number, y0: number, x1: number, y1: number }
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
const discRect = (x: number, y: number, r: number): Rect => ({ x0: x - r, y0: y - r, x1: x + r, y1: y + r })

interface Pt { x: number, y: number }
/** A body on screen: centre, drawn radius, depth (positive = away from the viewer). */
interface Disc { x: number, y: number, r: number, depth: number }

interface Hit {
  kind: "sun" | "planet" | "moon" | "craft"
  id: string
  x: number
  y: number
  /** Drawn radius. */
  r: number
  /** Radius that counts as pointing at it (never smaller than a floor). */
  hitR: number
}

/** fancy = a body's name in the Gothic look (blackletter) or the Leviathan one (tracked capitals, of
 *  this size and tracking); num = its Roman number, drawn before it. */
interface Label { x: number, y: number, text: string, fancy?: boolean, num?: string, lead?: number, size?: number, track?: number }

interface Scene {
  width: number
  height: number
  cx: number
  cy: number
  minDim: number
  /** Eased zoom progress: 0 = system view, 1 = planet view. */
  e: number
  rot: Rot
  sun: Disc
  bodies: { p: PlanetState, d: Disc, path: Pt[], light: Vec3 }[]
  probes: { c: CraftState, d: Disc, from: Pt }[]
  equinox: Pt
  /** Gothic and Leviathan looks: the calendar ring round the system. The last four are the
   *  Leviathan ring's: its second hairlines, its row of teeth, the equinox and solstice lines
   *  across the system, and Earth's place on the ring. */
  ring: {
    inner: Pt[], outer: Pt[], ticks: [Pt, Pt][], months: { x: number, y: number, text: string, now: boolean }[],
    fine?: Pt[][], teeth?: Pt[][], axes?: [Pt, Pt][], here?: Pt,
  } | null
  nameSize: number
  focus: { p: PlanetState, d: Disc, light: Vec3 } | null
  moonRings: { m: MoonState, d: Disc, back: Pt[], front: Pt[] }[]
  hits: Hit[]
  sysLabels: Map<string, Label>
  moonLabels: Map<string, Label>
  labelSize: number
  infoSize: number
}

// Escape handling lives in GalaxyWindow; it asks the overlay to step back one
// level first and only closes when there is nothing left to step out of.
let backImpl: (() => boolean) | null = null
export function galaxyBack(): boolean {
  return backImpl ? backImpl() : false
}

// `ags request galaxy-focus <planet> [moon]` zooms straight to a planet (and
// optionally pins one of its moons). False when the names are not known.
let focusImpl: ((planet: string, moon?: string) => boolean) | null = null
export function galaxyFocus(planet: string, moon?: string): boolean {
  return focusImpl ? focusImpl(planet, moon) : false
}

// Other keys (Home: back to now, R: reset the camera). True when handled.
let keyImpl: ((keyval: number) => boolean) | null = null
export function galaxyKey(keyval: number): boolean {
  return keyImpl ? keyImpl(keyval) : false
}

// Create custom circular cursor
function createCircleCursor(display: Gdk.Display, P: Palette): Gdk.Cursor | null {
  const size = 64
  const surface = new cairo.ImageSurface(cairo.Format.ARGB32, size, size)
  const cr = new cairo.Context(surface)

  const centerX = size / 2
  const centerY = size / 2
  const outerRadius = 28
  const innerRadius = 18

  // Draw outer ring (lighter gray)
  cr.setSourceRGBA(...P.fg_dim, 0.9)
  cr.setLineWidth(6)
  cr.arc(centerX, centerY, outerRadius, 0, 2 * Math.PI)
  cr.stroke()

  // Draw inner darker circle
  cr.setSourceRGBA(...P.bg_dark, 0.95)
  cr.arc(centerX, centerY, innerRadius, 0, 2 * Math.PI)
  cr.fill()

  // Inner highlight ring
  cr.setSourceRGBA(...P.gray, 0.5)
  cr.setLineWidth(2)
  cr.arc(centerX, centerY, innerRadius, 0, 2 * Math.PI)
  cr.stroke()

  const pixbuf = Gdk.pixbuf_get_from_surface(surface, 0, 0, size, size)
  if (pixbuf) {
    return Gdk.Cursor.new_from_pixbuf(display, pixbuf, size / 2, size / 2)
  }
  return null
}

export default function GalaxyOverlay() {
  // ── State ──────────────────────────────────────────────────────────────────

  // What is shown, as of `shownAt` = now + offsetDays.
  let planets: PlanetState[] = []
  let moons: MoonState[] = []
  let craft: CraftState[] = []
  let orbitPaths = new Map<string, Vec3[]>()   // AU, mapped to the screen per scene
  let maxAphelion = 1
  let offsetDays = 0
  let shownAt = new Date()

  // View: zoom runs 0 (system) .. 1 (planet) toward zoomTarget.
  let focusId: string | null = null
  let selectedMoon: string | null = null
  let zoom = 0
  let zoomTarget = 0
  let tickId = 0
  let yaw = 0
  let pitch = DEFAULT_PITCH
  let sysZoom = 1
  let planetZoom = 1

  // Pointer.
  let mouseX = -1000
  let mouseY = -1000
  let hoverKey = ""
  let pressed = false
  let dragging = false
  let pressX = 0, pressY = 0, lastX = 0, lastY = 0

  // Rendering.
  let scene: Scene | null = null
  let sceneDirty = true
  let cache: any = null
  let cacheW = 0, cacheH = 0
  let cacheValid = false
  let A = 1   // alpha multiplier for the layer being drawn (fades during zoom)
  let gothic = glassGothic()
  let sigilLook = glassSigil()             // the Leviathan look; never true together with gothic
  let kbSel: string | null = null          // body picked with the keys (shown as a hover)
  let monthLons: number[] = []             // Earth's longitude on the 1st of each month
  let monthYear = NaN

  const canvas = new Gtk.DrawingArea()
  let P: Palette = paletteOf(canvas)
  canvas.set_hexpand(true)
  canvas.set_vexpand(true)
  canvas.add_events(
    Gdk.EventMask.POINTER_MOTION_MASK |
    Gdk.EventMask.BUTTON_PRESS_MASK |
    Gdk.EventMask.BUTTON_RELEASE_MASK |
    Gdk.EventMask.LEAVE_NOTIFY_MASK |
    Gdk.EventMask.ENTER_NOTIFY_MASK |
    Gdk.EventMask.SCROLL_MASK |
    Gdk.EventMask.SMOOTH_SCROLL_MASK
  )

  // Text measuring without a draw in progress (labels are placed at scene build).
  const measureCr = new cairo.Context(new cairo.ImageSurface(cairo.Format.ARGB32, 1, 1))
  const widthCache = new Map<string, number>()
  function textW(text: string, size: number, bold: boolean, face = FONT): number {
    const key = `${bold ? 1 : 0}|${size}|${face}|${text}`
    let w = widthCache.get(key)
    if (w === undefined) {
      measureCr.selectFontFace(face, cairo.FontSlant.NORMAL, bold ? cairo.FontWeight.BOLD : cairo.FontWeight.NORMAL)
      measureCr.setFontSize(size)
      w = measureCr.textExtents(text).width as number
      widthCache.set(key, w)
    }
    return w
  }

  const colorCache = new Map<string, RGB>()
  function bodyColor(id: string): RGB {
    let c = colorCache.get(id)
    if (!c) {
      c = id === "sun" && gothic ? RED : id === "sun" && sigilLook ? GOLD : tone(hexRGB(BODY_COLOR[id] ?? DEFAULT_COLOR))
      colorCache.set(id, c)
    }
    return c
  }
  // A body's colour as drawn: muted toward the theme, or in the Gothic look
  // the grey of its lightness, or in the Leviathan look the gold of it (dark
  // gold through foil to parchment).
  function tone(c: RGB): RGB {
    if (sigilLook) {
      const l = clamp((0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] - 0.3) / 0.6, 0, 1)
      return l < 0.5 ? mix(UMBER, GOLD, l * 2) : mix(GOLD, PARCHMENT, l * 2 - 1)
    }
    if (!gothic) return mix(c, P.bg_lighter, 0.12)
    const g = 0.22 + 0.56 * (0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2])
    return [g, g, g + 0.012]
  }

  // Equator orientation for banded and ringed planets.
  const poleCache = new Map<string, Vec3 | null>()
  function poleOf(id: string): Vec3 | null {
    if (!BANDS[id] && !RINGS[id]) return null
    if (!poleCache.has(id)) {
      const m = moonsOf(id)[0]
      poleCache.set(id, m ? cross3(m.e1, m.e2) : null)
    }
    return poleCache.get(id)!
  }

  // ── Data and view changes ──────────────────────────────────────────────────

  function invalidate() {
    sceneDirty = true
    cacheValid = false
    canvas.queue_draw()
  }

  function refresh() {
    shownAt = new Date(Date.now() + offsetDays * 86400000)
    planets = solarSystem(shownAt)
    craft = spacecraft(shownAt)
    moons = focusId ? moonsOf(focusId, shownAt) : []
    orbitPaths = new Map(planets.map(p => [p.id, orbitPath(p.id, shownAt, p.kind === "dwarf" ? 256 : 160)]))
    maxAphelion = Math.max(...planets.map(p => aphelion(p.id, shownAt)))
    if ((gothic || sigilLook) && shownAt.getFullYear() !== monthYear) {
      monthYear = shownAt.getFullYear()
      monthLons = MONTHS_LATIN.map((_, m) => solarSystem(new Date(monthYear, m, 1)).find(p => p.id === "earth")?.lon ?? m * 30)
    }
    invalidate()
  }

  function setOffset(days: number) {
    offsetDays = clamp(days, -MAX_OFFSET_DAYS, MAX_OFFSET_DAYS)
    refresh()
  }

  function stopAnimation() {
    if (tickId) canvas.remove_tick_callback(tickId)
    tickId = 0
  }

  // Zoom transition, driven by the frame clock so it steps once per frame.
  function animate() {
    if (tickId) return
    let last = 0
    tickId = canvas.add_tick_callback((_w, clock) => {
      const now = clock.get_frame_time()
      const step = last ? (now - last) / 1000 / ZOOM_MS : 0
      last = now
      zoom = zoomTarget > zoom ? Math.min(zoomTarget, zoom + step) : Math.max(zoomTarget, zoom - step)
      if (zoom === zoomTarget) {
        tickId = 0
        if (zoom === 0) {
          focusId = null
          moons = []
        }
        invalidate()
        return GLib.SOURCE_REMOVE
      }
      sceneDirty = true
      canvas.queue_draw()
      return GLib.SOURCE_CONTINUE
    })
  }

  function focusPlanet(id: string) {
    focusId = id
    selectedMoon = null
    moons = moonsOf(id, shownAt)
    planetZoom = 1
    zoomTarget = 1
    animate()
  }

  // Step out one level. False when already at the system view.
  function back(): boolean {
    if (selectedMoon) {
      selectedMoon = null
      canvas.queue_draw()
      return true
    }
    if (zoomTarget === 1) {
      zoomTarget = 0
      animate()
      return true
    }
    return false
  }
  backImpl = back

  focusImpl = (planet, moon) => {
    if (!planets.some(p => p.id === planet)) return false
    focusPlanet(planet)
    if (moon) {
      if (!moons.some(m => m.id === moon)) return false
      selectedMoon = moon
    }
    return true
  }

  keyImpl = (keyval) => {
    if (keyval === Gdk.KEY_Home) {
      setOffset(0)
      return true
    }
    // h/l (k/j): the next body inward/outward; in a planet's view, its moons.
    const stepBy = keyval === Gdk.KEY_l || keyval === Gdk.KEY_j || keyval === Gdk.KEY_Right || keyval === Gdk.KEY_Down ? 1
      : keyval === Gdk.KEY_h || keyval === Gdk.KEY_k || keyval === Gdk.KEY_Left || keyval === Gdk.KEY_Up ? -1 : 0
    if (stepBy && zoom === zoomTarget) {
      if (zoom === 1) {
        const ids = [...moons].sort((a, b) => a.orbitKm - b.orbitKm).map(m => m.id)
        if (ids.length) selectedMoon = ids[clamp((selectedMoon ? ids.indexOf(selectedMoon) : (stepBy > 0 ? -1 : ids.length)) + stepBy, 0, ids.length - 1)]
      } else {
        const ids = ["sun", ...planets.map(p => p.id), ...craft.map(c => c.id)]
        kbSel = ids[clamp((kbSel ? ids.indexOf(kbSel) : (stepBy > 0 ? -1 : ids.length)) + stepBy, 0, ids.length - 1)]
      }
      canvas.queue_draw()
      return true
    }
    if ((keyval === Gdk.KEY_Return || keyval === Gdk.KEY_KP_Enter) && zoom === 0 && zoomTarget === 0 && kbSel && planets.some(p => p.id === kbSel)) {
      const id = kbSel
      kbSel = null
      focusPlanet(id)
      return true
    }
    const zoomBy = keyval === Gdk.KEY_plus || keyval === Gdk.KEY_equal || keyval === Gdk.KEY_KP_Add ? 1
      : keyval === Gdk.KEY_minus || keyval === Gdk.KEY_KP_Subtract ? -1 : 0
    if (zoomBy) {
      const f = Math.pow(1.12, zoomBy)
      if (zoomTarget === 1) planetZoom = clamp(planetZoom * f, 0.6, 4)
      else sysZoom = clamp(sysZoom * f, 0.6, 8)
      invalidate()
      return true
    }
    if (keyval === Gdk.KEY_r || keyval === Gdk.KEY_R) {
      yaw = 0
      pitch = DEFAULT_PITCH
      sysZoom = 1
      planetZoom = 1
      invalidate()
      return true
    }
    return false
  }

  // ── Scene geometry ─────────────────────────────────────────────────────────
  //
  // Everything's on-screen geometry for the current state, shared by drawing,
  // hover and clicks so they can never disagree.

  function buildScene(): Scene {
    const alloc = canvas.get_allocation()
    const width = alloc.width, height = alloc.height
    const cx = width / 2, cy = height / 2
    const minDim = Math.min(width, height)
    const rot = makeRot(yaw, pitch)
    const e = easeInOut(zoom)
    const labelSize = Math.max(10, minDim * 0.012)
    const infoSize = Math.max(11, minDim * 0.014)
    const themed = gothic || sigilLook
    const nameSize = gothic ? labelSize * 1.6 : sigilLook ? labelSize * 1.1 : labelSize
    const nameFace = gothic ? BLACKLETTER : sigilLook ? FACE : FONT
    const nameTrack = sigilLook ? nameSize * 0.24 : 0
    const nameOf = (n: string) => gothic ? titleCase(n) : n.toUpperCase()

    // Distance compression: the Sun's surroundings get a fixed margin, then
    // radius grows as distance^0.4 out to the farthest aphelion.
    const sysR = minDim * SYSTEM_RADIUS
    const sunR = minDim * 0.018
    const R0 = sunR * 1.9
    const K = (sysR - R0) / Math.pow(maxAphelion, DIST_POWER)
    const world = (p: Vec3): Vec3 => {
      const d = Math.hypot(p[0], p[1], p[2])
      if (d < 1e-9) return [0, 0, 0]
      return scale3(p, (R0 + K * Math.pow(d, DIST_POWER)) / d)
    }

    // System camera: while focusing it slides to the body and dives in.
    const D = PERSPECTIVE * sysR
    const fp = focusId ? planets.find(p => p.id === focusId) ?? null : null
    const fw = fp ? world([fp.x, fp.y, fp.z]) : [0, 0, 0] as Vec3
    const ctr = scale3(fw, e)
    const camZ = sysZoom * (1 + (FOCUS_CAMERA_ZOOM - 1) * e)
    const grow = Math.sqrt(camZ)
    const proj = (w: Vec3): Disc => {
      const q = rot([w[0] - ctr[0], w[1] - ctr[1], w[2] - ctr[2]])
      const s = D / Math.max(D * 0.25, D + q[2])
      return { x: cx + q[0] * s * camZ, y: cy + q[1] * s * camZ, r: s, depth: q[2] }
    }

    const sun = proj([0, 0, 0])
    sun.r = sunR * sun.r * grow
    const bodySize = minDim * 0.0085
    const bodies = planets.map((p) => {
      const d = proj(world([p.x, p.y, p.z]))
      d.r = bodySize * (SIZE_FACTOR[p.id] ?? 1) * d.r * grow
      const path = (orbitPaths.get(p.id) ?? []).map((q) => {
        const s = proj(world(q))
        return { x: s.x, y: s.y }
      })
      return { p, d, path, light: [-p.x, -p.y, -p.z] as Vec3 }
    })
    const probes = craft.map((c) => {
      const u = unit3(c.pos)
      const d = proj(scale3(u, sysR * PROBE_RADIUS))
      d.r = minDim * 0.0065
      const f = proj(scale3(u, sysR * 1.02))
      return { c, d, from: { x: f.x, y: f.y } }
    })
    const eq = proj([sysR * 1.06, 0, 0])

    // Gothic and Leviathan looks: the calendar ring, in the plane of the planets, beyond the probes.
    let ring: Scene["ring"] = null
    if (themed && e < 1 && monthLons.length === 12) {
      const Ri = sysR * 1.17, Ro = sysR * 1.28
      const gap = sysR * 0.012, tooth = sysR * 0.014   // Leviathan: between the paired lines; how deep a tooth is
      const Rm = sigilLook ? (Ri + Ro - tooth) / 2 : (Ri + Ro) / 2
      const at = (R: number, deg: number): Pt => { const d = proj([R * Math.cos(deg * DEG), R * Math.sin(deg * DEG), 0]); return { x: d.x, y: d.y } }
      const circle = (R: number) => Array.from({ length: 120 }, (_, i) => at(R, i * 3))
      const month = shownAt.getMonth()
      ring = {
        inner: circle(Ri), outer: circle(Ro),
        ticks: monthLons.map((lon): [Pt, Pt] => [at(Ri, lon), at(Ro, lon)]),
        months: monthLons.map((lon, m) => {
          const next = monthLons[(m + 1) % 12]
          const mid = lon + ((next - lon + 360) % 360) / 2
          return { ...at(Rm, mid), text: MONTHS_LATIN[m], now: m === month }
        }),
      }
      if (sigilLook) {
        // A second hairline inside each edge; teeth hanging inward from the outer pair, one every two degrees.
        ring.fine = [circle(Ri + gap), circle(Ro - gap)]
        ring.teeth = Array.from({ length: 180 }, (_, i) => [at(Ro - gap, i * 2 - 0.55), at(Ro - gap, i * 2 + 0.55), at(Ro - gap - tooth, i * 2)])
        ring.axes = [[at(Ri, 0), at(Ri, 180)], [at(Ri, 90), at(Ri, 270)]]
        const earth = planets.find(p => p.id === "earth")
        if (earth) ring.here = at(Ri, earth.lon)
      }
    }

    // Planet view: the focused body centred, moons on rings at their real
    // orbit tilts, moon distances on a square-root scale.
    let focus: Scene["focus"] = null
    const moonRings: Scene["moonRings"] = []
    if (fp && e > 0) {
      const b = bodies.find(x => x.p.id === fp.id)!
      const target = minDim * (0.03 + 0.016 * Math.min(1, (SIZE_FACTOR[fp.id] ?? 1) / 1.5)) * planetZoom
      focus = { p: fp, d: { x: b.d.x, y: b.d.y, r: b.d.r + (target - b.d.r) * e, depth: 0 }, light: b.light }
      const fd = focus.d
      const k = 0.6 + 0.4 * e
      const outer = minDim * 0.40 * planetZoom * k
      const clear = target * (RINGS[fp.id] ? 2.7 : 1.9) * k
      const amax = Math.max(...moons.map(m => m.orbitKm))
      const s0 = Math.sqrt(Math.min(...moons.map(m => m.orbitKm)) / amax)
      const rho = (a: number) => {
        if (moons.length === 1) return Math.max(clear * 1.2, outer * 0.55)
        const s = Math.sqrt(a / amax)
        return s0 * outer >= clear ? s * outer : clear + (outer - clear) * (s - s0) / (1 - s0)
      }
      const Dp = PERSPECTIVE * minDim * 0.4
      const pproj = (v: Vec3): Disc => {
        const q = rot(v)
        const s = Dp / Math.max(Dp * 0.25, Dp + q[2] / planetZoom)
        return { x: fd.x + q[0] * s, y: fd.y + q[1] * s, r: s, depth: q[2] }
      }
      for (const m of moons) {
        const R = rho(m.orbitKm)
        const d = pproj(scale3(unit3(m.pos), R))
        d.r = minDim * (0.004 + 0.010 * Math.sqrt(m.radiusKm / GANYMEDE_KM)) * Math.sqrt(planetZoom) * d.r
        // Split the ring where it passes the planet's depth, so the back half
        // can go behind the planet and the front half over it.
        const t0 = Math.atan2(-rot(m.e1)[2], rot(m.e2)[2])
        const half = (from: number) => Array.from({ length: 49 }, (_, i) => {
          const t = from + Math.PI * i / 48
          const c = Math.cos(t), s = Math.sin(t)
          const p = pproj([0, 1, 2].map(j => R * (c * m.e1[j] + s * m.e2[j])) as Vec3)
          return { x: p.x, y: p.y }
        })
        moonRings.push({ m, d, back: half(t0), front: half(t0 + Math.PI) })
      }
    }

    // What can be pointed at: only at rest, never mid-zoom.
    const hits: Hit[] = []
    const floor = minDim * 0.014
    if (zoom === 0 && zoomTarget === 0) {
      hits.push({ kind: "sun", id: "sun", x: sun.x, y: sun.y, r: sun.r, hitR: Math.max(sun.r, floor) })
      bodies.forEach(b => hits.push({ kind: "planet", id: b.p.id, x: b.d.x, y: b.d.y, r: b.d.r, hitR: Math.max(b.d.r, floor) }))
      probes.forEach(b => hits.push({ kind: "craft", id: b.c.id, x: b.d.x, y: b.d.y, r: b.d.r, hitR: Math.max(b.d.r, floor) }))
    } else if (zoom === 1 && zoomTarget === 1 && focus) {
      hits.push({ kind: "planet", id: focus.p.id, x: focus.d.x, y: focus.d.y, r: focus.d.r, hitR: focus.d.r })
      moonRings.forEach(b => hits.push({ kind: "moon", id: b.m.id, x: b.d.x, y: b.d.y, r: b.d.r, hitR: Math.max(b.d.r, floor) }))
    }

    // Labels: every disc is off limits, then names claim space in order.
    const sysLabels = new Map<string, Label>()
    if (e < 1) {
      const taken: Rect[] = [
        discRect(sun.x, sun.y, sun.r * (sigilLook ? 1.7 : 1)),   // Leviathan: the seal round the Sun
        ...bodies.map(b => discRect(b.d.x, b.d.y, b.d.r)),
        ...probes.map(b => discRect(b.d.x, b.d.y, b.d.r * 1.4)),
      ]
      let order = 0
      bodies.forEach(b => {
        const num = themed && b.p.kind === "planet" ? roman(++order) : undefined
        sysLabels.set(b.p.id, placeLabel(nameOf(b.p.name), b.d, cx, nameSize, taken, nameFace, themed, num, nameTrack))
      })
      probes.forEach(b => sysLabels.set(b.c.id, sigilLook
        ? placeLabel(b.c.name.toUpperCase(), { ...b.d, r: b.d.r * 1.6 }, cx, labelSize * 0.95, taken, FACE, true, undefined, labelSize * 0.2)
        : placeLabel(b.c.name.toUpperCase(), { ...b.d, r: b.d.r * 1.4 }, cx, labelSize, taken)))
    }
    const moonLabels = new Map<string, Label>()
    if (focus) {
      const fx = focus.d.x
      const taken: Rect[] = [discRect(focus.d.x, focus.d.y, focus.d.r), ...moonRings.map(b => discRect(b.d.x, b.d.y, b.d.r))]
      moonRings.forEach(b => moonLabels.set(b.m.id, placeLabel(nameOf(b.m.name), b.d, fx, nameSize, taken, nameFace, themed, undefined, nameTrack)))
    }

    return {
      width, height, cx, cy, minDim, e, rot, sun, bodies, probes, equinox: { x: eq.x, y: eq.y },
      ring, nameSize, focus, moonRings, hits, sysLabels, moonLabels, labelSize, infoSize,
    }
  }

  // Name beside a body. Tries the side away from the centre, then toward it,
  // then below and above, taking the first spot that overlaps nothing in
  // `taken`, and records where it went.
  function placeLabel(text: string, d: Disc, cx: number, size: number, taken: Rect[], face = FONT, fancy = false, num?: string, track = 0): Label {
    const lead = !num ? 0 : sigilLook ? trackedWidth(measureCr, num, size * 0.7, size * 0.05) + size * 0.7 : textW(num, size * 0.6, true, SANS) + size * 0.4
    const w = (track ? trackedWidth(measureCr, text, size, track) : textW(text, size, false, face)) + lead
    const gap = d.r + size * 0.6
    const right = d.x + gap, left = d.x - gap - w
    const mid = d.y + size * 0.35
    const spots: [number, number][] = [
      [d.x >= cx ? right : left, mid],
      [d.x >= cx ? left : right, mid],
      [d.x - w / 2, d.y + d.r + size * 1.3],
      [d.x - w / 2, d.y - d.r - size * 0.6],
    ]
    const box = ([lx, ly]: [number, number]): Rect => ({ x0: lx - 2, y0: ly - size * 0.85, x1: lx + w + 2, y1: ly + size * 0.3 })
    const free = spots.find(sp => !taken.some(t => overlaps(t, box(sp)))) ?? spots[0]
    taken.push(box(free))
    return { x: free[0], y: free[1], text, fancy, num, lead, size, track }
  }

  function hitAt(S: Scene, x: number, y: number): Hit | null {
    let best: Hit | null = null
    let bestDist = Infinity
    for (const h of S.hits) {
      const d = Math.hypot(x - h.x, y - h.y)
      if (d < h.hitR && d < bestDist) {
        best = h
        bestDist = d
      }
    }
    return best
  }

  // ── Drawing primitives ─────────────────────────────────────────────────────

  function src(cr: any, c: RGB, a = 1) {
    cr.setSourceRGBA(c[0], c[1], c[2], a * A)
  }

  function text(cr: any, s: string, x: number, y: number, size: number, bold: boolean, c: RGB, a = 1, face = FONT) {
    cr.selectFontFace(face, cairo.FontSlant.NORMAL, bold ? cairo.FontWeight.BOLD : cairo.FontWeight.NORMAL)
    cr.setFontSize(size)
    src(cr, c, a)
    cr.moveTo(x, y)
    cr.showText(s)
  }

  // Leviathan: wide-tracked capitals from x, on the baseline y (leviArt's own src knows nothing of A).
  function caps(cr: any, s: string, x: number, y: number, size: number, track: number, c: RGB, a = 1) {
    tracked(cr, s, x, y - size * 0.35, size, track, c, a * A, false, "left")
  }
  // Leviathan: a piece drawn with leviArt that takes no alpha (the seal), faded with the layer.
  function faded(cr: any, x: number, y: number, r: number, draw: () => void) {
    if (A >= 1) { draw(); return }
    cr.save()
    cr.rectangle(x - r, y - r, 2 * r, 2 * r); cr.clip()
    cr.pushGroup(); draw(); cr.popGroupToSource(); cr.paintWithAlpha(A)
    cr.restore()
  }

  // A body's name: plain, or in the Gothic look its number in red and the name in blackletter,
  // or in the Leviathan look its number in gold and the name in tracked capitals.
  function drawLabel(cr: any, S: Scene, l: Label, lit: boolean) {
    if (!l.fancy) { text(cr, l.text, l.x, l.y, S.labelSize, lit, lit ? P.fg_bright : P.fg_dim); return }
    if (sigilLook) {
      const size = l.size ?? S.nameSize
      if (l.num) caps(cr, l.num, l.x, l.y, size * 0.7, size * 0.05, lit ? GOLD : GOLD_MID)
      caps(cr, l.text, l.x + (l.lead ?? 0), l.y, size, l.track ?? 0, lit ? PARCHMENT : GOLD_LIGHT)
      return
    }
    if (l.num) text(cr, l.num, l.x, l.y - S.nameSize * 0.1, S.nameSize * 0.6, true, RED, 1, SANS)
    text(cr, l.text, l.x + (l.lead ?? 0), l.y, S.nameSize, false, WHITE, lit ? 1 : 0.86, BLACKLETTER)
  }
  // Lead came with a hairline of light on it, along the current path.
  function leadLine(cr: any, w: number, hair = 0.3) {
    src(cr, LEAD); cr.setLineWidth(w); cr.strokePreserve()
    src(cr, WHITE, hair); cr.setLineWidth(1); cr.stroke()
  }
  function crossPattee(cr: any, x: number, y: number, r: number, c: RGB) {
    cr.newPath()
    for (let i = 0; i < 4; i++) {
      const co = Math.cos(i * Math.PI / 2), si = Math.sin(i * Math.PI / 2)
      const at = (u: number, v: number): [number, number] => [x + u * co - v * si, y + u * si + v * co]
      cr.moveTo(...at(0, 0)); cr.lineTo(...at(r, -r * 0.45)); cr.lineTo(...at(r, r * 0.45)); cr.closePath()
    }
    src(cr, c); cr.fill()
  }

  function poly(cr: any, pts: Pt[], close: boolean) {
    cr.newPath()
    pts.forEach((p, i) => i ? cr.lineTo(p.x, p.y) : cr.moveTo(p.x, p.y))
    if (close) cr.closePath()
  }

  // A sphere lit by the Sun: day-side colour, cloud bands, then the night side
  // as a solid shape bounded by the projected terminator (half an ellipse).
  function drawSphere(cr: any, rot: Rot, id: string, d: Disc, light: Vec3, pole: Vec3 | null) {
    const base = bodyColor(id)
    src(cr, base)
    cr.arc(d.x, d.y, d.r, 0, 2 * Math.PI)
    cr.fill()

    const bands = BANDS[id]
    if (bands && pole && d.r >= 6) drawBands(cr, rot, d, bands, pole)

    if (d.r >= 2.5) {
      // l = Sun direction in camera space; k = how much it points at the viewer.
      const l = rot(unit3(light))
      const k = clamp(-l[2], -1, 1)
      const kk = Math.abs(k) < 0.002 ? (k < 0 ? -0.002 : 0.002) : k
      cr.save()
      cr.translate(d.x, d.y)
      cr.rotate(Math.atan2(l[1], l[0]))   // lit side now faces +x
      cr.newPath()
      cr.arc(0, 0, d.r, Math.PI / 2, 3 * Math.PI / 2)
      cr.save()
      cr.scale(kk, 1)
      cr.arcNegative(0, 0, d.r, 3 * Math.PI / 2, Math.PI / 2)
      cr.restore()
      cr.closePath()
      src(cr, mix(base, NIGHT, 0.8))
      cr.fill()
      cr.restore()
    }

    cr.newPath()
    cr.arc(d.x, d.y, d.r, 0, 2 * Math.PI)
    if (gothic) { leadLine(cr, Math.max(1.5, Math.min(4, d.r * 0.3)), 0.4); return }
    if (sigilLook) { src(cr, GOLD); cr.setLineWidth(Math.max(1, Math.min(2, d.r * 0.08))); cr.stroke(); return }   // foil edge
    src(cr, mix(base, NIGHT, 0.45))
    cr.setLineWidth(1)
    cr.stroke()
  }

  // Latitude bands: the visible half of each projected latitude circle,
  // stroked thick and clipped to the disc.
  function drawBands(cr: any, rot: Rot, d: Disc, bands: { lat: number, w: number, c: string }[], pole: Vec3) {
    const { e1: u, e2: v } = planeBasis(pole)
    cr.save()
    cr.arc(d.x, d.y, d.r, 0, 2 * Math.PI)
    cr.clip()
    cr.setLineCap(cairo.LineCap.BUTT)
    for (const band of bands) {
      const sl = Math.sin(band.lat), cl = Math.cos(band.lat)
      cr.newPath()
      let drawing = false
      for (let i = 0; i <= 64; i++) {
        const t = 2 * Math.PI * i / 64
        const c = Math.cos(t), s = Math.sin(t)
        const q = rot([0, 1, 2].map(j => sl * pole[j] + cl * (c * u[j] + s * v[j])) as Vec3)
        if (q[2] < 0.05) {
          const x = d.x + q[0] * d.r, y = d.y + q[1] * d.r
          drawing ? cr.lineTo(x, y) : cr.moveTo(x, y)
          drawing = true
        } else {
          drawing = false
        }
      }
      src(cr, tone(hexRGB(band.c)))
      cr.setLineWidth(d.r * band.w)
      cr.stroke()
    }
    cr.restore()
  }

  // Half a ring system (back = the half beyond the planet's centre), as a
  // filled band with the Cassini division.
  function drawRingHalf(cr: any, rot: Rot, d: Disc, ring: typeof RINGS[string], pole: Vec3, back: boolean) {
    const { e1: u, e2: v } = planeBasis(pole)
    const t0 = Math.atan2(-rot(u)[2], rot(v)[2]) + (back ? 0 : Math.PI)
    const pt = (t: number, k: number): [number, number] => {
      const c = Math.cos(t), s = Math.sin(t)
      const q = rot([0, 1, 2].map(j => k * (c * u[j] + s * v[j])) as Vec3)
      return [d.x + q[0] * d.r, d.y + q[1] * d.r]
    }
    const N = 40
    cr.newPath()
    for (let i = 0; i <= N; i++) {
      const [x, y] = pt(t0 + Math.PI * i / N, ring.outer)
      i ? cr.lineTo(x, y) : cr.moveTo(x, y)
    }
    for (let i = N; i >= 0; i--) {
      const [x, y] = pt(t0 + Math.PI * i / N, ring.inner)
      cr.lineTo(x, y)
    }
    cr.closePath()
    const color = tone(hexRGB(ring.color))
    src(cr, color, 0.85)
    cr.fill()

    cr.newPath()
    for (let i = 0; i <= N; i++) {
      const [x, y] = pt(t0 + Math.PI * i / N, ring.gap)
      i ? cr.lineTo(x, y) : cr.moveTo(x, y)
    }
    src(cr, mix(color, NIGHT, 0.7))
    cr.setLineWidth(Math.max(1, d.r * 0.05))
    cr.stroke()
  }

  function drawBody(cr: any, rot: Rot, id: string, d: Disc, light: Vec3) {
    const ring = RINGS[id]
    const pole = poleOf(id)
    const ringed = ring && pole && d.r >= 3
    if (ringed) drawRingHalf(cr, rot, d, ring, pole!, true)
    drawSphere(cr, rot, id, d, light, pole)
    if (ringed) drawRingHalf(cr, rot, d, ring, pole!, false)
  }

  function drawDiamond(cr: any, d: Disc, hovered: boolean) {
    if (gothic) { crossPattee(cr, d.x, d.y, d.r * 1.5, hovered ? RED : [0.85, 0.85, 0.86]); return }
    if (sigilLook) {   // the sigil, small, on a black disc (so the line out to it stops short)
      disc(cr, d.x, d.y, d.r * 1.6, INK, A)
      sigil(cr, d.x, d.y, d.r * 1.5, hovered ? GOLD_LIGHT : GOLD, A)
      return
    }
    const s = d.r * 1.4
    cr.newPath()
    cr.moveTo(d.x, d.y - s)
    cr.lineTo(d.x + s, d.y)
    cr.lineTo(d.x, d.y + s)
    cr.lineTo(d.x - s, d.y)
    cr.closePath()
    src(cr, P.bg_lighter)
    cr.fillPreserve()
    src(cr, P.fg_bright)
    cr.setLineWidth(hovered ? 2.5 : 1.5)
    cr.stroke()
  }

  function drawHoverSquares(cr: any, x: number, y: number, distance: number, size: number) {
    if (sigilLook) {   // four wedges pointing in, as at the sigil's sides
      src(cr, GOLD_LIGHT)
      for (const [ux, uy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const px = x + ux * distance, py = y + uy * distance, h = size * 0.5, w = size * 0.62
        cr.newPath()
        cr.moveTo(px - ux * h, py - uy * h)
        cr.lineTo(px + ux * h - uy * w, py + uy * h + ux * w)
        cr.lineTo(px + ux * h + uy * w, py + uy * h - ux * w)
        cr.closePath(); cr.fill()
      }
      return
    }
    src(cr, P.fg_bright, 0.9)
    for (const [px, py] of [[x - distance, y], [x + distance, y], [x, y - distance], [x, y + distance]]) {
      cr.rectangle(px - size / 2, py - size / 2, size, size)
      cr.fill()
    }
  }

  // ── Scene layers ───────────────────────────────────────────────────────────

  function drawStars(cr: any, S: Scene) {
    const F = Math.max(S.width, S.height) * 0.6
    for (const st of STAR_DIRS) {
      const q = S.rot(st.v)
      if (q[2] < 0.2) continue   // only the sky beyond the scene
      const x = S.cx + q[0] / q[2] * F
      const y = S.cy + q[1] / q[2] * F
      if (x < -4 || y < -4 || x > S.width + 4 || y > S.height + 4) continue
      if (sigilLook) {
        // pale gold only; the brighter ones small diamonds
        src(cr, GOLD_LIGHT, st.a * 0.8)
        cr.newPath()
        if (st.r > 1.3) {
          const r = st.r * 1.5
          cr.moveTo(x, y - r); cr.lineTo(x + r, y); cr.lineTo(x, y + r); cr.lineTo(x - r, y); cr.closePath()
        } else cr.arc(x, y, st.r * 0.9, 0, 2 * Math.PI)
        cr.fill()
        continue
      }
      if (gothic) {
        // white only; the brighter ones four-pointed
        src(cr, WHITE, st.a)
        cr.newPath()
        if (st.r > 1.3) {
          const r = st.r * 2.2, q4 = r * 0.22
          cr.moveTo(x, y - r); cr.lineTo(x + q4, y - q4); cr.lineTo(x + r, y); cr.lineTo(x + q4, y + q4)
          cr.lineTo(x, y + r); cr.lineTo(x - q4, y + q4); cr.lineTo(x - r, y); cr.lineTo(x - q4, y - q4); cr.closePath()
        } else cr.arc(x, y, st.r, 0, 2 * Math.PI)
        cr.fill()
        continue
      }
      src(cr, st.c, st.a)
      cr.arc(x, y, st.r, 0, 2 * Math.PI)
      cr.fill()
    }
  }

  function drawSystem(cr: any, S: Scene) {
    // Leviathan look: the equinox and solstice lines in violet, then the calendar
    // ring: paired gold hairlines, teeth under the outer pair, a beaded mark at
    // each month's first day, Earth's place a violet bead on the inner line.
    if (S.ring && sigilLook) {
      const R = S.ring, u = Math.max(2, S.minDim * 0.0018), size = S.labelSize
      const stroke = (pts: Pt[], close: boolean, c: RGB, w: number) => { poly(cr, pts, close); src(cr, c); cr.setLineWidth(w); cr.stroke() }
      for (const ax of R.axes ?? []) stroke(ax, false, VIOLET_DEEP, 1)
      for (const line of R.fine ?? []) stroke(line, true, GOLD_DIM, 1)
      for (const line of [R.inner, R.outer]) stroke(line, true, GOLD, 1.2)
      src(cr, GOLD_MID)
      for (const t of R.teeth ?? []) { poly(cr, t, true); cr.fill() }
      for (const [a, b] of R.ticks) { stroke([a, b], false, GOLD, 1); disc(cr, b.x, b.y, u * 1.3, GOLD, A) }
      for (const m of R.months) tracked(cr, m.text, m.x, m.y, size, size * 0.3, m.now ? GOLD_LIGHT : GOLD_MID, A)
      if (R.here) { disc(cr, R.here.x, R.here.y, u * 3.2, INK, A); disc(cr, R.here.x, R.here.y, u * 1.5, VIOLET, A); ringLine(cr, R.here.x, R.here.y, u * 3.2, GOLD, 1, A) }
    }
    // Gothic look: the calendar ring, then the orbits as lead came.
    else if (S.ring) {
      for (const line of [S.ring.inner, S.ring.outer]) { poly(cr, line, true); leadLine(cr, 5, 0.38) }
      for (const [a, b] of S.ring.ticks) { poly(cr, [a, b], false); leadLine(cr, 4, 0.38) }
      const size = S.labelSize * 1.05
      for (const m of S.ring.months) text(cr, m.text, m.x - textW(m.text, size, true, SANS) / 2, m.y + size * 0.36, size, true, m.now ? RED : WHITE, m.now ? 1 : 0.7, SANS)
    }
    // Orbits, dashed for dwarf planets.
    cr.setLineWidth(1.2)
    for (const b of S.bodies) {
      if (gothic && b.p.kind !== "dwarf") { poly(cr, b.path, true); leadLine(cr, 3.5); continue }
      if (sigilLook) src(cr, b.p.kind === "dwarf" ? GOLD_DIM : GOLD_MID, 0.75)   // gold hairlines
      else src(cr, gothic ? WHITE : P.accent, 0.28)
      cr.setLineWidth(sigilLook ? 1 : 1.2)
      if (b.p.kind === "dwarf") cr.setDash([4, 5], 0)
      poly(cr, b.path, true)
      cr.stroke()
      cr.setDash([], 0)
    }

    // Sun: solid disc. Gothic look: a red rose with rays, the cross on it.
    // Leviathan look: the sigil in its seal, on black.
    const sunColor = bodyColor("sun")
    if (sigilLook) {
      const { x, y } = S.sun, R = S.sun.r * 1.7
      faded(cr, x, y, R + 3, () => {
        disc(cr, x, y, R, INK)
        if (R >= 18) { seal(cr, x, y, R); sigil(cr, x, y, R * 0.5, GOLD) }
        else { ringLine(cr, x, y, R, GOLD, 1); disc(cr, x, y, R * 0.5, GOLD) }   // too small for the seal to read
      })
    }
    if (gothic) {
      const { x, y, r } = S.sun
      cr.newPath()
      for (let i = 0; i < 16; i++) {
        const a = i * Math.PI / 8, tip = r * (i % 2 ? 1.42 : 1.72)
        cr.moveTo(x + Math.cos(a - 0.09) * r * 1.1, y + Math.sin(a - 0.09) * r * 1.1)
        cr.lineTo(x + Math.cos(a) * tip, y + Math.sin(a) * tip)
        cr.lineTo(x + Math.cos(a + 0.09) * r * 1.1, y + Math.sin(a + 0.09) * r * 1.1)
        cr.closePath()
      }
      src(cr, RED); cr.fill()
    }
    if (!sigilLook) {
      src(cr, sunColor)
      cr.arc(S.sun.x, S.sun.y, S.sun.r, 0, 2 * Math.PI)
      cr.fill()
    }
    cr.newPath()
    cr.arc(S.sun.x, S.sun.y, S.sun.r, 0, 2 * Math.PI)
    if (sigilLook) cr.newPath()
    else if (gothic) {
      leadLine(cr, Math.max(2, S.sun.r * 0.18), 0.45)
      if (S.sun.r >= 7) crossPattee(cr, S.sun.x, S.sun.y, S.sun.r * 0.55, WHITE)
    } else {
      src(cr, mix(sunColor, NIGHT, 0.3))
      cr.setLineWidth(1)
      cr.stroke()
    }

    // Bodies, far to near. The one being focused is drawn by the planet layer.
    const order = [...S.bodies].sort((a, b) => b.d.depth - a.d.depth)
    for (const b of order) {
      if (S.focus && b.p.id === S.focus.p.id) continue
      drawBody(cr, S.rot, b.p.id, b.d, b.light)
      if (gothic && b.p.id === "earth") {   // home, ringed in red
        src(cr, RED); cr.setLineWidth(2); cr.newPath(); cr.arc(b.d.x, b.d.y, b.d.r + 5, 0, 2 * Math.PI); cr.stroke()
      }
      if (sigilLook && b.p.id === "earth") ringLine(cr, b.d.x, b.d.y, b.d.r + 5, VIOLET, 1.5, A)   // home, ringed in violet
    }

    // Probes: a dashed line out from the system's edge to a diamond.
    for (const b of S.probes) {
      if (sigilLook) src(cr, GOLD_DIM); else src(cr, P.fg_dim, 0.5)
      cr.setLineWidth(sigilLook ? 1 : 1.2)
      cr.setDash([3, 4], 0)
      poly(cr, [b.from, { x: b.d.x, y: b.d.y }], false)
      cr.stroke()
      cr.setDash([], 0)
      drawDiamond(cr, b.d, false)
    }

    // Longitude 0 (the March equinox direction), to read the angles off.
    if (!gothic && !sigilLook) text(cr, "0°", S.equinox.x - textW("0°", S.labelSize, false) / 2, S.equinox.y + S.labelSize * 0.35,
      S.labelSize, false, P.fg_dim, 0.8)

    for (const l of S.sysLabels.values()) drawLabel(cr, S, l, false)
  }

  function drawPlanetLayer(cr: any, S: Scene) {
    const F = S.focus!
    const ringColor = () => sigilLook ? src(cr, GOLD_MID, 0.75) : src(cr, P.accent, 0.3)
    cr.setLineWidth(1.2)
    for (const r of S.moonRings) {
      ringColor()
      poly(cr, r.back, false)
      cr.stroke()
    }
    const back = S.moonRings.filter(r => r.d.depth > 0).sort((a, b) => b.d.depth - a.d.depth)
    const front = S.moonRings.filter(r => r.d.depth <= 0).sort((a, b) => b.d.depth - a.d.depth)
    for (const r of back) drawSphere(cr, S.rot, r.m.id, r.d, F.light, null)

    // The planet itself never fades: it is the thing being zoomed to.
    const a = A
    A = 1
    drawBody(cr, S.rot, F.p.id, F.d, F.light)
    A = a

    cr.setLineWidth(1.2)
    for (const r of S.moonRings) {
      ringColor()
      poly(cr, r.front, false)
      cr.stroke()
    }
    for (const r of front) drawSphere(cr, S.rot, r.m.id, r.d, F.light, null)

    for (const l of S.moonLabels.values()) drawLabel(cr, S, l, false)

    if (S.moonRings.length === 0) {
      const t = MOONS_NOT_TRACKED.has(F.p.id) ? "HAS MOONS, BUT NONE IN JPL'S DATA" : "NO MOONS"
      if (sigilLook) tracked(cr, t, F.d.x, F.d.y + F.d.r + S.labelSize * 2.2, S.labelSize, S.labelSize * 0.3, GOLD_MID, A)
      else text(cr, t, F.d.x - textW(t, S.labelSize, false) / 2, F.d.y + F.d.r + S.labelSize * 2.5, S.labelSize, false, P.fg_dim)
    }
  }

  function drawCaption(cr: any, S: Scene) {
    const inPlanet = !!S.focus && zoomTarget === 1
    const stamp = GLib.DateTime.new_from_unix_local(Math.floor(shownAt.getTime() / 1000)).format("%d %b %Y  %H:%M") ?? ""
    const when = offsetDays === 0 ? "LIVE" : `${formatOffset(offsetDays)} FROM NOW`
    const title = inPlanet
      ? `${S.focus!.p.name.toUpperCase()}${S.focus!.p.kind === "dwarf" ? " (DWARF PLANET)" : ""}`
      : "SOLAR SYSTEM"
    const line1 = `${title}  ·  ${stamp}  ·  ${when}  ·  ${inPlanet ? "MOON" : "ORBIT"} DISTANCES COMPRESSED`
    const line2 = inPlanet
      ? "CLICK A MOON  ·  H L: NEXT MOON  ·  DRAG TO ROTATE  ·  SCROLL TO ZOOM  ·  SHIFT+SCROLL: TIME (+CTRL FASTER)  ·  HOME: NOW  ·  ESC: BACK"
      : "CLICK A BODY TO FOCUS  ·  H L: NEXT BODY, ENTER: FOCUS  ·  DRAG TO ROTATE  ·  SCROLL TO ZOOM  ·  SHIFT+SCROLL: TIME (+CTRL FASTER)  ·  HOME: NOW  ·  R: RESET VIEW"
    const size = S.labelSize
    if (sigilLook) {
      // As the Gothic one: title and date at the head under the trim, the keys at the foot above it.
      const m = S.minDim * 0.05, big = S.minDim * 0.02, mid = m + S.minDim * 0.012
      tracked(cr, "MAPPA CAELI", m, mid, big, big * 0.42, GOLD_LIGHT, 1, false, "left")
      const d = shownAt
      const head = `${inPlanet ? title : "SYSTEMA SOLARE"}   ·   ${roman(d.getDate())} ${MONTHS_LATIN[d.getMonth()]} ${roman(d.getFullYear())}   ·   ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}   ·   ${when}`
      tracked(cr, head, S.width - m - trackedWidth(cr, head, size, size * 0.18), mid, size, size * 0.18, GOLD_MID, 1, false, "left")
      src(cr, GOLD_DIM); cr.setLineWidth(1); cr.newPath(); cr.moveTo(m, m + S.minDim * 0.04); cr.lineTo(S.width - m, m + S.minDim * 0.04); cr.stroke()
      disc(cr, m, m + S.minDim * 0.04, Math.max(2, S.minDim * 0.002), GOLD); disc(cr, S.width - m, m + S.minDim * 0.04, Math.max(2, S.minDim * 0.002), GOLD)
      tracked(cr, line2, S.cx, S.height - trimInset(S) - size * 1.3, size * 0.85, size * 0.1, GOLD_DIM)
      return
    }
    if (gothic) {
      // Title and date sit in the frame's head; only the keys stay at the foot.
      const m = S.minDim * 0.05
      text(cr, "Mappa Caeli", m, m + S.minDim * 0.022, S.minDim * 0.04, false, WHITE, 1, BLACKLETTER)
      const d = shownAt
      const head = `${inPlanet ? title : "SYSTEMA SOLARE"}   ·   ${roman(d.getDate())} ${MONTHS_LATIN[d.getMonth()]} ${roman(d.getFullYear())}   ·   ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}   ·   ${when}`
      text(cr, head, S.width - m - textW(head, size, false, SANS), m + S.minDim * 0.012, size, false, WHITE, 0.6, SANS)
      src(cr, WHITE, 0.2); cr.setLineWidth(1); cr.newPath(); cr.moveTo(m, m + S.minDim * 0.04); cr.lineTo(S.width - m, m + S.minDim * 0.04); cr.stroke()
      text(cr, line2, S.cx - textW(line2, size * 0.9, false, SANS) / 2, S.height - m * 0.75, size * 0.9, false, WHITE, 0.5, SANS)
      return
    }
    text(cr, line1, S.cx - textW(line1, size, false) / 2, S.height - size * 2.8, size, false, P.fg_dim, 0.9)
    text(cr, line2, S.cx - textW(line2, size, false) / 2, S.height - size * 1.2, size, false, P.fg_dim, 0.6)
  }

  // Gothic look: the screen in the cut-corner frame of the Settings window.
  function drawFrame(cr: any, S: Scene) {
    const m = S.minDim * 0.018, cut = S.minDim * 0.03, W = S.width, H = S.height
    const path = (i: number, c: number) => {
      cr.newPath(); cr.moveTo(i + c, i); cr.lineTo(W - i - c, i); cr.lineTo(W - i, i + c); cr.lineTo(W - i, H - i - c)
      cr.lineTo(W - i - c, H - i); cr.lineTo(i + c, H - i); cr.lineTo(i, H - i - c); cr.lineTo(i, i + c); cr.closePath()
    }
    path(m, cut); src(cr, LEAD); cr.setLineWidth(8); cr.strokePreserve(); src(cr, WHITE, 0.46); cr.setLineWidth(2); cr.stroke()
    path(m + 8, cut - 4); src(cr, WHITE, 0.2); cr.setLineWidth(1); cr.stroke()
    const d = 7, o = m + cut / 2
    for (const [x, y] of [[o, o], [W - o, o], [o, H - o], [W - o, H - o]]) {
      cr.newPath(); cr.moveTo(x, y - d); cr.lineTo(x + d, y); cr.lineTo(x, y + d); cr.lineTo(x - d, y); cr.closePath(); src(cr, RED); cr.fill()
    }
  }

  // Leviathan look: the screen trimmed as the emperor's hangings are. The toothed
  // band across the head and the foot, a fine line inside each (the head's
  // notched, a bead in the notch), a double line down either side.
  // trimInset = how far in from the screen's edge the inner lines sit.
  const trimBandH = (S: Scene) => Math.max(8, Math.round(S.minDim * 0.009))
  const trimInset = (S: Scene) => Math.round(S.minDim * 0.018) + trimBandH(S) + 5
  function drawTrim(cr: any, S: Scene) {
    const f = Math.round(S.minDim * 0.018), bh = trimBandH(S), W = S.width, H = S.height, r = S.minDim * 0.012
    const top = f + bh + 5.5, foot = H - f - bh - 5.5
    trimBand(cr, f, f, W - 2 * f, bh, S.minDim * 0.12)
    trimBand(cr, f, H - f - bh, W - 2 * f, bh, S.minDim * 0.12)
    notchLine(cr, f, W - f, top, r)
    disc(cr, W / 2, top, r * 0.36, GOLD)
    cr.newPath(); cr.moveTo(f, foot); cr.lineTo(W - f, foot); src(cr, GOLD); cr.setLineWidth(1.2); cr.stroke()
    for (const [x, c, w] of [[f + 0.5, GOLD, 1.2], [f + 5.5, GOLD_DIM, 1], [W - f - 0.5, GOLD, 1.2], [W - f - 5.5, GOLD_DIM, 1]] as [number, RGB, number][]) {
      cr.newPath(); cr.moveTo(x, top); cr.lineTo(x, foot); src(cr, c); cr.setLineWidth(w); cr.stroke()
    }
  }

  // The whole scene except hover effects.
  function renderScene(cr: any, S: Scene) {
    A = 1
    src(cr, mix(P.bg_dark, NIGHT, 0.55), 0.97)
    cr.paint()
    drawStars(cr, S)
    if (gothic) drawFrame(cr, S)
    else if (sigilLook) drawTrim(cr, S)
    if (S.e < 1) {
      A = 1 - S.e
      drawSystem(cr, S)
    }
    if (S.focus) {
      A = S.e
      drawPlanetLayer(cr, S)
    }
    A = 1
    drawCaption(cr, S)
    if (S.e === 1 && S.focus) {
      const lines = planetLines(S.focus.p)
      if (moons.length) lines.push(`Moons   ${moons.length} shown`)
      const box = measurePanel(lines, S.infoSize)
      paintPanel(cr, lines, S.minDim * 0.03, S.cy - box.h / 2, box, S.infoSize)
    }
  }

  // ── Panels ─────────────────────────────────────────────────────────────────

  function planetLines(p: PlanetState): string[] {
    const lines = [p.name.toUpperCase()]
    if (p.kind === "dwarf") lines.push("Type    dwarf planet")
    lines.push(`Sun     ${p.sunDist.toFixed(3)} AU  ·  ${formatLightTime(p.sunDist)}`)
    if (p.id !== "earth") lines.push(`Earth   ${p.earthDist.toFixed(3)} AU  ·  ${formatLightTime(p.earthDist)}`)
    lines.push(`Long.   ${p.lon.toFixed(1)}°`, `Orbit   ${formatPeriod(p.periodYears)}`)
    return lines
  }

  function craftLines(c: CraftState): string[] {
    const side = c.lat >= 0 ? "above" : "below"
    return [
      c.name.toUpperCase(),
      `Sun       ${c.sunDist.toFixed(2)} AU  ·  ${formatLightTime(c.sunDist)}`,
      `Earth     ${c.earthDist.toFixed(2)} AU  ·  ${formatLightTime(c.earthDist)}`,
      `Speed     ${c.speedKmS.toFixed(1)} km/s from the Sun`,
      `Heading   ${Math.abs(c.lat).toFixed(0)}° ${side} the planets' plane`,
      `Launched  ${c.launched}`,
    ]
  }

  function moonLines(m: MoonState, planetName: string): string[] {
    return [
      m.name.toUpperCase(),
      `Orbit     ${thousands(m.orbitKm)} km from ${planetName}`,
      `Period    ${formatDays(m.periodDays)}${m.clockwise ? "  ·  retrograde in this view" : ""}`,
      `Diameter  ${thousands(m.radiusKm * 2)} km`,
    ]
  }

  function measurePanel(lines: string[], size: number) {
    const pad = size * 0.8
    const w = Math.max(...lines.map((l, i) => i === 0 && gothic ? textW(titleCase(l), size * 1.8, false, BLACKLETTER)
      : i === 0 && sigilLook ? trackedWidth(measureCr, l, size * 1.15, size * 0.32) : textW(l, size, i === 0)))
    const head = gothic ? size * 2.4 : sigilLook ? size * 2.3 : size * 1.5
    return { w: Math.ceil(w + pad * 2), h: Math.ceil(head + size * 1.5 * (lines.length - 1) + pad * 1.4) }
  }

  // Solid panel with a 1px outline; first line is the title.
  function paintPanel(cr: any, lines: string[], x: number, y: number, box: { w: number, h: number }, size: number) {
    const pad = size * 0.8
    const bx = Math.round(x) + 0.5
    const by = Math.round(y) + 0.5
    if (sigilLook) {
      // Black, a thin gold edge with teeth under its top, the title in tracked capitals over a gold rule.
      const t = size * 0.3, top = by + pad * 0.7
      src(cr, INK); cr.rectangle(bx, by, box.w, box.h); cr.fill()
      src(cr, GOLD); cr.setLineWidth(1); cr.rectangle(bx, by, box.w, box.h); cr.stroke()
      teeth(cr, bx, by, bx + box.w, by, size * 0.5, t, 0, 1, GOLD)
      tracked(cr, lines[0], bx + pad, top + t + size * 0.65, size * 1.15, size * 0.32, GOLD_LIGHT, 1, false, "left")
      src(cr, GOLD_MID); cr.setLineWidth(1); cr.newPath()
      cr.moveTo(bx + pad, Math.round(top + size * 1.75) + 0.5); cr.lineTo(bx + box.w - pad, Math.round(top + size * 1.75) + 0.5); cr.stroke()
      lines.slice(1).forEach((line, i) => text(cr, line, bx + pad, top + size * 2.3 + size * 1.5 * i + size, size, false, PARCHMENT, 0.92))
      return
    }
    src(cr, P.bg_dark)
    cr.rectangle(bx, by, box.w, box.h)
    cr.fill()
    src(cr, gothic ? WHITE : P.accent, gothic ? 0.4 : 1)
    cr.setLineWidth(1)
    cr.rectangle(bx, by, box.w, box.h)
    cr.stroke()
    if (gothic) {
      text(cr, titleCase(lines[0]), bx + pad, by + pad * 0.7 + size * 1.6, size * 1.8, false, WHITE, 1, BLACKLETTER)
      lines.slice(1).forEach((line, i) => text(cr, line, bx + pad, by + pad * 0.7 + size * 2.4 + size * 1.5 * i + size, size, false, WHITE, 0.85))
      return
    }
    lines.forEach((line, i) => text(cr, line, bx + pad, by + pad * 0.7 + size * 1.5 * i + size, size, i === 0,
      i === 0 ? P.fg_bright : P.fg))
  }

  // Panel beside a body: below-right by default, flipped to stay on screen.
  function drawPanelNear(cr: any, S: Scene, lines: string[], body: { x: number, y: number, r: number }) {
    const size = S.infoSize
    const pad = size * 0.8
    const box = measurePanel(lines, size)
    const offset = body.r + size * 2.2
    let bx = body.x + offset
    let by = body.y + offset
    if (bx + box.w > S.width - pad) bx = body.x - offset - box.w
    if (by + box.h > S.height - S.labelSize * 4) by = body.y - offset - box.h   // keep clear of the caption
    paintPanel(cr, lines, Math.max(pad, bx), Math.max(pad, by), box, size)
  }

  // ── Hover layer (drawn over the cached scene every frame) ──────────────────

  function drawHover(cr: any, S: Scene) {
    A = 1
    const hover = hitAt(S, mouseX, mouseY) ?? (kbSel ? S.hits.find(h => h.id === kbSel) ?? null : null)
    hoverKey = hover ? `${hover.kind}:${hover.id}` : ""

    if (S.e === 0 && hover) {
      if (hover.kind === "sun") {
        drawHoverSquares(cr, hover.x, hover.y, sigilLook ? hover.r * 1.7 + 12 : hover.r + 15, 8)
        const earth = planets.find(p => p.id === "earth")
        drawPanelNear(cr, S, ["SUN", ...(earth ? [`Earth   ${earth.sunDist.toFixed(3)} AU  ·  ${formatLightTime(earth.sunDist)}`] : [])], hover)
      } else if (hover.kind === "planet") {
        const b = S.bodies.find(x => x.p.id === hover.id)!
        if (sigilLook) src(cr, GOLD_LIGHT); else src(cr, P.accent, 0.95)
        cr.setLineWidth(sigilLook ? 1.6 : 2)
        poly(cr, b.path, true)
        cr.stroke()
        drawBody(cr, S.rot, b.p.id, b.d, b.light)
        if (sigilLook) {   // a bright gold ring, and a ring of violet dots outside it
          ringLine(cr, b.d.x, b.d.y, b.d.r + 2.5, GOLD_LIGHT, 1.5)
          dotRing(cr, b.d.x, b.d.y, b.d.r + 9, Math.max(12, Math.round((b.d.r + 9) * 0.9)), 1, VIOLET)
        } else {
          src(cr, P.accent)
          cr.setLineWidth(2)
          cr.arc(b.d.x, b.d.y, b.d.r + 1, 0, 2 * Math.PI)
          cr.stroke()
        }
        drawHoverSquares(cr, b.d.x, b.d.y, b.d.r + (sigilLook ? 16 : 12), 6)
        const l = S.sysLabels.get(b.p.id)
        if (l) drawLabel(cr, S, l, true)
        drawPanelNear(cr, S, planetLines(b.p), hover)
      } else if (hover.kind === "craft") {
        const b = S.probes.find(x => x.c.id === hover.id)!
        drawDiamond(cr, b.d, true)
        if (sigilLook) ringLine(cr, b.d.x, b.d.y, b.d.r * 1.6 + 3, GOLD, 1)
        drawHoverSquares(cr, b.d.x, b.d.y, b.d.r * 1.4 + 12, 6)
        const l = S.sysLabels.get(b.c.id)
        if (l) drawLabel(cr, S, l, true)
        drawPanelNear(cr, S, craftLines(b.c), hover)
      }
    } else if (S.e === 1 && S.focus) {
      // The selected moon's figures are pinned to the right edge (mirroring
      // the planet's on the left); a hovered one gets a panel beside it.
      const F = S.focus
      const hoveredId = hover?.kind === "moon" ? hover.id : null
      for (const id of new Set([selectedMoon, hoveredId])) {
        const r = S.moonRings.find(x => x.m.id === id)
        if (!r) continue
        highlightMoon(cr, S, r)
        const lines = moonLines(r.m, F.p.name)
        if (id === selectedMoon) {
          const box = measurePanel(lines, S.infoSize)
          paintPanel(cr, lines, S.width - S.minDim * 0.03 - box.w, S.cy - box.h / 2, box, S.infoSize)
        } else {
          drawPanelNear(cr, S, lines, r.d)
        }
      }
    }
  }

  // Moon orbit and disc picked out; back half of the orbit stays hidden behind the planet.
  function highlightMoon(cr: any, S: Scene, r: Scene["moonRings"][number]) {
    const F = S.focus!
    if (sigilLook) src(cr, GOLD_LIGHT); else src(cr, P.accent, 0.95)
    cr.setLineWidth(sigilLook ? 1.6 : 2)
    // Back half stays hidden behind the planet; front half crosses it.
    cr.save()
    cr.rectangle(0, 0, S.width, S.height)
    cr.arc(F.d.x, F.d.y, F.d.r, 0, 2 * Math.PI)
    cr.setFillRule(cairo.FillRule.EVEN_ODD)
    cr.clip()
    poly(cr, r.back, false)
    cr.stroke()
    cr.restore()
    poly(cr, r.front, false)
    cr.stroke()
    drawSphere(cr, S.rot, r.m.id, r.d, F.light, null)
    drawHoverSquares(cr, r.d.x, r.d.y, r.d.r + 12, 6)
    const l = S.moonLabels.get(r.m.id)
    if (l) drawLabel(cr, S, l, true)
  }

  // ── Offscreen cache ────────────────────────────────────────────────────────

  function ensureCache(w: number, h: number) {
    if (cache && cacheW === w && cacheH === h) return
    dropCache()
    const win = canvas.get_window()
    const sf = canvas.get_scale_factor()
    try {
      cache = win!.create_similar_image_surface(cairo.Format.ARGB32, w * sf, h * sf, sf)
    } catch {
      cache = new cairo.ImageSurface(cairo.Format.ARGB32, w, h)
    }
    cacheW = w
    cacheH = h
    cacheValid = false
  }

  function dropCache() {
    try { cache?.finish() } catch { /* already gone */ }
    cache = null
    cacheValid = false
  }

  // ── Events ─────────────────────────────────────────────────────────────────

  canvas.connect("realize", () => {
    P = paletteOf(canvas)
    colorCache.clear()
    const gdkWindow = canvas.get_window()
    if (gdkWindow) {
      const cursor = createCircleCursor(gdkWindow.get_display(), P)
      if (cursor) gdkWindow.set_cursor(cursor)
    }
  })

  // Theme switch: new palette, rebuild the cached scene.
  canvas.connect("style-updated", () => {
    P = paletteOf(canvas)
    colorCache.clear()
    gothic = glassGothic()
    sigilLook = glassSigil()
    monthYear = NaN
    invalidate()
  })

  // Every time the overlay opens it starts at the system view, live.
  canvas.connect("map", () => {
    stopAnimation()
    focusId = null
    selectedMoon = null
    zoom = zoomTarget = 0
    offsetDays = 0
    pressed = dragging = false
    kbSel = null
    if (gothic !== glassGothic() || sigilLook !== glassSigil()) { gothic = glassGothic(); sigilLook = glassSigil(); colorCache.clear(); monthYear = NaN }
    refresh()
  })

  // Hidden: free the full-screen cache.
  canvas.connect("unmap", () => {
    stopAnimation()
    dropCache()
  })

  canvas.connect("leave-notify-event", () => {
    mouseX = -1000
    mouseY = -1000
    if (hoverKey) canvas.queue_draw()
    return false
  })

  canvas.connect("motion-notify-event", (_w, event) => {
    const [, x, y] = event.get_coords()
    mouseX = x
    mouseY = y
    if (kbSel) { kbSel = null; canvas.queue_draw() }   // the pointer takes over from the keys
    if (pressed) {
      if (!dragging && Math.hypot(x - pressX, y - pressY) > DRAG_THRESHOLD) dragging = true
      if (dragging) {
        yaw += (x - lastX) * ROTATE_PER_PX
        pitch = clamp(pitch + (y - lastY) * ROTATE_PER_PX, 0, MAX_PITCH)
        lastX = x
        lastY = y
        sceneDirty = true
        canvas.queue_draw()
        return false
      }
    }
    // Only repaint when what is under the pointer changes.
    if (scene) {
      const h = hitAt(scene, x, y)
      if ((h ? `${h.kind}:${h.id}` : "") !== hoverKey) canvas.queue_draw()
    }
    return false
  })

  canvas.connect("button-press-event", (_w, event) => {
    if (event.get_event_type() !== Gdk.EventType.BUTTON_PRESS) return true   // no double-clicks
    const button = event.get_button()[1]
    const [, x, y] = event.get_coords()
    if (button === 3) back()
    else if (button === 2) setOffset(0)
    else if (button === 1) {
      pressed = true
      dragging = false
      pressX = lastX = x
      pressY = lastY = y
    }
    return true
  })

  canvas.connect("button-release-event", (_w, event) => {
    if (event.get_button()[1] !== 1 || !pressed) return true
    pressed = false
    if (dragging) {
      dragging = false
      cacheValid = false   // rebuild the cache at the final angle
      canvas.queue_draw()
      return true
    }
    if (!scene || zoom !== zoomTarget) return true   // ignore clicks mid-zoom
    const [, x, y] = event.get_coords()
    const hit = hitAt(scene, x, y)
    if (zoom === 0) {
      if (hit?.kind === "planet") focusPlanet(hit.id)
    } else if (hit?.kind === "moon") {
      selectedMoon = selectedMoon === hit.id ? null : hit.id
      canvas.queue_draw()
    } else if (!hit) {
      back()
    }
    return true
  })

  // Scroll zooms the camera; Shift+scroll moves time (Ctrl for bigger steps).
  canvas.connect("scroll-event", (_w, event) => {
    const step = scrollStep(event)
    if (!step) return true
    const state = event.get_state()[1]
    const shift = (state & Gdk.ModifierType.SHIFT_MASK) !== 0
    const ctrl = (state & Gdk.ModifierType.CONTROL_MASK) !== 0
    const inPlanet = zoomTarget === 1
    if (shift) {
      // Up = forward. System: 5 days (Ctrl: a year). Planet: an hour (Ctrl: a day).
      const unit = inPlanet ? (ctrl ? 1 : 1 / 24) : (ctrl ? 365.25 : 5)
      setOffset(offsetDays - step * unit)
    } else {
      const f = Math.pow(1.12, -step)
      if (inPlanet) planetZoom = clamp(planetZoom * f, 0.6, 4)
      else sysZoom = clamp(sysZoom * f, 0.6, 8)
      invalidate()
    }
    return true
  })

  canvas.connect("draw", (_w, cr) => {
    const alloc = canvas.get_allocation()
    if (!scene || sceneDirty || scene.width !== alloc.width || scene.height !== alloc.height) {
      scene = buildScene()
      sceneDirty = false
      cacheValid = false
    }
    if (tickId || dragging) {
      // Camera in motion: the scene changes every frame, so skip the cache.
      renderScene(cr, scene)
    } else {
      ensureCache(scene.width, scene.height)
      if (!cacheValid) {
        const c = new cairo.Context(cache)
        c.setOperator(cairo.Operator.SOURCE)
        c.setSourceRGBA(0, 0, 0, 0)
        c.paint()
        c.setOperator(cairo.Operator.OVER)
        renderScene(c, scene)
        c.$dispose?.()
        cacheValid = true
      }
      cr.setSourceSurface(cache, 0, 0)
      cr.paint()
    }
    drawHover(cr, scene)
    return false
  })

  // Live update: recompute positions regularly while shown.
  GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
    if (canvas.get_mapped()) refresh()
    return GLib.SOURCE_CONTINUE
  })

  refresh()
  canvas.show_all()

  return (
    <box name="destination-overlay" expand hexpand vexpand>
      {canvas}
    </box>
  )
}
