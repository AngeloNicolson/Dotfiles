// Compositor seam — the single place that talks to the window manager.
// Everything else asks this module for monitors/focus and subscribes to events,
// so supporting another compositor later means swapping only this file's
// backend. When Hyprland isn't running we fall back to GDK: monitor list and
// add/remove events still work (so bars appear anywhere), only focus tracking
// degrades to "first monitor".

import GLib from "gi://GLib"
import AstalHyprland from "gi://AstalHyprland"
import { Gdk } from "ags/gtk3"
import { execAsync } from "ags/process"

export interface MonitorInfo {
  name: string
  x: number
  y: number
  width: number   // physical px
  height: number  // physical px
  scale: number   // width/scale, height/scale = logical px
}

let hypr: AstalHyprland.Hyprland | null = null
try {
  if (GLib.getenv("HYPRLAND_INSTANCE_SIGNATURE")) {
    hypr = AstalHyprland.get_default()
  }
} catch (e) {
  print(`compositor: Hyprland unavailable, using GDK fallback (${e})`)
}

function display(): Gdk.Display | null {
  return Gdk.Display.get_default()
}

function fromHypr(mon: AstalHyprland.Monitor): MonitorInfo {
  return {
    name: mon.get_name(),
    x: mon.get_x(),
    y: mon.get_y(),
    width: mon.get_width(),
    height: mon.get_height(),
    scale: mon.get_scale() || 1,
  }
}

// GDK geometry is already logical px, so report scale 1 against logical dims —
// consumers computing width/scale get the right logical size either way.
function fromGdk(i: number): MonitorInfo | null {
  const gm = display()?.get_monitor(i)
  if (!gm) return null
  const g = gm.get_geometry()
  return {
    name: gm.get_model() || `monitor-${i}`,
    x: g.x,
    y: g.y,
    width: g.width,
    height: g.height,
    scale: 1,
  }
}

export function getMonitors(): MonitorInfo[] {
  if (hypr) return hypr.get_monitors().map(fromHypr)
  const n = display()?.get_n_monitors() ?? 0
  const out: MonitorInfo[] = []
  for (let i = 0; i < n; i++) {
    const m = fromGdk(i)
    if (m) out.push(m)
  }
  return out
}

export function getFocusedMonitor(): MonitorInfo | null {
  if (hypr) {
    const mon = hypr.get_focused_monitor()
      || hypr.get_focused_workspace()?.get_monitor()
      || hypr.get_monitors()[0]
    return mon ? fromHypr(mon) : null
  }
  return fromGdk(0)
}

// Map a compositor monitor to its GDK monitor index by matching the logical
// origin (x,y). Robust across machines — GDK index order is not guaranteed to
// match the compositor's.
export function gdkIndexFor(mon: MonitorInfo): number {
  const d = display()
  const n = d?.get_n_monitors() ?? 1
  for (let i = 0; i < n; i++) {
    const g = d?.get_monitor(i)?.get_geometry()
    if (g && g.x === mon.x && g.y === mon.y) return i
  }
  return 0
}

// Fires when a monitor is connected or disconnected.
export function onMonitorsChanged(cb: () => void): void {
  if (hypr) {
    hypr.connect("monitor-added", () => cb())
    hypr.connect("monitor-removed", () => cb())
    return
  }
  const d = display()
  d?.connect("monitor-added", () => cb())
  d?.connect("monitor-removed", () => cb())
}

// Fires when the focused workspace changes — and so focus may have moved to
// another monitor. No-op on the GDK fallback (no focus concept without
// compositor IPC).
export function onFocusChanged(cb: () => void): void {
  hypr?.connect("notify::focused-workspace", () => cb())
}

// Raw compositor events (Hyprland socket2: name + comma-separated args), for
// things the typed signals miss, e.g. special-workspace toggles. No-op on the
// GDK fallback.
export function onCompositorEvent(cb: (event: string, args: string) => void): void {
  hypr?.connect("event", (_h: any, event: string, args: string) => cb(event, args))
}

// ── Runtime config / dispatch ────────────────────────────────────────────────
// Hyprland reads a Lua config (hyprland.lua): `hyprctl eval` runs Lua, and
// `hyprctl dispatch` takes Lua (hl.dsp.*) dispatcher expressions. Everything is
// argv — no shell. On the GDK fallback the setters are no-ops and the queries
// reject.

export function luaStr(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`
}

function luaValue(v: string | number | boolean): string {
  if (typeof v === "number" || typeof v === "boolean") return String(v)
  if (/^-?\d+(\.\d+)?$/.test(v)) return v
  if (v === "true" || v === "false") return v
  return luaStr(v)
}

function noHypr(): Promise<never> {
  return Promise.reject(new Error("Hyprland is not running"))
}

// Run a Lua chunk in the compositor; resolves to hyprctl's trimmed reply.
export async function hyprEval(lua: string): Promise<string> {
  if (!hypr) return noHypr()
  // A leading "do end" stops a chunk that starts with "--" being read as a flag.
  return (await execAsync(["hyprctl", "eval", lua.startsWith("-") ? "do end\n" + lua : lua])).trim()
}

// hyprJson("monitors", "all") → parsed `hyprctl monitors all -j`.
export async function hyprJson(...args: string[]): Promise<any> {
  if (!hypr) return noHypr()
  return JSON.parse(await execAsync(["hyprctl", ...args, "-j"]))
}

// hyprSetOption("general:col.active_border", "rgb(ff0000)") — keyword-style key,
// ':' and '.' both nest (→ hl.config({ general = { col = { active_border = … } } })).
export async function hyprSetOption(key: string, value: string | number | boolean): Promise<void> {
  if (!hypr) return
  const parts = key.split(/[:.]/)
  const last = parts.pop()!
  const expr = parts.map(p => `${p} = { `).join("") + `${last} = ${luaValue(value)}` + " }".repeat(parts.length)
  await hyprEval(`hl.config({ ${expr} })`)
}

// Hardware or software mouse pointer (state.ts POINTER_OPTION has the values).
export const hyprSetPointer = (noHardware: number) => hyprSetOption("cursor:no_hardware_cursors", noHardware)

// hyprDispatch("hl.dsp.exit()") — a Lua dispatcher expression.
export async function hyprDispatch(lua: string): Promise<void> {
  if (!hypr) return
  await execAsync(["hyprctl", "dispatch", lua])
}

export async function hyprSetCursor(theme: string, size: number): Promise<void> {
  if (!hypr) return
  await execAsync(["hyprctl", "setcursor", theme, String(size)])
}

export function exitSession(): void {
  hyprDispatch("hl.dsp.exit()").catch((e) => printerr(`compositor: exit failed: ${e}`))
}

// ── Workspaces ───────────────────────────────────────────────────────────────
// Regular (non-special) workspace ids that currently exist, sorted, plus the
// focused one. Empty / 1 on the GDK fallback.

export function getWorkspaceIds(): number[] {
  if (!hypr) return [1]
  return hypr.get_workspaces().map(w => w.get_id()).filter(id => id > 0).sort((a, b) => a - b)
}

export function getFocusedWorkspaceId(): number {
  return hypr?.get_focused_workspace()?.get_id() ?? 1
}

// Fires when workspaces are created/destroyed or focus moves between them.
export function onWorkspacesChanged(cb: () => void): () => void {
  if (!hypr) return () => {}
  const ids = [
    hypr.connect("notify::focused-workspace", () => cb()),
    hypr.connect("workspace-added", () => cb()),
    hypr.connect("workspace-removed", () => cb()),
  ]
  return () => ids.forEach(id => hypr!.disconnect(id))
}

export function focusWorkspace(id: number): void {
  hyprDispatch(`hl.dsp.focus({ workspace = ${id} })`).catch(() => {})
}

// Workspace switch animation direction. animations.lua sets the default
// (sideways); the bar style overrides it at runtime, so it's re-applied after
// every config reload.
export function setWorkspaceSlide(vertical: boolean): void {
  if (!hypr) return
  const style = vertical ? "slidevert" : "slide"
  hyprEval(`hl.animation({ leaf = "workspaces", enabled = true, speed = 3, bezier = "workIn", style = "${style}" })`).catch(() => {})
}

export function onConfigReloaded(cb: () => void): void {
  onCompositorEvent((event) => { if (event === "configreloaded") cb() })
}
