// Vim motions for any glass window (Settings, the planner popup, ...).
//
// Controls are found by walking the live widget tree on every key press and
// grouped into rows by where they sit on screen, so a page needs no wiring of
// its own and rebuilt lists keep working:
//   j / k      next / previous row (nearest control by column)
//   h / l      previous / next control in the row; on a slider (or anything
//              registered with navAdjust) they adjust it instead
//   gg / G     first / last row
//   on a scroll area registered with navScroll (the planner's day), j / k
//   scroll it; past its top / bottom they move on to the next control
//   Enter/Space  GTK activates the focused button; widgets that are not
//              buttons (an event tile, say) register with navActivate
// The focused control is scrolled into view inside its ScrolledWindow.

import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import { px } from "../scale"
import { markFocusCard } from "./glass"

const activators = new WeakMap<Gtk.Widget, () => void>()
const adjusters = new WeakMap<Gtk.Widget, (dir: 1 | -1) => void>()
const scrollers = new WeakMap<Gtk.Widget, () => number>()

// Make a non-button widget reachable with hjkl; Enter / Space runs `fn`.
export function navActivate(w: Gtk.Widget, fn: () => void) {
  w.set_can_focus(true)
  activators.set(w, fn)
}
// Make a widget reachable with hjkl; h / l run `fn(-1)` / `fn(1)`.
export function navAdjust(w: Gtk.Widget, fn: (dir: 1 | -1) => void) {
  w.set_can_focus(true)
  adjusters.set(w, fn)
}

// Make a scrolled area one stop: j / k scroll it by `step()` px.
export function navScroll(w: Gtk.ScrolledWindow, step: () => number) {
  w.set_can_focus(true)
  scrollers.set(w, step)
}

export interface NavItem { w: Gtk.Widget, x: number, y: number, width: number, height: number }

export const isTyping = (w: any) => w instanceof Gtk.Entry || w instanceof Gtk.TextView
const isControl = (w: any) =>
  w instanceof Gtk.Button || w instanceof Gtk.Switch || w instanceof Gtk.Range || w instanceof Gtk.ComboBox
  || activators.has(w) || adjusters.has(w) || scrollers.has(w)

// Arrow keys behave as hjkl.
export const ARROWS: Record<number, number> = {
  [Gdk.KEY_Down]: Gdk.KEY_j, [Gdk.KEY_Up]: Gdk.KEY_k, [Gdk.KEY_Left]: Gdk.KEY_h, [Gdk.KEY_Right]: Gdk.KEY_l,
}

function scrollerOf(w: Gtk.Widget | null): Gtk.ScrolledWindow | null {
  for (let p = w?.get_parent() ?? null; p; p = p.get_parent())
    if (p instanceof Gtk.ScrolledWindow && p.get_vscrollbar_policy() !== Gtk.PolicyType.NEVER) return p
  return null
}

export interface NavOptions {
  // No neighbour that way: return true if the host handled it (Settings: h
  // from the first control goes back to the page list).
  onEdge?: (k: number) => boolean
  // Scrolled when j/k run out of controls and nothing has focus yet.
  scroller?: () => Gtk.ScrolledWindow | null
}

export function spatialNav(root: () => Gtk.Widget | null, opts: NavOptions = {}) {
  let lastPos: { x: number, y: number } | null = null

  function items(): NavItem[] {
    const r = root()
    const out: NavItem[] = []
    if (!r) return out
    const walk = (w: any) => {
      if (!w.get_visible() || !w.get_child_visible()) return
      if (isControl(w)) {
        if (!w.get_can_focus() || !w.is_sensitive() || !w.get_mapped()) return
        const [ok, x, y] = w.translate_coordinates(r, 0, 0)
        if (ok) out.push({ w, x, y, width: w.get_allocated_width(), height: w.get_allocated_height() })
        return
      }
      if (w instanceof Gtk.Stack) { const c = w.get_visible_child(); if (c) walk(c); return }
      if (w instanceof Gtk.Container) w.get_children().forEach(walk)
    }
    walk(r)
    return out
  }

  // Top-to-bottom rows, each left-to-right. A control joins a row when its
  // centre falls inside the vertical span of the row's first control.
  function rowsOf(list: NavItem[]): NavItem[][] {
    const cy = (i: NavItem) => i.y + i.height / 2
    const rows: NavItem[][] = []
    for (const it of [...list].sort((a, b) => cy(a) - cy(b))) {
      const row = rows[rows.length - 1]
      if (row && cy(it) >= row[0].y && cy(it) <= row[0].y + row[0].height) row.push(it)
      else rows.push([it])
    }
    rows.forEach((r) => r.sort((a, b) => a.x - b.x))
    return rows
  }

  function nearest(list: NavItem[], pos = lastPos): NavItem | null {
    if (!list.length) return null
    if (!pos) return rowsOf(list)[0][0]
    // rows matter more than columns: a control on the same line wins
    const d = (i: NavItem) => Math.abs(i.y + i.height / 2 - pos.y) * 4 + Math.abs(i.x + i.width / 2 - pos.x)
    return list.reduce((a, b) => (d(b) < d(a) ? b : a))
  }

  function scrollBy(from: Gtk.Widget | null, dy: number) {
    const adj = (scrollerOf(from) ?? opts.scroller?.() ?? null)?.get_vadjustment()
    if (adj) adj.set_value(adj.get_value() + dy)
  }

  function focus(it: NavItem) {
    it.w.grab_focus()
    markFocusCard(it.w)
    lastPos = { x: it.x + it.width / 2, y: it.y + it.height / 2 }
    // keep it in view inside its scrolled area
    const sw = scrollerOf(it.w)
    const child = sw?.get_child()
    const adj = sw?.get_vadjustment()
    if (!sw || !child || !adj) return
    const [ok, , y] = it.w.translate_coordinates(child, 0, 0)
    if (!ok) return
    const m = px(24)
    if (y - m < adj.get_value()) adj.set_value(y - m)
    else if (y + it.height + m > adj.get_value() + adj.get_page_size()) adj.set_value(y + it.height + m - adj.get_page_size())
  }

  // Focus the control nearest the last position (or the first one).
  function focusNearest(): boolean {
    const it = nearest(items())
    if (it) focus(it)
    return !!it
  }

  // hjkl / gg / G / Enter for the controls under root(). `k` is already
  // arrow-mapped and gg-resolved (KEY_g = go to the top).
  function key(k: number, cur: Gtk.Widget | null): boolean {
    const list = items()
    const activate = k === Gdk.KEY_Return || k === Gdk.KEY_KP_Enter || k === Gdk.KEY_space
    const it = list.find((i) => i.w === cur) ?? null
    if (!it) {
      // Focus was lost (control rebuilt, or nothing focused yet): show where
      // we are first; never activate something the ring was not on.
      if (focusNearest()) return true
      if (k === Gdk.KEY_j) scrollBy(cur, px(80))
      else if (k === Gdk.KEY_k) scrollBy(cur, -px(80))
      else if (opts.onEdge?.(k)) return true
      return true
    }
    if (activate) {
      const fn = activators.get(it.w)
      if (fn) { fn(); return true }
      return false   // GTK activates the focused control itself
    }
    const rows = rowsOf(list)
    const r = rows.findIndex((row) => row.includes(it))
    const c = rows[r].indexOf(it)
    const cx = it.x + it.width / 2
    const inRow = (row: NavItem[]) => row.reduce((a, b) => (Math.abs(b.x + b.width / 2 - cx) < Math.abs(a.x + a.width / 2 - cx) ? b : a))
    const step = scrollers.get(it.w)
    if (step && (k === Gdk.KEY_j || k === Gdk.KEY_k)) {
      const adj = (it.w as Gtk.ScrolledWindow).get_vadjustment()
      const max = adj.get_upper() - adj.get_page_size()
      const v = adj.get_value()
      if (k === Gdk.KEY_j ? v < max - 1 : v > 1) {
        adj.set_value(Math.max(0, Math.min(max, v + (k === Gdk.KEY_j ? 1 : -1) * step())))
        return true
      }
    }
    switch (k) {
      case Gdk.KEY_j:
        if (r + 1 < rows.length) focus(inRow(rows[r + 1])); else if (!opts.onEdge?.(k)) scrollBy(cur, px(80))
        return true
      case Gdk.KEY_k:
        if (r > 0) focus(inRow(rows[r - 1])); else if (!opts.onEdge?.(k)) scrollBy(cur, -px(80))
        return true
      case Gdk.KEY_g: focus(rows[0][0]); return true
      case Gdk.KEY_G: focus(rows[rows.length - 1][0]); return true
      case Gdk.KEY_h: case Gdk.KEY_l: {
        const dir = k === Gdk.KEY_l ? 1 : -1
        const adjust = adjusters.get(it.w)
        if (adjust) { adjust(dir); return true }
        if (it.w instanceof Gtk.Range) {
          const adj = it.w.get_adjustment()
          it.w.set_value(it.w.get_value() + dir * (adj.get_upper() - adj.get_lower()) / 20)
          return true
        }
        const next = rows[r][c + dir]
        if (next) focus(next)
        else opts.onEdge?.(k)
        return true
      }
    }
    return false
  }

  // Ctrl+d / Ctrl+u: half a page of the area holding focus
  function halfPage(dir: 1 | -1, from: Gtk.Widget | null) {
    const sw = from && scrollers.has(from) ? from as Gtk.ScrolledWindow : scrollerOf(from) ?? opts.scroller?.() ?? null
    const adj = sw?.get_vadjustment()
    if (adj) adj.set_value(adj.get_value() + dir * adj.get_page_size() / 2)
  }

  return {
    items, halfPage, nearest, focus, focusNearest, key,
    scrollBy: (dy: number, from: Gtk.Widget | null = null) => scrollBy(from, dy),
    reset: () => { lastPos = null },
  }
}
