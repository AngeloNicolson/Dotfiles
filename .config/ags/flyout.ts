// Overlay panels (display arranger, Bluetooth manager): a full-screen layer
// window on the focused monitor with the panel centred in it.
//
// Structure inside each overlay window:  frame (eventbox) > box > clip > panel
// `clip` is a ScrolledWindow that reports the panel's natural size (no
// scrollbars) so the panel is never squashed.

import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"

export interface Placement {
  monitor: number | null  // GDK index; null = follow the focused monitor
}

export const CENTERED: Placement = { monitor: null }

export function makeClip(panel: Gtk.Widget): Gtk.ScrolledWindow {
  const clip = new Gtk.ScrolledWindow({
    hscrollbar_policy: Gtk.PolicyType.NEVER,
    vscrollbar_policy: Gtk.PolicyType.NEVER,
    // Without these a ScrolledWindow reports its child's *minimum* size, which
    // squashes inner scrolling lists (Bluetooth devices) to a sliver.
    propagate_natural_width: true,
    propagate_natural_height: true,
  })
  clip.set_name("flyout-clip")
  clip.set_hexpand(true)
  clip.set_vexpand(true)
  clip.set_halign(Gtk.Align.CENTER)
  clip.set_valign(Gtk.Align.CENTER)
  clip.add(panel)
  clip.show_all()
  return clip
}

// True when a click on the overlay frame landed outside the panel.
export function clickedOutside(target: Gtk.Widget, frame: Gtk.Widget, event: Gdk.Event): boolean {
  const [, ex, ey] = event.get_coords()
  const [ok, px, py] = target.translate_coordinates(frame, 0, 0)
  if (!ok) return true
  const w = target.get_allocated_width(), h = target.get_allocated_height()
  return ex < px || ey < py || ex > px + w || ey > py + h
}
