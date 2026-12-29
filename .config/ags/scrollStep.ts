// Which way a scroll event went: -1 up/left, 1 down/right, 0 neither; smooth
// (touchpad, high-resolution wheel) events give the fraction scrolled.
// get_scroll_direction() answers [false, 0] for a smooth event, and 0 is also
// Gdk.ScrollDirection.UP: read without the first value, every smooth scroll
// looks like "up" (the galaxy map could only zoom in).
import Gdk from "gi://Gdk?version=3.0"

export function scrollStep(ev: any): number {
  const [ok, dir] = ev.get_scroll_direction()
  if (ok && dir !== Gdk.ScrollDirection.SMOOTH) {
    if (dir === Gdk.ScrollDirection.UP || dir === Gdk.ScrollDirection.LEFT) return -1
    if (dir === Gdk.ScrollDirection.DOWN || dir === Gdk.ScrollDirection.RIGHT) return 1
    return 0
  }
  const [, dx, dy] = ev.get_scroll_deltas()
  return dy || dx || 0
}
