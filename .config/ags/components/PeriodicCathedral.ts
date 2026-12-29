// The periodic table for a theme with Gothic tracery (Templar): drawn whole,
// as a cathedral front in grey stained glass.
//   - each group is one tall window: its elements are the panes, leaded
//     together, under a pointed head with a quatrefoil. Groups I and XVIII
//     stand as the towers, the transition metals are the nave
//   - the lanthanides and actinides are the crypt, under the floor, in a
//     round-arched arcade
//   - the rose window over the nave is the atom of the element in hand: the
//     red heart is the nucleus, each leaded ring an electron shell, each pane
//     on it an electron, the outer (valence) shell in red
// Grey glass for every kind of element, a different grey for each; red is kept
// for the alkali metals and the actinides, as the theme keeps it for the cross.
// Hover or click a pane for its element, or move with vim motions (makeMotions
// in PeriodicTable.tsx); hover a kind in the legend to pick
// its panes out. PeriodicTable.tsx is the table for every other theme and
// holds the data both use.
import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import cairo from "cairo"
import { px } from "../scale"
import { BLACKLETTER, BLACKLETTER_BOLD } from "../glassTone"
import { ELEMENTS, CATEGORY_LABEL, electronConfig, shellsOf, phase, makeMotions, type Category, type Element } from "./PeriodicTable"

type RGB = [number, number, number]
const RED: RGB = [0.90, 0.07, 0.125], LEAD: RGB = [0.02, 0.02, 0.03], WHITE: RGB = [1, 1, 1], INK: RGB = [0.04, 0.04, 0.05]
const SANS = "Adwaita Sans", SIGNS = "FreeSerif"
// the glass of each kind: its grey (or red), and how its lettering is set on it
const GLASS: Record<Category, { fill: RGB, ink: RGB, a: number }> = {
  alkali: { fill: RED, ink: WHITE, a: 1 },
  actinide: { fill: [0.50, 0.04, 0.07], ink: WHITE, a: 1 },
  alkaline: { fill: [0.34, 0.34, 0.35], ink: WHITE, a: 1 },
  transition: { fill: [0.20, 0.20, 0.21], ink: WHITE, a: 1 },
  post: { fill: [0.27, 0.27, 0.28], ink: WHITE, a: 1 },
  metalloid: { fill: [0.44, 0.44, 0.45], ink: WHITE, a: 1 },
  nonmetal: { fill: [0.62, 0.62, 0.64], ink: INK, a: 1 },
  halogen: { fill: [0.52, 0.52, 0.54], ink: INK, a: 1 },
  noble: { fill: [0.13, 0.13, 0.135], ink: WHITE, a: 0.8 },
  lanthanide: { fill: [0.30, 0.30, 0.31], ink: WHITE, a: 1 },
  unknown: { fill: [0.08, 0.08, 0.085], ink: WHITE, a: 0.45 },
}
const ROMAN_PARTS: [number, string][] = [[100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]]
function roman(n: number): string {
  let out = ""
  for (const [v, s] of ROMAN_PARTS) while (n >= v) { out += s; n -= v }
  return out
}
// the names the symbols come from, where the symbol is not the English name's
const LATIN: Record<string, string> = {
  Na: "Natrium", K: "Kalium", Fe: "Ferrum", Cu: "Cuprum", Ag: "Argentum", Sn: "Stannum", Sb: "Stibium",
  W: "Wolframium", Au: "Aurum", Hg: "Hydrargyrum", Pb: "Plumbum",
}
// known since antiquity, and the sign the alchemists gave the seven metals
const ANCIENT = new Set([6, 16, 26, 29, 47, 50, 51, 79, 80, 82])
const SIGN: Record<number, string> = { 79: "☉", 47: "☽", 26: "♂", 80: "☿", 29: "♀", 50: "♃", 82: "♄" }
// the row a group's window starts at
const topOf = (g: number) => (g === 1 || g === 18 ? 1 : g === 2 || g >= 13 ? 2 : 4)

interface Pane { el: Element, x: number, y: number, s: number }
interface Key { category: Category, x: number, y: number, w: number, h: number }

export default function PeriodicCathedral(onClose: () => void): { widget: Gtk.Widget, key: (key: string) => boolean } {
  const k = px(100) / 100                 // one layout unit, in pixels
  const S = 62 * k, G = 7 * k, HH = 40 * k
  const W = Math.round(18 * (S + G) + 160 * k)
  const tx = 72 * k, ty = 236 * k
  const colX = (g: number) => tx + (g - 1) * (S + G)
  const rowY = (r: number) => ty + (r - 1) * S
  const floorY = rowY(8) + 22 * k, cryptY = floorY + 44 * k + HH * 0.8
  const legendY = cryptY + 2 * S + 34 * k
  const H = Math.round(legendY + 76 * k)

  const panes: Pane[] = ELEMENTS.map((el) => el.block === "f"
    ? { el, x: colX(el.col), y: cryptY + (el.period - 6) * S, s: S }
    : { el, x: colX(el.col), y: rowY(el.row), s: S })
  const keys: Key[] = []
  const closeBox = { x: W - 64 * k, y: 36 * k, s: 34 * k }

  let chosen: Element = ELEMENTS[0]
  let picked: Category | null = null
  let cache: any = null

  const da = new Gtk.DrawingArea()
  da.set_size_request(W, H)
  da.add_events(Gdk.EventMask.POINTER_MOTION_MASK | Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK)

  // ── drawing helpers ──
  const rgb = (cr: any, c: RGB, a = 1) => cr.setSourceRGBA(c[0], c[1], c[2], a)
  // text with its middle at y; align 0 = starts at x, 0.5 = centred, 1 = ends at x
  function text(cr: any, s: string, x: number, y: number, size: number, face: string, c: RGB = WHITE, a = 1, align = 0.5, space = 0, bold = false): number {
    cr.selectFontFace(face, 0, bold ? 1 : 0)
    cr.setFontSize(size)
    const chars = space ? [...s] : [s]
    const adv = chars.map((ch) => cr.textExtents(ch).xAdvance + space)
    const total = adv.reduce((p, v) => p + v, 0) - space
    const e = cr.textExtents(s)
    let at = x - total * align
    rgb(cr, c, a)
    chars.forEach((ch, i) => { cr.moveTo(at, y - e.height / 2 - e.yBearing); cr.showText(ch); at += adv[i] })
    return total
  }
  function lead(cr: any, w: number, hair = 0.3) {
    rgb(cr, LEAD); cr.setLineWidth(w); cr.strokePreserve()
    cr.setSourceRGBA(1, 1, 1, hair); cr.setLineWidth(1); cr.stroke()
  }
  function head(cr: any, x: number, y: number) {      // the pointed head of a window standing on y
    const r = (HH * HH + S * S / 4) / S
    cr.newPath(); cr.moveTo(x, y)
    cr.arc(x + r, y, r, Math.PI, Math.atan2(-HH, S / 2 - r) + 2 * Math.PI)
    cr.arc(x + S - r, y, r, Math.atan2(-HH, r - S / 2), 0)
    cr.closePath()
  }
  function quatrefoil(cr: any, cx: number, cy: number, r: number) {
    cr.newPath()
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; cr.newSubPath(); cr.arc(cx + Math.cos(a) * r * 0.5, cy + Math.sin(a) * r * 0.5, r * 0.5, 0, 2 * Math.PI) }
  }
  function crossPattee(cr: any, cx: number, cy: number, r: number) {
    cr.newPath()
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2, c = Math.cos(a), s = Math.sin(a)
      const P = (u: number, v: number): [number, number] => [cx + u * c - v * s, cy + u * s + v * c]
      cr.moveTo(...P(0, 0)); cr.lineTo(...P(r, -r * 0.45)); cr.lineTo(...P(r, r * 0.45)); cr.closePath()
    }
    rgb(cr, RED); cr.fill()
  }
  function frame(cr: any) {                           // the Settings window's frame: cut corners, red lozenges
    const cut = 26 * k, m = 12 * k
    const path = (i: number, c: number) => {
      cr.newPath(); cr.moveTo(i + c, i); cr.lineTo(W - i - c, i); cr.lineTo(W - i, i + c); cr.lineTo(W - i, H - i - c)
      cr.lineTo(W - i - c, H - i); cr.lineTo(i + c, H - i); cr.lineTo(i, H - i - c); cr.lineTo(i, i + c); cr.closePath()
    }
    path(m, cut); cr.setSourceRGB(0.035, 0.035, 0.04); cr.fillPreserve()
    cr.setSourceRGB(0, 0, 0); cr.setLineWidth(10 * k); cr.strokePreserve()
    cr.setSourceRGBA(1, 1, 1, 0.46); cr.setLineWidth(2); cr.stroke()
    path(m + 8 * k, cut - 4 * k); cr.setSourceRGBA(1, 1, 1, 0.2); cr.setLineWidth(1); cr.stroke()
    const d = 7 * k, o = m + cut / 2
    for (const [x, y] of [[o, o], [W - o, o], [o, H - o], [W - o, H - o]]) {
      cr.newPath(); cr.moveTo(x, y - d); cr.lineTo(x + d, y); cr.lineTo(x, y + d); cr.lineTo(x - d, y); cr.closePath(); rgb(cr, RED); cr.fill()
    }
    for (const [y, s] of [[m, 1], [H - m, -1]]) {
      const x = W / 2
      cr.newPath(); cr.moveTo(x - 70 * k, y); cr.lineTo(x - 14 * k, y); cr.lineTo(x, y - 10 * k * s); cr.lineTo(x + 14 * k, y); cr.lineTo(x + 70 * k, y)
      cr.lineTo(x + 50 * k, y + 10 * k * s); cr.lineTo(x - 50 * k, y + 10 * k * s); cr.closePath()
      cr.setSourceRGB(0.035, 0.035, 0.04); cr.fillPreserve(); cr.setSourceRGBA(1, 1, 1, 0.46); cr.setLineWidth(2); cr.stroke()
      cr.newPath(); cr.moveTo(x, y - 5 * k * s); cr.lineTo(x + 6 * k, y + 1 * k * s); cr.lineTo(x, y + 8 * k * s); cr.lineTo(x - 6 * k, y + 1 * k * s); cr.closePath(); rgb(cr, RED); cr.fill()
    }
  }
  function pane(cr: any, p: Pane) {
    const g = GLASS[p.el.category]
    cr.newPath(); cr.rectangle(p.x, p.y, p.s, p.s); rgb(cr, g.fill); cr.fillPreserve()
    lead(cr, 5 * k, p.el.category === "unknown" ? 0.12 : 0.28)
    text(cr, String(p.el.z), p.x + 6 * k, p.y + 10 * k, 9 * k, SANS, g.ink, g.a * 0.75, 0)
    text(cr, p.el.symbol, p.x + p.s / 2, p.y + p.s * 0.52, 24 * k, BLACKLETTER_BOLD, g.ink, g.a, 0.5, 0, true)
    text(cr, p.el.mass, p.x + p.s / 2, p.y + p.s * 0.85, 8 * k, SANS, g.ink, g.a * 0.7)
  }

  // Everything that does not change with the pointer.
  function building(cr: any) {
    frame(cr)
    text(cr, "Periodic Table", 56 * k, 68 * k, 44 * k, BLACKLETTER, WHITE, 1, 0)
    text(cr, "TABULA ELEMENTORUM  ·  CXVIII", closeBox.x - 22 * k, 54 * k, 12 * k, SANS, WHITE, 0.55, 1, 4 * k)
    cr.setSourceRGBA(1, 1, 1, 0.2); cr.setLineWidth(1); cr.newPath(); cr.moveTo(52 * k, 104 * k); cr.lineTo(W - 52 * k, 104 * k); cr.stroke()
    // the way out
    cr.newPath(); cr.rectangle(closeBox.x, closeBox.y, closeBox.s, closeBox.s); cr.setSourceRGBA(1, 1, 1, 0.35); cr.setLineWidth(1); cr.stroke()
    cr.newPath(); const q = closeBox.s * 0.32, cx0 = closeBox.x + closeBox.s / 2, cy0 = closeBox.y + closeBox.s / 2
    cr.moveTo(cx0 - q, cy0 - q); cr.lineTo(cx0 + q, cy0 + q); cr.moveTo(cx0 + q, cy0 - q); cr.lineTo(cx0 - q, cy0 + q)
    cr.setSourceRGBA(1, 1, 1, 0.8); cr.setLineWidth(1.5 * k); cr.stroke()

    for (let g = 1; g <= 18; g++) {
      const x = colX(g), t = topOf(g)
      head(cr, x, rowY(t)); cr.setSourceRGB(0.10, 0.10, 0.11); cr.fillPreserve(); lead(cr, 5 * k)
      quatrefoil(cr, x + S / 2, rowY(t) - HH * 0.36, 9 * k); rgb(cr, g === 1 || g === 18 ? RED : [0.5, 0.5, 0.52]); cr.fill()
      text(cr, roman(g), x + S / 2, rowY(t) - HH - 12 * k, 10 * k, SANS, RED, 0.95, 0.5, 1 * k, true)
      cr.newPath(); cr.rectangle(x - 3 * k, rowY(8), S + 6 * k, 6 * k); cr.setSourceRGB(0.32, 0.32, 0.33); cr.fill()   // the sill
    }
    for (const r of [6, 7]) {                         // group III's two panes are down in the crypt: blind, marked with a cross
      const x = colX(3), y = rowY(r)
      cr.newPath(); cr.rectangle(x, y, S, S); cr.setSourceRGB(0.05, 0.05, 0.055); cr.fillPreserve(); lead(cr, 5 * k, 0.15)
      crossPattee(cr, x + S / 2, y + S / 2, 9 * k)
    }
    for (let p = 1; p <= 7; p++) text(cr, roman(p), tx - 26 * k, rowY(p) + S / 2, 10 * k, SANS, RED, 0.95, 0.5, 0, true)
    // the floor, and the crypt under it
    cr.newPath(); cr.rectangle(tx - 30 * k, floorY, 18 * (S + G) + 52 * k, 3 * k); cr.setSourceRGBA(1, 1, 1, 0.35); cr.fill()
    const mid = tx + 9 * (S + G) - G / 2
    crossPattee(cr, mid, floorY + 1.5 * k, 13 * k)
    text(cr, "CRYPTA", mid, floorY + 26 * k, 9.5 * k, SANS, WHITE, 0.55, 0.5, 5 * k)
    for (let i = 0; i < 15; i++) {
      const x = colX(i + 3)
      cr.newPath(); cr.moveTo(x, cryptY); cr.arc(x + S / 2, cryptY, S / 2, Math.PI, 0); cr.closePath()
      cr.setSourceRGB(0.10, 0.10, 0.11); cr.fillPreserve(); lead(cr, 5 * k)
    }
    text(cr, "LANTHANIDES", colX(3) - 12 * k, cryptY + S / 2, 9 * k, SANS, WHITE, 0.5, 1, 2 * k)
    text(cr, "ACTINIDES", colX(3) - 12 * k, cryptY + S + S / 2, 9 * k, SANS, WHITE, 0.5, 1, 2 * k)
    for (const p of panes) pane(cr, p)
    // the kinds of glass
    keys.length = 0
    const all = Object.keys(CATEGORY_LABEL) as Category[]
    const size = 8.5 * k, space = 1.5 * k, gap = 30 * k
    const widthOf = (c: Category) => {
      cr.selectFontFace(SANS, 0, 0); cr.setFontSize(size)
      const str = CATEGORY_LABEL[c].toUpperCase()
      return [...str].reduce((w, ch) => w + cr.textExtents(ch).xAdvance + space, 0) - space + 18 * k
    }
    const half = Math.ceil(all.length / 2)
    ;[all.slice(0, half), all.slice(half)].forEach((line, i) => {
      const widths = line.map(widthOf)
      let lx = W / 2 - (widths.reduce((a, b) => a + b, 0) + gap * (line.length - 1)) / 2
      const ly = legendY + i * 24 * k
      line.forEach((category, j) => {
        cr.newPath(); cr.rectangle(lx, ly - 6 * k, 12 * k, 12 * k); rgb(cr, GLASS[category].fill); cr.fillPreserve()
        cr.setSourceRGBA(1, 1, 1, 0.4); cr.setLineWidth(1); cr.stroke()
        text(cr, CATEGORY_LABEL[category].toUpperCase(), lx + 18 * k, ly, size, SANS, WHITE, 0.6, 0, space)
        keys.push({ category, x: lx - 6 * k, y: ly - 12 * k, w: widths[j] + 12 * k, h: 24 * k })
        lx += widths[j] + gap
      })
    })
  }

  // The rose window: the atom of the element in hand.
  function rose(cr: any, el: Element, cx: number, cy: number, R: number) {
    const shells = shellsOf(el.z), n = shells.length
    const core = R * (n > 4 ? 0.30 : 0.36), step = (R * 0.93 - core) / n
    cr.newPath(); cr.arc(cx, cy, R, 0, 2 * Math.PI); cr.setSourceRGB(0.07, 0.07, 0.075); cr.fillPreserve(); lead(cr, R * 0.075, 0.4)
    shells.forEach((e, i) => {
      const r = core + step * (i + 0.55)
      cr.newPath(); cr.arc(cx, cy, r, 0, 2 * Math.PI); rgb(cr, LEAD); cr.setLineWidth(Math.max(1.5, R * 0.02)); cr.strokePreserve()
      cr.setSourceRGBA(1, 1, 1, 0.16); cr.setLineWidth(1); cr.stroke()
      const pr = Math.min(step * 0.40, e > 1 ? Math.PI * r / e * 0.78 : step * 0.40)
      const fill: RGB = i === n - 1 ? RED : i % 2 === 0 ? [0.62, 0.62, 0.64] : [0.36, 0.36, 0.38]
      for (let j = 0; j < e; j++) {
        const a = -Math.PI / 2 + 2 * Math.PI * j / e + (i % 2 ? Math.PI / e : 0)
        cr.newPath(); cr.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, pr, 0, 2 * Math.PI)
        rgb(cr, fill); cr.fillPreserve(); rgb(cr, LEAD); cr.setLineWidth(Math.max(1, pr * 0.28)); cr.stroke()
      }
    })
    cr.newPath(); cr.arc(cx, cy, core, 0, 2 * Math.PI); rgb(cr, RED); cr.fillPreserve(); lead(cr, R * 0.05, 0.45)
    text(cr, el.symbol, cx, cy - core * 0.10, core * 1.0, BLACKLETTER_BOLD, WHITE, 1, 0.5, 0, true)
    text(cr, roman(el.z), cx, cy + core * 0.62, Math.max(7 * k, core * 0.24), SANS, WHITE, 0.9, 0.5, 1 * k, true)
  }

  function hand(cr: any, el: Element) {
    const R = 100 * k, cx = colX(3) + R + 6 * k, cy = rowY(1) + 12 * k
    rose(cr, el, cx, cy, R)
    const dx = cx + R + 34 * k, dy = cy - R - 14 * k
    text(cr, el.name, dx, dy + 22 * k, 44 * k, BLACKLETTER, WHITE, 1, 0)
    const latin = LATIN[el.symbol]
    text(cr, `${latin ? latin.toUpperCase() + "  ·  " : ""}${CATEGORY_LABEL[el.category].toUpperCase()}`, dx + 2 * k, dy + 60 * k, 11 * k, SANS, RED, 1, 0, 3 * k, true)
    const shells = shellsOf(el.z)
    const mass = Math.round(Number(el.mass.replace(/[\[\]]/g, "")))
    const facts: [string, string, string?][] = [
      ["WEIGHT", el.mass],
      ["SHELLS", shells.join(" · ")],
      ["NUCLEUS", `${el.z} protons · ${Math.max(0, mass - el.z)} neutrons`],
      ["CONFIG", electronConfig(el.z)],
      ["POSITION", `${el.group ? `GROUP ${roman(el.group)} · ` : ""}PERIOD ${roman(el.period)} · ${el.block}-BLOCK`],
      ["AT REST", phase(el.z)],
    ]
    if (ANCIENT.has(el.z)) facts.push(["KNOWN", `TO THE ANCIENTS${SIGN[el.z] ? "   " + SIGN[el.z] : ""}`, SIGNS])
    facts.forEach(([key, value, face], i) => {
      const x = dx + 2 * k, y = dy + 86 * k + i * 17 * k
      text(cr, key, x, y, 9.5 * k, SANS, WHITE, 0.5, 0, 2 * k)
      text(cr, value, x + 84 * k, y, 11 * k, face ?? SANS, WHITE, 0.92, 0, 1 * k)
    })
    // the pane it is
    const p = panes[el.z - 1]
    cr.newPath(); cr.rectangle(p.x + 1.5 * k, p.y + 1.5 * k, p.s - 3 * k, p.s - 3 * k); rgb(cr, WHITE); cr.setLineWidth(2.5 * k); cr.stroke()
  }

  da.connect("draw", (_w: any, cr: any) => {
    if (!cache) {
      const win = da.get_window(), sf = da.get_scale_factor()
      try { cache = win!.create_similar_image_surface(cairo.Format.ARGB32, W * sf, H * sf, sf) }
      catch { cache = new cairo.ImageSurface(cairo.Format.ARGB32, W, H) }
      const c = new cairo.Context(cache)
      building(c)
      c.$dispose?.()
    }
    cr.setSourceSurface(cache, 0, 0); cr.paint()
    if (picked) {                                     // the other kinds of glass go dark
      for (const p of panes) {
        if (p.el.category === picked) continue
        cr.newPath(); cr.rectangle(p.x, p.y, p.s, p.s); cr.setSourceRGBA(0.02, 0.02, 0.03, 0.78); cr.fill()
      }
    }
    hand(cr, chosen)
    return false
  })

  const paneAt = (x: number, y: number) => panes.find((p) => x >= p.x && x < p.x + p.s && y >= p.y && y < p.y + p.s)
  da.connect("motion-notify-event", (_w: any, ev: any) => {
    const [, x, y] = ev.get_coords()
    const p = paneAt(x, y)
    const key = keys.find((q) => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h)?.category ?? null
    if ((p && p.el !== chosen) || key !== picked) {
      if (p) chosen = p.el
      picked = key
      da.queue_draw()
    }
    return false
  })
  da.connect("leave-notify-event", () => { if (picked) { picked = null; da.queue_draw() } return false })
  da.connect("button-press-event", (_w: any, ev: any) => {
    const [, x, y] = ev.get_coords()
    if (x >= closeBox.x && x < closeBox.x + closeBox.s && y >= closeBox.y && y < closeBox.y + closeBox.s) { onClose(); return true }
    const p = paneAt(x, y)
    if (p) { chosen = p.el; da.queue_draw() }
    return true
  })
  const motion = makeMotions()
  const key = (name: string) => {
    const to = motion(name, chosen)
    if (!to) return false
    if (to !== chosen) { chosen = to; da.queue_draw() }
    return true
  }
  return { widget: da, key }
}
