// Planner + pomodoro: one centred popup (Super+P, `ags request toggle-planner`)
// with Calendar and Pomodoro tabs, frosted glass cards like Settings.
// Vim motions as in Settings (vimNav.ts): hjkl move between controls (on the
// day timeline j / k scroll it), Enter / Space activate, gg / G, Ctrl+d / u
// half a page, q or Esc close (Esc in a text field goes to the field, which
// cancels its edit). A click on the dimmed backdrop closes too.
//
// Built on first open: the planner is heavy.

import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import GLib from "gi://GLib"
import { type Accessor, getScope } from "gnim"
import { plannerVisible, setPlannerVisible } from "../state"
import { px } from "../scale"
import Planner from "./Planner"
import { spatialNav, isTyping, ARROWS } from "./vimNav"
import { trackFocusCards, markFocusCard } from "./glass"

export default function PlannerWindow(gdkMonitor: number | Accessor<number>) {
  const { TOP, LEFT, BOTTOM, RIGHT } = Astal.WindowAnchor
  const scope = getScope()
  const row = (<box name="pl-row" halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER} />) as Gtk.Box

  let built = false
  const build = () => {
    if (built) return
    built = true
    scope.run(() => {
      const panel = (page: Gtk.Widget, width: number) => {
        const p = (<box name="pl-panel" vertical widthRequest={px(width)} heightRequest={px(1000)} />) as Gtk.Box
        page.set_vexpand(true)
        p.add(page)
        return p
      }
      row.add(panel(<Planner /> as Gtk.Widget, 680))
    })
    row.show_all()
  }
  const nav = spatialNav(() => row)
  let win: Gtk.Window | null = null
  let gAt = 0
  let keyed = false
  const key = (keyval: number, state: number): boolean => {
    keyed = true
    const focus = win?.get_focus() ?? null
    if (keyval === Gdk.KEY_Escape) {
      if (focus && isTyping(focus)) return false   // the planner's entries cancel themselves on Esc
      setPlannerVisible(false)
      return true
    }
    if (focus && isTyping(focus)) return false
    const M = Gdk.ModifierType
    if (state & (M.MOD1_MASK | M.SUPER_MASK | M.MOD4_MASK)) return false
    if (state & M.CONTROL_MASK) {
      if (keyval === Gdk.KEY_d) { nav.halfPage(1, focus); return true }
      if (keyval === Gdk.KEY_u) { nav.halfPage(-1, focus); return true }
      return false
    }
    const k = ARROWS[keyval] ?? keyval
    if (k === Gdk.KEY_q) { setPlannerVisible(false); return true }
    // gg: the second g within 600 ms goes to the top
    if (k === Gdk.KEY_g) {
      const now = GLib.get_monotonic_time()
      if (now - gAt > 600_000) { gAt = now; return true }
      gAt = 0
    } else gAt = 0
    win?.set_focus_visible(true)
    const handled = nav.key(k, focus)
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => { markFocusCard(win?.get_focus() ?? null); return GLib.SOURCE_REMOVE })
    return handled
  }

  plannerVisible.subscribe(() => {
    if (!plannerVisible.get()) { nav.reset(); return }
    build()
    // Land on the first control (top left) once both pages are laid out, with
    // the ring showing straight away (GTK hides it until a key is pressed).
    // The first open builds the planner, which can take longer: try again
    // a little later unless a key has been pressed since.
    keyed = false
    for (const ms of [300, 1200]) GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      if (!keyed && plannerVisible.get()) {
        win?.set_focus_visible(true)
        nav.reset()
        nav.focusNearest()
      }
      return GLib.SOURCE_REMOVE
    })
  })

  return (
    <window
      name="planner"
      namespace="planner"
      visible={plannerVisible}
      monitor={gdkMonitor}
      anchor={TOP | LEFT | BOTTOM | RIGHT}
      exclusivity={Astal.Exclusivity.IGNORE}
      keymode={Astal.Keymode.EXCLUSIVE}
      application={app}
      layer={Astal.Layer.OVERLAY}
      $={(self: Gtk.Window) => { win = self; trackFocusCards(self) }}
      onKeyPressEvent={(_, event) => key(event.get_keyval()[1], event.get_state()[1])}
    >
      <eventbox name="pl-overlay" expand hexpand vexpand
        onButtonPressEvent={(_self, event) => {
          // a click on the dimmed backdrop (outside both panels) closes
          const [, ex, ey] = event.get_coords()
          const a = row.get_allocation()
          if (ex < a.x || ey < a.y || ex > a.x + a.width || ey > a.y + a.height) { setPlannerVisible(false); return true }
          return false
        }}>
        {row}
      </eventbox>
    </window>
  )
}
