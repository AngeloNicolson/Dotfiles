// Command bar - a Neovim-style `:` command line over the desktop.
// Open: SUPER+: (SUPER+SHIFT+semicolon) or `ags request cmdline`.
//
//   :settings [page]   :wall   :theme <name>   :bar <style>   … every `ags request` command
//   :!prog args        run a program with no terminal (argv only, no shell)
//   :e <path>          open a file in nvim (foot)
//   :print [file]      print a PDF/JPEG (print-file); Tab lists ~/Downloads PDFs, newest first
//   :q                 close
//
// Keys - INSERT (default): Enter run · Tab/S-Tab complete · ↑↓ / C-p C-n history ·
//   C-w delete word · C-u clear · Esc → NORMAL (or close when empty).
// NORMAL: h l 0 ^ $ w b e · x D C · dd cc · i a I A · j k history · Enter run · Esc/q close.
//
// Security: `:!` never goes through a shell. The line is split with
// g_shell_parse_argv and spawned directly, so there are no pipes, globs,
// redirects or $() for anything to inject through. Root tools (sudo, doas, su,
// pkexec, run0) are refused outright - a failed sudo trips faillock. Destructive
// programs need a y/N confirmation. Runs time out after 30 s. `:!` is reachable
// from the keyboard only; there is no IPC command that executes shell input.

import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import { createState } from "ags"
import { readFile, writeFile } from "ags/file"
import GLib from "gi://GLib"
import Gio from "gi://Gio"
import Gdk from "gi://Gdk?version=3.0"
import Gtk from "gi://Gtk?version=3.0"
import { SETTINGS_PAGE_IDS } from "./SettingsWindow"
import { BAR_STYLES } from "../state"

export const [cmdlineVisible, setCmdlineVisible] = createState(false)
export function toggleCmdline() { setCmdlineVisible(!cmdlineVisible.get()) }

// ── Registry hook (filled by app.tsx, which owns the `ags request` table) ──
type Runner = (argv: string[]) => string
let runAgs: Runner = () => "command registry not ready"
let agsNames: () => string[] = () => []
export function connectRegistry(run: Runner, names: () => string[]) { runAgs = run; agsNames = names }

// Friendly names → `ags request` commands. Anything else is passed through as-is.
const ALIASES: Record<string, string[]> = {
  settings: ["toggle-settings"],      // with a page arg it opens (never closes)
  wall: ["toggle-wallpapers"],
  wallpapers: ["toggle-wallpapers"],
  clerestory: ["toggle-clerestory"],          // the notification centre
  notifications: ["toggle-clerestory"],
  herald: ["toggle-settings", "notifications"],   // Settings → Herald (look, sounds, pause)
  dnd: ["notify-pause", "toggle"],
  bt: ["toggle-bluetooth"],
  bluetooth: ["toggle-bluetooth"],
  displays: ["toggle-displays"],
  destination: ["toggle-destination"],
  galaxy: ["toggle-galaxy"],
  periodic: ["toggle-periodic-table"],
  bar: ["bar-style"],
  mute: ["audio-mute"],
  "vol+": ["audio-up"],
  "vol-": ["audio-down"],
}
const BUILTINS = ["q", "quit", "e", "edit", "print", "ink", "help", "!"]

// ── Shell policy ──
const ROOT_TOOLS = new Set(["sudo", "doas", "su", "pkexec", "run0"])
const CONFIRM_TOOLS = new Set([
  "rm", "rmdir", "dd", "shred", "wipefs", "fdisk", "sfdisk", "parted", "sgdisk", "cfdisk",
  "mv", "truncate", "chmod", "chown", "chattr", "kill", "pkill", "killall",
  "reboot", "poweroff", "shutdown", "halt",
])
function needsConfirm(argv: string[]): boolean {
  const prog = GLib.path_get_basename(argv[0])
  if (CONFIRM_TOOLS.has(prog) || prog.startsWith("mkfs")) return true
  if (prog === "systemctl" && argv.some((a) => /^(poweroff|reboot|halt|kexec|stop|disable|mask|kill)$/.test(a))) return true
  if (prog === "git") {
    const s = argv.join(" ")
    if (/\bpush\b.*(\s-f\b|--force)/.test(s) || /\breset\b.*--hard/.test(s) || /\bclean\b/.test(s) || /\bbranch\b.*\s-D\b/.test(s)) return true
  }
  return false
}
const RUN_TIMEOUT_S = 30

// ── History (machine-local state, private) ──
const HIST_FILE = GLib.get_user_state_dir() + "/ags/cmdline-history"
const HIST_MAX = 300
let history: string[] = []
try { history = (readFile(HIST_FILE) || "").split("\n").filter(Boolean) } catch {}
function remember(line: string) {
  // Leading space = don't record (like bash ignorespace), for anything sensitive.
  if (!line.trim() || line.startsWith(" ")) return
  history = history.filter((h) => h !== line)
  history.push(line)
  if (history.length > HIST_MAX) history = history.slice(-HIST_MAX)
  try {
    GLib.mkdir_with_parents(GLib.path_get_dirname(HIST_FILE), 0o700)
    writeFile(HIST_FILE, history.join("\n") + "\n")
    GLib.chmod(HIST_FILE, 0o600)
  } catch {}
}

function expandHome(p: string): string {
  return p === "~" ? GLib.get_home_dir() : p.startsWith("~/") ? GLib.get_home_dir() + p.slice(1) : p
}

function themeNames(): string[] {
  try {
    const dir = Gio.File.new_for_path(GLib.get_home_dir() + "/.config/themes")
    const it = dir.enumerate_children("standard::name", Gio.FileQueryInfoFlags.NONE, null)
    const out: string[] = []
    let info
    while ((info = it.next_file(null))) {
      const n = info.get_name()
      if (n.endsWith(".json")) out.push(n.slice(0, -5))
    }
    return out.sort()
  } catch { return [] }
}

function pathCompletions(partial: string): string[] {
  const full = expandHome(partial || "./")
  const slash = full.lastIndexOf("/")
  const dirPath = slash >= 0 ? full.slice(0, slash + 1) || "/" : "./"
  const base = slash >= 0 ? full.slice(slash + 1) : full
  const shownDir = slash >= 0 ? partial.slice(0, partial.lastIndexOf("/") + 1) : ""
  try {
    const it = Gio.File.new_for_path(dirPath).enumerate_children("standard::name,standard::type", Gio.FileQueryInfoFlags.NONE, null)
    const out: string[] = []
    let info
    while ((info = it.next_file(null))) {
      const n = info.get_name()
      if (!n.startsWith(base) || (n.startsWith(".") && !base.startsWith("."))) continue
      out.push(shownDir + n + (info.get_file_type() === Gio.FileType.DIRECTORY ? "/" : ""))
    }
    return out.sort().slice(0, 50)
  } catch { return [] }
}

// Quick picks for :print - PDFs in ~/Downloads, newest first, as ~/Downloads/<name>.
function downloadPdfs(): string[] {
  try {
    const dir = Gio.File.new_for_path(GLib.get_home_dir() + "/Downloads")
    const it = dir.enumerate_children("standard::name,time::modified", Gio.FileQueryInfoFlags.NONE, null)
    const out: [string, number][] = []
    let info
    while ((info = it.next_file(null))) {
      const n = info.get_name()
      if (n.toLowerCase().endsWith(".pdf")) out.push([n, info.get_attribute_uint64("time::modified")])
    }
    return out.sort((a, b) => b[1] - a[1]).slice(0, 30).map(([n]) => "~/Downloads/" + n)
  } catch { return [] }
}

// :ink - drawings live in the study vault (see ~/projects/personal/ink).
const DRAWINGS = GLib.get_home_dir() + "/study/knowledge_vault/Study-Vault/assets/drawings"

// Drawing names (without .ink.svg) in DRAWINGS, newest first.
function drawingNames(): string[] {
  try {
    const it = Gio.File.new_for_path(DRAWINGS).enumerate_children("standard::name,time::modified", Gio.FileQueryInfoFlags.NONE, null)
    const out: [string, number][] = []
    let info
    while ((info = it.next_file(null))) {
      const n = info.get_name()
      if (n.endsWith(".ink.svg")) out.push([n.slice(0, -8), info.get_attribute_uint64("time::modified")])
    }
    return out.sort((a, b) => b[1] - a[1]).slice(0, 50).map(([n]) => n)
  } catch { return [] }
}

// :ink [name|path] → the file ink should open (created by ink if missing).
function drawingPath(arg: string): string {
  if (!arg) return `${DRAWINGS}/drawing-${GLib.DateTime.new_now_local().format("%Y%m%d-%H%M%S")}.ink.svg`
  if (arg.includes("/")) return expandHome(arg)
  return `${DRAWINGS}/${arg.replace(/\.ink\.svg$/, "")}.ink.svg`
}

// Candidates for the word under completion. Returns [start index of the word, matches].
function completions(text: string): [number, string[]] {
  const words = text.split(" ")
  const last = words[words.length - 1]
  const start = text.length - last.length
  if (words.length === 1) {
    if (text.startsWith("!")) return [start, []]
    const all = [...new Set([...BUILTINS, ...Object.keys(ALIASES), ...agsNames()])].sort()
    return [start, all.filter((c) => c.startsWith(last))]
  }
  const cmd = words[0]
  // :print takes one path that may contain spaces: complete everything after "print ".
  if (cmd === "print") {
    const arg = text.slice(6)
    if (!arg || "~/Downloads/".startsWith(arg) || arg.startsWith("~/Downloads/"))
      return [6, downloadPdfs().filter((f) => f.startsWith(arg))]
    return [6, pathCompletions(arg)]
  }
  if (cmd === "ink") {  // a name with spaces is one argument
    const arg = text.slice(4)
    if (arg.includes("/")) return [4, pathCompletions(arg)]
    return [4, drawingNames().filter((n) => n.startsWith(arg))]
  }
  if (cmd === "e" || cmd === "edit") return [start, pathCompletions(last)]
  if (cmd === "theme" && words.length === 2) return [start, themeNames().filter((t) => t.startsWith(last))]
  if ((cmd === "bar" || cmd === "bar-style") && words.length === 2)
    return [start, BAR_STYLES.filter((t) => t.startsWith(last))]
  if ((cmd === "settings" || cmd === "toggle-settings") && words.length === 2)
    return [start, SETTINGS_PAGE_IDS.filter((p) => p.startsWith(last))]
  return [start, []]
}

type Result = { ok: boolean, text: string }

function runShell(line: string, done: (r: Result) => void) {
  let argv: string[]
  try {
    const [ok, parsed] = GLib.shell_parse_argv(line)
    if (!ok || !parsed?.length) return done({ ok: false, text: "nothing to run" })
    argv = parsed.map(expandHome)
  } catch (e: any) {
    return done({ ok: false, text: `parse error: ${e?.message ?? e}` })
  }
  let proc: Gio.Subprocess
  try {
    const launcher = new Gio.SubprocessLauncher({
      flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE | Gio.SubprocessFlags.STDIN_INHERIT,
    })
    launcher.set_cwd(GLib.get_home_dir())
    proc = launcher.spawnv(argv)
  } catch (e: any) {
    return done({ ok: false, text: (e?.message ?? String(e)).replace(/^.*?: /, "") })
  }
  let timedOut = false
  const timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RUN_TIMEOUT_S, () => {
    timedOut = true
    proc.force_exit()
    return GLib.SOURCE_REMOVE
  })
  proc.communicate_utf8_async(null, null, (_p, res) => {
    GLib.source_remove(timer)
    let out = ""
    try { [, out] = proc.communicate_utf8_finish(res) } catch {}
    const lines = (out ?? "").split("\n").map((l) => l.trimEnd()).filter(Boolean)
    const tail = lines[lines.length - 1] ?? ""
    if (timedOut) return done({ ok: false, text: `timed out after ${RUN_TIMEOUT_S}s` })
    const ok = proc.get_successful()
    const code = proc.get_if_exited() ? proc.get_exit_status() : -1
    done({ ok, text: tail ? tail.slice(0, 240) : ok ? "done" : `exit ${code}` })
  })
}

export default function CommandBarWindow(gdkMonitor: number | any) {
  type Mode = "INSERT" | "NORMAL" | "CONFIRM" | "RUNNING"
  let mode: Mode = "INSERT"
  let pending = ""          // NORMAL operator awaiting a second key (d, c)
  let confirmLine = ""      // `:!` line waiting for y/N
  let histPos = -1          // -1 = editing a new line
  let draft = ""
  let matches: string[] = []
  let matchIdx = -1
  let matchStart = 0
  let closeTimer = 0

  // Built through JSX: labels made with `new Gtk.Label` + set_name() here did
  // not pick up their #id font/colour rules.
  const modeLabel = (<label name="cb-mode" label="INSERT" />) as Gtk.Label
  const prompt = (<label name="cb-prompt" label=":" />) as Gtk.Label
  const entry = new Gtk.Entry({ hexpand: true, has_frame: false })
  entry.set_name("cb-entry")
  const status = (<label name="cb-status" xalign={0.5} ellipsize={3 /* END */} maxWidthChars={70} />) as Gtk.Label
  // Lock-screen header: big clock + date above the field.
  const clock = (<label name="cb-clock" />) as Gtk.Label
  const date = (<label name="cb-date" />) as Gtk.Label
  const tick = () => {
    const now = GLib.DateTime.new_now_local()
    clock.set_label(now.format("%H:%M") ?? "")
    date.set_label(now.format("%A, %d %B %Y") ?? "")
    return GLib.SOURCE_CONTINUE
  }
  let clockTimer = 0
  const sugBox = (<box name="cb-suggestions" vertical />) as Gtk.Box
  // Labels cannot paint a background in GTK3; the badge colour lives on an AstalBox.
  const modeBox = (<box name="cb-mode-box" valign={Gtk.Align.CENTER}>{modeLabel}</box>) as Gtk.Box
  // Imperatively created widgets start hidden in GTK3.
  for (const w of [modeLabel, prompt, entry, status, clock, date]) w.show()

  const setMode = (m: Mode) => {
    mode = m
    pending = ""
    modeLabel.set_label(m)
    const ctx = modeBox.get_style_context()
    for (const c of ["insert", "normal", "confirm", "running"]) ctx.remove_class(c)
    ctx.add_class(m.toLowerCase())
    entry.set_editable(m === "INSERT")
  }
  const say = (r: Result | null) => {
    const ctx = status.get_style_context()
    ctx.remove_class("ok"); ctx.remove_class("err"); ctx.remove_class("ask")
    if (!r) { status.set_label(""); return }
    status.set_label(r.text)
    ctx.add_class(r.ok ? "ok" : "err")
  }

  const renderSuggestions = () => {
    sugBox.get_children().forEach((c) => c.destroy())
    const SHOWN = 8
    // Keep the selected match in view when Tab walks past the first page.
    const first = matchIdx >= SHOWN ? matchIdx - SHOWN + 1 : 0
    matches.slice(first, first + SHOWN).forEach((m, j) => {
      const i = first + j
      // Imperative: these are rebuilt on every keystroke, outside any gnim scope.
      const b = new Gtk.Button({ label: m, can_focus: false, xalign: 0 } as any)
      b.set_name("cb-sug")
      b.connect("clicked", () => { matchIdx = i; applyMatch(); entry.grab_focus_without_selecting() })
      if (i === matchIdx) b.get_style_context().add_class("selected")
      sugBox.add(b)
    })
    if (matches.length > SHOWN) {
      const more = new Gtk.Label({ label: `${matches.length} matches · Tab to cycle`, xalign: 0 }); more.set_name("cb-sug-more")
      sugBox.add(more)
    }
    sugBox.show_all()
  }
  const refreshSuggestions = () => {
    ;[matchStart, matches] = completions(entry.get_text())
    matchIdx = -1
    renderSuggestions()
  }
  const applyMatch = () => {
    if (matchIdx < 0 || !matches[matchIdx]) return
    const text = entry.get_text().slice(0, matchStart) + matches[matchIdx]
    inhibitRefresh = true
    entry.set_text(text)
    inhibitRefresh = false
    entry.set_position(-1)
    renderSuggestions()
  }
  const complete = (dir: 1 | -1) => {
    if (!matches.length) refreshSuggestions()
    if (!matches.length) return
    if (matches.length === 1) { matchIdx = 0; applyMatch(); refreshSuggestions(); return }
    matchIdx = (matchIdx + dir + matches.length) % matches.length
    applyMatch()
  }
  let inhibitRefresh = false
  entry.connect("changed", () => {
    if (inhibitRefresh) return
    say(null)
    refreshSuggestions()
  })

  const close = () => setCmdlineVisible(false)
  const closeSoon = () => {
    if (closeTimer) GLib.source_remove(closeTimer)
    closeTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1400, () => { closeTimer = 0; close(); return GLib.SOURCE_REMOVE })
  }

  const setLine = (t: string) => { inhibitRefresh = true; entry.set_text(t); inhibitRefresh = false; entry.set_position(-1); refreshSuggestions() }
  const histStep = (dir: 1 | -1) => {
    if (!history.length) return
    if (histPos === -1) { if (dir === 1) return; draft = entry.get_text(); histPos = history.length }
    histPos += dir
    if (histPos < 0) histPos = 0
    if (histPos >= history.length) { histPos = -1; setLine(draft); return }
    setLine(history[histPos])
  }

  const finish = (r: Result) => {
    setMode("INSERT")
    say(r)
    if (r.ok) { setLine(""); closeSoon() }
  }

  const execute = (raw: string) => {
    const line = raw.replace(/^:+/, "")
    const trimmed = line.trim()
    if (!trimmed) { close(); return }
    remember(line)
    histPos = -1
    if (trimmed === "q" || trimmed === "quit") { close(); return }
    if (trimmed.startsWith("!")) {
      const cmd = trimmed.slice(1).trim()
      let argv: string[] = []
      try { argv = GLib.shell_parse_argv(cmd)[1] ?? [] } catch {}
      if (!argv.length) { say({ ok: false, text: "usage: :!program args…  (no shell: pipes, globs and redirects are not run)" }); return }
      if (ROOT_TOOLS.has(GLib.path_get_basename(argv[0]))) {
        say({ ok: false, text: `refused: ${argv[0]} needs root, run it in a terminal` }); return
      }
      if (needsConfirm(argv)) {
        confirmLine = cmd
        setMode("CONFIRM")
        status.get_style_context().add_class("ask")
        status.set_label(`run "${cmd}"? y / N`)
        return
      }
      setMode("RUNNING")
      say({ ok: true, text: "running…" })
      runShell(cmd, finish)
      return
    }
    const [head, ...rest] = trimmed.split(/\s+/)
    if (head === "e" || head === "edit") {
      if (!rest.length) { say({ ok: false, text: "usage: :e <path>" }); return }
      try {
        GLib.spawn_async(null, ["foot", "-e", "nvim", expandHome(rest.join(" "))], null, GLib.SpawnFlags.SEARCH_PATH, null)
        finish({ ok: true, text: `editing ${rest.join(" ")}` })
      } catch (e: any) { say({ ok: false, text: String(e?.message ?? e) }) }
      return
    }
    if (head === "print") {
      const file = rest.join(" ")
      setMode("RUNNING")
      say({ ok: true, text: `printing ${file ? GLib.path_get_basename(expandHome(file)) : "newest PDF in ~/Downloads"}…` })
      runShell(file ? `print-file ${GLib.shell_quote(expandHome(file))}` : "print-file", finish)
      return
    }
    if (head === "ink") {
      const file = drawingPath(rest.join(" "))
      try {
        GLib.spawn_async(null, ["ink", file], null, GLib.SpawnFlags.SEARCH_PATH, null)
        finish({ ok: true, text: `drawing ${GLib.path_get_basename(file)}  (? in ink shows its keys)` })
      } catch (e: any) { say({ ok: false, text: `ink: ${String(e?.message ?? e)}` }) }
      return
    }
    if (head === "help") {
      say({ ok: true, text: ":settings [page]  :wall  :theme <name>  :bar <style>  :!prog args  :e <path>  :print [file]  :ink [name]  :q   (Tab lists all)" })
      return
    }
    const argv = ALIASES[head] ? [...ALIASES[head], ...rest] : [head, ...rest]
    if (!agsNames().includes(argv[0])) { say({ ok: false, text: `unknown command: ${head}  (Tab to list)` }); return }
    let res = ""
    try { res = runAgs(argv) } catch (e: any) { say({ ok: false, text: String(e?.message ?? e) }); return }
    finish({ ok: !/^(usage|unknown|no )/.test(res), text: res })
  }

  // ── NORMAL-mode motions on the entry text ──
  const isWord = (ch: string) => /\w/.test(ch)
  const pos = () => entry.get_position()
  const moveTo = (p: number) => entry.set_position(Math.max(0, Math.min(p, entry.get_text().length)))
  const wordFwd = (t: string, p: number) => {
    let i = p
    if (i < t.length && isWord(t[i])) while (i < t.length && isWord(t[i])) i++
    else if (i < t.length && t[i] !== " ") i++
    while (i < t.length && t[i] === " ") i++
    return i
  }
  const wordBack = (t: string, p: number) => {
    let i = p
    while (i > 0 && t[i - 1] === " ") i--
    if (i > 0 && isWord(t[i - 1])) while (i > 0 && isWord(t[i - 1])) i--
    else if (i > 0) i--
    return i
  }
  const wordEnd = (t: string, p: number) => {
    let i = p + 1
    while (i < t.length && t[i] === " ") i++
    while (i + 1 < t.length && isWord(t[i + 1]) && isWord(t[i])) i++
    return Math.min(i, Math.max(0, t.length - 1))
  }
  const edit = (t: string, p: number) => { inhibitRefresh = true; entry.set_text(t); inhibitRefresh = false; moveTo(p); refreshSuggestions() }

  const normalKey = (k: number, ctrl: boolean): boolean => {
    const t = entry.get_text()
    const p = pos()
    if (pending) {
      const op = pending
      pending = ""
      if ((op === "d" && k === Gdk.KEY_d) || (op === "c" && k === Gdk.KEY_c)) {
        edit("", 0)
        if (op === "c") setMode("INSERT")
        return true
      }
      if (k === Gdk.KEY_w || k === Gdk.KEY_e) {
        const end = k === Gdk.KEY_w ? wordFwd(t, p) : wordEnd(t, p) + 1
        edit(t.slice(0, p) + t.slice(end), p)
        if (op === "c") setMode("INSERT")
        return true
      }
      if (k === Gdk.KEY_b) {
        const st = wordBack(t, p)
        edit(t.slice(0, st) + t.slice(p), st)
        if (op === "c") setMode("INSERT")
        return true
      }
      return true
    }
    if (ctrl && k === Gdk.KEY_c) { close(); return true }
    switch (k) {
      case Gdk.KEY_Escape: case Gdk.KEY_q: close(); return true
      case Gdk.KEY_Return: case Gdk.KEY_KP_Enter: execute(t); return true
      case Gdk.KEY_h: case Gdk.KEY_Left: moveTo(p - 1); return true
      case Gdk.KEY_l: case Gdk.KEY_Right: moveTo(p + 1); return true
      case Gdk.KEY_0: case Gdk.KEY_asciicircum: case Gdk.KEY_Home: moveTo(0); return true
      case Gdk.KEY_dollar: case Gdk.KEY_End: moveTo(t.length); return true
      case Gdk.KEY_w: moveTo(wordFwd(t, p)); return true
      case Gdk.KEY_b: moveTo(wordBack(t, p)); return true
      case Gdk.KEY_e: moveTo(wordEnd(t, p)); return true
      case Gdk.KEY_x: edit(t.slice(0, p) + t.slice(p + 1), p); return true
      case Gdk.KEY_D: edit(t.slice(0, p), p); return true
      case Gdk.KEY_C: edit(t.slice(0, p), p); setMode("INSERT"); return true
      case Gdk.KEY_d: case Gdk.KEY_c: pending = k === Gdk.KEY_d ? "d" : "c"; return true
      case Gdk.KEY_i: setMode("INSERT"); return true
      case Gdk.KEY_a: setMode("INSERT"); moveTo(p + 1); return true
      case Gdk.KEY_I: setMode("INSERT"); moveTo(0); return true
      case Gdk.KEY_A: setMode("INSERT"); moveTo(t.length); return true
      case Gdk.KEY_k: case Gdk.KEY_Up: histStep(-1); return true
      case Gdk.KEY_j: case Gdk.KEY_Down: histStep(1); return true
      case Gdk.KEY_colon: return true
    }
    return true   // swallow everything else: NORMAL never types
  }

  const insertKey = (k: number, ctrl: boolean, shift: boolean): boolean => {
    if (ctrl) {
      switch (k) {
        case Gdk.KEY_c: close(); return true
        case Gdk.KEY_p: histStep(-1); return true
        case Gdk.KEY_n: histStep(1); return true
        case Gdk.KEY_u: edit(entry.get_text().slice(pos()), 0); return true
        case Gdk.KEY_w: case Gdk.KEY_BackSpace: {
          const t = entry.get_text(), p = pos(), st = wordBack(t, p)
          edit(t.slice(0, st) + t.slice(p), st); return true
        }
        case Gdk.KEY_bracketleft: setMode("NORMAL"); moveTo(pos() - 1); return true
      }
      return false
    }
    switch (k) {
      case Gdk.KEY_Escape:
        if (!entry.get_text()) close()
        else { setMode("NORMAL"); moveTo(pos() - 1) }
        return true
      case Gdk.KEY_Return: case Gdk.KEY_KP_Enter:
        if (matchIdx >= 0 && matches.length > 1) { applyMatch(); refreshSuggestions(); return true }
        execute(entry.get_text()); return true
      case Gdk.KEY_Tab: complete(1); return true
      case Gdk.KEY_ISO_Left_Tab: complete(-1); return true
      case Gdk.KEY_Up: histStep(-1); return true
      case Gdk.KEY_Down: histStep(1); return true
      case Gdk.KEY_BackSpace:
        if (!entry.get_text()) { close(); return true }   // like nvim: backspace past ':' leaves
        return false
    }
    void shift
    return false
  }

  entry.connect("key-press-event", (_w, ev: Gdk.Event) => {
    const k = ev.get_keyval()[1]
    const st = ev.get_state()[1]
    const ctrl = (st & Gdk.ModifierType.CONTROL_MASK) !== 0
    const shift = (st & Gdk.ModifierType.SHIFT_MASK) !== 0
    if (closeTimer) { GLib.source_remove(closeTimer); closeTimer = 0 }
    if (mode === "RUNNING") return true
    if (mode === "CONFIRM") {
      const yes = k === Gdk.KEY_y || k === Gdk.KEY_Y
      setMode("INSERT")
      if (yes) {
        setMode("RUNNING")
        say({ ok: true, text: "running…" })
        runShell(confirmLine, finish)
      } else say({ ok: false, text: "cancelled" })
      confirmLine = ""
      return true
    }
    return mode === "NORMAL" ? normalKey(k, ctrl) : insertKey(k, ctrl, shift)
  })

  cmdlineVisible.subscribe(() => {
    if (cmdlineVisible.get()) {
      setMode("INSERT")
      histPos = -1
      say(null)
      setLine("")
      tick()
      if (!clockTimer) clockTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, tick)
      GLib.idle_add(GLib.PRIORITY_DEFAULT, () => { entry.grab_focus_without_selecting(); return GLib.SOURCE_REMOVE })
    } else {
      if (closeTimer) { GLib.source_remove(closeTimer); closeTimer = 0 }
      if (clockTimer) { GLib.source_remove(clockTimer); clockTimer = 0 }
    }
  })

  // Laid out like the lock screen (hyprlock.conf): clock and date above, the
  // field dead centre, everything else below. Top and bottom halves share one
  // min-height so the field sits exactly on the screen's centre line.
  const field = (
    <box name="cb-field">
      {modeBox}
      {prompt}
      {entry}
    </box>
  ) as Gtk.Widget
  const bar = (
    <box name="cb-column" vertical halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER}>
      <box name="cb-top" vertical valign={Gtk.Align.END}>
        <box vexpand />
        {clock}
        {date}
      </box>
      {field}
      <box name="cb-bottom" vertical>
        {status}
        {sugBox}
      </box>
    </box>
  ) as Gtk.Widget

  return (
    <window
      name="cmdline"
      namespace="cmdline"
      visible={cmdlineVisible}
      monitor={gdkMonitor}
      anchor={Astal.WindowAnchor.TOP | Astal.WindowAnchor.LEFT | Astal.WindowAnchor.BOTTOM | Astal.WindowAnchor.RIGHT}
      exclusivity={Astal.Exclusivity.IGNORE}
      keymode={Astal.Keymode.EXCLUSIVE}
      application={app}
      layer={Astal.Layer.OVERLAY}
    >
      <eventbox name="cb-backdrop" expand hexpand vexpand
        onButtonPressEvent={(_self, event) => {
          // Click/tap anywhere off the field and the suggestion list closes it.
          const [, ex, ey] = event.get_coords()
          const a = field.get_allocation()
          const sa = sugBox.get_allocation()
          if (ex >= sa.x && ey >= sa.y && ex <= sa.x + sa.width && ey <= sa.y + sa.height) return false
          if (ex < a.x || ey < a.y || ex > a.x + a.width || ey > a.y + a.height) { close(); return true }
          return false
        }}>
        {bar}
      </eventbox>
    </window>
  )
}
