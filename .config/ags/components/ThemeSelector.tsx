import GLib from "gi://GLib"
import Gdk from "gi://Gdk?version=3.0"
import Gtk from "gi://Gtk?version=3.0"
import { Astal } from "ags/gtk3"
import { px } from "../scale"
import { createState } from "ags"
import { readFile } from "ags/file"
import { execAsync } from "ags/process"
import { applyTheme, loadTheme, type Theme } from "../theme"
import { listDir } from "../fsutil"

const THEME_DIR = GLib.get_home_dir() + "/.config/themes"
const APPLY_SCRIPT = THEME_DIR + "/apply-theme.sh"

export function listThemes(): Theme[] {
  return listDir(THEME_DIR)
    .filter((n) => n.endsWith(".json"))
    .map((n) => loadTheme(n.slice(0, -5)))
    // "shelved": true in a theme's JSON keeps the file but leaves it out of
    // every picker (themes waiting to be redone).
    .filter((t): t is Theme => t !== null && !(t as any).shelved)
    .sort((a, b) => a.name.localeCompare(b.name))
}

export const [currentTheme, setCurrentTheme] = createState(
  (readFile(`${THEME_DIR}/.current`) || "").trim(),
)

// ── Loading screen ───────────────────────────────────────────────────────────
// A theme switch repaints the shell, the terminals, the wallpaper and the
// compositor look over a second or two. Rather than show that half-done, every
// screen is covered with a blank page and a turning mark until it has settled.
const SETTLE_MS = 700        // after the last step reports done (wallpaper, bar rebuild)
const GIVE_UP_MS = 15000     // never leave the screen covered
let cover: { close: () => void } | null = null

function showCover(title: string) {
  cover?.close()
  const display = Gdk.Display.get_default()!
  const { TOP, LEFT, BOTTOM, RIGHT } = Astal.WindowAnchor
  const wins: Gtk.Window[] = []
  const areas: Gtk.DrawingArea[] = []
  let step = 0
  for (let i = 0; i < display.get_n_monitors(); i++) {
    const da = new Gtk.DrawingArea()
    da.connect("draw", (_w: any, cr: any) => {
      const W = da.get_allocated_width(), H = da.get_allocated_height()
      cr.setSourceRGB(0, 0, 0); cr.paint()
      // twelve spokes, the lit one walks round; hard edges, no fade trail glow
      const cx = W / 2, cy = H / 2, r0 = px(22), r1 = px(38)
      cr.setLineWidth(px(5))
      for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6 - Math.PI / 2
        const back = (step - k + 12) % 12
        const v = back === 0 ? 1 : back < 4 ? 0.55 - back * 0.1 : 0.14
        cr.setSourceRGB(v, v, v)
        cr.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)); cr.lineTo(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a)); cr.stroke()
      }
      cr.selectFontFace("Adwaita Sans", 0, 0); cr.setFontSize(px(13))
      const t = title.toUpperCase().split("").join("\u2009\u2009")
      const e = cr.textExtents(t)
      cr.setSourceRGB(0.6, 0.6, 0.6); cr.moveTo(cx - e.width / 2 - e.xBearing, cy + r1 + px(42)); cr.showText(t)
      return false
    })
    const win = new Astal.Window({
      namespace: "theme-loading", layer: Astal.Layer.OVERLAY, anchor: TOP | LEFT | BOTTOM | RIGHT,
      exclusivity: Astal.Exclusivity.IGNORE, keymode: Astal.Keymode.NONE, gdkmonitor: display.get_monitor(i)!,
    } as any)
    win.add(da); win.show_all()
    wins.push(win); areas.push(da)
  }
  const spin = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 80, () => { step = (step + 1) % 12; areas.forEach((a) => a.queue_draw()); return GLib.SOURCE_CONTINUE })
  let open = true
  const close = () => {
    if (!open) return
    open = false
    GLib.source_remove(spin)
    wins.forEach((w) => w.destroy())
    if (cover === me) cover = null
  }
  const me = { close }
  cover = me
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, GIVE_UP_MS, () => { close(); return GLib.SOURCE_REMOVE })
  return me
}

export function switchTheme(name: string) {
  const c = showCover(loadTheme(name)?.displayName ?? name)
  const done = () => GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => { c.close(); return GLib.SOURCE_REMOVE })
  // Let the cover reach the screen before the (partly blocking) work starts.
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
    setCurrentTheme(name)
    // applyTheme covers shell CSS/foot/GTK/Hyprland in-process; the script adds
    // dunst + nvim + TUI repaints. Run it after so foot writes don't race.
    applyTheme(name)
      .then(() => execAsync([APPLY_SCRIPT, name]))
      .catch((e) => print(`ThemeSelector: ${e}`))
      .then(done, done)
    return GLib.SOURCE_REMOVE
  })
}
