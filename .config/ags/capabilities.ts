// Host capability probing — one sync sweep at startup so every widget can ask
// "does this machine have X?" instead of assuming this laptop's hardware/stack.
// Everything here is cheap (PATH lookups + sysfs stats); nothing shells out.

import GLib from "gi://GLib"
import { listDir, readText, hasCmd } from "./fsutil"

function pathExists(p: string): boolean {
  return GLib.file_test(p, GLib.FileTest.EXISTS)
}

const readSysfs = (p: string) => readText(p).trim()

const PSU_DIR = "/sys/class/power_supply"

// The machine's own battery. Peripherals also show up as type=Battery (a phone
// charging over USB, a Bluetooth mouse or headset), but those say scope=Device;
// the system battery has no scope or scope=System. BAT* names win ties.
function findBattery(): string | null {
  const own = listDir(PSU_DIR)
    .filter((name) => readSysfs(`${PSU_DIR}/${name}/type`) === "Battery")
    .filter((name) => readSysfs(`${PSU_DIR}/${name}/scope`) !== "Device")
    .sort((a, b) => Number(!a.startsWith("BAT")) - Number(!b.startsWith("BAT")) || a.localeCompare(b))
  return own.length ? `${PSU_DIR}/${own[0]}` : null
}

function findMainsAdapter(): string | null {
  for (const name of listDir(PSU_DIR)) {
    if (readSysfs(`${PSU_DIR}/${name}/type`) === "Mains") return `${PSU_DIR}/${name}`
  }
  return null
}

// USB-C PD source power supplies (UCSI). Each has online=1 while that port is
// the active power input, letting us tell USB-C charging apart from the barrel.
function findUsbcSources(): string[] {
  return listDir(PSU_DIR)
    .filter((n) => readSysfs(`${PSU_DIR}/${n}/type`) === "USB")
    .map((n) => `${PSU_DIR}/${n}`)
}

// Intel RAPL CPU package energy counter. Present on Intel machines but often
// root-only (post-Platypus lockdown) — callers must tolerate unreadable. A
// tmpfiles.d rule (`z /sys/class/powercap/intel-rapl:0/energy_uj 0444 - - -`)
// makes it readable persistently.
const RAPL_PKG = "/sys/class/powercap/intel-rapl:0"

// Laptop panel backlight (sysfs dir). A hybrid-GPU laptop can list both the
// iGPU's (intel_backlight / amdgpu_bl*) and an nvidia_* one; the iGPU's is the
// one that drives the panel, so nvidia_* is only used when it's the only one.
function findBacklight(): string | null {
  const all = listDir("/sys/class/backlight")
  const pick = all.find((n) => !n.startsWith("nvidia")) ?? all[0]
  return pick ? `/sys/class/backlight/${pick}` : null
}

// Mirrors keyboard-apply.py's probe: Omen per-key (omen-rgb), OpenRGB, or a
// kernel RGB keyboard backlight this user may write.
function hasKeyboardRgb(): boolean {
  if (pathExists(GLib.get_home_dir() + "/.local/share/uv/tools/omen-rgb/bin/python")) return true
  if (hasCmd("openrgb")) return true
  return listDir("/sys/class/leds").some((n) => {
    if (!n.includes("kbd_backlight")) return false
    const mi = `/sys/class/leds/${n}/multi_intensity`
    return pathExists(mi) && GLib.access(mi, 2) === 0
  })
}

export const caps = {
  rapl: pathExists(`${RAPL_PKG}/energy_uj`) ? RAPL_PKG : null,
  battery: findBattery(),            // sysfs dir or null (desktop)
  mains: findMainsAdapter(),         // barrel/AC adapter sysfs dir or null
  usbcSources: findUsbcSources(),    // UCSI USB-C PD source entries
  backlight: findBacklight(),        // panel backlight sysfs dir or null

  nvidia: hasCmd("nvidia-smi"),
  lightbar: pathExists("/usr/local/bin/omen-lightbar"),   // Omen front light bar switch
  keyboardRgb: hasKeyboardRgb(),     // themed keyboard lighting (themes/keyboard-apply.py backends)
  powerProfiles: hasCmd("powerprofilesctl"),
  dunst: hasCmd("dunstctl"),
  plansync: hasCmd("plansync"),
  mpv: hasCmd("mpv"),
}

// Where power is coming from right now: a USB-C PD port, the barrel/AC
// adapter, or neither (on battery). Shared by the auto power-saver
// (powerAuto.ts) and Settings → Performance so they always agree.
export function powerSource(): "usbc" | "mains" | null {
  if (caps.usbcSources.some((u) => readSysfs(`${u}/online`) === "1")) return "usbc"
  if (caps.mains && readSysfs(`${caps.mains}/online`) === "1") return "mains"
  return null
}

export default caps
