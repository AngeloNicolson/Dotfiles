// Herald's guard and its destinations (components/Notifications.tsx draws the
// cards). Any program on the machine can send a notification, so nothing a
// sender says is trusted:
//
//   text      control characters go, long titles and bodies are cut, and
//             markup is read for its words only (no sender picks a font size)
//   flood     a sender is held to PER_APP notifications per WINDOW seconds, and
//             all senders together to ALL; the rest are dropped unseen and
//             one notice says how many
//   places    a notification may carry a destination, opened by a click. A
//             destination is one of the kinds below and never a command line:
//             there is no way for a sender to have its own program run.
//
// Destinations (the `x-herald-open` hint, or a rule in herald.json for senders
// that set none):
//   panel:settings[:page]   panel:planner   panel:clerestory
//   workspace:<1-10>        workspace:special:<name>
//   file:<path>             a picture, text, PDF, video, sound or folder under
//                           the home folder or /tmp, opened by its own program
//   https://...             opened in the browser (http too)
//   launcher:<name>[:arg]   a command line written in herald.json by the owner;
//                           the sender picks which, and may give one plain word
//                           or phrase as its argument
import GLib from "gi://GLib"
import Gio from "gi://Gio"
import Pango from "gi://Pango"
import { readFile } from "ags/file"
import { toggleSettings, setPlannerVisible } from "./state"
import { focusWorkspace, hyprDispatch } from "./compositor"

const CONFIG = GLib.get_user_config_dir() + "/ags/herald.json"
interface Rule { app?: string, category?: string, open: string }
interface Config { rules: Rule[], launchers: Record<string, string[]>, perApp: number, all: number, window: number }
const DEFAULTS: Config = { rules: [], launchers: {}, perApp: 6, all: 30, window: 10 }

function loadConfig(): Config {
  try {
    const c = JSON.parse(readFile(CONFIG) || "{}")
    return {
      rules: Array.isArray(c.rules) ? c.rules.filter((r: any) => r && typeof r.open === "string") : [],
      launchers: c.launchers && typeof c.launchers === "object" ? c.launchers : {},
      perApp: Number(c.limits?.perApp) > 0 ? Number(c.limits.perApp) : DEFAULTS.perApp,
      all: Number(c.limits?.all) > 0 ? Number(c.limits.all) : DEFAULTS.all,
      window: Number(c.limits?.window) > 0 ? Number(c.limits.window) : DEFAULTS.window,
    }
  } catch (e) {
    console.error("herald: herald.json could not be read, using no rules:", e)
    return DEFAULTS
  }
}
const config = loadConfig()

// ── text ────────────────────────────────────────────────────────────────────
export const MAX = { title: 120, body: 600, app: 40, button: 24, buttons: 3 }

// Control characters out (newlines kept, at most two in a row), then cut.
export function clean(text: string, max: number): string {
  const t = (text ?? "").replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\n{3,}/g, "\n\n").trim()
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t
}
// A body's words: markup is read (so "&lt;" is "<") and then dropped.
export function plain(body: string, max = MAX.body): string {
  let text = body ?? ""
  try {
    const r = Pango.parse_markup(text, -1, "") as any
    if (r && typeof r[2] === "string") text = r[2]
  } catch {}
  return clean(text, max)
}

// ── flood ───────────────────────────────────────────────────────────────────
const seen: { app: string, at: number }[] = []
const dropped = new Map<string, number>()
let noticeTimer = 0

// True if this notification may be shown; false if its sender (or everyone
// together) has sent too many. `tell` is called once per flood with the tally.
export function allow(app: string, tell: (app: string, count: number) => void): boolean {
  const now = GLib.get_monotonic_time() / 1e6
  while (seen.length && now - seen[0].at > config.window) seen.shift()
  const mine = seen.filter((s) => s.app === app).length
  if (mine < config.perApp && seen.length < config.all) {
    seen.push({ app, at: now })
    return true
  }
  dropped.set(app, (dropped.get(app) ?? 0) + 1)
  if (!noticeTimer) noticeTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, config.window, () => {
    noticeTimer = 0
    const tally = [...dropped.entries()]
    dropped.clear()
    tally.forEach(([a, n]) => tell(a, n))
    return GLib.SOURCE_REMOVE
  })
  return false
}
export const limits = () => ({ perApp: config.perApp, all: config.all, window: config.window })

// ── places ──────────────────────────────────────────────────────────────────
let openClerestory: () => void = () => {}
export function onOpenClerestory(fn: () => void) { openClerestory = fn }

const HOME = GLib.get_home_dir()
const FILE_ROOTS = [HOME + "/", "/tmp/"]
const FILE_KINDS = ["image/", "text/", "video/", "audio/", "application/pdf", "inode/directory"]
const ARG = /^[\p{L}\p{N} .,+#_:()'&/-]{1,80}$/u

// The file itself if it may be opened: under an allowed folder, not a link
// (a link could point anywhere), of a kind that is looked at and not run.
function realFile(path: string): string | null {
  try {
    const full = GLib.canonicalize_filename(path, null)
    if (!FILE_ROOTS.some((r) => (full + "/").startsWith(r))) return null
    const info = Gio.File.new_for_path(full).query_info("standard::content-type,standard::is-symlink",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null)
    if (info.get_is_symlink()) return null
    const kind = info.get_content_type() ?? ""
    if (!FILE_KINDS.some((k) => kind.startsWith(k))) return null
    if (/\.(desktop|sh|py|pl|rb|js|exe|appimage|run|bin)$/i.test(full)) return null   // never something that could be run
    return full
  } catch { return null }
}

// A destination as it will be kept, or "" if it is not one of the kinds allowed.
export function valid(dest: string): string {
  const d = (dest ?? "").trim()
  if (!d || d.length > 600 || /[\u0000-\u001f\u007f]/.test(d)) return ""
  let m: RegExpMatchArray | null
  if (/^panel:(planner|clerestory|settings(:[a-z]{1,20})?)$/.test(d)) return d
  if ((m = d.match(/^workspace:(\d{1,2})$/))) return Number(m[1]) >= 1 && Number(m[1]) <= 10 ? d : ""
  if (/^workspace:special:[a-z]{1,20}$/.test(d)) return d
  if (/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[^\s"'<>\\^`{|}]*)?$/.test(d)) return d
  if ((m = d.match(/^file:(\/.+)$/))) { const f = realFile(m[1]); return f ? "file:" + f : "" }
  if ((m = d.match(/^launcher:([a-z0-9-]{1,40})(?::(.*))?$/))) {
    const argv = config.launchers[m[1]]
    if (!Array.isArray(argv) || !argv.length || !argv.every((a) => typeof a === "string")) return ""
    if (m[2] !== undefined && m[2] !== "" && (!ARG.test(m[2]) || m[2].startsWith("-"))) return ""
    return d
  }
  return ""
}

// Where a notification leads: what its sender named, else the first rule in
// herald.json that fits it. "{icon}" in a rule stands for the notification's image.
export function destinationOf(n: { app: string, category: string, icon: string, hint: string }): string {
  const named = valid(n.hint)
  if (named) return named
  for (const r of config.rules) {
    if (r.app !== undefined && r.app !== n.app) continue
    if (r.category !== undefined && r.category !== n.category) continue
    const d = valid(r.open.replace("{icon}", n.icon.replace(/^file:\/\//, "")))
    if (d) return d
  }
  return ""
}

// The destination in words, for the card's tooltip and Clerestory.
export function describe(dest: string): string {
  let m: RegExpMatchArray | null
  if (dest === "panel:planner") return "the Planner"
  if (dest === "panel:clerestory") return "Clerestory"
  if ((m = dest.match(/^panel:settings(?::(.+))?$/))) return m[1] ? `Settings, ${m[1]}` : "Settings"
  if ((m = dest.match(/^workspace:special:(.+)$/))) return `the ${m[1]} workspace`
  if ((m = dest.match(/^workspace:(\d+)$/))) return `workspace ${m[1]}`
  if ((m = dest.match(/^https?:\/\/([^/:]+)/))) return `${m[1]} in the browser`
  if ((m = dest.match(/^file:(.+)$/))) return m[1].replace(HOME, "~")
  if ((m = dest.match(/^launcher:([^:]+)(?::(.*))?$/))) return m[2] ? `${m[1]}: ${m[2]}` : m[1]
  return ""
}

const spawn = (argv: string[]) => GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null)

// Goes there. The destination is checked again first: it may have been kept
// for days, and a file can have gone or changed. Returns whether it went.
export function go(dest: string): boolean {
  const d = valid(dest)
  if (!d) return false
  let m: RegExpMatchArray | null
  try {
    if (d === "panel:planner") setPlannerVisible(true)
    else if (d === "panel:clerestory") openClerestory()
    else if ((m = d.match(/^panel:settings(?::(.+))?$/))) toggleSettings(m[1] ?? "system")
    else if ((m = d.match(/^workspace:special:(.+)$/))) hyprDispatch(`hl.dsp.workspace.toggle_special("${m[1]}")`).catch(() => {})
    else if ((m = d.match(/^workspace:(\d+)$/))) focusWorkspace(Number(m[1]))
    else if (d.startsWith("http")) spawn(["xdg-open", d])
    else if ((m = d.match(/^file:(.+)$/))) spawn(["xdg-open", m[1]])
    else if ((m = d.match(/^launcher:([^:]+)(?::(.*))?$/))) {
      const arg = m[2] ?? ""
      // each word of the owner's command line stays one word: nothing is passed through a shell
      spawn(config.launchers[m[1]].map((a) => a.replace("{arg}", arg)).filter((a) => a !== ""))
    } else return false
    return true
  } catch (e) {
    console.error(`herald: could not open ${d}:`, e)
    return false
  }
}
