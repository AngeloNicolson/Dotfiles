// Herald - the desktop's notifications, drawn by the shell (its centre, where
// closed ones are kept, is Clerestory: NotificationCenter.tsx). AGS is the notification
// daemon (AstalNotifd owns org.freedesktop.Notifications) and every sender's
// plain `notify-send` lands here. dunst stays installed as the fallback: it is
// D-Bus activated, so it answers whenever AGS is not running.
//
// A sender names a level and never a colour or a style:
//   low        -u low
//   normal     nothing
//   reminder   -c reminder       (the Planner's "Up next", Companion's reminders)
//   deadline   -c deadline, or -u critical
// The look of the cards comes from the theme (look.notifications in the theme
// JSON: "stained" or "kitt"; notifyArt.ts draws them).
//
// What dunstctl did is here as `ags request` commands (app.tsx): notify-pause,
// notify-close, notify-close-all, notify-history, notify-history-pop,
// notify-forget. Every notification is kept (and saved) until cleared. While
// paused, cards are held and shown when the pause ends; a deadline still shows.
//
// Settings → Notifications picks the look (follow the theme, or one look
// whatever the theme) and turns the sounds on or off. A sound is one short
// file per level (a sung phrase with the stained glass look, the system's
// sounds with K.I.T.T.), played once when a card appears; low cards are silent, and
// so is a sender that asks for silence (the suppress-sound hint).
//
// Nothing a sender says is trusted (herald.ts): its text is cleaned and cut,
// a flood is dropped, and a click can only lead to the kinds of place listed
// there, never to a command of the sender's.
//
// Left click goes where the notification leads (herald.ts destinations, else
// its sender's default action) and closes it; with nowhere to go it only
// closes. Right click closes without going. Middle click closes them all.
// Other actions are buttons on the card.
import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import { createState } from "ags"
import Gtk from "gi://Gtk?version=3.0"
import Gdk from "gi://Gdk?version=3.0"
import GLib from "gi://GLib"
import Pango from "gi://Pango"
import GdkPixbuf from "gi://GdkPixbuf"
import Gio from "gi://Gio"
import cairo from "cairo"
import Notifd from "gi://AstalNotifd"
import { readFile, writeFile } from "ags/file"
import { loadTheme } from "../theme"
import { currentTheme } from "./ThemeSelector"
import { glassGothic } from "../glassTone"
import { notifyConfig, CHANT_NAME } from "../state"
import { U, uFor } from "../scale"
import { getMonitors, gdkIndexFor } from "../compositor"
import { MAX, clean, plain, allow, limits, destinationOf, describe, go, onOpenClerestory } from "../herald"
import { CARD_HEIGHT, CARD_WIDTH, lookFor, nowSeconds, ENTRANCES, type EntranceName, type CardArt, type Level, type Look } from "../notifyArt"

const GAP = 10, MARGIN = 12, LIMIT = 5
// How long a card stays when its sender does not say (ms), as dunst had it.
const STAY: Record<number, number> = {
  [Notifd.Urgency.LOW]: 5000,
  [Notifd.Urgency.NORMAL]: 7000,
  [Notifd.Urgency.CRITICAL]: 30000,
}

export interface Past {
  id: number, level: Level, app: string, summary: string, body: string, icon: string, category: string, urgency: number, at: number
  open: string   // where a click leads (a herald.ts destination), or ""
}
// The longest a card stays up, whatever its sender asks; only a deadline may stay until closed.
const LONGEST = 10 * 60 * 1000
const ICON_BYTES = 8 * 1024 * 1024
interface Card {
  id: number, widget: any, art: CardArt, look: Look, timer: number, past: Past
  x: number, y: number, to: number, speed: number   // where it is on the stage, where it is going, how fast it leaves
  w: number, h: number                              // its size on screen, fixed when it was built
  stay: number, actions: string[], tag: string, sound: string
}

const [shown, setShown] = createState(false)
const cards: Card[] = []
const held: number[] = []    // arrived while paused
// Every notification is kept from the moment it arrives (shown, held by a
// pause, or long closed) until it is cleared in Clerestory. Kept on disk, so
// a restart loses nothing. KEEP only stops the file growing without end.
const KEPT_FILE = GLib.get_user_state_dir() + "/ags/notifications.json"
const KEEP = 1000
const history: Past[] = loadKept()   // newest last
function loadKept(): Past[] {
  try {
    const list = JSON.parse(readFile(KEPT_FILE) || "[]")
    return Array.isArray(list)
      ? list.filter((p) => p && typeof p.summary === "string" && typeof p.at === "number").map((p) => ({ ...p, open: typeof p.open === "string" ? p.open : "" }))
      : []
  } catch { return [] }
}
export const [notifyPaused, setPaused] = createState(false)
// Clerestory, the notification centre (NotificationCenter.tsx) and a counter it redraws on.
export const [centerVisible, setCenterVisible] = createState(false)
export const [historyChanged, setHistoryChanged] = createState(0)
export const toggleCenter = () => setCenterVisible(!centerVisible.get())
const touched = () => {
  try {
    GLib.mkdir_with_parents(GLib.path_get_dirname(KEPT_FILE), 0o755)
    writeFile(KEPT_FILE, JSON.stringify(history))
  } catch (e) { console.error("notifications: could not save the kept list:", e) }
  setHistoryChanged(historyChanged.get() + 1)
}
function keep(p: Past) {
  history.push(p)
  if (history.length > KEEP) history.shift()
  touched()
}
// What is kept of a notification: its words cleaned and cut (herald.ts), and
// where it leads. The cards and Clerestory draw from this, never from the raw text.
function hintOf(n: any, name: string): string {
  try { const v = n.get_hint(name); return v ? String(v.unpack()) : "" } catch { return "" }
}
const pastOf = (n: any): Past => {
  const app = clean(n.app_name ?? "", MAX.app), category = clean(n.category ?? "", MAX.app)
  const icon = clean(n.image || n.app_icon || "", 400)
  return {
    id: n.id, level: levelOf(n), app, summary: clean(n.summary ?? "", MAX.title), body: plain(n.body ?? ""),
    icon, category, urgency: n.urgency, at: Date.now(),
    open: destinationOf({ app, category, icon, hint: hintOf(n, "x-herald-open") }),
  }
}
// A kept notification's words as markup for a look.
export const bodyMarkup = (p: Past) => GLib.markup_escape_text(p.body, -1)
export const titleMarkup = (p: Past) => GLib.markup_escape_text(p.summary, -1)
// The cards sit on a stage of one fixed size, in the screen's top right corner,
// so the window never changes size and a card is never stretched. They make a
// column like a list: a new card slides down from the screen's edge into the
// top place and pushes the others down. A card that goes slides off to the
// right (the oldest, at the bottom, goes first as a rule) and any under it
// move up. The stage is see-through and takes clicks only on the cards.
// The motion timer runs only while something is moving.
//
// Size: a card is drawn at CARD_WIDTH x CARD_HEIGHT times a factor: the screen's
// own (scale.ts, a fraction of its short side, as for the rest of the panel)
// times the size picked in Settings → Herald. The art is drawn by code, so it
// stays sharp at any factor.
export function cardScale(): number {
  let u = U
  try {
    const idx = (stage.get_toplevel() as any)?.monitor
    const mon = typeof idx === "number" ? getMonitors().find((m) => gdkIndexFor(m) === idx) : null
    if (mon) u = uFor(mon)
  } catch {}
  return u * (notifyConfig.get().size || 1)
}
// The stage's measures at the present factor.
const dims = () => {
  const k = cardScale(), w = Math.round(CARD_WIDTH * k), h = Math.round(CARD_HEIGHT * k)
  const gap = Math.round(GAP * k), margin = Math.round(MARGIN * k)
  return { k, w, h, gap, margin, row: h + gap }
}
// A Gtk.Layout, not a Gtk.Fixed: it keeps its own size and cuts off a card that
// slides past its edge, where a Fixed would grow to hold it and move the window.
const stage = new Gtk.Layout({ visible: true, name: "notif-stage" })
let staged = ""
function sizeStage() {
  const d = dims(), w = d.w + d.margin, h = d.margin + LIMIT * d.row
  if (staged === `${w}x${h}`) return
  staged = `${w}x${h}`
  stage.set_size_request(w, h)
  stage.set_size(w, h)
  try { (stage.get_toplevel() as any)?.resize?.(w, h) } catch {}   // the window follows at once, larger or smaller
}
sizeStage()
const leaving: Card[] = []
let mover = 0
function touch() {
  const win = stage.get_toplevel()?.get_window?.()
  if (!win) return
  const region = new cairo.Region()
  for (const c of cards) region.unionRectangle({ x: Math.round(c.x), y: Math.round(c.y), width: c.w, height: c.h })
  try { win.input_shape_combine_region(region, 0, 0) } catch (e) { console.error("notifications: input region", e) }
}
// How new stained cards arrive. In a theme with Gothic tracery (look.tracery)
// it goes by the card's level: a low or normal card falls like stone, a
// reminder or a deadline makes the divine entry (notifyArt's ENTRANCES); in
// any other theme a card slides down plainly. `ags request notify-entrance
// [theme|plain|stone|divine]` forces one way for every card until the shell
// restarts, to try them.
let forced: EntranceName | "plain" | "" = ""
const BY_LEVEL: Record<Level, EntranceName> = { low: "stone", normal: "stone", reminder: "divine", deadline: "divine" }
function entranceFor(level: Level): EntranceName | undefined {
  if (forced) return forced === "plain" ? undefined : forced
  return glassGothic() ? BY_LEVEL[level] : undefined
}
export function notifyEntrance(name?: string): string {
  if (name !== undefined) {
    if (name !== "theme" && name !== "plain" && !(name in ENTRANCES)) return `usage: notify-entrance [theme|plain|${Object.keys(ENTRANCES).join("|")}]`
    forced = name === "theme" ? "" : name as EntranceName | "plain"
  }
  return `cards arrive: ${forced || "as the theme has it (stone, or divine for a reminder or deadline, with Gothic tracery)"}`
}
// how long a card keeps being redrawn after it appears
const movesFor = (c: Card) => Math.max(c.look.moves, c.art.entrance ? ENTRANCES[c.art.entrance].shines : 0)

function step(): boolean {
  let moving = false
  const edge = dims().w + dims().margin
  for (const c of cards) {
    const how = c.art.entrance ? ENTRANCES[c.art.entrance] : null, age = nowSeconds() - c.art.born
    if (how && age < how.lasts) {   // still arriving: where the entrance puts it, about its place
      const [ox, oy] = how.at(age, c.h, edge)
      c.x = ox; c.y = c.to + oy; moving = true
      stage.move(c.widget, Math.round(c.x), Math.round(c.y))
      continue
    }
    if (how) c.x = 0
    const d = c.to - c.y
    if (Math.abs(d) < 0.5) c.y = c.to
    else { c.y += d * 0.22; moving = true }
    stage.move(c.widget, Math.round(c.x), Math.round(c.y))
  }
  for (const c of [...leaving]) {
    c.speed += 3.5
    c.x += c.speed
    if (c.x < edge) { stage.move(c.widget, Math.round(c.x), Math.round(c.y)); continue }
    leaving.splice(leaving.indexOf(c), 1)
    stage.remove(c.widget)
    c.widget.destroy()
  }
  touch()
  return moving || leaving.length > 0 || shattering > 0   // the window stays up while glass is still falling
}

// Cost: an arriving card and a breaking one each redraw 60 times a second for
// a second or two, which takes a good part of one processor core while it
// lasts and nothing once the card is still. To keep that down, the card is
// painted once and only its gold is drawn per frame (the "draw" handler in
// build), and broken glass redraws only the area the shards cover.
// A clicked card of Gothic glass breaks: the card as it looked is cut into
// shards that fly from where it was struck, turn, and fall off the stage.
// Where each card was struck, until its notification is gone.
const struck = new Map<number, [number, number]>()
let shattering = 0
interface Shard { pts: number[][], x0: number, y0: number, x: number, y: number, vx: number, vy: number, turn: number, spin: number, r: number }   // r: how far its corners reach from its middle
function shatter(c: Card, hx: number, hy: number) {
  const sf = c.widget.get_scale_factor?.() ?? 1, LASTS = 1.1
  let surf: any
  try {   // the card as it looks now, at the screen's own sharpness
    surf = new cairo.ImageSurface(cairo.Format.ARGB32, c.w * sf, c.h * sf)
    const cr = new cairo.Context(surf)
    cr.scale(sf, sf)
    c.widget.size_allocate(c.widget.get_allocation())   // a card waiting to be laid out again cannot be drawn
    c.widget.draw(cr)
    cr.$dispose()
  } catch (e) {
    console.error("notifications: shatter", e)
    leaving.push(c)
    return
  }
  if (ringing?.id === c.id) { try { ringing.proc.force_exit() } catch {} ringing = null }   // a broken card falls silent
  const ox = Math.round(c.x), oy = Math.round(c.y)
  stage.remove(c.widget)
  c.widget.destroy()
  // a jittered grid of points, each cell cut into two triangles
  const cols = 9, rows = 3, pt: number[][][] = []
  for (let j = 0; j <= rows; j++) {
    pt.push([])
    for (let i = 0; i <= cols; i++) {
      const inside = i > 0 && i < cols, mid = j > 0 && j < rows
      pt[j].push([
        (c.w * i) / cols + (inside ? (Math.random() - 0.5) * (c.w / cols) * 0.7 : 0),
        (c.h * j) / rows + (mid ? (Math.random() - 0.5) * (c.h / rows) * 0.7 : 0),
      ])
    }
  }
  const shards: Shard[] = []
  const add = (a: number[], b: number[], d: number[]) => {
    const x = (a[0] + b[0] + d[0]) / 3, y = (a[1] + b[1] + d[1]) / 3
    const dx = x - hx, dy = y - hy, far = Math.max(12, Math.hypot(dx, dy))
    const push = (220 + Math.random() * 260) * Math.min(1, 90 / far + 0.35)   // hardest by the blow
    shards.push({
      pts: [a, b, d].map((p) => [p[0] - x, p[1] - y]), x0: x, y0: y, x, y,
      vx: (dx / far) * push + (Math.random() - 0.5) * 90, vy: (dy / far) * push - 60 - Math.random() * 140,
      turn: 0, spin: (Math.random() - 0.5) * 11,
      r: Math.max(...[a, b, d].map((p) => Math.hypot(p[0] - x, p[1] - y))),
    })
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = pt[j][i], b = pt[j][i + 1], d = pt[j + 1][i], e = pt[j + 1][i + 1]
    if ((i + j) % 2) { add(a, b, d); add(b, e, d) } else { add(a, b, e); add(a, e, d) }
  }
  const [sw, sh] = stage.get_size()
  const da = new Gtk.DrawingArea({ visible: true })
  da.set_size_request(sw, sh)
  const born = nowSeconds()
  let last = born
  da.connect("draw", (_w: any, cr: any) => {
    const age = nowSeconds() - born, alpha = Math.max(0, Math.min(1, (LASTS - age) / 0.35))
    for (const p of shards) {
      cr.save()
      cr.translate(ox + p.x, oy + p.y)
      cr.rotate(p.turn)
      cr.newPath()
      cr.moveTo(p.pts[0][0], p.pts[0][1]); cr.lineTo(p.pts[1][0], p.pts[1][1]); cr.lineTo(p.pts[2][0], p.pts[2][1]); cr.closePath()
      cr.save()
      cr.clip()
      cr.scale(1 / sf, 1 / sf)
      cr.setSourceSurface(surf, -p.x0 * sf, -p.y0 * sf)   // the piece of the card this shard was
      try { cr.getSource().setFilter(cairo.Filter.FAST) } catch {}   // a turning shard needs no fine filtering
      cr.paintWithAlpha(alpha)
      cr.restore()
      cr.newPath()   // the broken edge catches the light
      cr.moveTo(p.pts[0][0], p.pts[0][1]); cr.lineTo(p.pts[1][0], p.pts[1][1]); cr.lineTo(p.pts[2][0], p.pts[2][1]); cr.closePath()
      cr.setLineWidth(1)
      cr.setSourceRGBA(0.9, 0.9, 0.92, 0.55 * alpha)
      cr.stroke()
      cr.restore()
    }
    cr.$dispose()
    return false
  })
  stage.put(da, 0, 0)
  shattering++
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
    const now = nowSeconds(), dt = Math.min(0.05, now - last)
    last = now
    // only the part of the stage the shards are in, or were in last frame, is drawn again
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    const reach = (p: Shard) => {
      x0 = Math.min(x0, ox + p.x - p.r); y0 = Math.min(y0, oy + p.y - p.r)
      x1 = Math.max(x1, ox + p.x + p.r); y1 = Math.max(y1, oy + p.y + p.r)
    }
    for (const p of shards) {
      reach(p)
      p.vy += 2300 * dt
      p.x += p.vx * dt; p.y += p.vy * dt; p.turn += p.spin * dt
      reach(p)
    }
    if (now - born < LASTS) {
      const ax = Math.max(0, Math.floor(x0) - 2), ay = Math.max(0, Math.floor(y0) - 2)
      const bx = Math.min(sw, Math.ceil(x1) + 2), by = Math.min(sh, Math.ceil(y1) + 2)
      if (bx > ax && by > ay) da.queue_draw_area(ax, ay, bx - ax, by - ay)
      return GLib.SOURCE_CONTINUE
    }
    shattering--
    stage.remove(da)
    da.destroy()
    try { surf.finish?.() } catch {}
    return GLib.SOURCE_REMOVE
  })
}
// Sends every card to its place (newest on top) and starts the motion.
function settle() {
  const d = dims()
  sizeStage()
  cards.forEach((c, i) => { c.to = d.margin + (cards.length - 1 - i) * d.row })
  if (mover) return
  mover = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
    if (step()) return GLib.SOURCE_CONTINUE
    mover = 0
    if (!cards.length) setShown(false)
    return GLib.SOURCE_REMOVE
  })
}
stage.connect("realize", touch)
let notifd: any = null
let ticker = 0

export const themeLook = (): Look => {
  const pick = notifyConfig.get().look
  return lookFor(pick === "theme" ? (loadTheme(currentTheme.get())?.look as any)?.notifications : pick)
}

const SOUNDS = "/usr/share/sounds/freedesktop/stereo/"
export const LEVEL_SOUND: Record<Level, string> = {
  low: "",
  normal: SOUNDS + "message.oga",
  reminder: SOUNDS + "complete.oga",
  deadline: SOUNDS + "dialog-warning.oga",
}
// The stained glass look sings instead: one phrase per level, cut from the
// Easter sequence "Victimae paschali laudes" (assets/sounds/README.md has every
// clip). K.I.T.T. keeps the system's sounds. Which clip goes with which level
// is picked in Settings → Herald (notifyConfig.chant); as first set up, with
// the words placed by where the singer pauses:
//   normal    "dux vitae mortuus"         the prince of life, who died,
//   reminder  "regnat vivus"              reigns alive
//   deadline  "Victimae paschali laudes"  praises to the Paschal victim
// The verse they come from: "Mors et vita duello conflixere mirando: dux vitae
// mortuus, regnat vivus" (death and life fought in a wondrous duel: the prince
// of life, who died, reigns alive).
const CHANTS = `${GLib.get_user_config_dir()}/ags/assets/sounds/`
// What a level can be given: every clip in assets/sounds, then the system's sound.
export function chantChoices(): string[] {
  const names: string[] = []
  try {
    const dir = GLib.Dir.open(CHANTS, 0)
    for (let f = dir.read_name(); f !== null; f = dir.read_name()) if (CHANT_NAME.test(f) && f !== "system") names.push(f)
  } catch {}
  return [...names.sort(), "system"]
}
// The file a level plays under a look ("" = none).
export function levelSound(level: Level, look: Look): string {
  if (level === "low") return ""
  const name = (look === lookFor("stained") ? notifyConfig.get().chant : notifyConfig.get().kitt)[level]
  const chant = name !== "system" && CHANT_NAME.test(name) ? CHANTS + name : ""
  return chant && GLib.file_test(chant, GLib.FileTest.EXISTS) ? chant : LEVEL_SOUND[level]
}
// Plays one sound now, stopping the one before it (the Settings page's Play).
// Every sound goes out at the volume set in Settings → Herald (notifyConfig.volume).
const play = (file: string) => ["pw-play", "--volume", notifyConfig.get().volume.toFixed(2), file]
let playing: any = null
export function playSound(file: string) {
  if (!file || !GLib.file_test(file, GLib.FileTest.EXISTS)) return
  try { playing?.force_exit() } catch {}
  try { playing = Gio.Subprocess.new(play(file), Gio.SubprocessFlags.NONE) } catch { playing = null }
}
// The file played for a notification ("" = none), and plays it. A sender may
// name its own sound only from the system's sounds, and sounds never pile up.
let lastSound = 0
let ringing: { id: number, proc: any } | null = null   // the last card's sound, so breaking the card can stop it
function sound(n: any, level: Level, look: Look): string {
  if (!notifyConfig.get().sounds || n.suppress_sound) return ""
  const own = n.sound_file && GLib.canonicalize_filename(n.sound_file, null).startsWith("/usr/share/sounds/") ? n.sound_file : ""
  const file = own || levelSound(level, look)
  if (!file || !GLib.file_test(file, GLib.FileTest.EXISTS)) return ""
  if (nowSeconds() - lastSound < 1.2) return ""
  lastSound = nowSeconds()
  try { ringing = { id: n.id, proc: Gio.Subprocess.new(play(file), Gio.SubprocessFlags.NONE) } } catch { return "" }
  return file
}

function levelOf(n: any): Level {
  const category = (n.category ?? "").toLowerCase()
  if (category === "deadline" || n.urgency === Notifd.Urgency.CRITICAL) return "deadline"
  if (category === "reminder") return "reminder"
  return n.urgency === Notifd.Urgency.LOW ? "low" : "normal"
}

export function loadIcon(n: { image?: string, app_icon?: string }): any | null {
  for (const src of [n.image, n.app_icon]) {
    if (!src) continue
    try {
      const path = src.startsWith("file://") ? src.slice(7) : src
      if (path.startsWith("/")) {   // a sender's own picture: a plain file of a sane size, decoded small
        const info = Gio.File.new_for_path(path).query_info("standard::size,standard::type", Gio.FileQueryInfoFlags.NONE, null)
        if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > ICON_BYTES) continue
        return GdkPixbuf.Pixbuf.new_from_file_at_size(path, 96, 96)
      }
      return Gtk.IconTheme.get_default().load_icon_for_scale(src, 48, 2, Gtk.IconLookupFlags.FORCE_SIZE)
    } catch {}
  }
  return null
}

// dunst's stack tag: a sender that sets it (the battery watcher) means "this
// replaces my last one", so one card per app and tag is kept.
const tagOf = (n: any): string => clean(hintOf(n, "x-dunst-stack-tag"), 60)

// Redraws the cards whose look is still moving, and stops when none is.
function tick() {
  if (ticker) return
  ticker = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
    const t = nowSeconds()
    const moving = cards.filter((c) => t - c.art.born < movesFor(c) + 0.1)
    moving.forEach((c) => c.widget.queue_draw())
    if (moving.length) return GLib.SOURCE_CONTINUE
    ticker = 0
    return GLib.SOURCE_REMOVE
  })
}

function build(n: any): Card {
  const look = themeLook(), level = levelOf(n), past = pastOf(n)
  const art: CardArt = { level, seed: n.id, pix: loadIcon(n), born: nowSeconds() }
  if (look === lookFor("stained")) art.entrance = entranceFor(level)
  const d = dims(), k = d.k, s = (v: number) => Math.round(v * k)
  // Sizes in the stylesheet follow the panel's own factor; a card's follow the card's.
  const sized = (w: any, css: string) => {
    const p = new Gtk.CssProvider()
    p.load_from_data(new TextEncoder().encode(`* { ${css} }`))
    w.get_style_context().add_provider(p, Gtk.STYLE_PROVIDER_PRIORITY_USER)
  }
  const card = new Gtk.EventBox({ visible: true, visible_window: false })
  card.set_size_request(d.w, d.h)   // one size always: the text is cut to fit, below
  let still: any = null   // the card as painted, kept while it shines
  card.connect("draw", (_w: any, cr: any) => {
    const shining = !!look.shine && !!art.entrance && nowSeconds() - art.born < ENTRANCES[art.entrance].shines
    cr.save()
    if (shining) {
      // an arriving card is painted once; each frame lays that picture down and the gold over it
      const sf = card.get_scale_factor()
      if (!still) {
        still = new cairo.ImageSurface(cairo.Format.ARGB32, d.w * sf, d.h * sf)
        const c2 = new cairo.Context(still)
        c2.scale((sf * d.w) / CARD_WIDTH, (sf * d.h) / CARD_HEIGHT)
        look.paint(c2, CARD_WIDTH, CARD_HEIGHT, art)
        c2.$dispose()
      }
      cr.save()
      cr.scale(1 / sf, 1 / sf)
      cr.setSourceSurface(still, 0, 0)
      cr.paint()
      cr.restore()
      cr.scale(d.w / CARD_WIDTH, d.h / CARD_HEIGHT)
      look.shine!(cr, CARD_WIDTH, CARD_HEIGHT, art)
    } else {
      if (still) { try { still.finish() } catch {} still = null }
      cr.scale(d.w / CARD_WIDTH, d.h / CARD_HEIGHT)   // the look draws at its own size; the factor does the rest
      look.paint(cr, CARD_WIDTH, CARD_HEIGHT, art)
    }
    cr.restore()   // the text and buttons are sized by their own measures, not by this
    return false   // the text and buttons draw on top
  })

  const body = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL, visible: true, valign: Gtk.Align.CENTER,
  })
  const text = new Gtk.Label({
    visible: true, name: "notif-text", xalign: 0, wrap: true, max_width_chars: 1, use_markup: true,
    lines: 3, ellipsize: Pango.EllipsizeMode.END,   // the title and two lines of the body at most
  })
  text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR)
  text.set_size_request(d.w - s(look.left) - s(look.right), -1)
  const font = Math.max(8, s(look === lookFor("kitt") ? 14 : look === lookFor("sigil") ? 15 : 16))
  sized(text, `font-size: ${font}px;`)
  text.get_style_context().add_class(look === lookFor("kitt") ? "kitt" : look === lookFor("sigil") ? "sigil" : "stained")
  text.set_markup(look.markup(level, titleMarkup(past), bodyMarkup(past)))
  body.add(text)

  const all = n.get_actions() ?? []
  const actions = all.filter((a: any) => a.id !== "default").slice(0, MAX.buttons)
  if (actions.length) {
    const row = new Gtk.Box({ visible: true, spacing: s(8), margin_top: s(4) })
    for (const a of actions) {
      const b = new Gtk.Button({ visible: true, label: clean(a.label ?? "", MAX.button) || "?", name: "notif-action" })
      if (look === lookFor("sigil")) b.get_style_context().add_class(a === actions[0] ? "sigil-first" : "sigil")
      b.connect("clicked", () => { n.invoke(a.id); n.dismiss() })
      sized(b, `min-height: ${s(22)}px; padding: 0 ${s(12)}px; font-size: ${Math.max(7, s(12))}px;`)
      sized(b.get_child(), `font-size: ${Math.max(7, s(12))}px;`)
      row.add(b)
    }
    body.add(row)
  }
  // Held to the card's room whatever the font does: anything past it is cut off.
  const room = d.h - s(look.top) - s(look.bottom)
  // The title is one line; the body gets the lines left over, less the buttons' row.
  const line = font * 1.34, buttons = actions.length ? s(22) + s(4) + 4 : 0
  text.set_lines(Math.max(1, Math.floor((room - buttons) / line) - 1))
  const hold = new Gtk.ScrolledWindow({
    visible: true, valign: Gtk.Align.CENTER, hscrollbar_policy: Gtk.PolicyType.NEVER, vscrollbar_policy: Gtk.PolicyType.EXTERNAL,
    propagate_natural_height: true, max_content_height: room,
    margin_start: s(look.left), margin_end: s(look.right), margin_top: s(look.top), margin_bottom: s(look.bottom),
  })
  hold.add(body)
  card.add(hold)

  card.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
  card.connect("button-press-event", (_w: any, ev: any) => {
    const button = ev.get_button()[1]
    const [, px, py] = ev.get_coords()
    if (button === 2) cards.forEach((c) => struck.set(c.id, [c.w / 2, c.h / 2]))   // every card breaks, from its middle
    else struck.set(n.id, [px, py])                                                // this one, from where it was hit
    if (button === 2) [...cards].forEach((c) => notifd.get_notification(c.id)?.dismiss())
    else if (button === 3) n.dismiss()
    else follow(n, past)
    return true
  })
  if (past.open) card.set_tooltip_text("Click: " + describe(past.open))

  const asked = n.expire_timeout   // ms; 0 = stay until closed; below 0 = not said
  const stay = asked > 0 ? Math.min(asked, LONGEST) : asked === 0 ? (level === "deadline" ? 0 : LONGEST) : STAY[n.urgency] ?? 7000
  const timer = stay ? GLib.timeout_add(GLib.PRIORITY_DEFAULT, stay, () => {
    const c = cards.find((x) => x.id === n.id)
    if (c) c.timer = 0
    n.expire()
    return GLib.SOURCE_REMOVE
  }) : 0
  return { id: n.id, widget: card, art, look, timer, past, stay, actions: actions.map((a: any) => a.id), tag: tagOf(n), sound: "", x: 0, y: -d.h, to: d.margin, speed: 0, w: d.w, h: d.h }
}

// A left click: go where the notification leads, else run its sender's
// default action, and close it either way.
function follow(n: any, past: Past) {
  if (past.open) go(past.open)
  else if ((n.get_actions() ?? []).some((a: any) => a.id === "default")) n.invoke("default")
  n.dismiss()
}

// Takes a card down: it slides off to the right, or goes at once when another
// card is taking its place. Returns where it was.
function drop(id: number, atOnce = false): number | null {
  const h = held.indexOf(id)
  if (h >= 0) held.splice(h, 1)
  const i = cards.findIndex((c) => c.id === id)
  if (i < 0) return null
  const [c] = cards.splice(i, 1)
  if (c.timer) GLib.source_remove(c.timer)
  const hit = struck.get(id)
  struck.delete(id)
  if (atOnce) { stage.remove(c.widget); c.widget.destroy() }
  else if (hit && glassGothic() && c.look === lookFor("stained")) shatter(c, hit[0], hit[1])
  else leaving.push(c)
  settle()
  return c.y
}

function show(id: number, redraw = false, quiet = false) {
  const n = notifd.get_notification(id)
  if (!n) return
  if (notifyPaused.get() && levelOf(n) !== "deadline") {
    if (!held.includes(id)) held.push(id)
    return
  }
  const was = drop(id, true)   // a replaced notification takes a fresh card, from where the old one was
  const tag = tagOf(n)
  if (tag) cards.filter((c) => c.tag === tag && c.past.app === (n.app_name ?? "")).forEach((c) => notifd.get_notification(c.id)?.dismiss())
  while (cards.length >= LIMIT) notifd.get_notification(cards[0].id)?.dismiss() ?? drop(cards[0].id)
  const c = build(n)
  if (!redraw && !quiet) c.sound = sound(n, c.art.level, c.look)   // an update to a card already up makes no new sound
  if (was !== null) { c.y = was; delete c.art.entrance }   // otherwise it comes down from the screen's edge
  cards.push(c)
  stage.put(c.widget, c.x, Math.round(c.y))
  setShown(true)
  settle()
  if (movesFor(c)) tick()
}

export function setNotifyPaused(on: boolean) {
  setPaused(on)
  if (!on) held.splice(0).forEach((id) => show(id))
}
export function closeNewest(): boolean {
  const c = cards[cards.length - 1]
  if (c) notifd.get_notification(c.id)?.dismiss()
  return !!c
}
export function closeAll(): number {
  const n = cards.length
  ;[...cards].forEach((c) => notifd.get_notification(c.id)?.dismiss())
  return n
}
// What is up, for scripts/notify-test.py and for looking from a terminal.
export function listJson(): string {
  const names = { stained: lookFor("stained"), kitt: lookFor("kitt"), sigil: lookFor("sigil") }
  return JSON.stringify({
    paused: notifyPaused.get(), held: held.length, closed: history.length, ...notifyConfig.get(), limits: limits(),
    cards: cards.map((c) => ({
      id: c.id, app: c.past.app, summary: c.past.summary, body: c.past.body, level: c.art.level, stay: c.stay,
      actions: c.actions, tag: c.tag, sound: c.sound, open: c.past.open, leads: describe(c.past.open),
      look: c.look === names.kitt ? "kitt" : c.look === names.sigil ? "sigil" : "stained", height: c.widget.get_allocated_height(),
    })),
  })
}
// Presses an action button on the newest card that has it, as a click would.
export function invokeAction(action: string): boolean {
  const c = [...cards].reverse().find((x) => x.actions.includes(action))
  const n = c && notifd.get_notification(c.id)
  if (!n) return false
  n.invoke(action)
  n.dismiss()
  return true
}
export function historyText(): string {
  if (!history.length) return "no notifications kept"
  return [...history].reverse().map((p) => {
    const t = new Date(p.at)
    const hm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`
    return `${hm}  ${p.app || "?"}: ${p.summary}${p.body ? " | " + p.body.replace(/\n/g, " ") : ""}`
  }).join("\n")
}
// Left-clicks the newest card, as the mouse would (scripts/notify-test.py).
export function followNewest(): string {
  const c = cards[cards.length - 1], n = c && notifd.get_notification(c.id)
  if (!n) return "nothing to follow"
  struck.set(c.id, [c.w * 0.3, c.h / 2])   // as a click on it would
  follow(n, c.past)
  return c.past.open ? `went to ${describe(c.past.open)}` : "closed"
}
// Goes where a kept notification leads; false if it leads nowhere (any more).
export const goTo = (p: Past): boolean => !!p.open && go(p.open)

// Sends a kept notification afresh, so it shows again at its own level. The
// fresh one takes the old one's place in the list.
export function showAgain(p: Past) {
  forget(p)
  const urgency = p.urgency === Notifd.Urgency.LOW ? "low" : p.urgency === Notifd.Urgency.CRITICAL ? "critical" : "normal"
  const cmd = ["notify-send", "-a", p.app, "-u", urgency]
  if (p.category) cmd.push("-c", p.category)
  if (p.icon) cmd.push("-i", p.icon)
  if (p.open) cmd.push("-h", "string:x-herald-open:" + p.open)
  GLib.spawn_async(null, [...cmd, "--", p.summary, bodyMarkup(p)], null, GLib.SpawnFlags.SEARCH_PATH, null)
}
// Shows the newest kept notification again.
export function historyPop(): boolean {
  const p = history[history.length - 1]
  if (!p) return false
  showAgain(p)
  return true
}
export const pastList = (): Past[] => [...history].reverse()   // newest first
export function forget(p: Past) {
  const i = history.indexOf(p)
  if (i >= 0) { history.splice(i, 1); touched() }
}
export function forgetAll() { history.length = 0; touched() }
// Forgets the closed notifications whose title contains `text`; returns how many.
export function forgetMatching(text: string): number {
  const before = history.length
  for (let i = history.length - 1; i >= 0; i--) if (history[i].summary.includes(text)) history.splice(i, 1)
  if (history.length !== before) touched()
  return before - history.length
}

// Takes over notifications. Call once, before the window is built.
export function startNotifications() {
  // dunst holds the bus name if a notification arrived while AGS was down;
  // stop it so the name is free (it is started again on demand without us).
  try { GLib.spawn_command_line_sync("systemctl --user stop dunst.service") } catch {}
  notifd = Notifd.get_default()
  notifd.ignore_timeout = true   // the cards keep their own time (STAY)
  onOpenClerestory(() => setCenterVisible(true))
  // A flood: the surplus is dropped unseen and unkept, and one notice says so.
  const tell = (app: string, count: number) => GLib.spawn_async(null, ["notify-send", "-a", "Herald", "-i", "dialog-warning", "--",
    "Notifications held back", `${app || "A program"} sent too many at once: ${count} ${count === 1 ? "was" : "were"} not shown.`],
    null, GLib.SpawnFlags.SEARCH_PATH, null)
  notifd.connect("notified", (_d: any, id: number, replaced: boolean) => {
    const n = notifd.get_notification(id)
    if (!n) return
    if (!allow(clean(n.app_name ?? "", MAX.app), tell)) { n.dismiss(); return }
    // kept whether it shows now or is held by a pause; an update takes the place of what it updates
    const old = replaced ? history.findIndex((p) => p.id === id && Date.now() - p.at < 3600e3) : -1
    if (old >= 0) history.splice(old, 1)
    keep(pastOf(n))
    show(id, false, replaced)
  })
  notifd.connect("resolved", (_d: any, id: number) => { drop(id) })
  // A theme switch redraws what is up in the new look.
  const redraw = () => [...cards].forEach((c) => show(c.id, true))
  currentTheme.subscribe(redraw)
  notifyConfig.subscribe(redraw)
}

export default function NotificationsWindow(gdkMonitor: number | any) {
  const { TOP, RIGHT } = Astal.WindowAnchor
  return (
    <window
      name="notifications"
      namespace="notifications"
      visible={shown}
      monitor={gdkMonitor}
      anchor={TOP | RIGHT}
      exclusivity={Astal.Exclusivity.NORMAL}
      keymode={Astal.Keymode.NONE}
      application={app}
      layer={Astal.Layer.OVERLAY}
    >
      {stage}
    </window>
  )
}
