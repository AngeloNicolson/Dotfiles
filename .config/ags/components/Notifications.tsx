// Herald — the desktop's notifications, drawn by the shell (its centre, where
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
// file per level, played once when a card appears; low cards are silent, and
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
import Notifd from "gi://AstalNotifd"
import { readFile, writeFile } from "ags/file"
import { loadTheme } from "../theme"
import { currentTheme } from "./ThemeSelector"
import { notifyConfig } from "../state"
import { MAX, clean, plain, allow, limits, destinationOf, describe, go, onOpenClerestory } from "../herald"
import { CARD_WIDTH, lookFor, nowSeconds, type CardArt, type Level, type Look } from "../notifyArt"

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
const stack = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL, spacing: GAP, visible: true })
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
// The file played for a notification ("" = none), and plays it. A sender may
// name its own sound only from the system's sounds, and sounds never pile up.
let lastSound = 0
function sound(n: any, level: Level): string {
  if (!notifyConfig.get().sounds || n.suppress_sound) return ""
  const own = n.sound_file && GLib.canonicalize_filename(n.sound_file, null).startsWith("/usr/share/sounds/") ? n.sound_file : ""
  const file = own || LEVEL_SOUND[level]
  if (!file || !GLib.file_test(file, GLib.FileTest.EXISTS)) return ""
  if (nowSeconds() - lastSound < 1.2) return ""
  lastSound = nowSeconds()
  try { GLib.spawn_async(null, ["pw-play", file], null, GLib.SpawnFlags.SEARCH_PATH, null) } catch { return "" }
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
  ticker = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
    const t = nowSeconds()
    const moving = cards.filter((c) => t - c.art.born < c.look.moves + 0.1)
    moving.forEach((c) => c.widget.queue_draw())
    if (moving.length) return GLib.SOURCE_CONTINUE
    ticker = 0
    return GLib.SOURCE_REMOVE
  })
}

function build(n: any): Card {
  const look = themeLook(), level = levelOf(n), past = pastOf(n)
  const art: CardArt = { level, seed: n.id, pix: loadIcon(n), born: nowSeconds() }
  const card = new Gtk.EventBox({ visible: true, visible_window: false })
  card.set_size_request(CARD_WIDTH, look.minHeight)
  card.connect("draw", (w: any, cr: any) => {
    look.paint(cr, w.get_allocated_width(), w.get_allocated_height(), art)
    return false   // the text and buttons draw on top
  })

  const body = new Gtk.Box({
    orientation: Gtk.Orientation.VERTICAL, visible: true, valign: Gtk.Align.CENTER,
    margin_start: look.left, margin_end: look.right, margin_top: look.top, margin_bottom: look.bottom,
  })
  const text = new Gtk.Label({
    visible: true, name: "notif-text", xalign: 0, wrap: true, max_width_chars: 1, use_markup: true,
    lines: 9, ellipsize: Pango.EllipsizeMode.END,   // a long body cannot make a card that fills the screen
  })
  text.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR)
  text.set_size_request(CARD_WIDTH - look.left - look.right, -1)
  text.get_style_context().add_class(look === lookFor("kitt") ? "kitt" : "stained")
  text.set_markup(look.markup(level, titleMarkup(past), bodyMarkup(past)))
  body.add(text)

  const all = n.get_actions() ?? []
  const actions = all.filter((a: any) => a.id !== "default").slice(0, MAX.buttons)
  if (actions.length) {
    const row = new Gtk.Box({ visible: true, spacing: 8, margin_top: 8 })
    for (const a of actions) {
      const b = new Gtk.Button({ visible: true, label: clean(a.label ?? "", MAX.button) || "?", name: "notif-action" })
      b.connect("clicked", () => { n.invoke(a.id); n.dismiss() })
      row.add(b)
    }
    body.add(row)
  }
  card.add(body)

  card.add_events(Gdk.EventMask.BUTTON_PRESS_MASK)
  card.connect("button-press-event", (_w: any, ev: any) => {
    const button = ev.get_button()[1]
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
  return { id: n.id, widget: card, art, look, timer, past, stay, actions: actions.map((a: any) => a.id), tag: tagOf(n), sound: "" }
}

// A left click: go where the notification leads, else run its sender's
// default action, and close it either way.
function follow(n: any, past: Past) {
  if (past.open) go(past.open)
  else if ((n.get_actions() ?? []).some((a: any) => a.id === "default")) n.invoke("default")
  n.dismiss()
}

function drop(id: number, closed = false) {
  const h = held.indexOf(id)
  if (h >= 0) held.splice(h, 1)
  const i = cards.findIndex((c) => c.id === id)
  if (i < 0) return
  const [c] = cards.splice(i, 1)
  if (c.timer) GLib.source_remove(c.timer)
  stack.remove(c.widget)
  c.widget.destroy()
  if (!cards.length) setShown(false)
}

function show(id: number, redraw = false, quiet = false) {
  const n = notifd.get_notification(id)
  if (!n) return
  if (notifyPaused.get() && levelOf(n) !== "deadline") {
    if (!held.includes(id)) held.push(id)
    return
  }
  drop(id)   // a replaced notification takes a fresh card
  const tag = tagOf(n)
  if (tag) cards.filter((c) => c.tag === tag && c.past.app === (n.app_name ?? "")).forEach((c) => notifd.get_notification(c.id)?.dismiss())
  while (cards.length >= LIMIT) notifd.get_notification(cards[0].id)?.dismiss() ?? drop(cards[0].id)
  const c = build(n)
  if (!redraw && !quiet) c.sound = sound(n, c.art.level)   // an update to a card already up makes no new sound
  cards.push(c)
  stack.add(c.widget)
  setShown(true)
  if (c.look.moves) tick()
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
  const names = { stained: lookFor("stained"), kitt: lookFor("kitt") }
  return JSON.stringify({
    paused: notifyPaused.get(), held: held.length, closed: history.length, ...notifyConfig.get(), limits: limits(),
    cards: cards.map((c) => ({
      id: c.id, app: c.past.app, summary: c.past.summary, body: c.past.body, level: c.art.level, stay: c.stay,
      actions: c.actions, tag: c.tag, sound: c.sound, open: c.past.open, leads: describe(c.past.open),
      look: c.look === names.kitt ? "kitt" : "stained",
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
  notifd.connect("resolved", (_d: any, id: number) => drop(id, true))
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
      marginTop={MARGIN}
      marginRight={MARGIN}
      exclusivity={Astal.Exclusivity.NORMAL}
      keymode={Astal.Keymode.NONE}
      application={app}
      layer={Astal.Layer.OVERLAY}
    >
      {stack}
    </window>
  )
}
