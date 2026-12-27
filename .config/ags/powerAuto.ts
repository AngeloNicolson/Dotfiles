// Eco on battery: unplugging switches to Power Saver + GPU ECO, plugging back
// in restores what was set before. It acts only on the change of power source,
// so anything chosen in Settings → Performance in between sticks until the next
// plug/unplug.
//
// The last known source is kept in ~/.local/state/ags/power-auto.json, so an
// unplug while AGS was not running (shut down on AC, booted on battery) still
// counts, and an AGS restart on battery does not re-force eco.

import GLib from "gi://GLib"
import { execAsync } from "ags/process"
import { readFile, writeFile } from "ags/file"
import caps, { powerSource } from "./capabilities"

const STATE_FILE = GLib.get_home_dir() + "/.local/state/ags/power-auto.json"
const POLL_MS = 2000

type GpuMode = "eco" | "boost"

interface AutoState {
  plugged?: boolean      // last confirmed power source
  acProfile?: string     // profile in use when unplugged, restored on plug-in
  acGpu?: GpuMode        // Dynamic Boost state when unplugged
}

// What the watcher does to the system. Swappable so the logic can be exercised
// without touching the real profile or GPU.
export interface PowerActions {
  getProfile(): Promise<string>
  setProfile(id: string): Promise<void>
  getGpu(): Promise<GpuMode | null>          // null: no NVIDIA GPU
  setGpu(mode: GpuMode): Promise<boolean>    // false: not permitted / failed
  notify(title: string, body: string): void
  load(): AutoState
  save(s: AutoState): void
}

export const systemActions: PowerActions = {
  getProfile: () => execAsync(["powerprofilesctl", "get"]).then((s) => s.trim()).catch(() => ""),
  setProfile: (id) => execAsync(["powerprofilesctl", "set", id]).then(() => {}),
  async getGpu() {
    if (!caps.nvidia) return null
    const s = await execAsync(["systemctl", "is-active", "nvidia-powerd"]).catch(() => "inactive")
    return s.trim() === "active" ? "boost" : "eco"
  },
  // --no-ask-password: without the polkit rule this fails at once (no prompt,
  // no password check), see system/etc/polkit-1/rules.d/50-nvidia-powerd.rules.
  setGpu: (mode) => execAsync(["systemctl", "--no-ask-password", mode === "boost" ? "start" : "stop", "nvidia-powerd"])
    .then(() => true).catch(() => false),
  notify: (title, body) => { execAsync(["notify-send", "-a", "Performance", "-i", "battery", title, body]).catch(() => {}) },
  load() {
    try { return JSON.parse(readFile(STATE_FILE)) as AutoState } catch { return {} }
  },
  save(s) {
    try { writeFile(STATE_FILE, JSON.stringify(s)) } catch (e) { printerr(`power-auto: could not save state: ${e}`) }
  },
}

const PROFILE_LABEL: Record<string, string> = {
  "power-saver": "Power Saver", balanced: "Balanced", performance: "Performance",
}

function isPlugged(): boolean {
  return powerSource() !== null
}

// Settings → Performance listens so it can redraw after an automatic switch.
const listeners = new Set<() => void>()
export function onPowerModeChange(f: () => void): () => void {
  listeners.add(f)
  return () => listeners.delete(f)
}
const changed = () => listeners.forEach((f) => { try { f() } catch {} })

// Told of every confirmed change of power source (true: plugged in).
const sourceListeners = new Set<(plugged: boolean) => void>()
export function onPowerSourceChange(f: (plugged: boolean) => void): () => void {
  sourceListeners.add(f)
  return () => sourceListeners.delete(f)
}

// One confirmed change of power source.
export async function powerSourceChanged(plugged: boolean, act: PowerActions = systemActions): Promise<void> {
  const prev = act.load()
  if (!plugged) {
    // Remember the plugged-in setup, then go eco.
    const profile = caps.powerProfiles ? await act.getProfile() : ""
    const gpu = await act.getGpu()
    act.save({ plugged: false, acProfile: profile || prev.acProfile, acGpu: gpu ?? prev.acGpu })
    const done: string[] = []
    if (caps.powerProfiles && profile !== "power-saver") {
      await act.setProfile("power-saver").then(() => done.push("Power Saver")).catch(() => {})
    }
    if (gpu === "boost" && await act.setGpu("eco")) done.push("GPU ECO")
    if (done.length) act.notify("On battery", `Switched to ${done.join(" + ")}. Change it any time in Settings → Performance.`)
  } else {
    act.save({ plugged: true })
    const done: string[] = []
    if (caps.powerProfiles && prev.acProfile) {
      const now = await act.getProfile()
      if (now !== prev.acProfile) {
        await act.setProfile(prev.acProfile).then(() => done.push(PROFILE_LABEL[prev.acProfile!] ?? prev.acProfile!)).catch(() => {})
      }
    }
    if (prev.acGpu) {
      const gpu = await act.getGpu()
      if (gpu && gpu !== prev.acGpu && await act.setGpu(prev.acGpu)) done.push(`GPU ${prev.acGpu.toUpperCase()}`)
    }
    if (done.length) act.notify("Plugged in", `Restored ${done.join(" + ")}.`)
  }
  changed()
}

// Watch the power source. A change has to read the same twice in a row
// (2-4 s) before it counts, so a wobbly USB-C contact does not flip modes.
export function startPowerAuto(act: PowerActions = systemActions) {
  if (!caps.battery) return
  let confirmed = act.load().plugged
  let pending: boolean | null = null
  const check = () => {
    const now = isPlugged()
    if (confirmed === undefined) {
      confirmed = now
      act.save({ ...act.load(), plugged: now })
    } else if (now !== confirmed) {
      if (pending === now) {
        confirmed = now
        pending = null
        powerSourceChanged(now, act)
        sourceListeners.forEach((f) => { try { f(now) } catch (e) { printerr(`power-auto: ${e}`) } })
      } else {
        pending = now
      }
    } else {
      pending = null
    }
    return GLib.SOURCE_CONTINUE
  }
  check()
  GLib.timeout_add(GLib.PRIORITY_LOW, POLL_MS, check)
}
