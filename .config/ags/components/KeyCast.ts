// Key presses on screen: a small box in the bottom right corner that shows
// what is being typed - for recordings, and for teaching the key bindings.
//
// The compositor passes on each key (hypr/keycast.lua, a custom event per
// press and release, only while the switch is on); here the key codes are
// named with the keyboard's own layout and drawn. Plain typing runs together
// as text; a chord (SUPER + T) or a named key (ENTER) is a group of key caps;
// a repeat counts up (×3). The box goes after a few quiet seconds.
//
// It shows everything, passwords too: it cannot tell a password field from any
// other. So the switch (Settings → Display → Keys, `ags request keycast on|off`)
// is never saved - off at every start - and locking the screen switches it off
// (hypr/scripts/lock.sh). While it is on the keys also pass over the
// compositor's event socket, which this user's own programs can read; those
// programs could ask the compositor for the keys themselves, so that opens
// nothing new, but it is one more reason the switch does not stay on.
//
// Scripted mode (`ags request keycast scripted`), for recordings made by a
// script: the keyboard is not listened to at all and only what the script
// names is shown - `ags request keycast-key SUPER+T`, `keycast-type hello`.
// (A script's virtual keyboard has its own key codes, which would be named
// wrongly.)
//
// A theme with Gothic tracery (Templar) gets the cut-corner frame with red
// lozenges and leaded caps, modifiers in red glass; Leviathan (the sigil look)
// a black box edged in gold with a row of teeth along the top and bottom,
// modifiers as solid gold caps; other themes get the same box in their own
// colours.
import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import GLib from "gi://GLib"
import { keyCast } from "../state"
import { px } from "../scale"
import { passThrough } from "../layer"
import { rgbOf } from "../colors"
import { glassGothic, glassSigil } from "../glassTone"
import * as levi from "../leviArt"
import { onCompositorEvent, hyprEval } from "../compositor"

type RGB = [number, number, number]
// Set once the window exists: what `ags request keycast ...` calls.
export const keyCastScript: {
  scripted: (on: boolean) => void, isScripted: () => boolean, key: (chord: string) => void, type: (text: string) => void,
} = { scripted: () => {}, isScripted: () => false, key: () => {}, type: () => {} }

interface Chip { mods: string[], key: string, text: boolean, count: number }

const QUIET_MS = 2500, MAX_CHIPS = 4, MAX_TEXT = 22
const MOD_OF: Record<string, string> = {
  Shift_L: "SHIFT", Shift_R: "SHIFT", Control_L: "CTRL", Control_R: "CTRL", Alt_L: "ALT", Alt_R: "ALT",
  Meta_L: "ALT", Meta_R: "ALT", Super_L: "SUPER", Super_R: "SUPER", ISO_Level3_Shift: "ALTGR",
}
const MOD_ORDER = ["SUPER", "CTRL", "ALT", "ALTGR", "SHIFT"]
const NAMED: Record<string, string> = {
  Return: "ENTER", KP_Enter: "ENTER", Escape: "ESC", BackSpace: "BKSP", Delete: "DEL", Tab: "TAB", ISO_Left_Tab: "TAB",
  space: "SPACE", Left: "←", Right: "→", Up: "↑", Down: "↓", Home: "HOME", End: "END", Page_Up: "PGUP", Page_Down: "PGDN",
  Insert: "INS", Print: "PRINT", Caps_Lock: "CAPS", Menu: "MENU",
  XF86AudioRaiseVolume: "VOL +", XF86AudioLowerVolume: "VOL −", XF86AudioMute: "MUTE", XF86AudioPlay: "PLAY",
  XF86AudioNext: "NEXT", XF86AudioPrev: "PREV", XF86MonBrightnessUp: "BRIGHT +", XF86MonBrightnessDown: "BRIGHT −",
}

export default function KeyCastWindow(gdkMonitor: number | any) {
  const k = px(100) / 100
  const W = Math.round(620 * k), H = Math.round(84 * k)
  const held = new Set<string>()
  let chips: Chip[] = []
  let quiet = 0
  let scripted = false

  const da = new Gtk.DrawingArea()
  da.set_size_request(W, H)
  da.show()
  const win = new Astal.Window({
    name: "keycast", namespace: "keycast", application: app, visible: false,
    anchor: Astal.WindowAnchor.BOTTOM | Astal.WindowAnchor.RIGHT,
    exclusivity: Astal.Exclusivity.IGNORE, keymode: Astal.Keymode.NONE, layer: Astal.Layer.OVERLAY,
    margin_bottom: Math.round(26 * k), margin_right: Math.round(26 * k),
  } as any)
  if (typeof gdkMonitor === "number") (win as any).monitor = gdkMonitor
  else gdkMonitor?.subscribe?.(() => { (win as any).monitor = gdkMonitor.get() })
  win.add(da)
  passThrough(win)

  // ── what a key is called ──
  const keymap = () => Gdk.Keymap.get_for_display(Gdk.Display.get_default()!)
  function nameOf(code: number, shift: boolean): string {
    const [ok, keyval] = keymap().translate_keyboard_state(code, shift ? Gdk.ModifierType.SHIFT_MASK : 0, 0) as any
    return ok ? Gdk.keyval_name(keyval) ?? "" : ""
  }
  function press(code: number) {
    const mod = MOD_OF[nameOf(code, false)]
    if (mod) { held.add(mod); return }
    const chord = MOD_ORDER.filter((m) => m !== "SHIFT" && m !== "ALTGR" && held.has(m))
    const shift = held.has("SHIFT")
    const name = nameOf(code, shift && !chord.length)
    if (!name) return
    const uni = Gdk.keyval_to_unicode(Gdk.keyval_from_name(name))
    const printable = uni > 32 && !NAMED[name]
    let chip: Chip
    if (printable && !chord.length) chip = { mods: [], key: String.fromCodePoint(uni), text: true, count: 1 }
    else {
      const key = NAMED[name] ?? (printable ? String.fromCodePoint(uni).toUpperCase() : name.replace(/^XF86|^KP_/, "").toUpperCase())
      const mods = chord.length || !printable ? MOD_ORDER.filter((m) => held.has(m) && (m !== "ALTGR")) : []
      chip = { mods, key, text: false, count: 1 }
    }
    push(chip)
  }
  function push(chip: Chip) {
    const last = chips.at(-1)
    if (chip.text && last?.text) last.key = (last.key + chip.key).slice(-MAX_TEXT)
    else if (!chip.text && last && !last.text && last.key === chip.key && last.mods.join() === chip.mods.join()) last.count++
    else chips.push(chip)
    chips = chips.slice(-MAX_CHIPS)
    show()
  }
  function release(code: number) {
    const mod = MOD_OF[nameOf(code, false)]
    if (mod) held.delete(mod)
  }
  function show() {
    if (quiet) GLib.source_remove(quiet)
    quiet = GLib.timeout_add(GLib.PRIORITY_DEFAULT, QUIET_MS, () => { quiet = 0; chips = []; win.visible = false; return GLib.SOURCE_REMOVE })
    if (!win.visible) win.visible = true
    da.queue_draw()
  }

  // ── drawing ──
  const PLAIN = "Adwaita Sans"
  da.connect("draw", (_w: any, cr: any) => {
    if (!chips.length) return false
    const gothic = glassGothic(), sig = glassSigil()
    const SANS = sig ? levi.FACE : PLAIN
    const bg: RGB = sig ? levi.INK : gothic ? [0.035, 0.035, 0.04] : rgbOf(da, "bg_dark")
    const fg: RGB = sig ? levi.GOLD_LIGHT : gothic ? [1, 1, 1] : rgbOf(da, "fg_bright")
    const hot: RGB = sig ? levi.GOLD : gothic ? [0.90, 0.07, 0.125] : rgbOf(da, "accent")
    const cap: RGB = sig ? levi.INK : gothic ? [0.20, 0.20, 0.21] : rgbOf(da, "bg_lighter")
    const rgb = (c: RGB, a = 1) => cr.setSourceRGBA(c[0], c[1], c[2], a)
    const capH = 40 * k, padX = 13 * k, gap = 16 * k, join = 4 * k, inset = 20 * k
    const width = (s: string, size: number, bold: boolean) => { cr.selectFontFace(SANS, 0, bold ? 1 : 0); cr.setFontSize(size); return cr.textExtents(s).xAdvance }
    const put = (s: string, x: number, cy: number, size: number, c: RGB, bold: boolean, a = 1) => {
      cr.selectFontFace(SANS, 0, bold ? 1 : 0); cr.setFontSize(size)
      const e = cr.textExtents("M")
      rgb(c, a); cr.moveTo(x, cy - e.height / 2 - e.yBearing); cr.showText(s)
    }
    // measure, right to left
    const parts = chips.map((c) => {
      if (c.text) return { c, w: width(c.key, 24 * k, false), caps: [] as number[] }
      const caps = [...c.mods, c.key].map((s) => Math.max(capH, width(s, 14 * k, true) + 2 * padX))
      const times = c.count > 1 ? width(`×${c.count}`, 13 * k, true) + 8 * k : 0
      return { c, w: caps.reduce((a, b) => a + b, 0) + join * (caps.length - 1) + times, caps }
    })
    while (parts.length > 1 && parts.reduce((a, p) => a + p.w + gap, 0) - gap + 2 * inset > W - 4 * k) parts.shift()
    const inner = parts.reduce((a, p) => a + p.w + gap, 0) - gap
    const bw = Math.min(W - 4 * k, inner + 2 * inset), bh = H - 8 * k
    const bx = W - bw - 2 * k, by = 4 * k, cut = gothic ? 12 * k : 0
    // the box
    cr.newPath(); cr.moveTo(bx + cut, by); cr.lineTo(bx + bw - cut, by); cr.lineTo(bx + bw, by + cut); cr.lineTo(bx + bw, by + bh - cut)
    cr.lineTo(bx + bw - cut, by + bh); cr.lineTo(bx + cut, by + bh); cr.lineTo(bx, by + bh - cut); cr.lineTo(bx, by + cut); cr.closePath()
    rgb(bg); cr.fillPreserve()
    if (gothic) { cr.setSourceRGB(0, 0, 0); cr.setLineWidth(6 * k); cr.strokePreserve() }
    if (sig) {
      rgb(hot); cr.setLineWidth(Math.max(1, 1.5 * k)); cr.stroke()
      levi.teeth(cr, bx + 7 * k, by + 3 * k, bx + bw - 7 * k, by + 3 * k, 5.2 * k, 3.6 * k, 0, 1)
      levi.teeth(cr, bx + 7 * k, by + bh - 3 * k, bx + bw - 7 * k, by + bh - 3 * k, 5.2 * k, 3.6 * k, 0, -1)
    } else { rgb(fg, 0.46); cr.setLineWidth(gothic ? 2 : 1); cr.stroke() }
    if (gothic) {
      const d = 4.5 * k, o = cut / 2
      for (const [x, y] of [[bx + o, by + o], [bx + bw - o, by + o], [bx + o, by + bh - o], [bx + bw - o, by + bh - o]]) {
        cr.newPath(); cr.moveTo(x, y - d); cr.lineTo(x + d, y); cr.lineTo(x, y + d); cr.lineTo(x - d, y); cr.closePath(); rgb(hot); cr.fill()
      }
    }
    // what was pressed
    const cy = by + bh / 2
    let x = bx + inset
    for (const p of parts) {
      if (p.c.text) put(p.c.key, x, cy, 24 * k, fg, false)
      else {
        let cx = x
        const labels = [...p.c.mods, p.c.key]
        p.caps.forEach((w, i) => {
          const mod = i < p.c.mods.length
          cr.newPath(); cr.rectangle(cx, cy - capH / 2, w, capH); rgb(mod ? hot : cap); cr.fillPreserve()
          if (gothic) { cr.setSourceRGB(0.02, 0.02, 0.03); cr.setLineWidth(4 * k); cr.strokePreserve() }
          rgb(sig ? hot : fg, sig ? 1 : gothic ? 0.3 : 0.45); cr.setLineWidth(1); cr.stroke()
          put(labels[i], cx + (w - width(labels[i], 14 * k, true)) / 2, cy, 14 * k, gothic || !mod ? fg : bg, true)
          cx += w + join
        })
        if (p.c.count > 1) put(`×${p.c.count}`, cx + 4 * k, cy, 13 * k, sig ? levi.VIOLET : hot, true)
      }
      x += p.w + gap
    }
    return false
  })

  // ── the switch ──
  function sync() {
    const on = keyCast.get()
    if (!on) scripted = false
    // the keyboard is listened to only while on, and not at all for a script
    hyprEval(`return keycast_set and keycast_set(${on && !scripted})`).catch(() => {})
    held.clear()
    if (!on) { chips = []; win.visible = false }
  }
  keyCastScript.isScripted = () => scripted
  keyCastScript.scripted = (on) => { scripted = on; if (keyCast.get()) sync() }   // switched on next, if not yet
  keyCastScript.key = (chord) => {
    if (!keyCast.get() || !scripted) return
    const parts = chord.split("+").filter(Boolean)
    const raw = parts.pop() ?? ""
    const mods = MOD_ORDER.filter((m) => parts.some((p) => (p.toUpperCase() === "LOGO" ? "SUPER" : p.toUpperCase()) === m))
    if (!mods.length && [...raw].length === 1 && raw !== " ") push({ mods: [], key: raw, text: true, count: 1 })
    else push({ mods, key: NAMED[raw] ?? NAMED[raw === " " ? "space" : ""] ?? raw.toUpperCase(), text: false, count: 1 })
    show()
  }
  keyCastScript.type = (text) => {
    if (!keyCast.get() || !scripted) return
    for (const ch of text) push(ch === " " ? { mods: [], key: "SPACE", text: false, count: 1 } : { mods: [], key: ch, text: true, count: 1 })
    show()
  }
  onCompositorEvent((event, args) => {
    if (event === "configreloaded") { sync(); return }   // a reload drops the compositor's listener
    if (event !== "custom" || !args.startsWith("keycast,") || !keyCast.get() || scripted) return
    const [, code, state] = args.split(",")
    if (state === "1") press(Number(code))
    else release(Number(code))
  })
  keyCast.subscribe(sync)
  sync()
  return win
}
