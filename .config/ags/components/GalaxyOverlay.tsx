import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import GLib from "gi://GLib"
import cairo from "cairo"
import { paletteOf, type Palette, type RGB } from "../colors"
import {
  solarSystem, moonsOf, spacecraft, orbitPath, aphelion, planeBasis, LIGHT_MINUTES_PER_AU,
  type PlanetState, type MoonState, type CraftState, type Vec3,
} from "../ephemeris"
import { STARS } from "../stars"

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
// Rendering: the whole scene is drawn once into an offscreen image and only
// rebuilt when something in it changes (positions, camera, size, theme); hover
// effects are drawn on top of that image, and pointer motion only repaints when
// the hovered object changes. While the camera is moving the scene is drawn
// straight to the window instead, driven by the frame clock.

const DEG = Math.PI / 180
const FONT = "JetBrainsMono Nerd Font"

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

interface Label { x: number, y: number, text: string }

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
  function textW(text: string, size: number, bold: boolean): number {
    const key = `${bold ? 1 : 0}|${size}|${text}`
    let w = widthCache.get(key)
    if (w === undefined) {
      measureCr.selectFontFace(FONT, cairo.FontSlant.NORMAL, bold ? cairo.FontWeight.BOLD : cairo.FontWeight.NORMAL)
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
      c = mix(hexRGB(BODY_COLOR[id] ?? DEFAULT_COLOR), P.bg_lighter, 0.12)
      colorCache.set(id, c)
    }
    return c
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
        discRect(sun.x, sun.y, sun.r),
        ...bodies.map(b => discRect(b.d.x, b.d.y, b.d.r)),
        ...probes.map(b => discRect(b.d.x, b.d.y, b.d.r * 1.4)),
      ]
      bodies.forEach(b => sysLabels.set(b.p.id, placeLabel(b.p.name.toUpperCase(), b.d, cx, labelSize, taken)))
      probes.forEach(b => sysLabels.set(b.c.id, placeLabel(b.c.name.toUpperCase(), { ...b.d, r: b.d.r * 1.4 }, cx, labelSize, taken)))
    }
    const moonLabels = new Map<string, Label>()
    if (focus) {
      const fx = focus.d.x
      const taken: Rect[] = [discRect(focus.d.x, focus.d.y, focus.d.r), ...moonRings.map(b => discRect(b.d.x, b.d.y, b.d.r))]
      moonRings.forEach(b => moonLabels.set(b.m.id, placeLabel(b.m.name.toUpperCase(), b.d, fx, labelSize, taken)))
    }

    return {
      width, height, cx, cy, minDim, e, rot, sun, bodies, probes, equinox: { x: eq.x, y: eq.y },
      focus, moonRings, hits, sysLabels, moonLabels, labelSize, infoSize,
    }
  }

  // Name beside a body. Tries the side away from the centre, then toward it,
  // then below and above, taking the first spot that overlaps nothing in
  // `taken`, and records where it went.
  function placeLabel(text: string, d: Disc, cx: number, size: number, taken: Rect[]): Label {
    const w = textW(text, size, false)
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
    return { x: free[0], y: free[1], text }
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

  function text(cr: any, s: string, x: number, y: number, size: number, bold: boolean, c: RGB, a = 1) {
    cr.selectFontFace(FONT, cairo.FontSlant.NORMAL, bold ? cairo.FontWeight.BOLD : cairo.FontWeight.NORMAL)
    cr.setFontSize(size)
    src(cr, c, a)
    cr.moveTo(x, y)
    cr.showText(s)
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

    src(cr, mix(base, NIGHT, 0.45))
    cr.setLineWidth(1)
    cr.arc(d.x, d.y, d.r, 0, 2 * Math.PI)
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
      src(cr, mix(hexRGB(band.c), P.bg_lighter, 0.12))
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
    const color = mix(hexRGB(ring.color), P.bg_lighter, 0.12)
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
      src(cr, st.c, st.a)
      cr.arc(x, y, st.r, 0, 2 * Math.PI)
      cr.fill()
    }
  }

  function drawSystem(cr: any, S: Scene) {
    // Orbits, dashed for dwarf planets.
    cr.setLineWidth(1.2)
    for (const b of S.bodies) {
      src(cr, P.accent, 0.28)
      if (b.p.kind === "dwarf") cr.setDash([4, 5], 0)
      poly(cr, b.path, true)
      cr.stroke()
      cr.setDash([], 0)
    }

    // Sun: solid disc.
    const sunColor = bodyColor("sun")
    src(cr, sunColor)
    cr.arc(S.sun.x, S.sun.y, S.sun.r, 0, 2 * Math.PI)
    cr.fill()
    src(cr, mix(sunColor, NIGHT, 0.3))
    cr.setLineWidth(1)
    cr.arc(S.sun.x, S.sun.y, S.sun.r, 0, 2 * Math.PI)
    cr.stroke()

    // Bodies, far to near. The one being focused is drawn by the planet layer.
    const order = [...S.bodies].sort((a, b) => b.d.depth - a.d.depth)
    for (const b of order) {
      if (S.focus && b.p.id === S.focus.p.id) continue
      drawBody(cr, S.rot, b.p.id, b.d, b.light)
    }

    // Probes: a dashed line out from the system's edge to a diamond.
    for (const b of S.probes) {
      src(cr, P.fg_dim, 0.5)
      cr.setLineWidth(1.2)
      cr.setDash([3, 4], 0)
      poly(cr, [b.from, { x: b.d.x, y: b.d.y }], false)
      cr.stroke()
      cr.setDash([], 0)
      drawDiamond(cr, b.d, false)
    }

    // Longitude 0 (the March equinox direction), to read the angles off.
    text(cr, "0°", S.equinox.x - textW("0°", S.labelSize, false) / 2, S.equinox.y + S.labelSize * 0.35,
      S.labelSize, false, P.fg_dim, 0.8)

    for (const l of S.sysLabels.values()) text(cr, l.text, l.x, l.y, S.labelSize, false, P.fg_dim)
  }

  function drawPlanetLayer(cr: any, S: Scene) {
    const F = S.focus!
    const ringColor = () => src(cr, P.accent, 0.3)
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

    for (const l of S.moonLabels.values()) text(cr, l.text, l.x, l.y, S.labelSize, false, P.fg_dim)

    if (S.moonRings.length === 0) {
      const t = MOONS_NOT_TRACKED.has(F.p.id) ? "HAS MOONS, BUT NONE IN JPL'S DATA" : "NO MOONS"
      text(cr, t, F.d.x - textW(t, S.labelSize, false) / 2, F.d.y + F.d.r + S.labelSize * 2.5, S.labelSize, false, P.fg_dim)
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
      ? "CLICK A MOON  ·  DRAG TO ROTATE  ·  SCROLL TO ZOOM  ·  SHIFT+SCROLL: TIME (+CTRL FASTER)  ·  HOME: NOW  ·  ESC: BACK"
      : "CLICK A BODY TO FOCUS  ·  DRAG TO ROTATE  ·  SCROLL TO ZOOM  ·  SHIFT+SCROLL: TIME (+CTRL FASTER)  ·  HOME: NOW  ·  R: RESET VIEW"
    const size = S.labelSize
    text(cr, line1, S.cx - textW(line1, size, false) / 2, S.height - size * 2.8, size, false, P.fg_dim, 0.9)
    text(cr, line2, S.cx - textW(line2, size, false) / 2, S.height - size * 1.2, size, false, P.fg_dim, 0.6)
  }

  // The whole scene except hover effects.
  function renderScene(cr: any, S: Scene) {
    A = 1
    src(cr, mix(P.bg_dark, NIGHT, 0.55), 0.97)
    cr.paint()
    drawStars(cr, S)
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
    const w = Math.max(...lines.map((l, i) => textW(l, size, i === 0)))
    return { w: Math.ceil(w + pad * 2), h: Math.ceil(size * 1.5 * lines.length + pad * 1.4) }
  }

  // Solid panel with a 1px outline; first line is the title.
  function paintPanel(cr: any, lines: string[], x: number, y: number, box: { w: number, h: number }, size: number) {
    const pad = size * 0.8
    const bx = Math.round(x) + 0.5
    const by = Math.round(y) + 0.5
    src(cr, P.bg_dark)
    cr.rectangle(bx, by, box.w, box.h)
    cr.fill()
    src(cr, P.accent)
    cr.setLineWidth(1)
    cr.rectangle(bx, by, box.w, box.h)
    cr.stroke()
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
    const hover = hitAt(S, mouseX, mouseY)
    hoverKey = hover ? `${hover.kind}:${hover.id}` : ""

    if (S.e === 0 && hover) {
      if (hover.kind === "sun") {
        drawHoverSquares(cr, hover.x, hover.y, hover.r + 15, 8)
        const earth = planets.find(p => p.id === "earth")
        drawPanelNear(cr, S, ["SUN", ...(earth ? [`Earth   ${earth.sunDist.toFixed(3)} AU  ·  ${formatLightTime(earth.sunDist)}`] : [])], hover)
      } else if (hover.kind === "planet") {
        const b = S.bodies.find(x => x.p.id === hover.id)!
        src(cr, P.accent, 0.95)
        cr.setLineWidth(2)
        poly(cr, b.path, true)
        cr.stroke()
        drawBody(cr, S.rot, b.p.id, b.d, b.light)
        src(cr, P.accent)
        cr.setLineWidth(2)
        cr.arc(b.d.x, b.d.y, b.d.r + 1, 0, 2 * Math.PI)
        cr.stroke()
        drawHoverSquares(cr, b.d.x, b.d.y, b.d.r + 12, 6)
        const l = S.sysLabels.get(b.p.id)
        if (l) text(cr, l.text, l.x, l.y, S.labelSize, true, P.fg_bright)
        drawPanelNear(cr, S, planetLines(b.p), hover)
      } else if (hover.kind === "craft") {
        const b = S.probes.find(x => x.c.id === hover.id)!
        drawDiamond(cr, b.d, true)
        drawHoverSquares(cr, b.d.x, b.d.y, b.d.r * 1.4 + 12, 6)
        const l = S.sysLabels.get(b.c.id)
        if (l) text(cr, l.text, l.x, l.y, S.labelSize, true, P.fg_bright)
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
    src(cr, P.accent, 0.95)
    cr.setLineWidth(2)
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
    if (l) text(cr, l.text, l.x, l.y, S.labelSize, true, P.fg_bright)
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
    let step = 0
    const [, dir] = event.get_scroll_direction()
    if (dir === Gdk.ScrollDirection.UP) step = -1
    else if (dir === Gdk.ScrollDirection.DOWN) step = 1
    else if (dir === Gdk.ScrollDirection.SMOOTH) {
      const [, dx, dy] = event.get_scroll_deltas()
      step = dy || dx
    }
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
