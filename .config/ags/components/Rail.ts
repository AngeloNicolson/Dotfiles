// The FRAME bar's rail as one drawing (looks: railArt.ts). It holds what the
// rail shows (workspaces, volume, Bluetooth, Wi-Fi, battery, the time), asks
// the look to paint it, and turns the pointer into actions:
//
//   a workspace   click to go there; scroll anywhere on them to step through
//   volume        click to mute, scroll to change (the hardware sink, as the
//                 bar always has: see BarWidgets.tsx)
//   Bluetooth     its window          Wi-Fi   Settings → Network
//   the mark      Settings            clock   the planner
import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import GLib from "gi://GLib"
import GdkPixbuf from "gi://GdkPixbuf"
import Network from "gi://AstalNetwork"
import Bluetooth from "gi://AstalBluetooth"
import Battery from "gi://AstalBattery"
import * as compositor from "../compositor"
import { toggleBluetoothWindow, toggleSettings, togglePlanner } from "../state"
import { localVol, localMuted, stepHwVolume, toggleHwMute } from "./AudioEQ"
import { LOOKS, railLookFor, layout, type RailLookName, type RailState, type Zone } from "../railArt"

const MARK = `${GLib.get_user_config_dir()}/ags/assets/marks/companion.svg`
const SLIDE_MS = 220
const now = (fmt: string) => GLib.DateTime.new_now_local().format(fmt) ?? ""
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)

export function RailCanvas(name: RailLookName, width: number): Gtk.Widget {
  const look = railLookFor(name)
  const da = new Gtk.DrawingArea({ visible: true, name: "frame-rail-art" })
  da.set_size_request(width, -1)
  da.set_vexpand(true)
  da.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.SCROLL_MASK | Gdk.EventMask.SMOOTH_SCROLL_MASK
    | Gdk.EventMask.POINTER_MOTION_MASK | Gdk.EventMask.LEAVE_NOTIFY_MASK)

  const bt = (() => { try { return Bluetooth.get_default() } catch { return null } })()
  const wifi = (() => { try { return Network.get_default()?.wifi ?? null } catch { return null } })()
  const bat = (() => { try { const b = Battery.get_default(); return b?.is_present ? b : null } catch { return null } })()
  const cells = ["vol", ...(bt?.adapter ? ["bt"] : []), ...(wifi ? ["net"] : []), ...(bat ? ["bat"] : [])]

  let hover: string | null = null
  let pos = compositor.getFocusedWorkspaceId(), from = pos, to = pos, start = 0, timer = 0
  const state = (): RailState => {
    const used = compositor.getWorkspaceIds(), focused = compositor.getFocusedWorkspaceId()
    return {
      count: Math.max(7, focused, ...used),   // 1..7 always (it's always 7), and any higher one in use
      focused, pos, used: new Set(used),
      vol: localVol.get(), muted: localMuted.get(),
      bt: bt?.adapter ? { powered: !!bt.adapter.powered, connected: !!bt.is_connected } : null,
      wifi: wifi ? { enabled: !!wifi.enabled, ssid: wifi.ssid ?? "" } : null,
      bat: bat ? { pct: Math.round(bat.percentage * 100), charging: !!bat.charging } : null,
      hh: now("%H"), mm: now("%M"), hover,
    }
  }
  let zones: Zone[] = []
  const place = (st: RailState) => {
    zones = layout(look, da.get_allocated_width(), da.get_allocated_height(), st.count, cells)
    return zones
  }
  const at = (x: number, y: number): Zone | undefined =>
    zones.find((z) => x >= z.x && x < z.x + z.w && y >= z.y && y < z.y + z.h)

  // the mark, rendered at the screen's own pixel density so it stays sharp
  let pix: { h: number, sf: number, buf: any } | null = null
  const mark = (cr: any) => (cx: number, cy: number, h: number) => {
    const sf = da.get_scale_factor(), hp = Math.max(1, Math.round(h))
    try {
      if (!pix || pix.h !== hp || pix.sf !== sf)
        pix = { h: hp, sf, buf: GdkPixbuf.Pixbuf.new_from_file_at_scale(MARK, -1, hp * sf, true) }
      cr.save()
      cr.translate(Math.round(cx - pix.buf.get_width() / sf / 2), Math.round(cy - hp / 2))
      cr.scale(1 / sf, 1 / sf)
      Gdk.cairo_set_source_pixbuf(cr, pix.buf, 0, 0)
      cr.paint()
      cr.restore()
    } catch (e) { console.error("rail: mark:", e) }
  }

  da.connect("draw", (_w: any, cr: any) => {
    const w = da.get_allocated_width(), h = da.get_allocated_height()
    if (w < 8 || h < 8) return false
    const st = state()
    look.paint(cr, da, w / look.design, w, h, place(st), st, mark(cr))
    return false
  })

  const redraw = () => da.queue_draw()
  const offWs = compositor.onWorkspacesChanged(() => {
    const target = compositor.getFocusedWorkspaceId()
    if (target !== to) {
      from = pos; to = target; start = GLib.get_monotonic_time()
      if (!timer) timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
        const t = Math.min(1, (GLib.get_monotonic_time() - start) / 1000 / SLIDE_MS)
        pos = from + (to - from) * easeOut(t)
        redraw()
        if (t < 1) return GLib.SOURCE_CONTINUE
        timer = 0
        return GLib.SOURCE_REMOVE
      })
    }
    redraw()
  })
  const unsubs = [localVol.subscribe(redraw), localMuted.subscribe(redraw)]
  const signals: [any, number][] = []
  const watch = (obj: any, ...names: string[]) => { if (obj) for (const n of names) signals.push([obj, obj.connect(n, redraw)]) }
  watch(bt, "notify::is-connected")
  watch(bt?.adapter, "notify::powered")
  watch(wifi, "notify::enabled", "notify::ssid")
  watch(bat, "notify::percentage", "notify::charging")
  // the time: looked at often, drawn only when the minute turns (a timer set
  // for the next minute would be late after a suspend)
  let shown = now("%H%M")
  const clock = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
    const t = now("%H%M")
    if (t !== shown) { shown = t; redraw() }
    return GLib.SOURCE_CONTINUE
  })
  da.connect("destroy", () => {
    offWs()
    unsubs.forEach((u) => u())
    signals.forEach(([o, id]) => { try { o.disconnect(id) } catch {} })
    GLib.source_remove(clock)
    if (timer) GLib.source_remove(timer)
  })

  const setHover = (id: string | null) => { if (id !== hover) { hover = id; redraw() } }
  da.connect("motion-notify-event", (_w: any, e: any) => {
    const [, x, y] = e.get_coords()
    setHover(at(x, y)?.id ?? null)
    return false
  })
  da.connect("leave-notify-event", () => { setHover(null); return false })
  da.connect("button-press-event", (_w: any, e: any) => {
    const [, button] = e.get_button()
    if (button !== 1) return false
    const [, x, y] = e.get_coords()
    const id = at(x, y)?.id
    if (!id) return false
    if (id.startsWith("ws:")) compositor.focusWorkspace(Number(id.slice(3)))
    else if (id === "vol") toggleHwMute()
    else if (id === "bt") toggleBluetoothWindow()
    else if (id === "net") toggleSettings("network")
    else if (id === "mark") toggleSettings()
    else if (id === "clock") togglePlanner()
    return true
  })
  let lastStep = 0
  da.connect("scroll-event", (_w: any, e: any) => {
    // Wheel clicks report a direction; smooth scrolling (touchpad, hi-res
    // wheels) reports only deltas, with direction SMOOTH.
    const [hasDir, dir] = e.get_scroll_direction()
    let up: boolean
    if (hasDir && dir !== Gdk.ScrollDirection.SMOOTH) {
      if (dir !== Gdk.ScrollDirection.UP && dir !== Gdk.ScrollDirection.DOWN) return false
      up = dir === Gdk.ScrollDirection.UP
    } else {
      const [, , dy] = e.get_scroll_deltas()
      if (dy === 0) return true
      up = dy < 0
    }
    const [, x, y] = e.get_coords()
    const id = at(x, y)?.id
    if (id === "vol") stepHwVolume(up ? 0.05 : -0.05)
    else if (id?.startsWith("ws:")) {
      const t = GLib.get_monotonic_time()
      if (t - lastStep < 120000) return true   // a touchpad swipe is many small events: one step each 120 ms
      lastStep = t
      const next = compositor.getFocusedWorkspaceId() + (up ? -1 : 1)
      if (next >= 1 && next <= state().count) compositor.focusWorkspace(next)
    }
    return true
  })

  da.set_has_tooltip(true)
  da.connect("query-tooltip", (_w: any, x: number, y: number, _kb: boolean, tip: any) => {
    const id = at(x, y)?.id
    if (!id) return false
    const st = state()
    const n = Number(id.slice(3))
    tip.set_text(
      id.startsWith("ws:") ? (n === 7 ? "Workspace 7 · it's always 7" : `Workspace ${n}`)
      : id === "vol" ? `Volume ${Math.round(st.vol * 100)}%${st.muted ? ", muted" : ""} (scroll to change, click to mute)`
      : id === "bt" ? (st.bt?.connected ? "Bluetooth: connected" : st.bt?.powered ? "Bluetooth" : "Bluetooth: off")
      : id === "net" ? (st.wifi?.ssid ? `Wi-Fi: ${st.wifi.ssid}` : st.wifi?.enabled ? "Wi-Fi" : "Wi-Fi: off")
      : id === "bat" ? `Battery ${st.bat?.pct}%${st.bat?.charging ? ", charging" : ""}`
      : id === "clock" ? `${now("%A %-d %B %Y")} · planner`
      : "Settings")
    return true
  })
  return da
}
