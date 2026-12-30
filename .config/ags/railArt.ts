// How the FRAME bar's rail is drawn (components/Rail.ts lays it out, keeps
// its state and handles the pointer). Each look is code, not a picture, like
// the notification looks in notifyArt.ts, and belongs with one of them:
//
//   glass    the Settings cards: frosted cards with a thin outline, the active
//            workspace a pill in the theme's highlight. The theme's colours.
//   lancet   Herald's stained glass as a tall leaded window: diamond panes
//            down the rail and a red crusader cross on them, its bar the whole
//            height of the window; the mark in a medallion at the head, the
//            workspaces and status as roundels on the bar (the lit workspace
//            is where you are). It shows no time.
//   dash     the K.I.T.T. panel: workspaces are the scanner stood on end,
//            brightest where you are; the voice box shows the volume; lit
//            dashboard buttons for the rest and a red readout for the time.
//   sigil    Leviathan: the emperor's sigil at the head in gold foil, a column
//            of small glyphs between bands of teeth, the workspaces fine gold
//            rings (where you are: a gold disc in a scalloped ring and a ring
//            of violet dots), status in the same rings. It shows no time.
//
// Sharp edges and solid colour only. A look is drawn `design` px wide and
// scaled to the rail's real width, so Bar Studio's rail width resizes it whole.
import Gtk from "gi://Gtk?version=3.0"
import { stain, glassGrey, glassGothic, foil, BLACKLETTER_BOLD } from "./glassTone"
import { rgbOf, LIGHT_FALLBACK, type RGB } from "./colors"
import * as levi from "./leviArt"

export type RailLookName = "glass" | "lancet" | "dash" | "sigil"
export const RAIL_LOOKS: RailLookName[] = ["glass", "lancet", "dash", "sigil"]

export interface Zone { id: string, x: number, y: number, w: number, h: number }

export interface RailState {
  count: number                 // workspaces shown, 1..count
  focused: number
  pos: number                   // focused, sliding there while a switch animates
  used: Set<number>
  vol: number                   // 0..1
  muted: boolean
  bt: { powered: boolean, connected: boolean } | null
  wifi: { enabled: boolean, ssid: string } | null
  bat: { pct: number, charging: boolean } | null
  hh: string
  mm: string
  hover: string | null          // id of the zone under the pointer
}

// Sizes in design px, top to bottom: the mark, the workspaces (centred), the
// status cells, the clock.
export interface RailLook {
  design: number                // width the look is drawn at
  top: number                   // space above the mark
  mark: number                  // height of the mark's zone
  cell: number                  // one workspace
  cellGap: number
  stat: number                  // one status cell
  statGap: number
  volExtra: number              // extra height on the volume cell (dash: the voice box)
  between: number               // status to clock
  clock: number
  bottom: number                // space under the clock
  paint(cr: any, da: Gtk.Widget, k: number, w: number, h: number, zones: Zone[], st: RailState, mark: (cx: number, cy: number, h: number) => void): void
}

const FONT = "JetBrainsMono Nerd Font"
const G = {
  vol: "\u{f057e}", mute: "\u{f075f}", bt: "\u{f00af}", btOn: "\u{f00b1}",
  wifi: "\u{f05a9}", wifiOff: "\u{f05aa}", bat: "\u{f0079}", charge: "\u{f0084}",
}

function hsv(h: number, s: number, v: number): RGB {
  h = ((h % 360) + 360) % 360; s = Math.min(1, Math.max(0, s)); v = Math.min(1, Math.max(0, v))
  ;[s, v] = stain(h, s, v)
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return [r + m, g + m, b + m]
}
function rng(seed: number) {   // mulberry32
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function roundRect(cr: any, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  cr.newSubPath()
  cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0)
  cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2)
  cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI)
  cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI)
  cr.closePath()
}
// Text centred on (cx, cy). Never below 9px: smaller smears.
function text(cr: any, s: string, cx: number, cy: number, size: number, rgb: RGB, a = 1, bold = true, face = FONT) {
  cr.selectFontFace(face, 0, bold ? 1 : 0)
  cr.setFontSize(Math.max(9, size))
  const e = cr.textExtents(s)
  cr.moveTo(Math.round(cx - e.width / 2 - e.xBearing), Math.round(cy - e.height / 2 - e.yBearing))
  cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], a)
  cr.showText(s)
}
const zone = (zones: Zone[], id: string) => zones.find((z) => z.id === id)
const wsZones = (zones: Zone[]) => zones.filter((z) => z.id.startsWith("ws:"))
const idOf = (z: Zone) => Number(z.id.slice(3))
const mid = (z: Zone): [number, number] => [z.x + z.w / 2, z.y + z.h / 2]
// Where the sliding marker sits: the focused cell's top, between cells mid-switch.
function slideY(ws: Zone[], pos: number): number {
  if (!ws.length) return 0
  const pitch = ws.length > 1 ? ws[1].y - ws[0].y : ws[0].h
  return ws[0].y + (Math.min(ws.length, Math.max(1, pos)) - 1) * pitch
}

// What each status cell shows, the same facts for every look.
function status(st: RailState) {
  return {
    vol: { glyph: st.muted ? G.mute : G.vol, on: !st.muted },
    bt: st.bt && { glyph: st.bt.connected ? G.btOn : G.bt, on: st.bt.powered, lit: st.bt.connected },
    net: st.wifi && { glyph: st.wifi.enabled ? G.wifi : G.wifiOff, on: st.wifi.enabled, lit: st.wifi.enabled && !!st.wifi.ssid },
    bat: st.bat && { glyph: st.bat.charging ? G.charge : G.bat, low: st.bat.pct <= 20 && !st.bat.charging, pct: `${st.bat.pct}%` },
  }
}

// ── glass: the Settings cards ───────────────────────────────────────────────
const glass: RailLook = {
  design: 52, top: 10, mark: 50, cell: 38, cellGap: 0, stat: 36, statGap: 0, volExtra: 0, between: 22, clock: 62, bottom: 10,
  paint(cr, da, k, w, _h, zones, st, mark) {
    const fg = rgbOf(da, "fg_bright", LIGHT_FALLBACK), dim = rgbOf(da, "fg_dim", LIGHT_FALLBACK)
    const hi = rgbOf(da, "highlight", LIGHT_FALLBACK), hiFg = rgbOf(da, "highlight_fg")
    const x0 = Math.round(6 * k), cw = w - 2 * x0, cx = w / 2
    const card = (y: number, h: number) => {
      roundRect(cr, x0 + 0.5, Math.round(y) + 0.5, cw - 1, Math.round(h) - 1, 10 * k)
      cr.setSourceRGBA(fg[0], fg[1], fg[2], 0.06)
      cr.fillPreserve()
      cr.setSourceRGBA(fg[0], fg[1], fg[2], 0.16)
      cr.setLineWidth(1)
      cr.stroke()
    }
    const hover = (z: Zone) => {
      if (st.hover !== z.id) return
      roundRect(cr, x0 + 5 * k, z.y + 2 * k, cw - 10 * k, z.h - 4 * k, 7 * k)
      cr.setSourceRGBA(fg[0], fg[1], fg[2], 0.12)
      cr.fill()
    }

    const m = zone(zones, "mark")!
    card(m.y, m.h)
    hover(m)
    mark(cx, m.y + m.h / 2, 26 * k)

    const ws = wsZones(zones)
    if (ws.length) {
      const first = ws[0], last = ws[ws.length - 1], padY = 6 * k
      card(first.y - padY, last.y + last.h - first.y + 2 * padY)
      ws.forEach(hover)
      roundRect(cr, x0 + 5 * k, slideY(ws, st.pos) + 2 * k, cw - 10 * k, first.h - 4 * k, 7 * k)   // the highlight pill
      cr.setSourceRGBA(hi[0], hi[1], hi[2], 1)
      cr.fill()
      for (const z of ws) {
        const id = idOf(z), [zx, zy] = mid(z), used = st.used.has(id)
        if (id === st.focused) text(cr, String(id), zx, zy, 14 * k, hiFg)
        else {
          text(cr, String(id), zx, zy, 13 * k, used ? fg : dim, used ? 1 : 0.55, used)
          if (used) {   // a window lives here: a solid tick at the edge
            cr.rectangle(x0 + Math.round(5 * k), Math.round(zy - 6 * k), Math.max(2, Math.round(2 * k)), Math.round(12 * k))
            cr.setSourceRGBA(fg[0], fg[1], fg[2], 0.9)
            cr.fill()
          }
        }
      }
    }

    const s = status(st), cells = zones.filter((z) => ["vol", "bt", "net", "bat"].includes(z.id))
    if (cells.length) {
      const first = cells[0], last = cells[cells.length - 1], padY = 6 * k
      card(first.y - padY, last.y + last.h - first.y + 2 * padY)
      for (const z of cells) {
        hover(z)
        const [zx, zy] = mid(z)
        if (z.id === "bat" && s.bat) {
          const c = s.bat.low ? rgbOf(da, "red", LIGHT_FALLBACK) : fg
          text(cr, s.bat.glyph, zx - 13 * k, zy, 14 * k, c, 1, false)
          text(cr, s.bat.pct, zx + 7 * k, zy, (s.bat.pct.length > 3 ? 9 : 10) * k, c)
        } else {
          const it = (s as any)[z.id]
          if (it) text(cr, it.glyph, zx, zy, 19 * k, it.on ? fg : dim, it.on ? 1 : 0.6, false)
        }
      }
    }

    const c = zone(zones, "clock")!
    card(c.y, c.h)
    hover(c)
    text(cr, st.hh, cx, c.y + c.h / 2 - 11 * k, 17 * k, fg)
    text(cr, st.mm, cx, c.y + c.h / 2 + 11 * k, 17 * k, dim)
  },
}

// ── lancet: Herald's stained glass ──────────────────────────────────────────
// The same hues as a normal notification card (notifyArt.ts): a blue field,
// amber for the medallion and what is lit, a pale piece now and then.
const FIELD = 203, AMBER = 27, PALE = 52
const LEAD: RGB = [0.02, 0.02, 0.03]
interface Quarry { x: number, y: number, kind: number, tone: number, hue: number }
const quarries = new Map<string, Quarry[]>()   // a window's panes, by its size

// gothic: the head is cut as tracery (a quatrefoil over two small lancets, the
// red bar the mullion between them) and the workspaces are quatrefoils.
const lancetLook = (gothic: boolean): RailLook => ({
  design: 48, top: 8, mark: gothic ? 168 : 130, cell: 42, cellGap: 0, stat: 34, statGap: 0, volExtra: 0, between: 0, clock: 0, bottom: 26,   // no clock in this look
  paint(cr, _da, k, w, h, zones, st, mark) {
    const x0 = Math.round(5 * k), x1 = w - x0, y0 = Math.round(8 * k), y1 = h - y0
    const ww = x1 - x0, cx = w / 2
    const lead = (width: number) => { cr.setSourceRGBA(LEAD[0], LEAD[1], LEAD[2], 1); cr.setLineWidth(width * k); cr.stroke() }
    const fillLead = (rgb: RGB, a: number, width: number) => { cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], a); cr.fillPreserve(); lead(width) }
    const windowPath = () => {   // a lancet: a pointed arch at the head, a square foot
      arch(x0, x1, y0, y1, (gothic ? 62 : 30) * k)
    }
    const arch = (ax0: number, ax1: number, top: number, bottom: number, rise: number) => {
      const ac = (ax0 + ax1) / 2, aw = ax1 - ax0
      cr.newPath()
      cr.moveTo(ax0, bottom); cr.lineTo(ax0, top + rise)
      cr.curveTo(ax0, top + rise * 0.45, ac - aw * 0.22, top + rise * 0.13, ac, top)
      cr.curveTo(ac + aw * 0.22, top + rise * 0.13, ax1, top + rise * 0.45, ax1, top + rise)
      cr.lineTo(ax1, bottom); cr.closePath()
    }
    // light: 1 = lit glass; lower = the same glass with no light behind it
    // red: the ring in the cross's red (grey glass marks where you are with it)
    const ring = (x: number, y: number, r0: number, r1: number, n: number, light = 1, red = false) => {
      for (let i = 0; i < n; i++) {
        cr.newPath()
        cr.arc(x, y, r1, (2 * Math.PI * i) / n, (2 * Math.PI * (i + 1)) / n)
        cr.arcNegative(x, y, r0, (2 * Math.PI * (i + 1)) / n, (2 * Math.PI * i) / n)
        cr.closePath()
        fillLead(red ? hsv(356 + (i % 2 ? 3 : -3), 0.92, (i % 2 ? 1 : 0.8) * light)
          : hsv(AMBER + (i % 2 ? 10 : -6), 0.9 - 0.3 * (1 - light), (i % 2 ? 1 : 0.82) * light), 0.92, 1.7)
      }
    }
    // under the pointer a roundel is a little brighter, nothing drawn round it
    const hot = (id: string) => st.hover === id
    const disc = (id: string) => hsv(212, hot(id) ? 0.7 : 0.8, hot(id) ? 0.36 : 0.2)

    const m = zone(zones, "mark")!, ws = wsZones(zones)
    const my = m.y + (gothic ? 44 : 50) * k
    // the light falls from the medallion and from the workspace you are on
    const here = ws.find((z) => idOf(z) === st.focused)
    const lights = [my, ...(here ? [here.y + here.h / 2] : [])]
    const lit = (y: number) => Math.max(0, 1 - Math.min(...lights.map((l) => Math.abs(y - l))) / (330 * k))

    cr.save()
    windowPath(); cr.clip()
    // the field: quarries (diamond panes), as a plain lancet is glazed
    const dw = ww / 2, dh = 26 * k, key = `${w}x${h}`
    let panes = quarries.get(key)
    if (!panes) {
      const r = rng(7)
      panes = []
      for (let row = 0, y = y0 - dh; y < y1 + dh; row++, y += dh / 2)
        for (let col = -1; col < 3; col++)
          panes.push({ x: x0 + col * dw + (row % 2 ? dw / 2 : 0), y, kind: r(), tone: r(), hue: r() })
      if (quarries.size > 8) quarries.clear()
      quarries.set(key, panes)
    }
    for (const p of panes) {
      cr.newPath()
      cr.moveTo(p.x + dw / 2, p.y); cr.lineTo(p.x + dw, p.y + dh / 2)
      cr.lineTo(p.x + dw / 2, p.y + dh); cr.lineTo(p.x, p.y + dh / 2); cr.closePath()
      const v = (0.34 + 0.5 * lit(p.y + dh / 2)) * (0.82 + 0.18 * p.tone)
      const rgb = p.kind < 0.07 ? hsv(PALE, 0.3, v + 0.1)
        : p.kind < 0.12 ? hsv(AMBER + (p.hue - 0.5) * 14, 0.9, v + 0.05)
        : hsv(FIELD + (p.hue - 0.5) * 32, 0.84, v)
      fillLead(rgb, 0.5, 2.2)
    }

    // the glass runs the whole way down: nothing but roundels over it
    const s = status(st), cells = zones.filter((z) => ["vol", "bt", "net", "bat"].includes(z.id))

    // the crusader cross: a red bar the whole way down the window, in leaded
    // lengths as real glass would be cut, its arms flared (a cross pattée) and
    // crossing under the medallion; it stands on the window's sill
    // dull where no light falls on it, as the panes round it are
    const red = (y: number, tone = 1) => hsv(356, 0.92, (0.24 + 0.72 * lit(y) * lit(y)) * tone)
    const half = 5 * k, cy = m.y + (gothic ? 136 : 104) * k, cut = 52 * k
    const barTop = gothic ? m.y + 82 * k : y0   // under the tracery the bar starts where the small lancets do
    if (gothic) for (const [a0, a1] of [[x0 + k, cx - half - k], [cx + half + k, x1 - k]]) {
      arch(a0, a1, barTop, y1, 20 * k); lead(2.6)
    }
    for (let y = barTop, i = 0; y < y1; y += cut, i++) {
      const y2 = Math.min(y1, y + cut)
      cr.newPath(); cr.rectangle(cx - half, y, 2 * half, y2 - y)
      fillLead(red((y + y2) / 2, i % 2 ? 0.9 : 1), 0.92, 2)
    }
    for (const dir of [-1, 1]) {   // the arms, to the edge of the window
      const edge = dir < 0 ? x0 : x1
      cr.newPath()
      cr.moveTo(cx + dir * half, cy - half); cr.lineTo(edge, cy - 11 * k)
      cr.lineTo(edge, cy + 11 * k); cr.lineTo(cx + dir * half, cy + half); cr.closePath()
      fillLead(red(cy), 0.92, 2)
    }
    cr.newPath()   // the foot, flared the same way
    cr.moveTo(cx - half, y1 - 16 * k); cr.lineTo(cx + half, y1 - 16 * k)
    cr.lineTo(cx + 13 * k, y1); cr.lineTo(cx - 13 * k, y1); cr.closePath()
    fillLead(red(y1 - 8 * k), 0.92, 2)
    cr.newPath(); cr.rectangle(cx - half, cy - half, 2 * half, 2 * half)   // the crossing
    fillLead(red(cy, 1.1), 0.95, 2)

    // workspaces: the same ringed roundel for each, threaded on the bar. Only
    // the one you are on is lit; the rest are that glass with no light behind
    // it, a little less dark where a window lives.
    for (const z of ws) {
      const id = idOf(z), [zx, zy] = mid(z), r = Math.min(12 * k, z.h / 2 - 4 * k)
      const here = id === st.focused, used = st.used.has(id)
      const light = Math.min(1, (here ? 1 : used ? 0.5 : 0.3) + (hot(z.id) ? 0.22 : 0))
      const face = hsv(32, here ? (hot(z.id) ? 0.6 : 0.82) : 0.55, light)
      if (gothic) {   // a quatrefoil inside a quatrefoil
        const R = Math.min(19 * k, z.h / 2 - 1.5 * k)
        foil(cr, zx, zy, R, 4, 0, 0.7)
        fillLead(here && glassGrey() ? hsv(356, 0.92, 1) : hsv(AMBER, 0.9 - 0.3 * (1 - light), 0.9 * light), 0.92, 2.4)
        foil(cr, zx, zy, R - 4.5 * k, 4, 0, 0.8)
        fillLead(face, 0.95, 1.8)
        if (here) text(cr, String(id), zx, zy, 15 * k, [0.05, 0.03, 0.02], 1, true, BLACKLETTER_BOLD)
        else text(cr, String(id), zx, zy, 14 * k, [1, 1, 1], used ? 1 : 0.6, true, BLACKLETTER_BOLD)
        continue
      }
      ring(zx, zy, r, r + 5 * k, 10, light, here && glassGrey())
      cr.newPath(); cr.arc(zx, zy, r, 0, 2 * Math.PI)
      fillLead(face, 0.95, 2)
      if (here) text(cr, String(id), zx, zy, 13 * k, [0.05, 0.03, 0.02])
      else text(cr, String(id), zx, zy, 12 * k, [1, 1, 1], used ? 1 : 0.6)
    }

    // the head: the medallion holding the mark, on the cross's upper arm
    if (gothic) {   // a quatrefoil, a red light in each lobe, the mark at its heart
      foil(cr, cx, my, 23 * k, 4, Math.PI / 4)
      fillLead(hsv(FIELD, 0.5, 0.36), 0.95, 2.6)
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2
        cr.newPath(); cr.arc(cx + 11.5 * k * Math.cos(a), my + 11.5 * k * Math.sin(a), 5.2 * k, 0, 2 * Math.PI)
        fillLead(red(my), 0.95, 1.8)
      }
      cr.newPath(); cr.arc(cx, my, 10.5 * k, 0, 2 * Math.PI)
      fillLead(disc("mark"), 0.95, 2.2)
      mark(cx, my, 16 * k)
    } else {
      ring(cx, my, 14 * k, 19 * k, 12)
      cr.newPath(); cr.arc(cx, my, 14 * k, 0, 2 * Math.PI)
      fillLead(disc("mark"), 0.95, 2.2)
      mark(cx, my, 20 * k)
    }

    // the foot: the same ringed roundel round each status symbol, its ring lit
    // while the thing is on (sound not muted, Bluetooth connected, Wi-Fi up)
    for (const z of cells) {
      const [zx, zy] = mid(z), r = Math.min(11 * k, z.h / 2 - 6 * k)
      const it = (s as any)[z.id]
      const on = z.id === "bat" ? !!s.bat && !s.bat.low : z.id === "vol" ? s.vol.on : !!it?.lit
      ring(zx, zy, r, r + 5 * k, 10, on ? 1 : hot(z.id) ? 0.52 : 0.3)
      cr.newPath(); cr.arc(zx, zy, r, 0, 2 * Math.PI)
      fillLead(disc(z.id), 0.95, 2)
      if (z.id === "bat" && s.bat) text(cr, s.bat.pct, zx, zy, 9.5 * k, s.bat.low ? [1, 0.3, 0.25] : [1, 1, 1])
      else if (it) text(cr, it.glyph, zx, zy, 14 * k, [1, 1, 1], it.on ? 1 : 0.4, false)
    }
    cr.restore()
    windowPath(); lead(3)
  },
})
const lancet = lancetLook(false), lancetGothic = lancetLook(true)

// ── dash: the K.I.T.T. panel ────────────────────────────────────────────────
// The notification card's own colours (notifyArt.ts DASH), never the theme's.
const RED: RGB = [1.0, 0.10, 0.14], AMB: RGB = [1.0, 0.74, 0.10], GRN: RGB = [0.0, 1.0, 0.61]
const BEZEL: RGB = [0.07, 0.07, 0.075]

const dash: RailLook = {
  design: 48, top: 20, mark: 32, cell: 26, cellGap: 5, stat: 24, statGap: 6, volExtra: 84, between: 16, clock: 62, bottom: 22,
  paint(cr, _da, k, w, h, zones, st, mark) {
    const x0 = Math.round(4 * k), ww = w - 2 * x0, cx = w / 2
    const y0 = Math.round(8 * k)
    roundRect(cr, x0 + 0.7, y0 + 0.7, ww - 1.4, h - 2 * y0 - 1.4, 8 * k)   // the panel and its lit edge
    cr.setSourceRGBA(0.02, 0.02, 0.02, 0.9)
    cr.fillPreserve()
    cr.setSourceRGBA(RED[0], RED[1], RED[2], 0.9)
    cr.setLineWidth(1.4)
    cr.stroke()
    const bezel = (x: number, y: number, bw: number, bh: number, r: number, hot: boolean) => {
      roundRect(cr, Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(bw) - 1, Math.round(bh) - 1, r)
      cr.setSourceRGBA(BEZEL[0], BEZEL[1], BEZEL[2], 0.95)
      cr.fillPreserve()
      if (hot) cr.setSourceRGBA(1, 1, 1, 0.9)
      else cr.setSourceRGBA(RED[0], RED[1], RED[2], 0.5)
      cr.setLineWidth(1)
      cr.stroke()
    }

    const m = zone(zones, "mark")!
    bezel(cx - 16 * k, m.y, 32 * k, m.h, 5 * k, st.hover === "mark")
    mark(cx, m.y + m.h / 2, 22 * k)

    // workspaces: the scanner stood on end, brightest where you are
    const sx = x0 + Math.round(7 * k), sw = ww - 2 * Math.round(7 * k)
    for (const z of wsZones(zones)) {
      const id = idOf(z), a = Math.max(0.12, 1 - Math.abs(id - st.pos) / 3.2), [zx, zy] = mid(z)
      roundRect(cr, sx, z.y, sw, z.h, 2 * k)
      cr.setSourceRGBA(RED[0], RED[1], RED[2], a)
      cr.fill()
      if (st.used.has(id) && id !== st.focused) {   // a window lives here: a solid tick at the edge
        cr.rectangle(sx, z.y, Math.max(2, Math.round(3 * k)), z.h)
        cr.setSourceRGBA(1, 1, 1, 0.9)
        cr.fill()
      }
      if (a > 0.5) text(cr, String(id), zx, zy, 12 * k, [0, 0, 0])
      else text(cr, String(id), zx, zy, 12 * k, RED, 0.95)
      if (st.hover === z.id) {
        roundRect(cr, sx + 0.5, z.y + 0.5, sw - 1, z.h - 1, 2 * k)
        cr.setSourceRGBA(1, 1, 1, 0.9); cr.setLineWidth(1); cr.stroke()
      }
    }

    const s = status(st)
    const button = (z: Zone, y: number, bh: number, label: string, rgb: RGB, lit: boolean) => {
      const bx = x0 + Math.round(6 * k), bw = ww - 2 * Math.round(6 * k)
      roundRect(cr, bx + 0.5, Math.round(y) + 0.5, bw - 1, Math.round(bh) - 1, 3 * k)
      if (lit) {
        cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], 0.95)
        cr.fillPreserve()
      } else {
        cr.setSourceRGBA(BEZEL[0], BEZEL[1], BEZEL[2], 1)
        cr.fillPreserve()
      }
      if (st.hover === z.id) cr.setSourceRGBA(1, 1, 1, 0.9)
      else cr.setSourceRGBA(rgb[0], rgb[1], rgb[2], lit ? 0.95 : 0.5)
      cr.setLineWidth(1)
      cr.stroke()
      if (lit) text(cr, label, cx, y + bh / 2, 10.5 * k, [0, 0, 0])
      else text(cr, label, cx, y + bh / 2, 10.5 * k, rgb, 0.6)
    }
    for (const z of zones) {
      if (z.id === "vol") {
        // the voice box: three columns of bars growing from the middle, as loud as the volume
        const bh = dash.stat * k, top = z.y, boxH = z.h - bh - 14 * k, vy = top + boxH / 2
        const seg = Math.max(2, Math.round(3 * k)), gap = Math.max(1, Math.round(2 * k))
        const half = Math.max(1, Math.floor(boxH / 2 / (seg + gap)))
        const colW = Math.round(10 * k), colGap = Math.round(2 * k), vx = Math.round(cx - (3 * colW + 2 * colGap) / 2)
        const level = st.muted ? 0 : Math.min(1, st.vol)
        for (let c = 0; c < 3; c++) {
          const on = Math.round(half * level * (c === 1 ? 1 : 0.7))
          for (let i = 0; i < half; i++) for (const dir of [-1, 1]) {
            const y = dir < 0 ? vy - (i + 1) * (seg + gap) + gap / 2 : vy + i * (seg + gap) + gap / 2
            cr.rectangle(vx + c * (colW + colGap), Math.round(y), colW, seg)
            cr.setSourceRGBA(RED[0], RED[1], RED[2], i < on ? 0.95 : 0.12)
            cr.fill()
          }
        }
        button(z, z.y + z.h - bh, bh, "VOL", AMB, s.vol.on)
      } else if (z.id === "bt" && s.bt) button(z, z.y, z.h, "BT", RED, s.bt.lit)
      else if (z.id === "net" && s.net) button(z, z.y, z.h, "NET", GRN, s.net.lit)
      else if (z.id === "bat" && s.bat) button(z, z.y, z.h, s.bat.pct, s.bat.low ? RED : s.bat.glyph === G.charge ? GRN : AMB, true)
    }

    const c = zone(zones, "clock")!   // the readout
    bezel(x0 + 6 * k, c.y, ww - 12 * k, c.h, 3 * k, st.hover === "clock")
    text(cr, st.hh, cx, c.y + c.h / 2 - 12 * k, 18 * k, RED)
    text(cr, st.mm, cx, c.y + c.h / 2 + 12 * k, 18 * k, RED)
  },
}

// ── sigil: Leviathan ────────────────────────────────────────────────────────
// Its own gold, violet and black (leviArt.ts), never the theme's colours.
const sigilLook: RailLook = {
  design: 48, top: 8, mark: 116, cell: 40, cellGap: 0, stat: 38, statGap: 0, volExtra: 0, between: 0, clock: 0, bottom: 12,   // no clock in this look
  paint(cr, _da, k, w, h, zones, st) {
    const { GOLD, GOLD_LIGHT, GOLD_MID, GOLD_DIM, VIOLET, VIOLET_DEEP, INK } = levi
    const cx = w / 2, x0 = Math.round(2 * k), ww = w - 2 * x0
    roundRect(cr, x0, Math.round(4 * k), ww, h - Math.round(8 * k), 6 * k)   // the ground
    levi.src(cr, INK, 0.94); cr.fill()

    const m = zone(zones, "mark")!, ws = wsZones(zones)
    const cells = zones.filter((z) => ["vol", "bt", "net", "bat"].includes(z.id))
    const hot = (id: string) => st.hover === id

    // the head: the sigil under a double arch
    const sy = m.y + 66 * k
    cr.newPath(); cr.arc(cx, m.y + 30 * k, 17 * k, Math.PI, 2 * Math.PI)
    levi.src(cr, GOLD); cr.setLineWidth(Math.max(1, 1.2 * k)); cr.stroke()
    cr.newPath(); cr.arc(cx, m.y + 30 * k, 12 * k, Math.PI, 2 * Math.PI)
    levi.src(cr, GOLD_DIM); cr.setLineWidth(1); cr.stroke()
    levi.disc(cr, cx, m.y + 7 * k, 1.8 * k, GOLD)
    levi.sigil(cr, cx, sy, 27 * k, hot("mark") ? GOLD_LIGHT : GOLD)

    // a length of the hanging: teeth down both edges, a violet hairline inside
    // each, a column of glyphs in the middle and one of small marks either side
    const run = (top: number, bottom: number, start: number) => {
      if (bottom - top < 30 * k) return
      levi.notchLine(cr, x0 + 3 * k, w - x0 - 3 * k, top, 9 * k, false)
      levi.notchLine(cr, x0 + 3 * k, w - x0 - 3 * k, bottom, 9 * k, true)
      const a = top + 13 * k, b = bottom - 13 * k
      levi.teeth(cr, x0 + 2 * k, a, x0 + 2 * k, b, 5.2 * k, 3.6 * k, 1, 0)
      levi.teeth(cr, w - x0 - 2 * k, a, w - x0 - 2 * k, b, 5.2 * k, 3.6 * k, -1, 0)
      levi.src(cr, VIOLET_DEEP)
      for (const vx of [x0 + 8.5 * k, w - x0 - 8.5 * k]) { cr.rectangle(Math.round(vx) - 0.5, a, 1, b - a); cr.fill() }
      levi.glyphRow(cr, cx, a, cx, b, 10.5 * k, 2.9 * k, GOLD, 1, start)
      levi.markRun(cr, cx - 9.5 * k, a, cx - 9.5 * k, b, 6.2 * k, 1.5 * k)
      levi.markRun(cr, cx + 9.5 * k, a, cx + 9.5 * k, b, 6.2 * k, 1.5 * k)
    }
    const headBottom = m.y + m.h
    const wsTop = ws.length ? ws[0].y : h / 2, wsBottom = ws.length ? ws[ws.length - 1].y + ws[ws.length - 1].h : h / 2
    const statTop = cells.length ? cells[0].y : h - 12 * k
    run(headBottom - 6 * k, wsTop - 8 * k, 0)
    run(wsBottom + 8 * k, statTop - 8 * k, 7)

    // workspaces: a fine ring each, lit where a window lives. Where you are is
    // a gold disc in a scalloped ring; it slides to the next while you switch.
    for (const z of ws) {
      const id = idOf(z), [zx, zy] = mid(z), used = st.used.has(id), here = id === st.focused
      if (here) continue
      const lit = used || hot(z.id)
      levi.ring(cr, zx, zy, 15 * k, lit ? GOLD : GOLD_DIM, Math.max(1, (hot(z.id) ? 1.8 : 1.2) * k))
      levi.dotRing(cr, zx, zy, 11.6 * k, 20, Math.max(0.5, 0.55 * k), GOLD_DIM)
      text(cr, String(id), zx, zy, 15 * k, lit ? GOLD_LIGHT : GOLD_MID, 1, false, levi.FACE)
    }
    if (ws.length) {
      const zy = slideY(ws, st.pos) + ws[0].h / 2
      levi.disc(cr, cx, zy, 19.5 * k, INK)
      levi.ring(cr, cx, zy, 19 * k, GOLD, Math.max(1, 1.2 * k))
      levi.petals(cr, cx, zy, 15.8 * k, 16, 5 * k, 2.8 * k, GOLD, Math.max(0.8, 0.9 * k))
      levi.dotRing(cr, cx, zy, 13.4 * k, 22, Math.max(0.6, 0.75 * k), VIOLET)
      levi.disc(cr, cx, zy, 10.8 * k, GOLD)
      text(cr, String(st.focused), cx, zy, 16 * k, INK, 1, true, levi.FACE)
    }

    // the foot: the same ring round each status symbol, gold while the thing
    // is on (sound not muted, Bluetooth connected, Wi-Fi up)
    const s = status(st)
    if (cells.length) { levi.src(cr, GOLD); cr.rectangle(x0 + 3 * k, Math.round(statTop - 2 * k), ww - 6 * k, Math.max(1, Math.round(1.2 * k))); cr.fill() }
    for (const z of cells) {
      const [zx, zy] = mid(z), it = (s as any)[z.id]
      const on = z.id === "bat" ? !!s.bat && !s.bat.low : z.id === "vol" ? s.vol.on : !!it?.lit
      levi.ring(cr, zx, zy, 15.5 * k, on || hot(z.id) ? GOLD : GOLD_DIM, Math.max(1, (hot(z.id) ? 1.8 : 1.2) * k))
      levi.dotRing(cr, zx, zy, 12.4 * k, 24, Math.max(0.5, 0.5 * k), on ? GOLD_MID : GOLD_DIM)
      if (z.id === "bat" && s.bat) text(cr, s.bat.pct, zx, zy, 10.5 * k, s.bat.low ? [1, 0.3, 0.25] : GOLD_LIGHT, 1, false, levi.FACE)
      else if (it) text(cr, it.glyph, zx, zy, 15 * k, GOLD_LIGHT, it.on ? 1 : 0.45, false)
    }
  },
}

export const LOOKS: Record<RailLookName, RailLook> = { glass, lancet, dash, sigil: sigilLook }
// The look as this theme draws it: the lancet in Gothic tracery if the theme asks (look.tracery).
export const railLookFor = (name: RailLookName): RailLook => name === "lancet" && glassGothic() ? lancetGothic : LOOKS[name]

// Where everything sits on a rail w by h (real px), for `count` workspaces and
// the status cells this machine has. Workspaces are centred; if they do not
// fit between the mark and the status cells, the cells shrink.
export function layout(look: RailLook, w: number, h: number, count: number, cells: string[]): Zone[] {
  const k = w / look.design, out: Zone[] = []
  const markBottom = (look.top + look.mark) * k
  out.push({ id: "mark", x: 0, y: look.top * k, w, h: look.mark * k })
  const clockY = h - (look.bottom + look.clock) * k
  const heights = cells.map((id) => (look.stat + (id === "vol" ? look.volExtra : 0)) * k)
  const statH = heights.reduce((a, b) => a + b, 0) + Math.max(0, cells.length - 1) * look.statGap * k
  let y = clockY - look.between * k - statH
  const statTop = y
  const stats: Zone[] = []
  cells.forEach((id, i) => { stats.push({ id, x: 0, y, w, h: heights[i] }); y += heights[i] + look.statGap * k })
  const room = statTop - markBottom - 24 * k
  const gap = look.cellGap * k
  const cell = Math.max(12, Math.min(look.cell * k, (room - (count - 1) * gap) / count))
  const total = count * cell + (count - 1) * gap
  let top = Math.min(Math.max(h / 2 - total / 2, markBottom + 12 * k), Math.max(markBottom + 12 * k, statTop - 12 * k - total))
  for (let i = 1; i <= count; i++) { out.push({ id: `ws:${i}`, x: 0, y: Math.round(top), w, h: Math.round(cell) }); top += cell + gap }
  out.push(...stats)
  out.push({ id: "clock", x: 0, y: clockY, w, h: look.clock * k })
  return out
}
