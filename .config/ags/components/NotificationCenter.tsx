// Every notification stays here until it is cleared (d forgets one, c all);
// the list is saved, so it survives a restart.
//
// Clerestory - the notification centre, named for the row of high stained-glass
// windows along a church nave (Herald, Notifications.tsx, is the system that
// announces; this is where its windows are kept). The wallpaper carousel's shape for closed
// notifications: a row of cards, the chosen one biggest in the middle and the
// rest shrinking and fading toward the edges, sliding as you move. The cards
// are drawn in the theme's notification look (notifyArt.ts), newest first.
//
// Open: SUPER+U or `ags request toggle-clerestory`.
// Keys: ←/→ or h/l move · Home/End · Enter go where it leads (herald.ts; one
// that leads nowhere is shown again) · r show it again · d or Delete forget
// it · c forget all · p pause/resume notifications · Esc close.
// Mouse: scroll moves, click a side card to go to it, click the middle card to
// show it again, click empty space to close.
import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import GLib from "gi://GLib"
import Gdk from "gi://Gdk?version=3.0"
import Gtk from "gi://Gtk?version=3.0"
import Pango from "gi://Pango"
import PangoCairo from "gi://PangoCairo"
import { rgbaOf } from "../colors"
import { CARD_WIDTH, lookFor, nowSeconds, type CardArt } from "../notifyArt"
import {
  centerVisible, setCenterVisible, historyChanged, notifyPaused, setNotifyPaused,
  pastList, forget, forgetAll, showAgain, goTo, themeLook, loadIcon, bodyMarkup, titleMarkup, type Past,
} from "./Notifications"
import { currentTheme } from "./ThemeSelector"
import { notifyConfig } from "../state"
import { describe } from "../herald"

const FONT = "JetBrainsMono Nerd Font"
const SIDE = 3            // cards drawn each side of the middle
const SPACING = CARD_WIDTH + 112   // room for the middle card, which is drawn larger
const BAND_CENTRE = 0.42  // how far down the screen the row sits

function NotificationCenter() {
  const canvas = new Gtk.DrawingArea({ visible: true, hexpand: true, vexpand: true, can_focus: true })
  canvas.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.SCROLL_MASK | Gdk.EventMask.SMOOTH_SCROLL_MASK)
  let items: Past[] = []
  let sel = 0, pos = 0, slide = 0
  const icons = new Map<number, any>()   // by arrival time (ids start again after a restart)
  const color = (name: string, alpha = 1) => rgbaOf(canvas, name, alpha, [0.9, 0.9, 0.9])

  const reload = () => {
    items = pastList()
    sel = Math.max(0, Math.min(sel, items.length - 1))
    pos = sel
    icons.clear()
    canvas.queue_draw()
  }
  const setSel = (i: number) => {
    sel = Math.max(0, Math.min(i, items.length - 1))
    if (slide) return
    slide = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {   // runs only while the row is sliding
      pos += (sel - pos) * 0.28
      const done = Math.abs(sel - pos) < 0.004
      if (done) pos = sel
      canvas.queue_draw()
      if (!done) return GLib.SOURCE_CONTINUE
      slide = 0
      return GLib.SOURCE_REMOVE
    })
  }
  const again = () => { const p = items[sel]; if (p) { showAgain(p); setCenterVisible(false) } }
  // Enter: go where it leads; one that leads nowhere is shown again instead.
  const follow = () => { const p = items[sel]; if (p && goTo(p)) setCenterVisible(false); else again() }

  const line = (cr: any, text: string, size: number, rgba: number[], x: number, y: number, bold = false) => {
    const l = PangoCairo.create_layout(cr)
    l.set_font_description(Pango.FontDescription.from_string(`${FONT} ${bold ? "Bold " : ""}${size}`))
    l.set_text(text, -1)
    const [w, h] = l.get_pixel_size()
    cr.moveTo(x - w / 2, y)
    cr.setSourceRGBA(rgba[0], rgba[1], rgba[2], rgba[3])
    PangoCairo.show_layout(cr, l)
    return h
  }

  // One card at its natural size with its top-left at the origin; returns its height.
  const card = (cr: any, p: Past, measureOnly = false): number => {
    const look = themeLook()
    const l = PangoCairo.create_layout(cr)
    l.set_font_description(Pango.FontDescription.from_string(`${FONT} 11`))
    l.set_width((CARD_WIDTH - look.left - look.right) * Pango.SCALE)
    l.set_wrap(Pango.WrapMode.WORD_CHAR)
    l.set_markup(look.markup(p.level, titleMarkup(p), bodyMarkup(p)), -1)
    const [, th] = l.get_pixel_size()
    const h = Math.max(look.minHeight, th + look.top + look.bottom)
    if (measureOnly) return h
    if (!icons.has(p.at)) icons.set(p.at, loadIcon({ image: p.icon }))
    const art: CardArt = { level: p.level, seed: p.id, pix: icons.get(p.at), born: nowSeconds() - 3600 }   // at rest
    look.paint(cr, CARD_WIDTH, h, art)
    cr.moveTo(look.left, look.top + (h - look.top - look.bottom - th) / 2)
    if (look === lookFor("stained")) {   // a dark edge so the words read across the glass
      PangoCairo.layout_path(cr, l)
      cr.setLineWidth(4)
      cr.setSourceRGBA(0, 0, 0, 0.8)
      cr.stroke()
      cr.moveTo(look.left, look.top + (h - look.top - look.bottom - th) / 2)
    }
    cr.setSourceRGBA(1, 1, 1, 1)
    PangoCairo.show_layout(cr, l)
    return h
  }
  const scaleAt = (d: number) => 1.2 - 0.17 * Math.min(Math.abs(d), 2)

  canvas.connect("draw", (_w: any, cr: any) => {
    const W = canvas.get_allocated_width(), H = canvas.get_allocated_height(), cy = H * BAND_CENTRE
    const paused = notifyPaused.get()
    line(cr, "CLERESTORY", 15, color("fg_bright"), W / 2, cy - 190, true)
    line(cr, paused ? "paused: new ones are held until you resume" : `${items.length} kept until you clear them`, 10,
      color(paused ? "red_bright" : "fg_dim"), W / 2, cy - 160)
    if (!items.length) {
      line(cr, "Nothing here yet.", 12, color("fg_dim"), W / 2, cy - 10)
    } else {
      // far cards first, so the middle one is drawn on top
      const order = items.map((_p, i) => i).filter((i) => Math.abs(i - pos) <= SIDE + 0.5)
        .sort((a, b) => Math.abs(b - pos) - Math.abs(a - pos))
      for (const i of order) {
        const d = i - pos, s = scaleAt(d), h = card(cr, items[i], true)
        cr.save()
        cr.translate(W / 2 + d * SPACING * 0.92 - (CARD_WIDTH * s) / 2, cy - (h * s) / 2)
        cr.scale(s, s)
        cr.pushGroup()
        card(cr, items[i])
        cr.popGroupToSource()
        cr.paintWithAlpha(1 - 0.32 * Math.min(Math.abs(d), 2))
        cr.restore()
      }
      const p = items[sel], t = new Date(p.at)
      const hm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`
      line(cr, `${p.app || "unknown"}  ·  ${hm}  ·  ${p.level}  ·  ${sel + 1} of ${items.length}`, 10, color("fg_dim"), W / 2, cy + 120)
      if (p.open) line(cr, `Enter goes to ${describe(p.open)}`, 10, color("fg"), W / 2, cy + 140)
    }
    line(cr, "←/→ move   Enter go there   r show again   d forget   c forget all   p pause   Esc close", 9, color("fg_dim", 0.8), W / 2, cy + 172)
    return false
  })

  canvas.connect("scroll-event", (_w: any, ev: any) => {
    const [, dx, dy] = ev.get_scroll_deltas()
    const dir = ev.get_scroll_direction()[1]
    const step = dir === Gdk.ScrollDirection.UP || dir === Gdk.ScrollDirection.LEFT ? -1
      : dir === Gdk.ScrollDirection.DOWN || dir === Gdk.ScrollDirection.RIGHT ? 1 : Math.sign(dy || dx)
    if (step) setSel(sel + step)
    return true
  })
  canvas.connect("button-press-event", (_w: any, ev: any) => {
    const [, x, y] = ev.get_coords()
    const W = canvas.get_allocated_width(), cy = canvas.get_allocated_height() * BAND_CENTRE
    const d = Math.round((x - W / 2) / (SPACING * 0.92))
    const i = sel + d
    if (Math.abs(y - cy) > 110 || i < 0 || i >= items.length || Math.abs(d) > SIDE) setCenterVisible(false)
    else if (d === 0) follow()
    else setSel(i)
    return true
  })

  historyChanged.subscribe(reload)
  notifyPaused.subscribe(() => canvas.queue_draw())
  currentTheme.subscribe(() => canvas.queue_draw())
  notifyConfig.subscribe(() => canvas.queue_draw())
  centerVisible.subscribe(() => { if (centerVisible.get()) { sel = 0; reload() } })

  const key = (keyval: number): boolean => {
    switch (keyval) {
      case Gdk.KEY_Escape: case Gdk.KEY_q: setCenterVisible(false); return true
      case Gdk.KEY_Left: case Gdk.KEY_h: setSel(sel - 1); return true
      case Gdk.KEY_Right: case Gdk.KEY_l: setSel(sel + 1); return true
      case Gdk.KEY_Home: setSel(0); return true
      case Gdk.KEY_End: setSel(items.length - 1); return true
      case Gdk.KEY_Return: case Gdk.KEY_KP_Enter: case Gdk.KEY_space: follow(); return true
      case Gdk.KEY_r: again(); return true
      case Gdk.KEY_d: case Gdk.KEY_Delete: case Gdk.KEY_x: if (items[sel]) forget(items[sel]); return true
      case Gdk.KEY_c: forgetAll(); return true
      case Gdk.KEY_p: setNotifyPaused(!notifyPaused.get()); return true
    }
    return false
  }
  return { widget: canvas, key }
}

export default function NotificationCenterWindow(gdkMonitor: number | any) {
  const { TOP, LEFT, BOTTOM, RIGHT } = Astal.WindowAnchor
  const ui = NotificationCenter()
  return (
    <window
      name="notification-center"
      namespace="notification-center"
      visible={centerVisible}
      monitor={gdkMonitor}
      anchor={TOP | LEFT | BOTTOM | RIGHT}
      exclusivity={Astal.Exclusivity.IGNORE}
      keymode={Astal.Keymode.EXCLUSIVE}
      application={app}
      layer={Astal.Layer.OVERLAY}
      onKeyPressEvent={(_, event) => ui.key(event.get_keyval()[1])}
    >
      <box name="notification-center-overlay" expand hexpand vexpand>
        {ui.widget}
      </box>
    </window>
  )
}
