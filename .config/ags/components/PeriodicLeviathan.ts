// The periodic table for a theme cut with the sigil (Leviathan): drawn whole,
// as a wall of the emperor's treasury, gold inlaid in black.
//   - each element is a tile: a fine outline, its symbol, its number small.
//     The kinds are told apart by how the tile is laid (solid gold, gold line,
//     violet line, solid violet, a strip across the head, a broken line) and
//     by a small mark in its corner, so no kind rests on its hue alone
//   - the lanthanides and actinides are a strip of their own under the table,
//     past a row of glyphs
//   - the seal in the gap over the transition metals is the atom of the
//     element in hand: the sigil at the heart is the nucleus, each fine ring
//     an electron shell, each dot on it an electron, the outer (valence)
//     shell in violet
// Every shape is flat colour with a hard edge, from the pieces in leviArt.ts.
// Hover or click a tile for its element, or move with vim motions (makeMotions
// in PeriodicTable.tsx); hover a kind in the legend to pick its tiles out.
// PeriodicTable.tsx holds the data; PeriodicCathedral.ts is the same window
// for the Templar theme.
import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import cairo from "cairo"
import { px } from "../scale"
import {
  GOLD, GOLD_LIGHT, GOLD_MID, GOLD_DIM, VIOLET, VIOLET_DEEP, INK, PARCHMENT, FACE, type RGB,
  src, sigil, ring, disc, dotRing, petals, glyphRow, markRun, teeth, band, notchLine, tracked, trackedWidth,
} from "../leviArt"
import { ELEMENTS, CATEGORY_LABEL, electronConfig, shellsOf, phase, makeMotions, type Category, type Element } from "./PeriodicTable"

// how each kind's tile is laid: its ground (null = black), its outline, its
// lettering, and the colour of its mark
const KIND: Record<Category, { fill: RGB | null, line: RGB, ink: RGB, mark: RGB }> = {
  alkali: { fill: GOLD, line: GOLD, ink: INK, mark: INK },                        // solid gold, a dot
  alkaline: { fill: GOLD_MID, line: GOLD_MID, ink: INK, mark: INK },              // darker gold, two dots
  transition: { fill: null, line: GOLD_MID, ink: GOLD_LIGHT, mark: GOLD },        // gold line, the corner cut
  post: { fill: null, line: GOLD_DIM, ink: GOLD, mark: GOLD_MID },                // dim line, a chevron
  metalloid: { fill: null, line: GOLD, ink: GOLD_LIGHT, mark: GOLD },             // teeth along the foot
  nonmetal: { fill: null, line: GOLD_LIGHT, ink: GOLD_LIGHT, mark: GOLD_LIGHT },  // bright line, a ring
  halogen: { fill: null, line: VIOLET, ink: PARCHMENT, mark: VIOLET },            // violet line, a diamond
  noble: { fill: VIOLET_DEEP, line: VIOLET, ink: PARCHMENT, mark: PARCHMENT },    // solid violet, a cut disc
  lanthanide: { fill: null, line: GOLD_MID, ink: GOLD_LIGHT, mark: GOLD },        // a gold strip across the head
  actinide: { fill: null, line: GOLD_MID, ink: GOLD_LIGHT, mark: VIOLET },        // a violet strip across the head
  unknown: { fill: null, line: GOLD_DIM, ink: GOLD_MID, mark: GOLD_DIM },         // a broken line
}
const SUPER = "⁰¹²³⁴⁵⁶⁷⁸⁹"
// the row a group's column starts at
const topOf = (g: number) => (g === 1 || g === 18 ? 1 : g === 2 || g >= 13 ? 2 : 4)

interface Tile { el: Element, x: number, y: number, s: number }
interface Key { category: Category, x: number, y: number, w: number, h: number }

export default function PeriodicLeviathan(onClose: () => void): { widget: Gtk.Widget, key: (key: string) => boolean } {
  const k = px(100) / 100                 // one layout unit, in pixels
  const S = 62 * k, G = 7 * k, P = S + G
  const W = Math.round(18 * P + 160 * k)  // as wide as the cathedral
  const tx = 72 * k, ty = 142 * k
  const colX = (g: number) => tx + (g - 1) * P
  const rowY = (r: number) => ty + (r - 1) * P
  const tableW = 18 * P - G
  const glyphY = rowY(8) - G + 24 * k, stripY = glyphY + 24 * k
  const legendY = stripY + P + S + 30 * k
  const H = Math.round(legendY + 96 * k)

  const tiles: Tile[] = ELEMENTS.map((el) => el.block === "f"
    ? { el, x: colX(el.col), y: stripY + (el.period - 6) * P, s: S }
    : { el, x: colX(el.col), y: rowY(el.row), s: S })
  const keys: Key[] = []
  const closeBox = { x: W - 86 * k, y: 61 * k, s: 30 * k }

  let chosen: Element = ELEMENTS[0]
  let over: Tile | null = null            // the tile under the pointer
  let picked: Category | null = null
  let cache: any = null

  const da = new Gtk.DrawingArea()
  da.set_size_request(W, H)
  da.add_events(Gdk.EventMask.POINTER_MOTION_MASK | Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK)

  // ── drawing helpers ──
  // text with the middle of its capitals at y; align 0 = starts at x, 0.5 = centred, 1 = ends at x. Returns its width.
  function put(cr: any, s: string, x: number, y: number, size: number, c: RGB, align = 0, bold = false, a = 1): number {
    cr.selectFontFace(FACE, 0, bold ? 1 : 0)
    cr.setFontSize(size)
    const w = cr.textExtents(s).xAdvance, cap = cr.textExtents("H").height
    src(cr, c, a); cr.moveTo(x - w * align, y + cap / 2); cr.showText(s)
    return w
  }
  function line(cr: any, x0: number, y0: number, x1: number, y1: number, c: RGB, width = 1) {
    cr.newPath(); cr.moveTo(x0, y0); cr.lineTo(x1, y1); src(cr, c); cr.setLineWidth(width); cr.stroke()
  }
  function box(cr: any, x: number, y: number, w: number, h: number, c: RGB, width = 1) {
    cr.newPath(); cr.rectangle(x, y, w, h); src(cr, c); cr.setLineWidth(width); cr.stroke()
  }
  // The mark of a kind, in the corner of a tile of side s (or along its edge).
  function mark(cr: any, category: Category, x: number, y: number, s: number, c: RGB) {
    const u = Math.max(2.2 * k, s * 0.05), mx = x + s - 3 * u, my = y + 3.2 * u
    src(cr, c); cr.newPath()
    switch (category) {
      case "alkali": cr.arc(mx, my, u, 0, 2 * Math.PI); cr.fill(); break
      case "alkaline":
        cr.arc(mx + u * 0.2, my, u * 0.8, 0, 2 * Math.PI); cr.fill()
        cr.newPath(); cr.arc(mx - u * 2.2, my, u * 0.8, 0, 2 * Math.PI); cr.fill(); break
      case "transition": cr.moveTo(x + s - 3.2 * u, y); cr.lineTo(x + s, y); cr.lineTo(x + s, y + 3.2 * u); cr.closePath(); cr.fill(); break
      case "post":
        cr.moveTo(mx - u * 1.3, my - u * 0.7); cr.lineTo(mx, my + u * 0.7); cr.lineTo(mx + u * 1.3, my - u * 0.7)
        cr.setLineWidth(Math.max(1, u * 0.45)); cr.stroke(); break
      case "metalloid": teeth(cr, x + u * 0.6, y + s, x + s - u * 0.6, y + s, u * 2, u * 1.7, 0, -1, c); break
      case "nonmetal": cr.arc(mx, my, u * 0.95, 0, 2 * Math.PI); cr.setLineWidth(Math.max(1, u * 0.4)); cr.stroke(); break
      case "halogen": cr.moveTo(mx, my - u * 1.3); cr.lineTo(mx + u * 1.3, my); cr.lineTo(mx, my + u * 1.3); cr.lineTo(mx - u * 1.3, my); cr.closePath(); cr.fill(); break
      case "noble": cr.moveTo(mx, my); cr.lineTo(mx + u * 1.1, my); cr.arc(mx, my, u * 1.1, 0, 1.5 * Math.PI); cr.closePath(); cr.fill(); break
      case "lanthanide": case "actinide": cr.rectangle(x, y, s, Math.max(4 * k, s * 0.09)); cr.fill(); break
    }
  }
  // A tile's ground, outline and mark; held = the element in hand, in solid gold.
  function tile(cr: any, category: Category, x: number, y: number, s: number, held = false) {
    const kind = KIND[category]
    cr.newPath(); cr.rectangle(x, y, s, s); src(cr, held ? GOLD_LIGHT : kind.fill ?? INK); cr.fill()
    if (held) { mark(cr, category, x, y, s, INK); return }
    if (category === "unknown") cr.setDash([3 * k, 3 * k], 0)
    box(cr, x + 0.5, y + 0.5, s - 1, s - 1, kind.line, category === "nonmetal" || category === "halogen" ? Math.max(1.5, s * 0.026) : 1)
    cr.setDash([], 0)
    mark(cr, category, x, y, s, kind.mark)
  }
  function letters(cr: any, t: Tile, ink: RGB) {
    put(cr, String(t.el.z), t.x + 6 * k, t.y + 14 * k, 9 * k, ink, 0, false, 0.8)
    put(cr, t.el.symbol, t.x + t.s / 2, t.y + t.s * 0.54, 23 * k, ink, 0.5, true)
    put(cr, t.el.mass, t.x + t.s / 2, t.y + t.s * 0.84, 8 * k, ink, 0.5, false, 0.7)
  }

  // Everything that does not change with the pointer.
  function wall(cr: any) {
    src(cr, INK); cr.rectangle(0, 0, W, H); cr.fill()
    // the frame: a double line, a toothed band at the head and the foot
    const m = 12 * k
    box(cr, m, m, W - 2 * m, H - 2 * m, GOLD, 1.5 * k)
    box(cr, m + 5 * k, m + 5 * k, W - 2 * m - 10 * k, H - 2 * m - 10 * k, GOLD_DIM, 1)
    band(cr, 24 * k, 24 * k, W - 48 * k, 14 * k, 2 * P)
    band(cr, 24 * k, H - 38 * k, W - 48 * k, 14 * k, 2 * P)
    line(cr, 24 * k, 43 * k, W - 24 * k, 43 * k, GOLD, 1.2 * k)
    line(cr, 24 * k, H - 43 * k, W - 24 * k, H - 43 * k, GOLD, 1.2 * k)
    // the head: title, a row of glyphs, what the table holds, the way out
    tracked(cr, "PERIODIC TABLE", 56 * k, 76 * k, 26 * k, 8 * k, GOLD_LIGHT, 1, false, "left")
    glyphRow(cr, W / 2 - 120 * k, 76 * k, W / 2 + 120 * k, 76 * k, 16 * k, 3.2 * k, GOLD)
    const sub = "118 ELEMENTS  ·  STANDARD ATOMIC WEIGHTS"
    tracked(cr, sub, closeBox.x - 22 * k - trackedWidth(cr, sub, 10 * k, 3 * k), 76 * k, 10 * k, 3 * k, GOLD_MID, 1, false, "left")
    box(cr, closeBox.x, closeBox.y, closeBox.s, closeBox.s, GOLD_MID, 1)
    const q = closeBox.s * 0.28, cx0 = closeBox.x + closeBox.s / 2, cy0 = closeBox.y + closeBox.s / 2
    cr.newPath(); cr.moveTo(cx0 - q, cy0 - q); cr.lineTo(cx0 + q, cy0 + q); cr.moveTo(cx0 + q, cy0 - q); cr.lineTo(cx0 - q, cy0 + q)
    src(cr, GOLD_LIGHT); cr.setLineWidth(1.5 * k); cr.stroke()
    notchLine(cr, 52 * k, W - 52 * k, 104 * k, 10 * k)
    disc(cr, W / 2, 104 * k, 3.5 * k, GOLD)
    // down either side, as on the rail: a run of small marks and a violet line
    for (const x of [32 * k, W - 32 * k]) markRun(cr, x, rowY(1), x, stripY + P + S, 9 * k, 2.2 * k)
    for (const x of [41 * k, W - 41 * k]) { src(cr, VIOLET_DEEP); cr.rectangle(Math.round(x) - 1, rowY(1), 2, stripY + P + S - rowY(1)); cr.fill() }

    for (let g = 1; g <= 18; g++) put(cr, String(g), colX(g) + S / 2, rowY(topOf(g)) - 11 * k, 9 * k, GOLD_MID, 0.5)
    for (let p = 1; p <= 7; p++) put(cr, String(p), tx - 16 * k, rowY(p) + S / 2, 9 * k, GOLD_MID, 0.5)
    ;[[6, "57–71"], [7, "89–103"]].forEach(([r, range]) => {   // group 3's two tiles lie in the strip below: blank, under the sigil
      const x = colX(3), y = rowY(r as number)
      box(cr, x + 0.5, y + 0.5, S - 1, S - 1, GOLD_DIM, 1)
      sigil(cr, x + S / 2, y + S * 0.42, 12 * k, GOLD_DIM)
      put(cr, range as string, x + S / 2, y + S * 0.84, 8 * k, GOLD_MID, 0.5)
    })
    // the row of glyphs between the table and the strip
    line(cr, tx, glyphY - 9 * k, tx + tableW, glyphY - 9 * k, GOLD_DIM, 1)
    glyphRow(cr, tx, glyphY, tx + tableW, glyphY, 15 * k, 3 * k, GOLD_MID)
    line(cr, tx, glyphY + 9 * k, tx + tableW, glyphY + 9 * k, GOLD_DIM, 1)
    for (const [i, name] of ["LANTHANIDES", "ACTINIDES"].entries())
      tracked(cr, name, colX(3) - 14 * k - trackedWidth(cr, name, 9 * k, 2 * k), stripY + i * P + S / 2, 9 * k, 2 * k, GOLD_MID, 1, false, "left")
    for (const t of tiles) { tile(cr, t.el.category, t.x, t.y, t.s); letters(cr, t, KIND[t.el.category].ink) }
    // the kinds: a small tile of each, with its name
    keys.length = 0
    const all = Object.keys(CATEGORY_LABEL) as Category[]
    const size = 9 * k, space = 1.5 * k, gap = 30 * k, sw = 18 * k
    const half = Math.ceil(all.length / 2)
    ;[all.slice(0, half), all.slice(half)].forEach((row, i) => {
      const widths = row.map((c) => sw + 9 * k + trackedWidth(cr, CATEGORY_LABEL[c].toUpperCase(), size, space))
      let lx = W / 2 - (widths.reduce((a, b) => a + b, 0) + gap * (row.length - 1)) / 2
      const ly = legendY + i * 27 * k
      row.forEach((category, j) => {
        tile(cr, category, Math.round(lx), Math.round(ly - sw / 2), sw)
        tracked(cr, CATEGORY_LABEL[category].toUpperCase(), lx + sw + 9 * k, ly, size, space, PARCHMENT, 0.8, false, "left")
        keys.push({ category, x: lx - 8 * k, y: ly - 13 * k, w: widths[j] + 16 * k, h: 26 * k })
        lx += widths[j] + gap
      })
    })
  }

  // The seal: the atom of the element in hand.
  function atom(cr: any, el: Element, cx: number, cy: number, R: number) {
    const shells = shellsOf(el.z), n = shells.length
    const core = R * (n > 4 ? 0.26 : 0.30), step = (R * 0.80 - core) / n
    line(cr, cx - R - 18 * k, cy, cx + R + 18 * k, cy, GOLD_DIM, 1)       // the hairlines crossing
    line(cr, cx, cy - R - 6 * k, cx, cy + R + 6 * k, GOLD_DIM, 1)
    ring(cr, cx, cy, R, GOLD, 2 * k)
    petals(cr, cx, cy, R * 0.86, 48, R * 0.105, R * 0.06, GOLD, Math.max(1, k))
    ring(cr, cx, cy, R * 0.83, GOLD_DIM, 1)
    dotRing(cr, cx, cy, R, 4, 3.5 * k, GOLD_LIGHT)
    shells.forEach((e, i) => {
      const r = core + step * (i + 0.6), outer = i === n - 1
      ring(cr, cx, cy, r, outer ? VIOLET_DEEP : GOLD_MID, 1)
      const pr = Math.min(step * 0.30, 5 * k, e > 1 ? Math.PI * r / e * 0.7 : 5 * k)
      dotRing(cr, cx, cy, r, e, Math.max(1.2, pr), outer ? VIOLET : GOLD, 1, -Math.PI / 2 + (i % 2 ? Math.PI / e : 0))
    })
    disc(cr, cx, cy, core, INK)                                           // the nucleus
    ring(cr, cx, cy, core, GOLD, 1.2 * k)
    sigil(cr, cx, cy, core * 0.64, GOLD)
  }
  // An electron configuration, its counts set small and raised.
  function config(cr: any, s: string, x: number, y: number) {
    let at = x
    for (const part of s.split(/([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/)) {
      if (!part) continue
      at += SUPER.includes(part[0])
        ? put(cr, [...part].map((ch) => SUPER.indexOf(ch)).join(""), at + 0.5 * k, y - 4 * k, 8 * k, GOLD_LIGHT) + 0.5 * k
        : put(cr, part, at, y, 11.5 * k, PARCHMENT)
    }
  }

  function hand(cr: any, el: Element) {
    const R = 100 * k, cx = colX(3) + R + 20 * k, cy = 222 * k
    atom(cr, el, cx, cy, R)
    const dx = cx + R + 38 * k, dy = cy - R + 10 * k, right = colX(13) - 24 * k
    const name = el.name.toUpperCase()
    const symW = put(cr, el.symbol, right, dy + 12 * k, 40 * k, GOLD, 1, true)
    const fit = Math.min(1, (right - symW - 24 * k - dx) / trackedWidth(cr, name, 30 * k, 7 * k))   // the longest names are set smaller
    tracked(cr, name, dx, dy + 14 * k, 30 * k * fit, 7 * k * fit, GOLD_LIGHT, 1, false, "left")
    line(cr, dx, dy + 38.5 * k, right, dy + 38.5 * k, GOLD_MID, 1)
    src(cr, VIOLET); cr.rectangle(dx, dy + 37 * k, 34 * k, 3 * k); cr.fill()
    tracked(cr, CATEGORY_LABEL[el.category].toUpperCase(), dx, dy + 56 * k, 11 * k, 3 * k, GOLD, 1, true, "left")
    const shells = shellsOf(el.z)
    const mass = Math.round(Number(el.mass.replace(/[\[\]]/g, "")))
    const facts: [string, string][] = [
      ["NUMBER", String(el.z)],
      ["WEIGHT", el.mass],
      ["SHELLS", shells.join(" · ")],
      ["NUCLEUS", `${el.z} protons · ${Math.max(0, mass - el.z)} neutrons`],
      ["CONFIG", electronConfig(el.z)],
      ["POSITION", `${el.group ? `GROUP ${el.group} · ` : ""}PERIOD ${el.period} · ${el.block}-BLOCK`],
      ["PHASE", phase(el.z)],
    ]
    facts.forEach(([key, value], i) => {
      const y = dy + 80 * k + i * 17 * k
      tracked(cr, key, dx, y, 9 * k, 2 * k, GOLD_MID, 1, false, "left")
      if (key === "CONFIG") config(cr, value, dx + 92 * k, y)
      else put(cr, value, dx + 92 * k, y, 11.5 * k, PARCHMENT)
    })
    // the tile it is: solid gold, a fine line round it
    const t = tiles[el.z - 1]
    tile(cr, el.category, t.x, t.y, t.s, true); letters(cr, t, INK)
    box(cr, t.x - 3 * k, t.y - 3 * k, t.s + 6 * k, t.s + 6 * k, GOLD_LIGHT, 1.2 * k)
  }

  da.connect("draw", (_w: any, cr: any) => {
    if (!cache) {
      const win = da.get_window(), sf = da.get_scale_factor()
      try { cache = win!.create_similar_image_surface(cairo.Format.ARGB32, W * sf, H * sf, sf) }
      catch { cache = new cairo.ImageSurface(cairo.Format.ARGB32, W, H) }
      const c = new cairo.Context(cache)
      wall(c)
      c.$dispose?.()
    }
    cr.setSourceSurface(cache, 0, 0); cr.paint()
    if (picked) {                                     // the other kinds go dark
      for (const t of tiles) {
        if (t.el.category === picked) continue
        cr.newPath(); cr.rectangle(t.x - 1, t.y - 1, t.s + 2, t.s + 2); src(cr, INK, 0.82); cr.fill()
      }
    }
    if (over && over.el !== chosen) box(cr, over.x + 1, over.y + 1, over.s - 2, over.s - 2, GOLD_LIGHT, 2 * k)
    hand(cr, chosen)
    return false
  })

  const tileAt = (x: number, y: number) => tiles.find((t) => x >= t.x && x < t.x + t.s && y >= t.y && y < t.y + t.s)
  da.connect("motion-notify-event", (_w: any, ev: any) => {
    const [, x, y] = ev.get_coords()
    const t = tileAt(x, y) ?? null
    const key = keys.find((q) => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h)?.category ?? null
    if (t !== over || key !== picked) {
      if (t && t !== over) chosen = t.el
      over = t
      picked = key
      da.queue_draw()
    }
    return false
  })
  da.connect("leave-notify-event", () => { if (picked || over) { picked = null; over = null; da.queue_draw() } return false })
  da.connect("button-press-event", (_w: any, ev: any) => {
    const [, x, y] = ev.get_coords()
    if (x >= closeBox.x && x < closeBox.x + closeBox.s && y >= closeBox.y && y < closeBox.y + closeBox.s) { onClose(); return true }
    const t = tileAt(x, y)
    if (t) { chosen = t.el; da.queue_draw() }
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
