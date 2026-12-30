// The day, the date and the time as part of the live wallpaper: a picture
// livewall lays over the scene, under its fog and under the rain glass behind
// the terminals (livewall --overlay), so it belongs to the wallpaper and is
// never drawn over a window. This writes that picture again when the minute
// turns: the day large in its own lettering, the date and the time small
// under it, top centre of the part of the screen the windows use (the rail
// takes a strip of one side, so that is not the middle of the screen).
// Only for the scenes in SCENES; for any other, or with the clock off, the
// picture is taken away. `ags request desk-clock [on|off]` (state.ts).
import GLib from "gi://GLib"
import cairo from "cairo"
import * as compositor from "./compositor"
import { deskClock } from "./state"
import { sceneOf, CLOCK_OVERLAY } from "./components/WallpaperLibrary"

const FACE = "Adwaita Sans"   // the date and the time
const DAY_FACE = "Anurati"
const hasAnurati = (() => {
  try {
    const [, out] = GLib.spawn_command_line_sync("fc-list : family")
    return /^Anurati/im.test(new TextDecoder().decode(out ?? new Uint8Array()))
  } catch { return false }
})()
// The ink for each scene that carries the clock: dark, for the pale fog over the knights.
const SCENES: Record<string, [number, number, number]> = {
  "templar": [0.03, 0.03, 0.04],
  "templar-blood": [0.36, 0.02, 0.04],
  "templar-destiny": [0.03, 0.03, 0.04],
}
// The day's lettering is the Anurati typeface when it is installed (free for
// personal use; put Anurati-Regular.otf in ~/.local/share/fonts and restart
// AGS). Until then it is drawn here, after that face: wide strokes with parts
// left out (an A whose bar is a dash on the baseline, an E of three bars, a D
// with no stem, a T with its stem at the left end). Only the letters the seven day names use. A letter is 1 high and
// `w` wide; p is its strokes: M move, L line, A / N an arc (centre, radius,
// from and to in degrees, and how far it is stretched sideways; N turns the
// other way), Z close.
type Op = [string, ...number[]]
const LETTERS: Record<string, { w: number, p: Op[], dash?: number[] }> = {
  S: { w: 0.73, p: [["N", 0.365, 0.25, 0.25, 335, 90, 1.46], ["A", 0.365, 0.75, 0.25, 270, 155, 1.46]] },
  U: { w: 0.88, p: [["M", 0, 0], ["L", 0, 0.56], ["N", 0.44, 0.56, 0.44, 180, 0], ["L", 0.88, 0]] },
  N: { w: 0.85, p: [["M", 0, 1], ["L", 0, 0], ["L", 0.85, 1], ["L", 0.85, 0]] },
  D: { w: 1.0, p: [["M", 0, 0], ["L", 0.5, 0], ["A", 0.5, 0.5, 0.5, 270, 90], ["L", 0, 1]] },
  A: { w: 1.0, p: [["M", 0, 1], ["L", 0.5, 0], ["L", 1.0, 1]], dash: [0.58, 0.77] },
  Y: { w: 1.08, p: [["M", 0, 0], ["L", 0.54, 0.52], ["L", 1.08, 0], ["M", 0.54, 0.52], ["L", 0.54, 1]] },
  M: { w: 1.1, p: [["M", 0, 1], ["L", 0, 0], ["L", 0.55, 0.62], ["L", 1.1, 0], ["L", 1.1, 1]] },
  O: { w: 1.0, p: [["A", 0.5, 0.5, 0.5, 0, 360], ["Z"]] },
  T: { w: 1.05, p: [["M", 0, 0], ["L", 1.05, 0], ["M", 0.075, 0], ["L", 0.075, 1]] },
  E: { w: 0.8, p: [["M", 0, 0], ["L", 0.8, 0], ["M", 0, 0.5], ["L", 0.8, 0.5], ["M", 0, 1], ["L", 0.8, 1]] },
  W: { w: 1.36, p: [["M", 0, 0], ["L", 0.34, 1], ["L", 0.68, 0.3], ["L", 1.02, 1], ["L", 1.36, 0]] },
  H: { w: 0.85, p: [["M", 0, 0], ["L", 0, 1], ["M", 0.85, 0], ["L", 0.85, 1], ["M", 0, 0.5], ["L", 0.85, 0.5]] },
  R: { w: 0.82, p: [["M", 0, 1], ["L", 0, 0], ["L", 0.57, 0], ["A", 0.57, 0.25, 0.25, 270, 90], ["L", 0, 0.5], ["M", 0.46, 0.5], ["L", 0.82, 1]] },
  F: { w: 0.76, p: [["M", 0, 1], ["L", 0, 0], ["L", 0.76, 0], ["M", 0, 0.5], ["L", 0.58, 0.5]] },
  I: { w: 0.0, p: [["M", 0, 0], ["L", 0, 1]] },
}
const STROKE = 0.15   // of the letter's height
const DASH = 0.12     // the A's dash, as thick as this

const LIVE = `${GLib.get_user_config_dir()}/awww/current-live.set`
const now = (fmt: string) => GLib.DateTime.new_now_local().format(fmt) ?? ""
const chosen = () => { try { return sceneOf(GLib.file_read_link(LIVE)) } catch { return "" } }

function write(scene: string) {
  const ink = SCENES[scene]
  // as large as the largest screen, so the letters are sharp on it
  const mons = compositor.getMonitors()
  const big = mons.reduce((a, m) => (m.width * m.height > a.width * a.height ? m : a), mons[0] ?? { width: 1920, height: 1080 } as any)
  const W = big.width, H = big.height, u = H / 1080
  const shift = Math.round(lean * (big.scale || 1))
  const surf = new cairo.ImageSurface(cairo.Format.ARGB32, W, H)
  const cr = new cairo.Context(surf)
  // A line centred on the screen, its baseline at y, letters `space` apart; made smaller if wider than `fit`.
  const line = (s: string, y: number, size: number, space: number, bold = false, fit = 640 * u, face = FACE) => {
    cr.selectFontFace(face, 0, bold ? 1 : 0)
    const measure = (k: number) => {
      cr.setFontSize(size * k)
      const adv = [...s].map((c) => cr.textExtents(c).xAdvance + space * k)
      return { adv, total: adv.reduce((a, b) => a + b, 0) - space * k }
    }
    let m = measure(1)
    if (m.total > fit) m = measure(fit / m.total)
    // centre the ink, not the letters' boxes: the blank a face leaves beside
    // its first and last letter is seldom the same on both sides
    const cs = [...s], a = cr.textExtents(cs[0]), z = cr.textExtents(cs[cs.length - 1])
    const blank = (z.xAdvance - z.xBearing - z.width) - a.xBearing
    let x = (W - m.total) / 2 + shift + blank / 2
    cr.setSourceRGBA(ink[0], ink[1], ink[2], 0.9)
    ;[...s].forEach((c, i) => { cr.moveTo(x, y); cr.showText(c); x += m.adv[i] })
  }
  // the day in its own letters: `high` tall, its top at `top`, made smaller if wider than `fit`
  const day = (s: string, top: number, high: number, space: number, fit = 720 * u) => {
    const letters = [...s].map((c) => LETTERS[c]).filter(Boolean)
    const wide = (h: number, sp: number) => letters.reduce((a, l) => a + l.w * h, 0) + sp * (letters.length - 1)
    const k = Math.min(1, fit / wide(high, space)), h = high * k, sp = space * k, rad = Math.PI / 180
    let x = (W - wide(h, sp)) / 2 + shift
    cr.setLineWidth(STROKE * h)
    cr.setLineCap(cairo.LineCap.BUTT)
    cr.setLineJoin(cairo.LineJoin.MITER)
    cr.setMiterLimit(1.6)
    cr.setSourceRGBA(ink[0], ink[1], ink[2], 0.9)
    for (const l of letters) {
      cr.newPath()
      for (const [op, a, b, c, d, e, wide = 1] of l.p) {
        if (op === "M") cr.moveTo(x + a * h, top + b * h)
        else if (op === "L") cr.lineTo(x + a * h, top + b * h)
        else if (op === "A" || op === "N") {
          cr.save()
          cr.translate(x + a * h, top + b * h)
          cr.scale(wide, 1)
          if (op === "A") cr.arc(0, 0, c * h, d * rad, e * rad)
          else cr.arcNegative(0, 0, c * h, d * rad, e * rad)
          cr.restore()
        } else if (op === "Z") cr.closePath()
      }
      cr.stroke()
      if (l.dash) {   // sits on the baseline, level with the feet of the legs
        cr.rectangle(x + l.dash[0] * h, top + h - DASH * h, (l.dash[1] - l.dash[0]) * h, DASH * h)
        cr.fill()
      }
      x += l.w * h + sp
    }
  }
  if (hasAnurati) line(now("%A").toUpperCase(), 214 * u, 96 * u, 26 * u, false, 720 * u, DAY_FACE)
  else day(now("%A").toUpperCase(), 132 * u, 82 * u, 30 * u)
  line(now("%-d %b %Y").toUpperCase(), 262 * u, 27 * u, 7 * u)
  line(`-${now("%H:%M")}-`, 300 * u, 23 * u, 5 * u)
  // a new file, renamed into place: livewall never reads half a picture
  const tmp = `${CLOCK_OVERLAY}.tmp`
  surf.writeToPNG(tmp)
  cr.$dispose()
  GLib.rename(tmp, CLOCK_OVERLAY)
}

// How far the middle of the windows' part of the screen is from the middle of
// the screen, in logical px: half of what the bars keep on the left, less half
// of what they keep on the right. Asked of Hyprland now and then, as a bar
// look can change it.
let lean = 0
function measureLean() {
  compositor.hyprJson("monitors").then((mons: any[]) => {
    const big = (mons ?? []).reduce((a: any, m: any) => (!a || m.width * m.height > a.width * a.height ? m : a), null)
    const r = big?.reserved   // left, top, right, bottom
    const v = Array.isArray(r) ? (r[0] - r[2]) / 2 : 0
    if (v !== lean) { lean = v; refresh() }
  }).catch(() => {})
}

let shown = ""
function refresh() {
  const scene = deskClock.get() ? chosen() : ""
  const key = SCENES[scene] ? `${scene} ${now("%Y%m%d%H%M")} ${lean}` : ""
  if (key === shown) return
  shown = key
  try {
    if (key) write(scene)
    else GLib.unlink(CLOCK_OVERLAY)
  } catch (e) { console.error("desk clock:", e) }
}

export function startDeskClock() {
  refresh()
  measureLean()
  let tick = 0
  GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
    refresh()
    if (++tick < 5 || tick % 10 === 0) measureLean()   // often at first: the bars go up after this starts
    return GLib.SOURCE_CONTINUE
  })
  deskClock.subscribe(refresh)
}
