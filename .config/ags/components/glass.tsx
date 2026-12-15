// Shared glass-UI building blocks, so every popup and Settings page draws the
// same controls (styles: theme.ts, "GLASS CONTROLS").
import Gtk from "gi://Gtk?version=3.0"
import GLib from "gi://GLib"

// Setting card: small label above a pill switch (Bluetooth adapter row,
// Network Wi-Fi row, …). `value` replaces the switch with a status text.
export function switchCard(label: string, on: boolean, onClick: (() => void) | null, tip = "", value?: string): Gtk.Widget {
  const body = value !== undefined
    ? (<label name="sw-value" label={value} xalign={0} singleLineMode ellipsize={3} />)
    : (
      <box name="sw" class={on ? "on" : ""} halign={Gtk.Align.START}>
        <box name="sw-knob" hexpand halign={on ? Gtk.Align.END : Gtk.Align.START} valign={Gtk.Align.CENTER} />
      </box>
    )
  const inner = (
    <box vertical valign={Gtk.Align.START}>
      {/* no-break space/hyphen: GTK measured "WI-FI" / "CONNECTED TO" as two
          lines high and pushed their switch down */}
      <label name="sw-label" label={label.replace(/ /g, "\u00a0").replace(/-/g, "\u2011")} xalign={0} yalign={0} valign={Gtk.Align.START} />
      {body}
    </box>
  )
  // Always a button, so read-only cards get the exact same geometry as
  // switches (GtkBox and GtkButton pad their child differently).
  return (onClick
    ? <button name="sw-card" class={on ? "on" : ""} hexpand tooltipText={tip} onClicked={onClick}>{inner}</button>
    : <button name="sw-card" class="static" hexpand tooltipText={tip} canFocus={false}>{inner}</button>) as Gtk.Widget
}

// Focus context: the card that holds keyboard focus gets class "focused"
// (thin white border, theme.ts). GTK3 CSS has no :focus-within, so watch the
// window's focus and tag the nearest card-like ancestor.
const FOCUS_CARDS = new Set(["st-card", "st-nav", "sw-card", "btw-device", "st-theme-tile", "cb-field"])
let currentCard: Gtk.Widget | null = null
// Highlight the card holding `focus` (called by hjkl navigation and clicks).
export function markFocusCard(focus: Gtk.Widget | null) {
  let w: Gtk.Widget | null = focus
  // Astal widgets shadow get_name() (returns null): ask GTK directly
  const nameOf = (x: Gtk.Widget) => Gtk.Widget.prototype.get_name.call(x)
  while (w && !FOCUS_CARDS.has(nameOf(w))) w = w.get_parent()
  if (!w || w === currentCard) return
  currentCard?.get_style_context().remove_class("focused")
  currentCard = w
  currentCard.get_style_context().add_class("focused")
}
export function trackFocusCards(win: Gtk.Window) {
  const update = () => { markFocusCard(win.get_focus()) }
  const later = () => { GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30, () => { update(); return GLib.SOURCE_REMOVE }) }
  win.connect("set-focus", (_w: Gtk.Window, f: Gtk.Widget | null) => { if (f) markFocusCard(f); else later() })
  win.connect("key-release-event", () => { later(); return false })
  win.connect("button-release-event", () => { later(); return false })
}

// A row of switch cards: equal widths everywhere in Settings and the popups.
export function switchRow(): Gtk.Box {
  return (<box name="sw-row" homogeneous />) as Gtk.Box
}
