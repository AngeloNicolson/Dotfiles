// Leviathan: the pieces the Leviathan theme is drawn from (a theme with
// `look.tracery: "sigil"`, glassTone.ts). Gold foil shapes on black, fine gold
// rings, rows of small glyphs, bands of tiny teeth, thin violet lines; after
// the emperor's sigil and the trim of his ship. Every shape is flat colour
// with a hard edge. The rail (railArt.ts), the notification cards
// (notifyArt.ts) and the windows that have a look of their own for this theme
// all draw with these, so they stay one design.
import cairo from "cairo"

export type RGB = [number, number, number]
export const GOLD: RGB = [0.847, 0.698, 0.353]        // #D8B25A the foil
export const GOLD_LIGHT: RGB = [0.941, 0.847, 0.596]  // #F0D898 fine text and icons
export const GOLD_MID: RGB = [0.651, 0.541, 0.282]    // #A68A48 small repeated marks
export const GOLD_DIM: RGB = [0.478, 0.384, 0.188]    // #7A6230 what is not lit
export const VIOLET: RGB = [0.482, 0.302, 1.0]        // #7B4DFF
export const VIOLET_DEEP: RGB = [0.294, 0.165, 0.612] // #4B2A9C hairlines
export const INK: RGB = [0.02, 0.02, 0.024]
export const PARCHMENT: RGB = [0.902, 0.875, 0.796]   // #E6DFCB body text
export const FACE = "Jost"                            // geometric capitals (install.sh fonts)

export const src = (cr: any, c: RGB, a = 1) => cr.setSourceRGBA(c[0], c[1], c[2], a)

// The sigil: a diamond cut in two across the middle, a wedge at either side
// pointing in, a disc above and one below. `s` is how far it reaches from its
// centre, up or down.
export function sigil(cr: any, cx: number, cy: number, s: number, c: RGB = GOLD, a = 1) {
  const u = s / 59
  cr.save()
  cr.translate(cx, cy); cr.scale(u, u)
  cr.setLineJoin(cairo.LineJoin.ROUND)
  src(cr, c, a)
  const tri = (pts: number[], width: number) => {
    cr.newPath(); cr.moveTo(pts[0], pts[1]); cr.lineTo(pts[2], pts[3]); cr.lineTo(pts[4], pts[5]); cr.closePath()
    cr.setLineWidth(width); cr.fillPreserve(); cr.stroke()   // the stroke rounds the corners
  }
  tri([0, -34, 30, -5, -30, -5], 6); tri([0, 34, 30, 5, -30, 5], 6)
  tri([-39, 0, -48, -9, -48, 9], 4); tri([39, 0, 48, -9, 48, 9], 4)
  cr.newPath(); cr.arc(0, -52, 7, 0, 2 * Math.PI); cr.fill()
  cr.newPath(); cr.arc(0, 52, 7, 0, 2 * Math.PI); cr.fill()
  cr.restore()
}

export function ring(cr: any, cx: number, cy: number, r: number, c: RGB, width = 1, a = 1) {
  cr.newPath(); cr.arc(cx, cy, r, 0, 2 * Math.PI); src(cr, c, a); cr.setLineWidth(width); cr.stroke()
}
export function disc(cr: any, cx: number, cy: number, r: number, c: RGB, a = 1) {
  cr.newPath(); cr.arc(cx, cy, r, 0, 2 * Math.PI); src(cr, c, a); cr.fill()
}
// n small dots on a circle.
export function dotRing(cr: any, cx: number, cy: number, R: number, n: number, r: number, c: RGB, a = 1, turn = 0) {
  src(cr, c, a)
  for (let i = 0; i < n; i++) {
    const t = turn + (2 * Math.PI * i) / n
    cr.newPath(); cr.arc(cx + R * Math.cos(t), cy + R * Math.sin(t), r, 0, 2 * Math.PI); cr.fill()
  }
}
// A scalloped ring: n small arches standing on a circle of radius R, each w
// wide at its foot and h high.
export function petals(cr: any, cx: number, cy: number, R: number, n: number, w: number, h: number, c: RGB, width = 1, a = 1) {
  src(cr, c, a); cr.setLineWidth(width)
  for (let i = 0; i < n; i++) {
    cr.save()
    cr.translate(cx, cy); cr.rotate((2 * Math.PI * i) / n); cr.translate(0, -R)
    cr.scale(w / 2, h)
    cr.newPath(); cr.arc(0, 0, 1, Math.PI, 2 * Math.PI)
    cr.restore()   // back to plain measures, so the line is as wide all the way round
    cr.stroke()
  }
}
// A seal: ring, scallops, a ring of dots (violet), a faint inner ring. What
// stands in the middle is the caller's. R is the outer ring.
export function seal(cr: any, cx: number, cy: number, R: number, o: { dots?: RGB | null, lit?: number, width?: number, solid?: boolean } = {}) {
  const lit = o.lit ?? 1, g = lit >= 1 ? GOLD : GOLD_MID
  ring(cr, cx, cy, R, g, o.width ?? Math.max(1, R * 0.042), lit >= 1 ? 1 : 0.8)
  petals(cr, cx, cy, R * 0.87, Math.max(10, Math.round(R * 0.76)), R * 0.17, R * 0.1, g, Math.max(0.8, R * 0.024))
  if (o.solid) ring(cr, cx, cy, R * 0.72, o.dots ?? VIOLET, Math.max(1.5, R * 0.07))
  else if (o.dots !== null) dotRing(cr, cx, cy, R * 0.72, Math.max(12, Math.round(R * 1.05)), Math.max(0.6, R * 0.02), o.dots ?? VIOLET)
  ring(cr, cx, cy, R * 0.62, GOLD_DIM, Math.max(0.7, R * 0.022))
}

// One glyph of the row, centred on (x, y) and about 2u across.
const ROW = "dptttccsccuuuqd"
function glyph(cr: any, g: string, x: number, y: number, u: number, c: RGB, a: number, turn: number) {
  cr.save()
  cr.translate(x, y); cr.rotate(turn)
  src(cr, c, a)
  cr.newPath()
  if (g === "d") { cr.arc(0, 0, u * 0.86, 0, 2 * Math.PI); cr.fill() }
  else if (g === "p" || g === "q") {   // a disc with a quarter cut away
    if (g === "q") cr.rotate(Math.PI)
    cr.moveTo(0, 0); cr.lineTo(u * 0.92, 0); cr.arc(0, 0, u * 0.92, 0, 1.5 * Math.PI); cr.closePath(); cr.fill()
  } else if (g === "t" || g === "u") {
    const d = g === "t" ? 1 : -1
    cr.moveTo(-u, -0.7 * u * d); cr.lineTo(u, -0.7 * u * d); cr.lineTo(0, 0.75 * u * d); cr.closePath(); cr.fill()
  } else if (g === "c") {
    cr.moveTo(-u, -0.5 * u); cr.lineTo(0, 0.55 * u); cr.lineTo(u, -0.5 * u)
    cr.setLineWidth(Math.max(1, u * 0.38)); cr.stroke()
  } else {   // "s": the sigil, small
    cr.restore(); sigil(cr, x, y, u * 1.7, c, a); return
  }
  cr.restore()
}
// A row of glyphs from (x0, y0) to (x1, y1): straight down or straight across.
// Read down, the triangles point down then up; across, right then left.
export function glyphRow(cr: any, x0: number, y0: number, x1: number, y1: number, pitch: number, u: number, c: RGB = GOLD, a = 1, start = 0) {
  const len = Math.hypot(x1 - x0, y1 - y0), n = Math.floor(len / pitch)
  if (n < 1) return
  const across = Math.abs(x1 - x0) > Math.abs(y1 - y0), turn = across ? -Math.PI / 2 : 0
  const dx = (x1 - x0) / len, dy = (y1 - y0) / len, pad = (len - (n - 1) * pitch) / 2
  for (let i = 0; i < n; i++)
    glyph(cr, ROW[(start + i) % ROW.length], x0 + dx * (pad + i * pitch), y0 + dy * (pad + i * pitch), u, c, a, turn)
}
// A column (or row) of the same small mark: tiny triangles or dots, in blocks
// of eight with a gap between, alternating.
export function markRun(cr: any, x0: number, y0: number, x1: number, y1: number, pitch: number, u: number, c: RGB = GOLD_MID, a = 1) {
  const len = Math.hypot(x1 - x0, y1 - y0), dx = (x1 - x0) / len, dy = (y1 - y0) / len
  const across = Math.abs(x1 - x0) > Math.abs(y1 - y0)
  src(cr, c, a)
  for (let d = pitch / 2, i = 0; d < len; d += pitch, i++) {
    const block = Math.floor(i / 10)
    if (i % 10 >= 8) continue
    const x = x0 + dx * d, y = y0 + dy * d
    cr.newPath()
    if (block % 2) cr.arc(x, y, u * 0.72, 0, 2 * Math.PI)
    else if (across) { cr.moveTo(x - u, y - u); cr.lineTo(x - u, y + u); cr.lineTo(x + u * 0.9, y); cr.closePath() }
    else { cr.moveTo(x - u, y - u); cr.lineTo(x + u, y - u); cr.lineTo(x, y + u * 0.9); cr.closePath() }
    cr.fill()
  }
}
// A band of teeth: tiny triangles side by side along a line, their points
// towards (nx, ny). For the edges of a panel.
export function teeth(cr: any, x0: number, y0: number, x1: number, y1: number, pitch: number, depth: number, nx: number, ny: number, c: RGB = GOLD, a = 1) {
  const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(len / pitch)), p = len / n
  const dx = (x1 - x0) / len, dy = (y1 - y0) / len, half = p * 0.4
  src(cr, c, a)
  for (let i = 0; i < n; i++) {
    const x = x0 + dx * (i + 0.5) * p, y = y0 + dy * (i + 0.5) * p
    cr.newPath()
    cr.moveTo(x - dx * half, y - dy * half); cr.lineTo(x + dx * half, y + dy * half)
    cr.lineTo(x + nx * depth, y + ny * depth); cr.closePath(); cr.fill()
  }
}
// A gold band across, h high, cut with two rows of teeth point to point, and
// crossed by a violet line every `every` px: the border of the emperor's hangings.
export function band(cr: any, x: number, y: number, w: number, h: number, every = 0) {
  src(cr, GOLD); cr.rectangle(x, y, w, h); cr.fill()
  const pitch = h * 0.72, n = Math.max(1, Math.round(w / pitch)), p = w / n
  src(cr, INK)
  for (let i = 0; i < n; i++) {
    const cx = x + (i + 0.5) * p
    cr.newPath(); cr.moveTo(cx - p * 0.38, y + h * 0.16); cr.lineTo(cx + p * 0.38, y + h * 0.16); cr.lineTo(cx, y + h * 0.48); cr.closePath(); cr.fill()
    cr.newPath(); cr.moveTo(cx - p * 0.38, y + h * 0.84); cr.lineTo(cx + p * 0.38, y + h * 0.84); cr.lineTo(cx, y + h * 0.52); cr.closePath(); cr.fill()
  }
  if (every > 0) {
    src(cr, VIOLET_DEEP)
    for (let vx = x + every; vx < x + w - 2; vx += every) { cr.rectangle(Math.round(vx) - 1, y, 2, h); cr.fill() }
  }
}
// A line across with a half-round notch in the middle (r), dipping down or up.
export function notchLine(cr: any, x0: number, x1: number, y: number, r: number, up = false, c: RGB = GOLD, width = 1.2) {
  const cx = (x0 + x1) / 2
  cr.newPath(); cr.moveTo(x0, y); cr.lineTo(cx - r, y)
  if (up) cr.arc(cx, y, r, Math.PI, 2 * Math.PI); else cr.arcNegative(cx, y, r, Math.PI, 0)
  cr.lineTo(x1, y)
  src(cr, c); cr.setLineWidth(width); cr.stroke()
}
// Capitals set wide apart, centred on (cx, cy) (or from x = cx with align
// "left"). Returns the width. track is the space added after each letter.
export function tracked(cr: any, s: string, cx: number, cy: number, size: number, track: number, c: RGB, a = 1, bold = false, align: "centre" | "left" = "centre", face = FACE): number {
  cr.selectFontFace(face, 0, bold ? 1 : 0)
  cr.setFontSize(Math.max(8, size))
  const chars = [...s], adv = chars.map((ch) => cr.textExtents(ch).xAdvance)
  const width = adv.reduce((p, v) => p + v, 0) + track * Math.max(0, chars.length - 1)
  const fe = cr.textExtents("H")
  let x = align === "left" ? cx : cx - width / 2
  const y = Math.round(cy + fe.height / 2)
  src(cr, c, a)
  chars.forEach((ch, i) => { cr.moveTo(x, y); cr.showText(ch); x += adv[i] + track })
  return width
}
export function trackedWidth(cr: any, s: string, size: number, track: number, bold = false, face = FACE): number {
  cr.selectFontFace(face, 0, bold ? 1 : 0)
  cr.setFontSize(Math.max(8, size))
  const chars = [...s]
  return chars.reduce((p, ch) => p + cr.textExtents(ch).xAdvance, 0) + track * Math.max(0, chars.length - 1)
}
