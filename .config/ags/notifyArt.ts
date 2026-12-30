// How a notification card is drawn (components/Notifications.tsx puts the text
// and buttons on top). Each look is code, not a picture: it is drawn to the
// card's size, from the notification's level.
//
//   stained   a leaded window: a glowing medallion holding the icon, rings of
//             curved pieces spreading from it, black lead between them and
//             one lead line round the edge. Still glass: the desktop shows
//             through, frosted (the "notifications" layer rule, hypr/rules.lua).
//   kitt      a K.I.T.T. dashboard panel: black, a lit edge, the scanner
//             sweeping along the bottom and the voice box at the right. Both
//             move for a few seconds when the notification arrives, then rest.
//   sigil     Leviathan: a black panel between gold bands of teeth, a fine
//             seal holding the icon, the title in wide capitals. Still.
import cairo from "cairo"
import { stain, glassGrey, glassGothic, foil, BLACKLETTER } from "./glassTone"
import * as levi from "./leviArt"
import Gdk from "gi://Gdk?version=3.0"
import GLib from "gi://GLib"

export type Level = "low" | "normal" | "reminder" | "deadline"
export type LookName = "stained" | "kitt" | "sigil"

export interface CardArt {
  level: Level
  seed: number            // fixes a stained card's pattern
  pix: any | null         // the icon (GdkPixbuf), drawn by the look in its own place
  born: number            // monotonic seconds when the card appeared
  entrance?: EntranceName // how the card arrives, if not plainly (stained look)
}

// How a stained card can arrive. Each is a path onto the screen (`at`: where
// the card is, off its place, `age` seconds after it appeared) and gold on the
// glass while `shines` seconds pass (drawn in the stained look's paint).
//   stone        falls like a block of stone, lands hard, and a bar of gold
//                light crosses the glass
//   divine       comes down slowly, gold rays turning out of the rose
export type EntranceName = "stone" | "divine"
export const ENTRANCES: Record<EntranceName, { lasts: number, shines: number, at(age: number, h: number, edge: number): [number, number] }> = {
  stone: {
    lasts: 1.0, shines: 2.0,
    at(age, h) {
      const fall = 0.24
      if (age < fall) return [0, -(h + 60) * (1 - (age / fall) ** 2)]
      const b = age - fall
      return [5 * Math.sin(b * 75) * Math.exp(-b * 9), -18 * Math.abs(Math.sin((Math.PI * b) / 0.18)) * Math.exp(-b * 7)]
    },
  },
  divine: {
    lasts: 1.3, shines: 3.6,
    at(age, h) { return [0, -(h + 60) * (1 - Math.min(1, age / 1.3)) ** 3] },
  },
}
const GOLD: [number, number, number] = [1, 0.8, 0.28], GOLD_HOT: [number, number, number] = [1, 0.94, 0.62]

export interface Look {
  left: number            // room the look keeps beside the text, px
  right: number
  top: number
  bottom: number
  minHeight: number
  moves: number           // seconds the look animates after arrival (0 = still)
  markup(level: Level, title: string, body: string): string
  paint(cr: any, w: number, h: number, art: CardArt): void
  shine?(cr: any, w: number, h: number, art: CardArt): void   // what an arriving card adds over paint, frame by frame
}

export const CARD_WIDTH = 420
// Every popup card is this tall, whatever it says: text that does not fit is
// cut with an ellipsis (the Clerestory shows it whole).
export const CARD_HEIGHT = 108   // the title, two lines of body; or two lines and a row of buttons
export const nowSeconds = () => GLib.get_monotonic_time() / 1e6

function rng(seed: number) {   // mulberry32
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function hsv(h: number, s: number, v: number): [number, number, number] {
  h = ((h % 360) + 360) % 360; s = Math.min(1, Math.max(0, s)); v = Math.min(1, Math.max(0, v))
  ;[s, v] = stain(h, s, v)
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [r + m, g + m, b + m]
}
function roundRect(cr: any, x: number, y: number, w: number, h: number, r: number) {
  cr.newSubPath()
  cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0)
  cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2)
  cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI)
  cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI)
  cr.closePath()
}
function icon(cr: any, pix: any, x: number, y: number, size: number) {
  if (!pix) return
  cr.save()
  cr.translate(x, y)
  cr.scale(size / pix.get_width(), size / pix.get_height())
  Gdk.cairo_set_source_pixbuf(cr, pix, 0, 0)
  cr.paint()
  cr.restore()
}
const hex = (c: number[]) => "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")

// ── stained glass ───────────────────────────────────────────────────────────
// field: the glass of the window; accent: the medallion and its ring.
// Hues in degrees.
const GLASS: Record<Level, { field: number, spread: number, fs: number, accent: number, as: number, pale: number, dim?: boolean }> = {
  normal:   { field: 203, spread: 16, fs: 0.86, accent: 27,  as: 0.90, pale: 52 },
  reminder: { field: 40,  spread: 11, fs: 0.90, accent: 208, as: 0.80, pale: 55 },
  deadline: { field: 353, spread: 9,  fs: 0.92, accent: 41,  as: 0.92, pale: 30 },
  low:      { field: 212, spread: 10, fs: 0.14, accent: 40,  as: 0.30, pale: 50, dim: true },
}
const BAND = 2, MED = 29, RING = 8, STEP = 30, GLASS_ICON = 38, GLASS_ALPHA = 0.5
const GLASS_CX = 21 + MED + RING   // the medallion's centre, from the card's left edge

interface Piece { r0: number, r1: number, a0: number, a1: number, rgb: [number, number, number] }
const fields = new Map<string, Piece[]>()   // a card's pieces, by seed and size
// Grey glass (a theme's look.stain, glassTone.ts) tells the levels apart by
// thin red rings round the medallion: its own ring for a normal card, one more
// outside it for a reminder, two more for a deadline, none for a low one.
const RED_RINGS: Record<Level, number> = { low: 0, normal: 1, reminder: 2, deadline: 3 }
const MORE = 6   // how wide each ring after the first is
const NOSE = 22  // how far the pointed left end pushes the medallion in (Gothic tracery)
const RIM = 6    // how wide the rose window's outer ring is
const ROSE = 71  // how far the rose window reaches from the medallion's centre (Gothic tracery)

// The window is the same above and below the medallion: a colour belongs to a
// ring and to how far round from the axis the piece sits.
function glassField(level: Level, seed: number, w: number, h: number): Piece[] {
  const key = `${glassGrey() ? "grey" : ""}${level}:${seed}:${w}x${h}`
  const had = fields.get(key)
  if (had) return had
  const L = GLASS[glassGrey() && level !== "low" ? "normal" : level], out: Piece[] = [], tones = new Map<number, number[]>()
  const tone = (k: number) => {
    let t = tones.get(k)
    if (!t) { const r = rng(seed * 7919 + k); t = [r(), r(), r(), r()]; tones.set(k, t) }
    return t
  }
  const reach = Math.hypot(w - GLASS_CX, h / 2) + STEP
  for (let k = 0, r0 = MED + RING; r0 < reach; k++, r0 += STEP) {
    const r1 = r0 + STEP, n = 2 * Math.max(3, Math.round((Math.PI * (r0 + r1) / 2) / 40))
    const turn = (k % 2) * (Math.PI / n)   // each ring's joints sit between the last ring's
    for (let i = 0; i < n; i++) {
      const a0 = turn + (2 * Math.PI * i) / n, a1 = turn + (2 * Math.PI * (i + 1)) / n
      const mid = (a0 + a1) / 2, fromAxis = Math.round(Math.abs(Math.atan2(Math.sin(mid), Math.cos(mid))) * 1000)
      const [t0, t1, t2, t3] = tone(k * 100003 + fromAxis)
      const far = Math.min(1, r0 / 330)   // light: brightest by the medallion
      const v = (1.0 - 0.52 * far) * (0.8 + 0.2 * t1)
      const rgb = t0 < 0.09 ? hsv(L.pale, 0.34 * (L.dim ? 0.4 : 1), v + 0.12)
        : t0 < 0.15 ? hsv(L.accent + (t2 - 0.5) * 14, L.as, v + 0.05)
        : hsv(L.field + (t2 - 0.5) * 2 * L.spread + 14 * far, L.fs * (0.82 + 0.18 * far) * (0.85 + 0.15 * t3), v)
      out.push({ r0, r1, a0, a1, rgb })
    }
  }
  if (fields.size > 64) fields.clear()
  fields.set(key, out)
  return out
}

// The card's edge: rounded, or in Gothic tracery a window on its side, pointed at the left, where the medallion is.
function cardEdge(cr: any, w: number, h: number, gothic: boolean) {
  if (!gothic) return roundRect(cr, BAND, BAND, w - 2 * BAND, h - 2 * BAND, 15)
  const x0 = BAND, y0 = BAND, x1 = w - BAND, y1 = h - BAND, cy = h / 2, p = Math.min(60, w * 0.15), r = 12
  cr.newPath()
  cr.moveTo(x0 + p, y0)
  cr.arc(x1 - r, y0 + r, r, -Math.PI / 2, 0)
  cr.arc(x1 - r, y1 - r, r, 0, Math.PI / 2)
  cr.lineTo(x0 + p, y1)
  cr.curveTo(x0 + p * 0.45, y1, x0 + p * 0.12, cy + (y1 - y0) * 0.22, x0, cy)
  cr.curveTo(x0 + p * 0.12, cy - (y1 - y0) * 0.22, x0 + p * 0.45, y0, x0 + p, y0)
  cr.closePath()
}

const stained: Look = {
  // room for the outer rings; in Gothic tracery, for the pointed end and the rose window
  get left() { return glassGothic() ? GLASS_CX + NOSE + ROSE + 16 : GLASS_CX + MED + RING + 16 + (glassGrey() ? 2 * MORE : 0) },
  right: BAND + 12,
  top: BAND + 12,
  bottom: BAND + 12,
  minHeight: 2 * (BAND + 8 + MED + RING),
  moves: 0,
  markup: (level, title, body) => {
    const fg = level === "low" ? "#d1d1d1" : "#ffffff"
    const head = glassGothic() ? `<span font_family="${BLACKLETTER}" size="x-large">${title}</span>` : `<b>${title}</b>`
    return `<span foreground="${fg}">${head}${body ? "\n" + body : ""}</span>`
  },
  paint(cr, w, h, art) {
    const gothic = glassGothic()
    const L = GLASS[gothic && glassGrey() && art.level !== "low" ? "normal" : art.level], cx = GLASS_CX + (gothic ? NOSE : 0), cy = h / 2
    const pieces = gothic ? [] : glassField(art.level, art.seed, w, h)
    const outline = () => cardEdge(cr, w, h, gothic)
    const piece = (rgb: number[], a: number, width: number) => { cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], a); cr.fillPreserve(); lead(width) }
    const sector = (p: { r0: number, r1: number, a0: number, a1: number }) => {
      cr.newSubPath()
      cr.arc(cx, cy, p.r1, p.a0, p.a1)
      cr.arcNegative(cx, cy, p.r0, p.a1, p.a0)
      cr.closePath()
    }
    const lead = (width: number) => { cr.setLineWidth(width); cr.setSourceRGBA(0.02, 0.02, 0.03, 1); cr.stroke() }
    const glow = (x: number, y: number, r: number) => {
      const g = new cairo.RadialGradient(x, y, 0, x, y, r)
      const hot = hsv(L.accent + 18, L.as * 0.35, 1), mid = hsv(L.accent, L.as, 1), rim = hsv(L.accent - 8, L.as, 0.55)
      g.addColorStopRGBA(0, hot[0], hot[1], hot[2], 0.95)
      g.addColorStopRGBA(0.55, mid[0], mid[1], mid[2], 0.88)
      g.addColorStopRGBA(1, rim[0], rim[1], rim[2], 0.85)
      cr.setSource(g)
    }
    cr.save()
    cr.setLineJoin(cairo.LineJoin.ROUND)
    // the window itself: glass to the edge, inside one lead line
    outline()
    cr.clip()
    const reds = glassGrey() ? RED_RINGS[art.level] : 0
    if (gothic) {
      cr.setSourceRGBA(0.03, 0.03, 0.035, 0.62)   // stone between the lights
      cr.paint()
      // an arcade: a row of small lancets, glazed in quarries, behind the words
      const aw = 46, gap = 5, dw = aw / 2, dh = 21, r = rng(art.seed * 31 + 7)
      const arch = (ax: number) => {
        const top = BAND + 5, rise = 35, ac = ax + aw / 2
        cr.newPath()
        cr.moveTo(ax, h + 20); cr.lineTo(ax, top + rise)
        cr.curveTo(ax, top + rise * 0.45, ac - aw * 0.22, top + rise * 0.13, ac, top)
        cr.curveTo(ac + aw * 0.22, top + rise * 0.13, ax + aw, top + rise * 0.45, ax + aw, top + rise)
        cr.lineTo(ax + aw, h + 20); cr.closePath()
      }
      const first = cx + ROSE + 10, count = Math.max(1, Math.floor((w - BAND - first + gap) / (aw + gap)))
      const middle = first + Math.floor((count - 1) / 2) * (aw + gap)   // this lancet bears a cross
      for (let ax = first; ax < w; ax += aw + gap) {
        const v = 0.64 - 0.34 * Math.min(1, (ax - cx) / 330)
        cr.save()
        arch(ax); cr.clip()
        for (let row = 0, y = BAND - dh; y < h + dh; row++, y += dh / 2)
          for (let col = -1; col < 3; col++) {
            const x = ax + col * dw + (row % 2 ? dw / 2 : 0), t = r(), t2 = r(), t3 = r()
            cr.newPath()
            cr.moveTo(x + dw / 2, y); cr.lineTo(x + dw, y + dh / 2); cr.lineTo(x + dw / 2, y + dh); cr.lineTo(x, y + dh / 2); cr.closePath()
            piece(t < 0.08 ? hsv(L.pale, 0.3, v + 0.1) : hsv(L.field + (t2 - 0.5) * 2 * L.spread, L.fs, v * (0.76 + 0.3 * t3)), GLASS_ALPHA + 0.1, 1.5)
          }
        if (ax === middle) {
          // glass like the panes round it: as see-through, and as dim this far from the medallion
          const mx = ax + aw / 2, bar = 8, arm = 0.4 * h, red = hsv(L.pale, 0.25, v + 0.14), a = GLASS_ALPHA + 0.1   // pale glass, not red, as faded as the panes
          cr.newPath(); cr.rectangle(mx - bar / 2, BAND + 14, bar, h); piece(red, a, 1.8)
          cr.newPath(); cr.rectangle(ax + 5, arm - bar / 2, aw - 10, bar); piece(red, a, 1.8)
          cr.newPath(); cr.rectangle(mx - bar / 2, arm - bar / 2, bar, bar); piece(hsv(L.pale, 0.25, v + 0.2), a, 1.8)
        }
        cr.restore()
        arch(ax); lead(3)
      }
      // the rose window: petals round the medallion, a small light in each gap
      const n = 12, r0 = MED + RING + Math.max(0, reds - 1) * MORE + 2, r1 = ROSE - RIM - 15, wd = (Math.PI / n) * 0.86
      cr.newPath(); cr.arc(cx, cy, ROSE, 0, 2 * Math.PI)
      piece(hsv(L.field, L.fs * 0.5, 0.2), 0.92, 3)
      const at = (rr: number, a: number): [number, number] => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)]
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n, tip = at(r1 + (ROSE - RIM - r1) * 0.95, a)
        cr.newPath()
        cr.moveTo(...at(r0, a - wd)); cr.lineTo(...at(r1, a - wd))
        cr.curveTo(...at(r1 + 9, a - wd), ...tip, ...tip)
        cr.curveTo(...tip, ...at(r1 + 9, a + wd), ...at(r1, a + wd))
        cr.lineTo(...at(r0, a + wd)); cr.closePath()
        piece(hsv(L.field + (i % 2 ? 6 : -6), L.fs, i % 2 ? 0.62 : 0.5), 0.9, 1.8)
        cr.newPath(); cr.arc(...at(ROSE - RIM - 6.5, a + Math.PI / n), 3.5, 0, 2 * Math.PI)
        piece(glassGrey() ? hsv(356, 0.92, 0.95) : hsv(L.accent, L.as, 1), 0.95, 1.5)
      }
      for (let i = 0; i < n; i++) {   // the rim: pale glass closing the rose on the side of the words only
        sector({ r0: ROSE - RIM, r1: ROSE, a0: -Math.PI / 2 + (Math.PI * i) / n, a1: -Math.PI / 2 + (Math.PI * (i + 1)) / n })
        piece(hsv(L.pale, 0.25, i % 2 ? 0.92 : 0.76), 0.95, 1.8)
      }
      cr.newPath(); cr.arc(cx, cy, ROSE, 0, 2 * Math.PI); lead(3)
    }
    for (const p of pieces) {
      sector(p)
      cr.setSourceRGBA(p.rgb[0], p.rgb[1], p.rgb[2], GLASS_ALPHA)
      cr.fill()
    }
    const light = new cairo.RadialGradient(cx, cy, MED, cx, cy, 210)   // light spilling from the medallion
    light.addColorStopRGBA(0, 1, 1, 1, 0.12)
    light.addColorStopRGBA(1, 1, 1, 1, 0)
    cr.setSource(light)
    if (!gothic) cr.paint()
    for (const p of pieces) { sector(p); lead(2.3) }

    for (let j = reds - 1; j >= 1; j--) {   // the rings outside the medallion's own, joints between the last ring's
      const m = 12 + 4 * j, r0 = MED + RING + (j - 1) * MORE, turn = (j % 2) * (Math.PI / m)
      for (let i = 0; i < m; i++) {
        const c = hsv(356 + (i % 2 ? 3 : -3), 0.92, i % 2 ? 1 : 0.8)
        sector({ r0, r1: r0 + MORE, a0: turn + (2 * Math.PI * i) / m, a1: turn + (2 * Math.PI * (i + 1)) / m })
        cr.setSourceRGBA(c[0], c[1], c[2], 0.9)
        cr.fillPreserve()
        lead(2)
      }
    }
    const n = 12   // the ring round the medallion
    for (let i = 0; i < n; i++) {
      const c = glassGrey() && RED_RINGS[art.level] > 0 ? hsv(356 + (i % 2 ? 3 : -3), 0.92, i % 2 ? 1 : 0.8)
        : hsv(L.accent + (i % 2 ? 10 : -6), L.as, i % 2 ? 1 : 0.82)
      sector({ r0: MED, r1: MED + RING, a0: (2 * Math.PI * i) / n, a1: (2 * Math.PI * (i + 1)) / n })
      cr.setSourceRGBA(c[0], c[1], c[2], 0.9)
      cr.fillPreserve()
      lead(2)
    }
    cr.newPath()
    cr.arc(cx, cy, MED, 0, 2 * Math.PI)
    if (gothic) {
      // a dark eye; with no icon to hold, a quatrefoil with a cross pattée at its heart
      piece(hsv(212, 0.8, 0.16), 0.95, 2.6)
      if (!art.pix) {
        foil(cr, cx, cy, MED - 3, 4, Math.PI / 4, 0.7)
        piece(hsv(L.pale, 0.2, 0.86), 0.95, 2)
        const s = MED * 0.42, red = hsv(356, 0.92, 0.9)
        cr.setSourceRGBA(red[0], red[1], red[2], 1)
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2, c = Math.cos(a), sn = Math.sin(a)
          cr.newPath()
          cr.moveTo(cx, cy)
          cr.lineTo(cx + s * c - s * 0.42 * sn, cy + s * sn + s * 0.42 * c)
          cr.lineTo(cx + s * c + s * 0.42 * sn, cy + s * sn - s * 0.42 * c)
          cr.closePath()
          cr.fill()
        }
      }
    } else {
      glow(cx, cy, MED)
      cr.fillPreserve()
      lead(2.6)
    }

    cr.resetClip()
    outline()
    lead(3)
    icon(cr, art.pix, cx - GLASS_ICON / 2, cy - GLASS_ICON / 2, GLASS_ICON)
    cr.restore()
  },
  // The gold an arriving card shines with, over the card as paint left it. It
  // is all that changes from frame to frame, so the card itself is painted
  // once and kept (components/Notifications.tsx): painting every piece of
  // glass again for each frame cost most of a processor core.
  shine(cr, w, h, art) {
    const gothic = glassGothic(), cx = GLASS_CX + (gothic ? NOSE : 0), cy = h / 2
    const reds = glassGrey() ? RED_RINGS[art.level] : 0
    const outline = () => cardEdge(cr, w, h, gothic)
    cr.save()
    cr.setLineJoin(cairo.LineJoin.ROUND)
    outline()
    cr.clip()
    // gold on the glass as the card arrives; every shape has a hard edge
    const how = art.entrance, age = nowSeconds() - art.born
    if (how && age < ENTRANCES[how].shines) {
      const gold = (c: number[], a: number) => cr.setSourceRGBA(c[0], c[1], c[2], Math.max(0, Math.min(1, a)))
      const fade = (from: number, to: number) => 1 - Math.max(0, Math.min(1, (age - from) / (to - from)))   // 1 until `from`, 0 at `to`
      const medal = MED + RING + Math.max(0, reds - 1) * MORE
      if (how === "stone" && age > 0.24) {
        // the bar of light, slanted, from the pointed end to the far one
        const p = (age - 0.3) / 0.85, x = -90 + (w + 180) * p, slant = h * 0.45
        const bar = (x0: number, wide: number) => { cr.newPath(); cr.moveTo(x0 + slant, 0); cr.lineTo(x0 + slant + wide, 0); cr.lineTo(x0 + wide, h); cr.lineTo(x0, h); cr.closePath() }
        if (p > 0 && p < 1) {
          bar(x, 58); gold(GOLD, 0.42); cr.fill()
          bar(x + 58, 7); gold(GOLD_HOT, 0.9); cr.fill()
          bar(x - 22, 9); gold(GOLD, 0.3); cr.fill()
        }
        outline(); cr.setLineWidth(5); gold(GOLD, 0.95 * fade(0.9, 2.0)); cr.stroke()
      }
      if (how === "divine") {
        const a = Math.min(1, age / 0.6) * fade(2.4, 3.6), turn = age * 0.22, n = 14
        for (let i = 0; i < n; i++) {   // rays out of the rose, every other one longer
          const a0 = turn + (2 * Math.PI * i) / n, wd = (Math.PI / n) * 0.42, far = i % 2 ? w * 0.55 : w * 1.1
          cr.newPath()
          cr.moveTo(cx + medal * Math.cos(a0 - wd), cy + medal * Math.sin(a0 - wd))
          cr.lineTo(cx + far * Math.cos(a0 - wd * 0.5), cy + far * Math.sin(a0 - wd * 0.5))
          cr.lineTo(cx + far * Math.cos(a0 + wd * 0.5), cy + far * Math.sin(a0 + wd * 0.5))
          cr.lineTo(cx + medal * Math.cos(a0 + wd), cy + medal * Math.sin(a0 + wd))
          cr.closePath()
          gold(i % 2 ? GOLD : GOLD_HOT, (i % 2 ? 0.3 : 0.4) * a); cr.fill()
        }
        cr.newPath(); cr.arc(cx, cy, medal, 0, 2 * Math.PI); cr.arcNegative(cx, cy, MED, 2 * Math.PI, 0)   // the rings, gold
        gold(GOLD, 0.85 * a); cr.fill()
        cr.newPath(); cr.arc(cx, cy, MED, 0, 2 * Math.PI); gold(GOLD_HOT, 0.5 * a); cr.fill()
        outline(); cr.setLineWidth(5); gold(GOLD, 0.9 * a); cr.stroke()
      }
    }

    cr.restore()
  },
}

// ── K.I.T.T. ────────────────────────────────────────────────────────────────
const DASH: Record<Level, { rgb: [number, number, number], body: number, sweep: number, panel: [number, number, number], heavy?: boolean }> = {
  low:      { rgb: [0.62, 0.10, 0.12], body: 0.62, sweep: 3.4, panel: [0.02, 0.02, 0.02] },
  normal:   { rgb: [1.00, 0.10, 0.14], body: 0.90, sweep: 2.2, panel: [0.02, 0.02, 0.02] },
  reminder: { rgb: [1.00, 0.74, 0.10], body: 0.92, sweep: 2.2, panel: [0.03, 0.025, 0.01] },
  deadline: { rgb: [1.00, 0.10, 0.14], body: 1.00, sweep: 1.1, panel: [0.26, 0.0, 0.03], heavy: true },
}
const PAD = 16, BEZEL = 52, DASH_ICON = 38, VOICE = 39, SCAN = 5, SPEAK = 3.2, MOVES = 8

const kitt: Look = {
  left: PAD + BEZEL + 16,
  right: PAD + VOICE + 14,
  top: 14,
  bottom: 14 + SCAN + 12,
  minHeight: BEZEL + 2 * 14 + SCAN + 12,
  moves: MOVES,
  markup: (level, title, body) => {
    const L = DASH[level], g = Math.round(L.body * 255).toString(16).padStart(2, "0")
    return `<span weight="bold" letter_spacing="1800" foreground="${hex(L.rgb)}">${title.toUpperCase()}</span>`
      + (body ? `\n<span foreground="#${g}${g}${g}">${body}</span>` : "")
  },
  paint(cr, w, h, art) {
    const L = DASH[art.level], [r, g, b] = L.rgb
    const age = nowSeconds() - art.born, moving = age < MOVES
    const top = h - SCAN - 12   // everything above the scanner
    cr.save()
    roundRect(cr, 1.5, 1.5, w - 3, h - 3, 10)   // the panel: black, a little see-through, a gloss at the top
    cr.setSourceRGBA(L.panel[0], L.panel[1], L.panel[2], 0.8)
    cr.fillPreserve()
    const gloss = new cairo.LinearGradient(0, 0, 0, h * 0.45)
    gloss.addColorStopRGBA(0, 1, 1, 1, 0.07)
    gloss.addColorStopRGBA(1, 1, 1, 1, 0)
    cr.setSource(gloss)
    cr.fillPreserve()
    cr.setLineWidth(L.heavy ? 7 : 5)            // lit edge and its glow
    cr.setSourceRGBA(r, g, b, 0.16)
    cr.strokePreserve()
    cr.setLineWidth(L.heavy ? 2.4 : 1.4)
    cr.setSourceRGBA(r, g, b, 0.9)
    cr.stroke()

    const by = (top - BEZEL) / 2                 // the icon in its bezel
    roundRect(cr, PAD, by, BEZEL, BEZEL, 6)
    cr.setSourceRGBA(0.07, 0.07, 0.075, 0.95)
    cr.fillPreserve()
    cr.setLineWidth(1)
    cr.setSourceRGBA(r, g, b, 0.5)
    cr.stroke()
    icon(cr, art.pix, PAD + (BEZEL - DASH_ICON) / 2, by + (BEZEL - DASH_ICON) / 2, DASH_ICON)

    // voice box: three columns of bars growing from the middle; it speaks on arrival, then rests
    const cw = 11, cgap = 3, seg = 3, sgap = 2, half = Math.floor((top - 20) / 2 / (seg + sgap))
    const vx = w - PAD - VOICE, mid = top / 2
    const speaking = age < SPEAK ? Math.min(1, (SPEAK - age) / 0.5) : 0
    const voice = speaking * Math.abs(Math.sin(age * 9.1 + art.seed) * 0.6 + Math.sin(age * 23.7 + 2 * art.seed) * 0.4)
    for (let c = 0; c < 3; c++) {
      const lit = Math.max(1, Math.round(half * voice * (c === 1 ? 1 : 0.62)))
      for (let s = 0; s < half; s++)
        for (const dir of [-1, 1]) {
          const y = dir < 0 ? mid - (s + 1) * (seg + sgap) + sgap / 2 : mid + s * (seg + sgap) + sgap / 2
          cr.rectangle(vx + c * (cw + cgap), y, cw, seg)
          cr.setSourceRGBA(r, g, b, s < lit ? 0.95 : 0.1)
          cr.fill()
        }
    }

    // the scanner: a bright spot sweeping there and back; at rest it sits in the middle
    const segs = 26, gap = 2, sw = (w - 2 * PAD - (segs - 1) * gap) / segs, sy = top + 2
    const phase = (age / L.sweep) % 1
    const head = moving ? (phase < 0.5 ? phase * 2 : 2 - phase * 2) * (segs - 1) : (segs - 1) / 2
    for (let i = 0; i < segs; i++) {
      cr.rectangle(PAD + i * (sw + gap), sy, sw, SCAN)
      cr.setSourceRGBA(r, g, b, Math.max(0.1, 1 - Math.abs(i - head) / 4))
      cr.fill()
    }
    cr.restore()
  },
}

// ── sigil: Leviathan ────────────────────────────────────────────────────────
// A black panel between two gold bands of teeth, a fine seal at the left
// holding the icon (or the emperor's sigil when there is none), a column of
// small glyphs down the right edge. Its own gold and violet (leviArt.ts). The levels:
//   low        the gold dull, no violet
//   normal     a ring of violet dots in the seal
//   reminder   that ring solid violet, and the bands crossed by violet lines
//   deadline   the same, the seal's heart solid gold and the bands twice as deep
const SIGIL_CX = 60, SIGIL_R = 39, SIGIL_ICON = 36
const sigil: Look = {
  left: SIGIL_CX + SIGIL_R + 20,
  right: 30,
  top: 14,
  bottom: 12,
  minHeight: 2 * SIGIL_R + 26,
  moves: 0,
  markup: (level, title, body) => {
    const head = level === "low" ? "#c9b98a" : "#ffffff", text = level === "low" ? "#a89f86" : "#e6dfcb"
    return `<span font_family="${levi.FACE}" weight="500" letter_spacing="3600" foreground="${head}">${title.toUpperCase()}</span>`
      + (body ? `\n<span font_family="${levi.FACE}" foreground="${text}">${body}</span>` : "")
  },
  paint(cr, w, h, art) {
    const { GOLD, GOLD_MID, GOLD_DIM, VIOLET, INK } = levi
    const low = art.level === "low", urgent = art.level === "deadline", marked = urgent || art.level === "reminder"
    const g = low ? GOLD_MID : GOLD, bandH = urgent ? 11 : 7, cx = SIGIL_CX, cy = h / 2
    cr.save()
    cr.rectangle(0, 0, w, h); levi.src(cr, INK, 0.95); cr.fill()
    if (low) {   // no foil: two rows of teeth only
      levi.teeth(cr, 0, 1, w, 1, 5.2, 4, 0, 1, GOLD_MID); levi.teeth(cr, 0, h - 1, w, h - 1, 5.2, 4, 0, -1, GOLD_MID)
    } else {
      levi.band(cr, 0, 0, w, bandH, marked ? 60 : 0); levi.band(cr, 0, h - bandH, w, bandH, marked ? 60 : 0)
    }
    levi.src(cr, g, low ? 0.7 : 1)
    cr.rectangle(0, bandH + 2.5, w, 1); cr.rectangle(0, h - bandH - 3.5, w, 1); cr.fill()
    levi.src(cr, GOLD_DIM); cr.rectangle(6, Math.round(cy) - 0.5, cx + SIGIL_R + 6, 1); cr.fill()   // a hairline through the seal
    levi.disc(cr, cx, cy, SIGIL_R, INK)
    levi.seal(cr, cx, cy, SIGIL_R, { dots: low ? null : VIOLET, lit: low ? 0.5 : 1, solid: marked })
    levi.disc(cr, cx, cy, SIGIL_R * 0.6, urgent ? GOLD : INK)
    if (art.pix) icon(cr, art.pix, cx - SIGIL_ICON / 2, cy - SIGIL_ICON / 2, SIGIL_ICON)
    else levi.sigil(cr, cx, cy, SIGIL_R * 0.5, urgent ? INK : g)
    levi.glyphRow(cr, w - 14, bandH + 8, w - 14, h - bandH - 8, 8.4, 2.3, g, low ? 0.7 : 1, art.seed % 15)   // down the right edge, clear of the words
    cr.restore()
  },
}

export const LOOKS: Record<LookName, Look> = { stained, kitt, sigil }
export const lookFor = (name: string | undefined): Look => LOOKS[name as LookName] ?? stained
