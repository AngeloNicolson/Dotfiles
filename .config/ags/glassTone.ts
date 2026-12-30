// Stained glass in grey. A theme with `look.stain: "grey"` has its glass (the
// lancet rail in railArt.ts, the notification cards in notifyArt.ts) drawn
// without colour, as a grisaille window is: every piece keeps how light it is
// and loses its hue. Red glass alone keeps its colour: the crusader cross on
// the rail, and a deadline's card.
import { loadTheme } from "./theme"
import { currentTheme } from "./components/ThemeSelector"

let known = "", grey = false, gothic = false, sigilCut = false
function read() {
  const name = currentTheme.get()
  if (name === known) return
  known = name
  const look = loadTheme(name)?.look
  grey = look?.stain === "grey"
  gothic = look?.tracery === "gothic"
  sigilCut = look?.tracery === "sigil"
}
export function glassGrey(): boolean { read(); return grey }

// Gothic tracery. A theme with `look.tracery: "gothic"` has its glass cut as a
// Gothic window is: the rail's head holds a quatrefoil over two small lancets
// and its workspaces are quatrefoils; a notification card is pointed at its
// left end, with a rose window round its medallion, a row of lancets behind the
// words and its title in blackletter.
export function glassGothic(): boolean { read(); return gothic }
// The sigil. A theme with `look.tracery: "sigil"` (Leviathan) is drawn in gold
// foil and fine rings instead (leviArt.ts): the windows that have a Gothic
// look for Templar have one of these for it.
export function glassSigil(): boolean { read(); return sigilCut }
export const BLACKLETTER = "UnifrakturMaguntia", BLACKLETTER_BOLD = "UnifrakturCook"

// The path of a foil: n round lobes about (cx, cy) reaching out to R, the
// first lobe at angle rot. q is how large a lobe is beside how far out its
// centre sits: larger leaves more room in the middle.
export function foil(cr: any, cx: number, cy: number, R: number, n = 4, rot = 0, q = 0.56) {
  const d = R / (1 + q), r = R - d, half = Math.PI / n
  const span = Math.PI / 2 + half - Math.acos(Math.min(1, (d * Math.sin(half)) / r))
  cr.newPath()
  for (let i = 0; i < n; i++) {
    const a = rot + (2 * Math.PI * i) / n
    cr.arc(cx + d * Math.cos(a), cy + d * Math.sin(a), r, a - span, a + span)
  }
  cr.closePath()
}

// A piece of glass of hue h (degrees, 0..360), saturation s and value v, as
// this theme has it: the same, or its grey.
export function stain(h: number, s: number, v: number): [number, number] {
  if (!glassGrey() || h >= 340 || h <= 12) return [s, v]
  return [0, v * 0.8]   // coloured glass at full value is lighter to the eye than its hue alone
}
