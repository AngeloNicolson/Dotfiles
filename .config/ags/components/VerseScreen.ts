// Verse of the day: a screen of its own, one large card (SUPER+V, `ags request verse`).
// Only for a machine whose owner answered Y to the installer's "Are you Christian?"
// (./install.sh safesearch writes ~/.local/state/ags/christian); otherwise it never opens.
// The day of the year picks a line of verses.txt, so it is the same verse all day.
import { Astal, Gdk, Gtk } from "ags/gtk3"
import GLib from "gi://GLib"
import { px } from "../scale"
import { rgbOf } from "../colors"

const VERSES = GLib.get_user_config_dir() + "/ags/verses.txt"
const ANSWER = GLib.get_user_state_dir() + "/ags/christian"

function read(path: string): string {
  try {
    const [ok, bytes] = GLib.file_get_contents(path)
    return ok ? new TextDecoder().decode(bytes) : ""
  } catch { return "" }
}

export function isChristian(): boolean {
  return read(ANSWER).trim().toLowerCase() === "y"
}

export function verseOfTheDay(): { ref: string; text: string } | null {
  const lines = read(VERSES).split("\n").filter((l) => l.trim() && !l.startsWith("#") && l.includes("|"))
  if (!lines.length) return null
  const day = GLib.DateTime.new_now_local().get_day_of_year()
  const line = lines[day % lines.length]
  const cut = line.indexOf("|")
  return { ref: line.slice(0, cut).trim(), text: line.slice(cut + 1).trim() }
}

let closeOpen: (() => void) | null = null

// Size of the card against the first design (1.0 = 73% of the screen wide).
const CARD_SCALE = 0.72

function draw(da: Gtk.DrawingArea, cr: any, verse: { ref: string; text: string }) {
  const W = da.get_allocated_width(), H = da.get_allocated_height()
  cr.setSourceRGB(0, 0, 0); cr.paint()
  const k = (n: number) => px(n) * CARD_SCALE

  const [rr, rg, rb] = rgbOf(da, "red", [0.78, 0.09, 0.11])
  const [fr, fgn, fb] = rgbOf(da, "fg_bright", [0.93, 0.93, 0.93])
  const red = { red: rr, green: rg, blue: rb }, fg = { red: fr, green: fgn, blue: fb }
  const pw = Math.min(W * 0.73 * CARD_SCALE, k(1400)), ph = Math.min(H * 0.67 * CARD_SCALE, k(720))
  const x = (W - pw) / 2, y = (H - ph) / 2, cut = k(44)
  const frame = (m: number) => {
    cr.newPath()
    cr.moveTo(x + cut + m, y + m); cr.lineTo(x + pw - cut - m, y + m); cr.lineTo(x + pw - m, y + cut + m)
    cr.lineTo(x + pw - m, y + ph - cut - m); cr.lineTo(x + pw - cut - m, y + ph - m); cr.lineTo(x + cut + m, y + ph - m)
    cr.lineTo(x + m, y + ph - cut - m); cr.lineTo(x + m, y + cut + m); cr.closePath()
  }
  frame(0); cr.setSourceRGB(0.075, 0.075, 0.08); cr.fillPreserve()
  cr.setSourceRGB(0.02, 0.02, 0.02); cr.setLineWidth(k(10)); cr.stroke()
  frame(k(6)); cr.setSourceRGBA(fg.red, fg.green, fg.blue, 0.9); cr.setLineWidth(k(2)); cr.stroke()
  frame(k(14)); cr.setSourceRGBA(fg.red, fg.green, fg.blue, 0.3); cr.setLineWidth(1); cr.stroke()

  cr.setSourceRGB(red.red, red.green, red.blue)
  const d = k(7), in_ = k(30)
  for (const [cx, cy] of [[x + in_, y + in_], [x + pw - in_, y + in_], [x + in_, y + ph - in_], [x + pw - in_, y + ph - in_]]) {
    cr.moveTo(cx, cy - d); cr.lineTo(cx + d, cy); cr.lineTo(cx, cy + d); cr.lineTo(cx - d, cy); cr.closePath(); cr.fill()
  }

  const centre = (t: string, yy: number, font: string, size: number, r: number, g: number, b: number) => {
    cr.selectFontFace(font, 0, 0); cr.setFontSize(size)
    const e = cr.textExtents(t)
    cr.setSourceRGB(r, g, b); cr.moveTo(W / 2 - e.xAdvance / 2, yy); cr.showText(t)
  }

  // wrap the verse first, so the whole block can be centred in the card
  const size = k(36), lead = k(56)
  cr.selectFontFace("Adwaita Sans", 0, 0); cr.setFontSize(size)
  const lines: string[] = []
  let cur = ""
  for (const w of verse.text.split(/\s+/)) {
    const next = cur ? cur + " " + w : w
    if (cur && cr.textExtents(next).xAdvance > pw - k(260)) { lines.push(cur); cur = w } else cur = next
  }
  if (cur) lines.push(cur)

  const head = k(345), block = head + k(85) + (lines.length - 1) * lead
  const top = y + Math.max(k(40), (ph - k(60) - block) / 2)

  // cross pattée
  const cx = W / 2, cy = top + k(60)
  cr.setSourceRGB(red.red, red.green, red.blue)
  for (let a = 0; a < 4; a++) {
    cr.save(); cr.translate(cx, cy); cr.rotate(a * Math.PI / 2)
    cr.moveTo(0, 0); cr.lineTo(-k(20), -k(48)); cr.lineTo(k(20), -k(48)); cr.closePath(); cr.fill()
    cr.restore()
  }
  centre("VERSE OF THE DAY".split("").join("\u2009\u2009"), top + k(155), "Adwaita Sans", k(17), red.red, red.green, red.blue)
  centre(verse.ref, top + k(250), "UnifrakturMaguntia", k(84), fg.red, fg.green, fg.blue)
  cr.setSourceRGBA(fg.red, fg.green, fg.blue, 0.3); cr.setLineWidth(1)
  cr.moveTo(W / 2 - k(260), top + k(285)); cr.lineTo(W / 2 + k(260), top + k(285)); cr.stroke()
  lines.forEach((l, i) => centre(l, top + k(370) + i * lead, "Adwaita Sans", size, fg.red * 0.93, fg.green * 0.93, fg.blue * 0.93))
  centre("King James Version", y + ph - k(50), "Adwaita Sans", k(15), 0.5, 0.5, 0.5)
}

/** Open the verse screen, or close it if it is open. Returns a line for the IPC caller. */
export function toggleVerse(): string {
  if (closeOpen) { closeOpen(); return "verse closed" }
  if (!isChristian()) return "verse screen is off (answer Y in ./install.sh safesearch to turn it on)"
  const verse = verseOfTheDay()
  if (!verse) return "no verses found"

  const display = Gdk.Display.get_default()!
  const { TOP, LEFT, BOTTOM, RIGHT } = Astal.WindowAnchor
  const wins: Gtk.Window[] = []
  const close = () => { closeOpen = null; wins.forEach((w) => w.destroy()) }
  for (let i = 0; i < display.get_n_monitors(); i++) {
    const da = new Gtk.DrawingArea()
    da.connect("draw", (_w: any, cr: any) => { draw(da, cr, verse); return false })
    const win = new Astal.Window({
      namespace: "verse", layer: Astal.Layer.OVERLAY, anchor: TOP | LEFT | BOTTOM | RIGHT,
      exclusivity: Astal.Exclusivity.IGNORE, keymode: Astal.Keymode.EXCLUSIVE, gdkmonitor: display.get_monitor(i)!,
    } as any)
    win.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.KEY_PRESS_MASK)
    win.connect("key-press-event", () => { close(); return true })
    win.connect("button-press-event", () => { close(); return true })
    win.add(da); win.show_all()
    wins.push(win)
  }
  closeOpen = close
  return `${verse.ref}`
}
