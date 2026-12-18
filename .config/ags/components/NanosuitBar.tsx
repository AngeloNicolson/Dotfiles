// NANOSUIT bar style — a suit-HUD strip across the top (an original take on
// the 2007-era nanosuit HUD look). One reserved 64px band, nothing overlaps
// windows:
//
//   [ECO][BAL][MAX][CLOAK]   >> ▱▱▱▱▱▱ suit energy ▱▱▱ [72]    [22:14 SUN|14 DEC | glyphs]
//                                  ⬡ ⬡ ⬢ ⬡ ⬡ ⬡ ⬡  workspaces
//
// Mode tiles = power profiles (power-profiles-daemon) + CLOAK = do-not-disturb
// (dunst). Suit energy = battery. Honeycomb cells = workspaces (click to go,
// scroll to step). Colours follow Bar Studio's colour switch (suit / theme).
// No glow: hard strokes, a honeycomb texture and a dark tint band.
import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import Gtk from "gi://Gtk?version=3.0"
import { rgbOf, type RGB } from "../colors"
import Gdk from "gi://Gdk?version=3.0"
import GLib from "gi://GLib"
import Battery from "gi://AstalBattery"
import PowerProfiles from "gi://AstalPowerProfiles"
import { createState } from "ags"
import { execAsync } from "ags/process"
import { createPoll } from "ags/time"
import { shieldConfig, shieldPanel, setShieldPanel, toggleSettings } from "../state"
import { px } from "../scale"
import caps from "../capabilities"
import * as compositor from "../compositor"
import { StatusGlyphs } from "./BarWidgets"
import { ShieldPanelWindow } from "./ShieldBar"

const BAR_H = 64

const SUIT = { edge: [0.81, 0.91, 0.93] as RGB, acc: [0.5, 0.88, 0.83] as RGB, dim: [0.44, 0.54, 0.56] as RGB, low: [1, 0.35, 0.24] as RGB }
function look(w: Gtk.Widget) {
  if (shieldConfig.get().color === "reach") return SUIT
  return { edge: rgbOf(w, "fg_bright", SUIT.edge), acc: rgbOf(w, "highlight", SUIT.acc), dim: rgbOf(w, "fg_dim", SUIT.dim), low: rgbOf(w, "red", SUIT.low) }
}

// ── cairo helpers ────────────────────────────────────────────────────────────
const hexPath = (cr: any, x: number, y: number, r: number) => {
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 3 * i + Math.PI / 6
    if (i === 0) cr.moveTo(x + r * Math.cos(a), y + r * Math.sin(a))
    else cr.lineTo(x + r * Math.cos(a), y + r * Math.sin(a))
  }
  cr.closePath()
}
// honeycomb texture over whatever path is current (clips to it)
function honeycomb(cr: any, x0: number, y0: number, w: number, h: number, alpha = 0.32) {
  cr.save()
  cr.clip()
  const r = px(4.2), dx = r * Math.sqrt(3), dy = r * 1.5
  cr.setSourceRGBA(0, 0, 0, alpha)
  cr.setLineWidth(px(0.8))
  for (let row = -1, y = y0; y < y0 + h + dy; row++, y += dy)
    for (let x = x0 - dx + (row % 2 ? dx / 2 : 0); x < x0 + w + dx; x += dx) { hexPath(cr, x, y, r); cr.stroke() }
  cr.restore()
}
// cut-corner panel: top-left and bottom-right corners chamfered
function chamfer(cr: any, x: number, y: number, w: number, h: number, c: number) {
  cr.newPath()
  cr.moveTo(x + c, y); cr.lineTo(x + w, y); cr.lineTo(x + w, y + h - c)
  cr.lineTo(x + w - c, y + h); cr.lineTo(x, y + h); cr.lineTo(x, y + c); cr.closePath()
}
const TINT: [number, number, number, number] = [0.03, 0.06, 0.07, 0.62]

// ── mode tiles: power profiles + cloak (DND) ───────────────────────────────
// One shared source for every monitor's tiles. The profile is
// power-profiles-daemon's D-Bus property, pushed on change (also covers
// powerAuto's automatic switches). dunst has no change signal, so DND is
// polled — slowly, only while some bar shows the tiles — and re-read right
// after our own toggle.
const [profile, setProfile] = createState("")
const [paused, setPaused] = createState(false)
let tileBars = 0, dndTimer = 0, profileWatched = false
const readDnd = () => execAsync(["dunstctl", "is-paused"]).then((p) => setPaused(p.trim() === "true")).catch(() => {})
function watchModes(): () => void {
  if (caps.powerProfiles && !profileWatched) {
    profileWatched = true
    const pp = PowerProfiles.get_default()
    const sync = () => setProfile(pp.active_profile ?? "")
    pp.connect("notify::active-profile", sync)
    sync()
  }
  if (caps.dunst && tileBars++ === 0) {
    readDnd()
    dndTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 30, () => { readDnd(); return GLib.SOURCE_CONTINUE })
  }
  return () => {
    if (caps.dunst && --tileBars === 0 && dndTimer) { GLib.source_remove(dndTimer); dndTimer = 0 }
  }
}

function ModeTiles() {
  const box = (<box name="ns-tiles" valign={Gtk.Align.CENTER} />) as Gtk.Box
  const MODES = [
    { id: "power-saver", icon: "\u{f032a}", label: "ECO", tip: "Power saver" },
    { id: "balanced", icon: "\u{f05d1}", label: "BAL", tip: "Balanced" },
    { id: "performance", icon: "\u{f140b}", label: "MAX", tip: "Performance" },
  ]
  const tiles: { btn: Gtk.Button, on: () => boolean, labels: Gtk.Widget[] }[] = []
  const tile = (icon: string, label: string, tip: string, on: () => boolean, click: () => void) => {
    const btn = new Gtk.Button({ visible: true, tooltip_text: tip })
    btn.set_name("ns-tile")
    btn.set_size_request(px(78), px(46))
    const iconL = (<label name="ns-tile-icon" label={icon} />) as Gtk.Widget
    const textL = (<label name="ns-tile-label" label={label} />) as Gtk.Widget
    const inner = (<box vertical valign={Gtk.Align.CENTER}>{iconL}{textL}</box>) as Gtk.Widget
    btn.add(inner)
    btn.connect("draw", (_w: any, cr: any) => {
      const { edge, acc } = look(btn)
      const w = btn.get_allocated_width(), h = btn.get_allocated_height(), c = px(10)
      const active = on()
      chamfer(cr, 0.5, 0.5, w - 1, h - 1, c)
      if (active) { cr.setSourceRGBA(...acc, 0.88); cr.fillPreserve(); honeycomb(cr, 0, 0, w, h, 0.14); chamfer(cr, 0.5, 0.5, w - 1, h - 1, c) }
      else { cr.setSourceRGBA(...TINT); cr.fillPreserve() }
      cr.setSourceRGBA(...(active ? acc : edge), active ? 1 : 0.45)
      cr.setLineWidth(px(1))
      cr.stroke()
      return false
    })
    btn.connect("clicked", click)
    tiles.push({ btn, on, labels: [iconL, textL] })
    box.add(btn)
  }
  // class on the labels themselves: a class change on the button didn't restyle them
  const refresh = () => tiles.forEach((t) => {
    for (const w of [t.btn, ...t.labels]) {
      const ctx = w.get_style_context()
      t.on() ? ctx.add_class("on") : ctx.remove_class("on")
    }
    t.btn.queue_draw()
  })
  if (caps.powerProfiles) {
    for (const m of MODES) tile(m.icon, m.label, m.tip, () => profile.get() === m.id, () => {
      setProfile(m.id)
      execAsync(["powerprofilesctl", "set", m.id]).catch(() => {})
    })
  }
  if (caps.dunst) {
    tile("\u{f0209}", "CLOAK", "Do not disturb", () => paused.get(), () => {
      const next = !paused.get()
      setPaused(next)
      execAsync(["dunstctl", "set-paused", next ? "true" : "false"]).then(readDnd).catch(() => {})
    })
  }
  const unsubs = [watchModes(), profile.subscribe(refresh), paused.subscribe(refresh), shieldConfig.subscribe(refresh)]
  refresh()
  box.connect("destroy", () => unsubs.forEach((u) => u()))
  return box
}

// ── centre: suit energy (battery) + honeycomb workspaces ───────────────────
function EnergyAndWorkspaces() {
  const da = new Gtk.DrawingArea({ visible: true })
  const W = px(640), H = px(BAR_H)
  da.set_size_request(W, H)
  da.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.SCROLL_MASK | Gdk.EventMask.SMOOTH_SCROLL_MASK)
  const bat = Battery.get_default()
  const hasBat = !!caps.battery && !!bat?.is_present
  const cells: { id: number, x: number, y: number }[] = []

  da.connect("draw", (_w: any, cr: any) => {
    const { edge, acc, dim, low } = look(da)
    const w = da.get_allocated_width()
    const pct = hasBat ? Math.round(bat.percentage * 100) : 100
    const lowNow = hasBat && pct <= 20
    // energy bar
    const bw = w - px(140), bx = px(48), by = px(10), bh = px(15), sl = px(10)
    cr.newPath()
    cr.moveTo(bx, by); cr.lineTo(bx + bw, by); cr.lineTo(bx + bw - sl, by + bh); cr.lineTo(bx - sl, by + bh); cr.closePath()
    cr.setSourceRGBA(...edge, 0.06); cr.fillPreserve()
    cr.setSourceRGBA(...edge, 0.5); cr.setLineWidth(px(1)); cr.stroke()
    const fw = Math.max(0, bw * pct / 100)
    if (fw > px(4)) {
      const fill = () => { cr.newPath(); cr.moveTo(bx + px(2), by + px(2)); cr.lineTo(bx + fw - px(2), by + px(2)); cr.lineTo(bx + fw - sl, by + bh - px(2)); cr.lineTo(bx - sl + px(2), by + bh - px(2)); cr.closePath() }
      fill(); cr.setSourceRGBA(...(lowNow ? low : acc), 0.9); cr.fillPreserve()
      honeycomb(cr, bx - sl, by, fw + sl, bh)
    }
    cr.setSourceRGBA(...edge, 0.5); cr.setLineWidth(px(1))
    for (let i = 1; i < 10; i++) { const x = Math.round(bx + bw * i / 10) + 0.5; cr.moveTo(x, by - px(4)); cr.lineTo(x, by); cr.stroke() }
    // chevrons before the bar
    cr.setSourceRGBA(...acc, 1); cr.setLineWidth(px(1.5))
    for (const o of [0, px(8)]) { cr.moveTo(px(12) + o, by + px(2)); cr.lineTo(px(18) + o, by + bh / 2); cr.lineTo(px(12) + o, by + bh - px(2)); cr.stroke() }
    // % notch
    const nx = bx + bw + px(8)
    cr.newPath()
    cr.moveTo(nx, by); cr.lineTo(nx + px(58), by); cr.lineTo(nx + px(48), by + bh); cr.lineTo(nx - px(10), by + bh); cr.closePath()
    cr.setSourceRGBA(...TINT); cr.fillPreserve()
    cr.setSourceRGBA(...edge, 0.6); cr.setLineWidth(px(1)); cr.stroke()
    cr.selectFontFace("JetBrainsMono Nerd Font", 0, 1)
    cr.setFontSize(px(11))
    const t = hasBat ? String(pct) : "AC"
    const ext = cr.textExtents(t)
    cr.setSourceRGBA(...(lowNow ? low : edge), 1)
    cr.moveTo(nx + px(22) - ext.width / 2 - ext.xBearing, by + bh / 2 + ext.height / 2)
    cr.showText(t)
    // honeycomb workspaces
    const used = new Set(compositor.getWorkspaceIds()), focused = compositor.getFocusedWorkspaceId()
    const max = Math.max(7, ...used, focused), r = px(9), step = px(22)
    const cx = w / 2, wy = by + bh + px(22)
    cells.length = 0
    cr.setLineWidth(px(1.3))
    for (let id = 1; id <= max; id++) {
      const x = cx - (max - 1) * step / 2 + (id - 1) * step, y = wy + ((id - 1) % 2 ? px(4) : -px(4))
      cells.push({ id, x, y })
      const on = id === focused, has = used.has(id)
      hexPath(cr, x, y, r)
      if (on) { cr.setSourceRGBA(...acc, 0.9); cr.fillPreserve() }
      cr.setSourceRGBA(...(on ? acc : edge), on || has ? 0.9 : 0.25); cr.stroke()
      cr.setFontSize(px(9))
      const s = String(id), e = cr.textExtents(s)
      cr.setSourceRGBA(...(on ? [0.03, 0.06, 0.07] as RGB : edge), on || has ? 1 : 0.4)
      cr.moveTo(x - e.width / 2 - e.xBearing, y + e.height / 2)
      cr.showText(s)
    }
    // rails either side of the cells
    const span = (max - 1) * step / 2 + r + px(10)
    cr.setSourceRGBA(...dim, 0.8); cr.setLineWidth(px(1))
    cr.moveTo(cx - span - px(18), wy); cr.lineTo(cx - span, wy); cr.stroke()
    cr.moveTo(cx + span, wy); cr.lineTo(cx + span + px(18), wy); cr.stroke()
    return false
  })
  da.connect("button-press-event", (_w: any, e: any) => {
    const [, x, y] = e.get_coords()
    const hit = cells.find((c) => Math.hypot(c.x - x, c.y - y) <= px(11))
    if (hit) compositor.focusWorkspace(hit.id)
    return true
  })
  da.connect("scroll-event", (_w: any, e: any) => {
    const [hasDir, dir] = e.get_scroll_direction()
    let up: boolean
    if (hasDir && dir !== Gdk.ScrollDirection.SMOOTH) up = dir === Gdk.ScrollDirection.UP
    else { const [, , dy] = e.get_scroll_deltas(); if (dy === 0) return true; up = dy < 0 }
    const cur = compositor.getFocusedWorkspaceId()
    const next = up ? cur - 1 : cur + 1
    if (next >= 1) compositor.focusWorkspace(next)
    return true
  })
  const off = compositor.onWorkspacesChanged(() => da.queue_draw())
  const ids = hasBat ? [bat.connect("notify::percentage", () => da.queue_draw())] : []
  const unsub = shieldConfig.subscribe(() => da.queue_draw())
  da.connect("destroy", () => { off(); unsub(); ids.forEach((i) => bat.disconnect(i)) })
  return da
}

// ── right: data panel (clock, date, status glyphs) ─────────────────────────
function DataPanel() {
  const now = (f: string) => GLib.DateTime.new_now_local().format(f) ?? ""
  const hm = createPoll(now("%H:%M"), 1000, () => now("%H:%M"))
  const day = createPoll(now("%a").toUpperCase(), 30000, () => now("%a").toUpperCase())
  const date = createPoll(now("%d %b").toUpperCase(), 30000, () => now("%d %b").toUpperCase())
  const panel = (
    <box name="ns-panel" valign={Gtk.Align.CENTER}>
      <eventbox tooltipText="Calendar"
        onButtonPressEvent={() => { setShieldPanel(shieldPanel.get() === "calendar" ? null : "calendar"); return true }}>
        <box>
          <label name="ns-clock" label={hm} />
          <box vertical valign={Gtk.Align.CENTER}>
            <label name="ns-day" label={day} xalign={0} />
            <label name="ns-date" label={date} xalign={0} />
          </box>
        </box>
      </eventbox>
      <box name="ns-sep" />
      <StatusGlyphs battery={false} />
      <button name="bw-glyph" tooltipText="Settings (SUPER+comma)" onClicked={() => toggleSettings()}>
        <label label={"\u{f0493}"} />
      </button>
    </box>
  ) as Gtk.Widget
  panel.connect("draw", (w: Gtk.Widget, cr: any) => {
    const { edge } = look(w)
    const W = w.get_allocated_width(), H = w.get_allocated_height(), c = px(10)
    chamfer(cr, 0.5, 0.5, W - 1, H - 1, c)
    cr.setSourceRGBA(...TINT); cr.fillPreserve()
    cr.setSourceRGBA(...edge, 0.45); cr.setLineWidth(px(1)); cr.stroke()
    return false
  })
  return panel
}

function NanosuitTop(gdkMonitor: number) {
  const { TOP, LEFT, RIGHT } = Astal.WindowAnchor
  const overlay = new Gtk.Overlay()
  overlay.add((<box name="ns-band" heightRequest={px(BAR_H)} hexpand />) as Gtk.Widget)
  const left = (<box halign={Gtk.Align.START} valign={Gtk.Align.CENTER} name="ns-left">{ModeTiles()}</box>) as Gtk.Widget
  const centre = (<box halign={Gtk.Align.CENTER} valign={Gtk.Align.START}>{EnergyAndWorkspaces()}</box>) as Gtk.Widget
  const right = (<box halign={Gtk.Align.END} valign={Gtk.Align.CENTER} name="ns-right">{DataPanel()}</box>) as Gtk.Widget
  for (const w of [left, centre, right]) overlay.add_overlay(w)
  overlay.show_all()
  return (
    <window
      visible
      name="nanosuit-bar"
      namespace="nanosuit-bar"
      monitor={gdkMonitor}
      anchor={TOP | LEFT | RIGHT}
      exclusivity={Astal.Exclusivity.EXCLUSIVE}
      layer={Astal.Layer.TOP}
      keymode={Astal.Keymode.NONE}
      application={app}
    >
      <box name="ns-bar" class={shieldConfig.as((c) => c.color === "reach" ? "suit" : "theme")}>{overlay}</box>
    </window>
  ) as Gtk.Window
}

export default function NanosuitBar(gdkMonitor: number): Gtk.Window[] {
  return [NanosuitTop(gdkMonitor), ShieldPanelWindow(gdkMonitor)]
}
