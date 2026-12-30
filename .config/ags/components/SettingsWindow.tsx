// Settings window - a framed sheet: page tabs down the left edge (flat arrows,
// the open one filled), a thin cut-cornered frame, flat panels inside. The
// System page is laid out like a character sheet.
//
//   System     wallpaper disc + status, the machine and its load, vitals/links/disks
//   Audio      output devices, master volume, per-app volume, microphones
//   Bar Studio bar style (frame / shield) and its options
//   Display    the display arranger (DisplayLayout, embedded), tiling layout, colour controls
//   Network    Wi-Fi on/off, networks (connect / password / forget), wired state
//   Bluetooth  the Bluetooth manager (embedded)
//   Storage    mounted filesystems with usage bars; click one for what can be freed (syscheck)
//   Configs    open config files in nvim
//   Tutorials  the guides in ags/tutorials, read here (Tutorials.tsx)
//
// Open: SUPER+comma, `ags request toggle-settings`, or the ⚙ button on SET.
//
// Keyboard (nvim-style, arrows work too) - see "Keyboard navigation" in Settings():
//   j/k      page list: previous/next page · inside a page: row up/down
//   l/Enter  page list: step into the page · inside a page: next control in the row
//   h        previous control in the row; from the first one, back to the page list
//   h/l      on a slider: lower/raise it by 5%        H/Backspace  back to the page list
//   gg/G     first/last · Ctrl+d/Ctrl+u half a page · Enter/Space activate · q/Esc close
//   Esc in a text field leaves the field (keys type normally while it has focus).
// Everything polls only while the window is open and the page is showing.

import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import { execAsync } from "ags/process"
import { writeFile } from "ags/file"
import { createRoot } from "gnim"
import cairo from "cairo"
import GLib from "gi://GLib"
import Gdk from "gi://Gdk?version=3.0"
import Gtk from "gi://Gtk?version=3.0"
import { rgbaOf, LIGHT_FALLBACK } from "../colors"
import GdkPixbuf from "gi://GdkPixbuf"
import Wp from "gi://AstalWp"
import Network from "gi://AstalNetwork"
import { settingsVisible, setSettingsVisible, settingsPage, setSettingsPage, notifyConfig, setNotifyConfig, liveOffOnBattery, setLiveOffOnBattery, keyCast, setKeyCast, pointerMode, setPointerMode, POINTER_MODES, CHANT_LEVELS, NOTIFY_SIZES, type ChantLevel, type NotifyLook } from "../state"
import { notifyPaused, setNotifyPaused, setCenterVisible, chantChoices, levelSound, playSound, cardScale, themeLook } from "./Notifications"
import { lookFor, CARD_WIDTH, CARD_HEIGHT } from "../notifyArt"
import { px } from "../scale"
import { glassGothic, glassGrey, glassSigil } from "../glassTone"
import * as levi from "../leviArt"
import { switchCard, trackFocusCards, markFocusCard, switchRow } from "./glass"
import { spatialNav, isTyping, ARROWS } from "./vimNav"
import caps, { powerSource } from "../capabilities"
import { listDir, readText, hwmonByName } from "../fsutil"
import { hyprSetOption, hyprJson } from "../compositor"
import { onPowerModeChange } from "../powerAuto"
import { DisplayLayout } from "./DisplayLayout"
import { ColourSettings } from "./DisplayEQ"
import { BluetoothManager } from "./BluetoothWindow"
import BarStudioPage from "./BarStudio"
import { TutorialsPage } from "./Tutorials"
import { getHwSpeakers, sinkDesc, selectSink, getActiveSinkId } from "./AudioEQ"
import { listThemes, currentTheme, switchTheme } from "./ThemeSelector"

const FONT = "JetBrainsMono Nerd Font"
const HOME = GLib.get_home_dir()

const PAGES = [
  { id: "system", icon: "\u{f013}", label: "System" },
  { id: "power", icon: "\u{f04c5}", label: "Performance" },
  { id: "audio", icon: "\u{f057e}", label: "Audio" },
  { id: "display", icon: "\u{f0379}", label: "Display" },
  { id: "bar", icon: "\u{f0569}", label: "Bar Studio" },
  { id: "theme", icon: "\u{f03d8}", label: "Theme" },
  { id: "notifications", icon: "\u{f009a}", label: "Herald" },   // notifications
  { id: "network", icon: "\u{f05a9}", label: "Network" },
  { id: "bluetooth", icon: "\u{f00af}", label: "Bluetooth" },
  { id: "storage", icon: "\u{f02ca}", label: "Storage" },
  { id: "configs", icon: "\u{f0219}", label: "Configs" },
  { id: "tutorials", icon: "\u{f00ba}", label: "Tutorials" },
]
export const SETTINGS_PAGE_IDS = PAGES.map((p) => p.id)

// ── small helpers ────────────────────────────────────────────────────────────

// Rebuild a container's children inside a fresh gnim scope (they're rebuilt
// from signal/timer callbacks, which have no tracking context of their own).
// `onRebuilt` lets the keyboard navigation put focus back when the rebuild
// destroyed the focused control.
let onRebuilt: ((box: Gtk.Box) => void) | null = null
function rebuilder(box: Gtk.Box, build: () => void) {
  let dispose: (() => void) | null = null
  return () => {
    dispose?.()
    box.get_children().forEach((c) => c.destroy())
    createRoot((d) => { dispose = d; build() })
    box.show_all()
    onRebuilt?.(box)
  }
}

// The global stylesheet doesn't reach GtkScale/GtkLevelBar's inner nodes over
// the fallback Adwaita theme's background-image fills, so pin their look with
// a per-widget provider (theme colours still resolve via @define-color).
const MONO_CSS = `
  scale trough, levelbar trough { background-image: none; background-color: alpha(@fg, 0.12); border: none; box-shadow: none; border-radius: 2px; min-height: 4px; }
  scale highlight { background-image: none; background-color: @fg_bright; border: none; border-radius: 2px; }
  scale slider { background-image: none; background-color: @fg_bright; border: none; box-shadow: none; min-width: 12px; min-height: 12px; border-radius: 9999px; margin: -5px 0; }
  levelbar trough { min-height: 6px; margin: 5px 0; padding: 0; }
  levelbar block.filled, levelbar block.low, levelbar block.high, levelbar block.full { background-image: none; background-color: @fg_bright; border: none; box-shadow: none; }
  levelbar.nearfull block.filled, levelbar.nearfull block.high, levelbar.nearfull block.full { background-color: @red; }
  levelbar block.empty { background-image: none; background-color: transparent; border: none; }
`
const monoProvider = new Gtk.CssProvider()
monoProvider.load_from_data(MONO_CSS)
function mono(w: Gtk.Widget) {
  w.get_style_context().add_provider(monoProvider, Gtk.STYLE_PROVIDER_PRIORITY_USER + 10)
}

function slider(value: number, max: number, onChange: (v: number) => void): Gtk.Scale {
  const s = new Gtk.Scale({
    orientation: Gtk.Orientation.HORIZONTAL,
    adjustment: new Gtk.Adjustment({ lower: 0, upper: max, step_increment: 0.01, page_increment: 0.05 }),
    draw_value: false,
    hexpand: true,
  })
  s.set_name("st-slider")
  mono(s)
  s.set_value(value)
  s.connect("value-changed", () => onChange(s.get_value()))
  return s
}

// Glass card: a titled group of rows (the mockup's look). Placeholder `<box />`
// children (sections a machine lacks) are simply empty.
function glassCard(title: string, ...children: Gtk.Widget[]): Gtk.Widget {
  const box = (<box name="st-card" vertical>{title ? <label name="st-card-title" label={title} xalign={0} /> : <box />}</box>) as Gtk.Box
  for (const c of children) box.add(c)
  return box
}

// Mockup row: label on the left, value/control on the right, divider below.
function kvRow(key: string, value: Gtk.Widget, ...below: Gtk.Widget[]): Gtk.Widget {
  const row = (<box name="st-kv"><label name="st-kv-key" label={key} xalign={0} hexpand valign={Gtk.Align.CENTER} /></box>) as Gtk.Box
  row.add(value)
  if (!below.length) return row
  const col = (<box vertical name="st-kv-group" />) as Gtk.Box
  col.add(row)
  for (const b of below) col.add(b)
  return col
}

// Mockup segmented choice: outlined pill, solid theme highlight when active.
// `raw` keeps the label as written (units like "GB" must not become "Gb").
function pill(label: string, active: boolean, onClick: () => void, sensitive = true, raw = false): Gtk.Widget {
  return (
    <button name="st-pill" class={active ? "active" : ""} sensitive={sensitive} onClicked={onClick}>
      <label label={raw ? label : label.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())} />
    </button>
  ) as Gtk.Widget
}

// Segmented choice: one outlined track of equal cells, the chosen one filled.
// The track is a rebuilt box (rebuilder) that takes segCell children.
function segTrack(): Gtk.Box {
  return (<box name="st-seg" homogeneous halign={Gtk.Align.END} valign={Gtk.Align.CENTER} />) as Gtk.Box
}
function segCell(label: string, active: boolean, onClick: () => void, sensitive = true): Gtk.Widget {
  return (
    <button name="st-seg-cell" class={active ? "active" : ""} sensitive={sensitive} onClicked={onClick}>
      <label label={label} />
    </button>
  ) as Gtk.Widget
}
// A line under a choice's name: what the current choice does, or what went wrong.
function choiceNote(): Gtk.Label {
  return (<label name="st-choice-note" xalign={0} wrap label="" />) as Gtk.Label
}
// Choice row: name and its note on the left, the track on the right.
function choiceRow(key: string, track: Gtk.Widget, note: Gtk.Label): Gtk.Widget {
  return (
    <box name="st-choice">
      <box vertical hexpand valign={Gtk.Align.CENTER}>
        <label name="st-kv-key" label={key} xalign={0} />
        {note}
      </box>
      {track}
    </box>
  ) as Gtk.Widget
}

// Rolling history graph: filled area + bright line, 0–100 scale.
function Sparkline(samples: number[]) {
  const da = new Gtk.DrawingArea()
  da.set_hexpand(true)
  da.set_size_request(-1, px(64))
  da.connect("draw", (_w: any, cr: any) => {
    const W = da.get_allocated_width(), H = da.get_allocated_height()
    cr.rectangle(0, 0, W, H)
    cr.setSourceRGBA(...rgbaOf(da, "fg", 0.04, LIGHT_FALLBACK))
    cr.fill()
    if (samples.length < 2) return false
    const n = 60
    const step = W / (n - 1)
    // Full history scrolls in from the right; a short one grows from the left
    // (instead of a stub in the far corner of an empty box).
    const pts = samples.slice(-n).map((v, i, a) =>
      [a.length >= n ? W - (a.length - 1 - i) * step : i * step,
       H - 3 - (Math.min(100, Math.max(0, v)) / 100) * (H - 8)])
    cr.moveTo(pts[0][0], H)
    for (const [x, y] of pts) cr.lineTo(x, y)
    cr.lineTo(pts[pts.length - 1][0], H)
    cr.closePath()
    cr.setSourceRGBA(...rgbaOf(da, "fg", 0.12, LIGHT_FALLBACK))
    cr.fill()
    cr.moveTo(pts[0][0], pts[0][1])
    for (const [x, y] of pts) cr.lineTo(x, y)
    cr.setSourceRGBA(...rgbaOf(da, "fg_bright", 0.9, LIGHT_FALLBACK))
    cr.setLineWidth(1.6)
    cr.stroke()
    cr.selectFontFace(FONT, cairo.FontSlant.NORMAL, cairo.FontWeight.NORMAL)
    cr.setFontSize(px(8))
    cr.setSourceRGBA(...rgbaOf(da, "fg_dim", 0.7, LIGHT_FALLBACK))
    cr.moveTo(W - px(28), px(10)); cr.showText("100%")
    cr.moveTo(W - px(16), H - px(3)); cr.showText("0%")
    return false
  })
  da.show()
  return da
}

// ── Performance ──────────────────────────────────────────────────────────────
// Battery, power use, performance profile and the GPU's Dynamic Boost.
// Unplugging switches to Power Saver + GPU ECO and plugging in restores the
// previous setup (powerAuto.ts); this page shows and changes the state.
// Sysfs is sampled every 2 s for the power graph; nvidia-smi only runs while
// the page is open and the dGPU is already awake (it would wake a sleeping GPU).

// `note`: what the choice does, shown under the row's name while it is the one chosen.
const PROFILES = [
  { id: "power-saver", label: "Power Saver", note: "Lowest draw: the CPU is held back." },
  { id: "balanced", label: "Balanced", note: "The CPU speeds up when there is work and rests otherwise." },
  { id: "performance", label: "Performance", note: "Full CPU power: hotter and louder under load." },
]

const GPU_MODES = [
  { id: "eco", label: "Eco", note: "The GPU keeps to its base power." },
  { id: "boost", label: "Boost", note: "Dynamic Boost: the GPU takes up power the CPU is not using." },
]

// hp-wmi's pwm1_enable: 0 = both fans flat out, 2 = the firmware's curve.
const FAN_MODES = [
  { id: "auto", label: "Auto", note: "The firmware sets the speed from temperature." },
  { id: "max", label: "Turbo", note: "Both fans at full speed until switched back. Every restart begins in Auto." },
]

const POINTER_NOTES: Record<string, string> = {
  auto: "Hyprland's own choice: Software on NVIDIA screens.",
  hardware: "The display chip draws it, so moving the mouse redraws nothing. Go back to Software if the pointer flickers or vanishes.",
  software: "Hyprland paints it into the picture: always works.",
}
const titled = (s: string) => s.replace(/(^|\s)\S/g, (c) => c.toUpperCase())

// Rough draw of what RAPL and nvidia-smi can't see (screen, RAM, SSD, fans, board).
const REST_W = 8
const GRAPH_SAMPLES = 90   // 3 minutes at 2 s

// Written by /usr/local/bin/omen-lightbar (root); missing = off.
const LIGHTBAR_STATE_FILE = "/var/lib/omen-lightbar/state"

const GPU_MODE_FILE = HOME + "/.local/state/ags/gpu-mode"
const THEMES_DIR = HOME + "/.config/themes"
// Read by keyboard_theme() in ~/.config/themes/keyboard-lights.py.
const KEYBOARD_THEME_FILE = HOME + "/.local/state/themes/keyboard"
const POLKIT_HINT = "Needs a one-time permission: ./install.sh omen"
const SETUP_ERR = /authenticat|access denied|not authorized|not found|not loaded/i

// Full paths of a directory's entries whose name passes `test`, sorted.
const firstMatch = (dir: string, test: (name: string) => boolean) =>
  listDir(dir).filter(test).map((n) => `${dir}/${n}`)

const NVIDIA_PCI = firstMatch("/sys/bus/pci/devices", () => true)
  .find((d) => readText(`${d}/vendor`).trim() === "0x10de" && readText(`${d}/class`).startsWith("0x03"))

// nvidia-smi wakes a runtime-suspended dGPU, so it's only run while awake.
const dgpuAwake = () => !NVIDIA_PCI || readText(`${NVIDIA_PCI}/power/runtime_status`).trim() === "active"

const num = (path: string) => { const v = parseFloat(readText(path)); return Number.isFinite(v) ? v : NaN }

// hwmon numbers change between boots, so sensors are found by driver name.
const CORETEMP = hwmonByName("coretemp")[0] ?? hwmonByName("k10temp")[0]
const CORE_TEMPS = CORETEMP
  ? firstMatch(CORETEMP, (n) => /^temp\d+_input$/.test(n)).filter((f) => /^Core/.test(readText(f.replace("_input", "_label"))))
  : []
// hp-wmi: fan1 = CPU, fan2 = GPU. Plain ACPI fans otherwise.
const HP_FANS = hwmonByName("hp")[0]
const FAN_INPUTS = HP_FANS
  ? firstMatch(HP_FANS, (n) => /^fan\d+_input$/.test(n))
  : hwmonByName("acpi_fan").map((d) => `${d}/fan1_input`)
// Root-only to write (system/usr/local/bin/omen-fan), readable by anyone.
const FAN_MODE_FILE = HP_FANS && GLib.file_test(`${HP_FANS}/pwm1_enable`, GLib.FileTest.EXISTS) ? `${HP_FANS}/pwm1_enable` : ""
const NVME_TEMP = hwmonByName("nvme").map((d) => `${d}/temp1_input`)
const RAM_TEMPS = hwmonByName("spd5118").map((d) => `${d}/temp1_input`)
const CPU_FREQS = firstMatch("/sys/devices/system/cpu", (n) => /^cpu\d+$/.test(n))
  .map((d) => `${d}/cpufreq/scaling_cur_freq`)
const HOT_C = 90

interface BatteryReading {
  level: number
  status: string          // sysfs status
  plugged: boolean        // mains or USB-C power present
  source: string
  watts: number           // battery side; + charging, - draining
  hours: number           // to full when charging, to empty when draining; NaN if unknown
  health: number          // % of design capacity; NaN if unknown
  cycles: number
}

function readBattery(): BatteryReading | null {
  const b = caps.battery
  if (!b) return null
  const level = num(`${b}/capacity`) || 0
  const status = readText(`${b}/status`).trim() || "Unknown"
  const src = powerSource()
  const chargeMode = GLib.file_test(`${b}/charge_now`, GLib.FileTest.EXISTS)
  const now = num(chargeMode ? `${b}/charge_now` : `${b}/energy_now`)
  const full = num(chargeMode ? `${b}/charge_full` : `${b}/energy_full`)
  const design = num(chargeMode ? `${b}/charge_full_design` : `${b}/energy_full_design`)
  const rate = Math.abs(num(chargeMode ? `${b}/current_now` : `${b}/power_now`)) || 0
  const watts = chargeMode ? (num(`${b}/voltage_now`) || 0) * rate / 1e12 : rate / 1e6
  let hours = NaN
  if (rate > 0 && status === "Discharging") hours = now / rate
  else if (rate > 0 && status === "Charging") hours = (full - now) / rate
  return {
    level, status, plugged: src !== null,
    source: src === "usbc" ? "USB-C" : src === "mains" ? "AC ADAPTER" : "BATTERY",
    watts: status === "Discharging" ? -watts : watts,
    hours, health: design > 0 ? (full / design) * 100 : NaN,
    cycles: num(`${b}/cycle_count`) || 0,
  }
}

const fmtHours = (h: number) => {
  if (!Number.isFinite(h) || h <= 0) return "-"
  const m = Math.round(h * 60)
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`
}

// Horizontal battery: 1px outline, terminal nub, 20 solid segments.
function BatteryGauge(get: () => BatteryReading | null) {
  const da = new Gtk.DrawingArea()
  da.set_hexpand(true)
  da.set_size_request(-1, px(64))
  da.connect("draw", (_w: any, cr: any) => {
    const r = get()
    const W = da.get_allocated_width(), H = da.get_allocated_height()
    const nub = px(7), body = W - nub
    cr.rectangle(0.5, 0.5, body - 1, H - 1)
    cr.setSourceRGBA(...rgbaOf(da, "fg_dim", 0.7, LIGHT_FALLBACK))
    cr.setLineWidth(1)
    cr.stroke()
    cr.rectangle(body, H * 0.32, nub, H * 0.36)
    cr.setSourceRGBA(...rgbaOf(da, "fg_dim", 0.7, LIGHT_FALLBACK))
    cr.fill()
    const n = 20, pad = px(5), gap = px(3)
    const segW = (body - pad * 2 - gap * (n - 1)) / n
    const lit = r ? Math.round((r.level / 100) * n) : 0
    const low = !!r && r.level <= 20 && !r.plugged
    for (let i = 0; i < n; i++) {
      cr.rectangle(pad + i * (segW + gap), pad, segW, H - pad * 2)
      cr.setSourceRGBA(...(i < lit ? rgbaOf(da, low ? "red" : "fg_bright", 0.9, LIGHT_FALLBACK) : rgbaOf(da, "fg", 0.06, LIGHT_FALLBACK)))
      cr.fill()
    }
    return false
  })
  da.show()
  return da
}

// Total draw over time: filled area + line, scale rounds up to 10 W.
function PowerGraph(samples: number[]) {
  const da = new Gtk.DrawingArea()
  da.set_hexpand(true)
  da.set_size_request(-1, px(56))
  da.connect("draw", (_w: any, cr: any) => {
    const W = da.get_allocated_width(), H = da.get_allocated_height()
    cr.rectangle(0, 0, W, H)
    cr.setSourceRGBA(...rgbaOf(da, "fg", 0.04, LIGHT_FALLBACK))
    cr.fill()
    if (samples.length < 2) return false
    const max = Math.max(20, Math.ceil(Math.max(...samples) / 10) * 10)
    const step = W / (GRAPH_SAMPLES - 1)
    const x0 = W - (samples.length - 1) * step
    const pts = samples.map((v, i) => [x0 + i * step, H - 2 - (v / max) * (H - 6)])
    cr.moveTo(pts[0][0], H)
    for (const [x, y] of pts) cr.lineTo(x, y)
    cr.lineTo(pts[pts.length - 1][0], H)
    cr.closePath()
    cr.setSourceRGBA(...rgbaOf(da, "fg", 0.12, LIGHT_FALLBACK))
    cr.fill()
    cr.moveTo(pts[0][0], pts[0][1])
    for (const [x, y] of pts) cr.lineTo(x, y)
    cr.setSourceRGBA(...rgbaOf(da, "fg_bright", 0.9, LIGHT_FALLBACK))
    cr.setLineWidth(1.6)
    cr.stroke()
    cr.selectFontFace(FONT, cairo.FontSlant.NORMAL, cairo.FontWeight.NORMAL)
    cr.setFontSize(px(8))
    cr.setSourceRGBA(...rgbaOf(da, "fg_dim", 0.7, LIGHT_FALLBACK))
    cr.moveTo(W - px(30), px(10)); cr.showText(`${max} W`)
    return false
  })
  da.show()
  return da
}

export function PowerPage() {
  let battery = readBattery()
  let visible = false

  const gauge = BatteryGauge(() => battery)
  const pct = (<label name="st-power-pct" label="" />) as Gtk.Label
  const status = (<label name="st-power-state" label="" xalign={0} />) as Gtk.Label

  const total = (<label name="st-power-total" label="-" xalign={0} />) as Gtk.Label
  const split = (<label name="st-power-split" label="" xalign={0} />) as Gtk.Label
  const history: number[] = []
  const graph = PowerGraph(history)

  const profileRow = segTrack()
  const profileWarn = choiceNote()
  let profileErr = ""
  let profile = ""
  let profiles = PROFILES.map((p) => p.id)

  const gpuRow = segTrack()
  const gpuMsg = choiceNote()
  let gpuMode = ""
  let gpuBusy = false
  let gpuErr = ""

  const fanRow = segTrack()
  const fanMsg = choiceNote()
  let fanMode = ""
  let fanBusy = false
  let fanErr = ""
  let gpuWatts = 0
  let gpuTempC = NaN, gpuClock = NaN, gpuUtil = NaN, gpuAwake = false

  const cpuTemp = (<label name="st-power-split" label="-" xalign={1} />) as Gtk.Label
  const gpuTemp = (<label name="st-power-split" label="-" xalign={1} />) as Gtk.Label
  const fanLabel = (<label name="st-power-split" label="-" xalign={1} />) as Gtk.Label
  const otherTemp = (<label name="st-power-split" label="-" xalign={1} />) as Gtk.Label

  // A note shows the fault when there is one, else what the current choice does.
  const say = (l: Gtk.Label, text: string, fault = false) => {
    l.label = text
    l.set_visible(!!text)
    const ctx = l.get_style_context()
    fault ? ctx.add_class("fault") : ctx.remove_class("fault")
  }
  const noteOf = (list: { id: string, note: string }[], id: string) => list.find((m) => m.id === id)?.note ?? ""

  // ── Mouse pointer ──
  const pointerRow = segTrack()
  const pointerHint = choiceNote()
  const buildPointer = rebuilder(pointerRow, () => {
    for (const m of POINTER_MODES) pointerRow.add(segCell(titled(m), m === pointerMode.get(), () => setPointerMode(m)))
    say(pointerHint, POINTER_NOTES[pointerMode.get()] ?? "")
  })
  buildPointer()
  pointerMode.subscribe(buildPointer)

  // ── On battery ──
  const batteryRules = switchRow()
  const buildBatteryRules = rebuilder(batteryRules, () => {
    const on = liveOffOnBattery.get()
    batteryRules.add(switchCard("LIVE WALLPAPER OFF", on, () => setLiveOffOnBattery(!on),
      "Animated wallpapers stop while on battery and the last still shows; they come back when plugged in"))
  })
  buildBatteryRules()
  liveOffOnBattery.subscribe(buildBatteryRules)

  const buildProfiles = rebuilder(profileRow, () => {
    for (const p of PROFILES.filter((p) => profiles.includes(p.id))) {
      profileRow.add(segCell(p.label, p.id === profile, () => setProfile(p.id)))
    }
  })
  const buildGpu = rebuilder(gpuRow, () => {
    for (const m of GPU_MODES) gpuRow.add(segCell(m.label, m.id === gpuMode, () => setGpuMode(m.id), !gpuBusy))
    say(gpuMsg, gpuErr || noteOf(GPU_MODES, gpuMode), !!gpuErr)
  })
  const buildFans = rebuilder(fanRow, () => {
    for (const m of FAN_MODES) fanRow.add(segCell(m.label, m.id === fanMode, () => setFanMode(m.id), !fanBusy))
    say(fanMsg, fanErr || noteOf(FAN_MODES, fanMode), !!fanErr)
  })

  // ── Battery ──
  function showBattery() {
    battery = readBattery()
    gauge.queue_draw()
    const r = battery
    if (!r) { pct.label = ""; status.label = "NO BATTERY"; return }
    pct.label = `${r.level}%`
    const parts = [r.plugged ? r.source.replace("AC ADAPTER", "AC") : "ON BATTERY"]
    if (r.status === "Charging") parts.push(`CHARGING ${r.watts.toFixed(0)} W`, `FULL IN ${fmtHours(r.hours)}`)
    else if (r.status === "Discharging") parts.push(`${fmtHours(r.hours)} LEFT`)
    else if (r.status === "Not charging" && r.plugged) parts.push(`HELD AT ${r.level}%`)
    else if (r.status === "Full") parts.push("FULL")
    if (Number.isFinite(r.health)) parts.push(`HEALTH ${Math.round(r.health)}%`)
    parts.push(`${r.cycles} CYCLES`)
    status.label = parts.join("  ·  ")
  }

  // ── Power use ──
  let lastRapl: { t: number, uj: number } | null = null
  function cpuWatts(): number {
    if (!caps.rapl) return NaN
    const uj = num(`${caps.rapl}/energy_uj`)
    const t = GLib.get_monotonic_time()
    let w = NaN
    if (lastRapl && Number.isFinite(uj) && uj >= lastRapl.uj) w = (uj - lastRapl.uj) / (t - lastRapl.t)
    lastRapl = Number.isFinite(uj) ? { t, uj } : null
    return w
  }

  let lastGpuPoll = 0
  async function pollGpu(force = false) {
    if (!caps.nvidia) return
    const awake = dgpuAwake()
    gpuAwake = awake
    if (!awake) { gpuWatts = 0; gpuTempC = gpuClock = gpuUtil = NaN; return }
    const now = GLib.get_monotonic_time()
    if (!visible || (!force && now - lastGpuPoll < 10e6)) return
    lastGpuPoll = now
    try {
      const out = await execAsync(["nvidia-smi", "--query-gpu=power.draw,temperature.gpu,clocks.gr,utilization.gpu", "--format=csv,noheader,nounits"])
      const [w, t, c, u] = out.split("\n")[0].split(",").map((x) => parseFloat(x))
      gpuWatts = w || 0
      gpuTempC = t; gpuClock = c; gpuUtil = u
    } catch {}
  }

  // On battery the battery's discharge rate is the real total; plugged in,
  // it is CPU + GPU + an allowance for the rest, so it is marked "~".
  function showPower() {
    const cpu = cpuWatts()
    if (!Number.isFinite(cpu)) { total.label = "-"; split.label = ""; return }
    const gpu = caps.nvidia ? gpuWatts : 0
    const draining = battery?.status === "Discharging" && battery.watts < 0
    const sum = draining ? -battery!.watts : cpu + gpu + REST_W
    const rest = Math.max(0, sum - cpu - gpu)
    total.label = `${draining ? "" : "~"}${sum.toFixed(0)} W`
    split.label = [`CPU ${cpu.toFixed(0)} W`, caps.nvidia ? `GPU ${gpu.toFixed(0)} W` : "", `REST ${draining ? "" : "~"}${rest.toFixed(0)} W`]
      .filter(Boolean).join("  ·  ")
    history.push(sum)
    if (history.length > GRAPH_SAMPLES) history.shift()
    graph.queue_draw()
  }

  // ── Thermals ── (only read while the page is open)
  const degC = (path: string) => num(path) / 1000
  const maxOf = (vals: number[]) => { const ok = vals.filter(Number.isFinite); return ok.length ? Math.max(...ok) : NaN }
  const fmtC = (c: number) => Number.isFinite(c) ? `${Math.round(c)}°C${c >= HOT_C ? " HOT" : ""}` : ""

  function showThermals() {
    const pkg = CORETEMP ? degC(`${CORETEMP}/temp1_input`) : NaN
    const core = maxOf(CORE_TEMPS.map(degC))
    const ghz = maxOf(CPU_FREQS.map(num)) / 1e6
    const avg = CPU_FREQS.map(num).filter(Number.isFinite)
    const avgGhz = avg.length ? avg.reduce((a, b) => a + b, 0) / avg.length / 1e6 : NaN
    cpuTemp.label = [fmtC(pkg) || "-",
      Number.isFinite(core) ? `HOTTEST CORE ${Math.round(core)}°C` : "",
      Number.isFinite(avgGhz) ? `${avgGhz.toFixed(1)} GHz AVG · ${ghz.toFixed(1)} MAX` : ""]
      .filter(Boolean).join("  ·  ")

    if (!caps.nvidia) gpuTemp.label = "-"
    else if (!gpuAwake) gpuTemp.label = "ASLEEP"
    else gpuTemp.label = [fmtC(gpuTempC) || "…",
      Number.isFinite(gpuClock) ? `${gpuClock} MHz` : "",
      Number.isFinite(gpuUtil) ? `${gpuUtil}% LOAD` : ""].filter(Boolean).join("  ·  ")

    const rpm = FAN_INPUTS.map(num)
    const names = HP_FANS ? ["CPU", "GPU"] : []
    fanLabel.label = rpm.length
      ? [...rpm.map((r, i) => `${names[i] ?? `FAN ${i + 1}`} ${Number.isFinite(r) ? `${r} RPM` : "-"}`),
         fanMode === "max" ? "TURBO" : ""].filter(Boolean).join("  ·  ")
      : "-"

    const nvme = maxOf(NVME_TEMP.map(degC)), ram = maxOf(RAM_TEMPS.map(degC))
    otherTemp.label = [Number.isFinite(nvme) ? `SSD ${Math.round(nvme)}°C` : "",
      Number.isFinite(ram) ? `RAM ${Math.round(ram)}°C` : ""].filter(Boolean).join("  ·  ") || "-"
  }

  // ── Profile ──
  function showProfileWarn() {
    if (profileErr) return say(profileWarn, profileErr, true)
    const stutter = profile === "power-saver" && !!battery?.plugged
    say(profileWarn, stutter ? "Power Saver while plugged in: video can stutter." : noteOf(PROFILES, profile), stutter)
  }

  async function loadProfile() {
    if (!caps.powerProfiles) return
    const [got, list] = await Promise.all([
      execAsync(["powerprofilesctl", "get"]).catch(() => ""),
      execAsync(["powerprofilesctl", "list"]).catch(() => ""),
    ])
    profile = got.trim()
    // execAsync trims, so the first profile line loses its indent.
    const listed = [...list.matchAll(/^[* ]?\s*([a-z-]+):\s*$/gm)].map((m) => m[1])
    if (listed.length) profiles = listed
    buildProfiles()
    showProfileWarn()
  }

  async function setProfile(id: string) {
    profile = id
    profileErr = ""
    buildProfiles()
    showProfileWarn()
    try {
      await execAsync(["powerprofilesctl", "set", id])
    } catch (e) {
      profileErr = `Could not switch: ${e}`
    }
    loadProfile()
  }

  // ── GPU Dynamic Boost ──
  async function loadGpuMode() {
    if (!caps.nvidia) return
    const active = (await execAsync(["systemctl", "is-active", "nvidia-powerd"]).catch(() => "inactive")).trim()
    gpuMode = active === "active" ? "boost" : "eco"
    buildGpu()
  }

  // --no-ask-password: never prompts and never checks a password, so a missing
  // permission just fails (no faillock strikes); the polkit rule in
  // system/etc/polkit-1/rules.d grants exactly this start/stop.
  async function setGpuMode(id: string) {
    if (gpuBusy) return
    // Already running that way (started by hand, say): still the choice to keep for the next login.
    if (id === gpuMode) { writeFile(GPU_MODE_FILE, id); return }
    gpuBusy = true
    buildGpu()
    try {
      await execAsync(["systemctl", "--no-ask-password", id === "boost" ? "start" : "stop", "nvidia-powerd"])
      writeFile(GPU_MODE_FILE, id)
      gpuErr = ""
    } catch (e) {
      gpuErr = SETUP_ERR.test(String(e)) ? POLKIT_HINT : `Could not switch: ${e}`
    }
    gpuBusy = false
    await loadGpuMode()
    pollGpu(true)
  }

  // ── Fans ── The driver's file is the truth: a change made by hand, or the
  // firmware's return to auto after a restart, shows here at the next tick.
  function loadFanMode() {
    if (!FAN_MODE_FILE) return
    const now = readText(FAN_MODE_FILE).trim() === "0" ? "max" : "auto"
    if (now === fanMode) return
    fanMode = now
    buildFans()
  }

  // Same permission model as the GPU switch: a oneshot unit the polkit rule
  // (50-omen-fan.rules) lets this session start, never a password prompt.
  async function setFanMode(id: string) {
    if (fanBusy || id === fanMode) return
    fanBusy = true
    buildFans()
    try {
      await execAsync(["systemctl", "--no-ask-password", "start", `omen-fan-${id}.service`])
      fanErr = ""
    } catch (e) {
      fanErr = SETUP_ERR.test(String(e)) ? POLKIT_HINT : `Could not switch: ${e}`
    }
    fanBusy = false
    fanMode = ""
    loadFanMode()
  }

  // At login: re-apply a remembered ECO (the service starts enabled at boot).
  if (caps.nvidia && readText(GPU_MODE_FILE).trim() === "eco") {
    execAsync(["systemctl", "is-active", "nvidia-powerd"])
      .then((st) => st.trim() === "active"
        ? execAsync(["systemctl", "--no-ask-password", "stop", "nvidia-powerd"]) : "")
      .catch(() => {})
  }

  // Sampled all the time (a few sysfs reads) so the graph is already full when
  // the page opens.
  function tick() {
    showBattery()
    pollGpu()
    showPower()
    if (visible) { showProfileWarn(); loadFanMode(); showThermals() }
    return GLib.SOURCE_CONTINUE
  }
  tick()
  GLib.timeout_add(GLib.PRIORITY_LOW, 2000, tick)

  // An automatic switch (plug/unplug) while the page is open.
  let unwatch: (() => void) | null = null

  function start() {
    visible = true
    unwatch ??= onPowerModeChange(() => { loadProfile(); loadGpuMode() })
    showProfileWarn()
    loadFanMode()
    pollGpu(true)
    tick()
    loadProfile()
    loadGpuMode()
  }
  function stop() {
    visible = false
    unwatch?.()
    unwatch = null
  }

  const widget = (
    <box vertical name="st-page">
      {glassCard("PROFILE",
        caps.powerProfiles ? choiceRow("Power profile", profileRow, profileWarn) : <box />,
        caps.nvidia ? choiceRow("GPU mode", gpuRow, gpuMsg) : <box />,
        FAN_MODE_FILE ? choiceRow("Fans", fanRow, fanMsg) : <box />,
        choiceRow("Mouse pointer", pointerRow, pointerHint))}

      <box name="st-card-row" homogeneous>
        {glassCard(caps.battery ? "BATTERY" : "NOW",
          <box name="st-power-hero">
            {gauge}
            {pct}
          </box> as Gtk.Widget,
          status)}
        {glassCard("POWER USE", kvRow("Total", total), kvRow("Split", split), graph)}
      </box>

      {caps.battery ? glassCard("ON BATTERY", batteryRules) : <box />}

      {glassCard("THERMALS",
        kvRow("CPU", cpuTemp),
        caps.nvidia ? kvRow("GPU", gpuTemp) : <box />,
        kvRow("Fans", fanLabel),
        kvRow("Drive · Memory", otherTemp))}
    </box>
  ) as Gtk.Widget
  return { widget, start, stop }
}

// ── System ───────────────────────────────────────────────────────────────────

function SystemPage() {
  const cpuHist: number[] = [], gpuHist: number[] = [], ramHist: number[] = []
  const gpuNameVal = (<label name="st-sys-val" label="-" xalign={1} />) as Gtk.Label
  const uptime = (<label name="st-sys-up" label="" xalign={1} valign={Gtk.Align.CENTER} />) as Gtk.Label

  const os = readText("/etc/os-release").match(/^PRETTY_NAME="?([^"\n]+)/m)?.[1] ?? "Linux"
  const kernel = readText("/proc/sys/kernel/osrelease").trim()
  const host = (readText("/sys/class/dmi/id/product_name").trim() || GLib.get_host_name())
  const cpuModel = (readText("/proc/cpuinfo").match(/model name\s*:\s*(.+)/)?.[1] ?? "CPU").replace(/\s+/g, " ")
  let wm = "Hyprland"
  hyprJson("version").then((v) => { wm = `Hyprland ${v.version}`; wmLabel.set_label(wm) }).catch(() => {})
  const wmLabel = (<label name="st-sys-val" label={wm} xalign={1} />) as Gtk.Label

  // coretemp (Intel) / k10temp (AMD) package temperature
  const tempPath = CORETEMP ? `${CORETEMP}/temp1_input` : ""

  let prevIdle = 0, prevTotal = 0
  function sampleCpu(): number {
    const f = readText("/proc/stat").split("\n")[0].split(/\s+/).slice(1).map(Number)
    const idle = f[3] + (f[4] || 0), total = f.reduce((a, b) => a + b, 0)
    const d = total - prevTotal, di = idle - prevIdle
    prevIdle = idle; prevTotal = total
    return d > 0 ? (1 - di / d) * 100 : 0
  }

  let gpuName = "GPU"
  function sampleGpu() {
    if (!caps.nvidia) { gpuVal.set_label("none"); return }
    if (!dgpuAwake()) {
      gpuHist.push(0); if (gpuHist.length > 120) gpuHist.shift()
      gpuVal.set_label("asleep"); setMeter(gpuBar, 0)
      return
    }
    execAsync(["nvidia-smi", "--query-gpu=name,utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"])
      .then((o) => {
        const [name, util, temp] = o.trim().split("\n")[0].split(",").map((x) => x.trim())
        gpuName = name
        gpuHist.push(Number(util) || 0); if (gpuHist.length > 120) gpuHist.shift()
        gpuNameVal.set_label(gpuName)
        gpuVal.set_label(`${util}%   ${Math.round(Number(temp))}°`); setMeter(gpuBar, Number(util) || 0)
      })
      .catch(() => gpuVal.set_label("unavailable"))
  }

  // Sampled always (history); labels/graphs only touched while showing.
  let shown = false
  let cpuNow = 0, memUsed = 0, memTotal = 0
  function tick() {
    cpuNow = sampleCpu()
    cpuHist.push(cpuNow); if (cpuHist.length > 120) cpuHist.shift()
    const mi = readText("/proc/meminfo")
    const kb = (k: string) => Number(mi.match(new RegExp(`^${k}:\\s+(\\d+)`, "m"))?.[1] ?? 0)
    memTotal = kb("MemTotal"); memUsed = memTotal - kb("MemAvailable")
    ramHist.push(memTotal ? memUsed / memTotal * 100 : 0); if (ramHist.length > 120) ramHist.shift()
    if (shown) render()
  }
  function render() {
    const t = tempPath ? Math.round(Number(readText(tempPath)) / 1000) : null
    cpuVal.set_label(`${Math.round(cpuNow)}%${t ? `   ${t}°` : ""}`); setMeter(cpuBar, cpuNow)
    const pct = memTotal ? memUsed / memTotal * 100 : 0
    ramVal.set_label(`${(memUsed / 1048576).toFixed(1)} / ${(memTotal / 1048576).toFixed(1)} G`); setMeter(ramBar, pct)
    const up = Number(readText("/proc/uptime").split(" ")[0])
    const h = Math.floor(up / 3600), m = Math.floor((up % 3600) / 60)
    uptime.set_label(`UP ${h ? `${h} H ` : ""}${m} MIN`)
  }

  // The spinning disc: current wallpaper, circle-cropped, slowly rotating.
  const disc = new Gtk.DrawingArea()
  disc.set_size_request(px(170), px(170))
  let discPb: GdkPixbuf.Pixbuf | null = null
  let angle = 0
  function loadDisc() {
    try {
      const wall = GLib.file_read_link(`${HOME}/.config/awww/current.set`)
      discPb = GdkPixbuf.Pixbuf.new_from_file_at_scale(wall, px(400), px(400), true)
      // a grey-glass theme shows the picture without colour, like its glass
      if (glassGrey()) discPb.saturate_and_pixelate(discPb, 0, false)
    } catch { discPb = null }
  }
  // The picture follows the theme: a Gothic theme shows the wallpaper through
  // a pointed window, still; the others keep the turning disc.
  function lancetPortrait(cr: any) {
    const W = disc.get_allocated_width(), H = disc.get_allocated_height()
    const arch = (i: number) => {
      const x0 = i, x1 = W - i, top = i, rise = (W - 2 * i) * 0.62, c = W / 2, w = x1 - x0
      cr.moveTo(x0, H - i); cr.lineTo(x0, top + rise)
      cr.curveTo(x0, top + rise * 0.45, c - w * 0.22, top + rise * 0.13, c, top)
      cr.curveTo(c + w * 0.22, top + rise * 0.13, x1, top + rise * 0.45, x1, top + rise)
      cr.lineTo(x1, H - i); cr.closePath()
    }
    cr.save()
    arch(px(4)); cr.clip()
    if (discPb) {
      const sc = Math.max(W / discPb.get_width(), H / discPb.get_height())
      cr.scale(sc, sc)
      Gdk.cairo_set_source_pixbuf(cr, discPb, (W / sc - discPb.get_width()) / 2, (H / sc - discPb.get_height()) / 2)
      cr.paint()
    } else { cr.setSourceRGBA(...rgbaOf(disc, "bg_light", 1, LIGHT_FALLBACK)); cr.paint() }
    cr.restore()
    arch(px(4)); cr.setSourceRGBA(...rgbaOf(disc, "bg_dark", 1)); cr.setLineWidth(px(7)); cr.stroke()
    arch(px(4)); cr.setSourceRGBA(...rgbaOf(disc, "fg_bright", 0.5, LIGHT_FALLBACK)); cr.setLineWidth(1.5); cr.stroke()
    arch(px(11)); cr.setSourceRGBA(...rgbaOf(disc, "bg_dark", 0.85)); cr.setLineWidth(px(2)); cr.stroke()
  }
  // Leviathan: the wallpaper at the heart of a seal, still.
  function sealPortrait(cr: any) {
    const W = disc.get_allocated_width(), H = disc.get_allocated_height(), cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - px(3)
    cr.save()
    cr.arc(cx, cy, R * 0.6, 0, 2 * Math.PI); cr.clip()
    if (discPb) {
      const sc = (2 * R * 0.6) / Math.min(discPb.get_width(), discPb.get_height())
      cr.translate(cx, cy); cr.scale(sc, sc)
      Gdk.cairo_set_source_pixbuf(cr, discPb, -discPb.get_width() / 2, -discPb.get_height() / 2)
      cr.paint()
    } else { levi.src(cr, levi.INK); cr.paint() }
    cr.restore()
    levi.seal(cr, cx, cy, R)
    levi.ring(cr, cx, cy, R * 0.6, levi.GOLD, Math.max(1, px(1.5)))
    levi.src(cr, levi.GOLD_DIM); cr.rectangle(0, Math.round(cy) - 0.5, cx - R * 0.6, 1); cr.rectangle(cx + R * 0.6, Math.round(cy) - 0.5, cx - R * 0.6, 1); cr.fill()
  }
  disc.connect("draw", (_w: any, cr: any) => {
    if (glassGothic()) { lancetPortrait(cr); return false }
    if (glassSigil()) { sealPortrait(cr); return false }
    const S = Math.min(disc.get_allocated_width(), disc.get_allocated_height())
    const r = S / 2 - 4
    cr.translate(S / 2, S / 2)
    cr.arc(0, 0, r, 0, 2 * Math.PI)
    cr.clip()
    if (discPb) {
      cr.save()
      cr.rotate(angle)
      const sc = (2 * r) / Math.min(discPb.get_width(), discPb.get_height())
      cr.scale(sc, sc)
      Gdk.cairo_set_source_pixbuf(cr, discPb, -discPb.get_width() / 2, -discPb.get_height() / 2)
      cr.paint()
      cr.restore()
      // a subtle sheen + spindle hole, like a disc
      cr.setSourceRGBA(1, 1, 1, 0.06)
      cr.arc(-r * 0.3, -r * 0.3, r * 0.9, 0, 2 * Math.PI)
      cr.fill()
    } else {
      cr.setSourceRGBA(...rgbaOf(disc, "bg_light", 1, LIGHT_FALLBACK))
      cr.paint()
    }
    cr.setSourceRGBA(...rgbaOf(disc, "bg_dark", 1, LIGHT_FALLBACK))
    cr.arc(0, 0, r * 0.1, 0, 2 * Math.PI)
    cr.fill()
    cr.setSourceRGBA(...rgbaOf(disc, "fg_dim", 0.5, LIGHT_FALLBACK))
    cr.setLineWidth(1)
    cr.arc(0, 0, r, 0, 2 * Math.PI)
    cr.stroke()
    return false
  })

  // CPU/RAM history is kept all the time (two tiny /proc reads a second) so
  // the graphs are already full when the page opens. GPU is polled only while
  // showing, and only while the dGPU is awake: nvidia-smi wakes it.
  tick()
  GLib.timeout_add(GLib.PRIORITY_LOW, 1000, () => { tick(); return GLib.SOURCE_CONTINUE })

  let timer = 0, spin = 0
  function start() {
    shown = true
    const sealed = glassSigil(), still = glassGothic() || sealed
    disc.set_size_request(px(sealed ? 186 : still ? 150 : 146), px(sealed ? 186 : still ? 196 : 146))
    loadDisc()
    sampleGpu()
    render()
    vitals()
    let n = 0
    if (!timer) timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => { sampleGpu(); if (++n % 5 === 0) vitals(); return GLib.SOURCE_CONTINUE })
    if (!spin && !still) spin = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => { angle += 0.004; disc.queue_draw(); return GLib.SOURCE_CONTINUE })
  }
  function stop() {
    shown = false
    if (timer) { GLib.source_remove(timer); timer = 0 }
    if (spin) { GLib.source_remove(spin); spin = 0 }
  }

  // ── the sheet: who / status · the machine and its load · vitals, links, disks
  const val = (t = "") => (<label name="st-sys-val" label={t} xalign={1} />) as Gtk.Label
  const row = (key: string, value: Gtk.Widget) =>
    (<box name="st-sys-row"><label name="st-sys-key" label={key.toUpperCase()} xalign={0} hexpand />{value}</box>) as Gtk.Widget
  const meter = () => {
    const b = new Gtk.LevelBar({ min_value: 0, max_value: 100, hexpand: true })
    b.set_name("st-sys-bar"); mono(b)
    return b
  }
  const setMeter = (b: Gtk.LevelBar, pct: number) => {
    b.set_value(Math.max(0, Math.min(100, pct)))
    const c = b.get_style_context()
    if (pct >= 90) c.add_class("nearfull"); else c.remove_class("nearfull")
  }
  const tagRow = (tag: string, value: Gtk.Widget) =>
    (<box name="st-sys-row"><label name="st-tag" label={tag.toUpperCase()} /><box hexpand />{value}</box>) as Gtk.Widget
  const grow = (w: Gtk.Widget) => { w.set_vexpand(true); return w }
  const sub = (t: string) => (<label name="st-sys-sub" label={t} xalign={0} />) as Gtk.Widget

  const cpuBar = meter(), gpuBar = meter(), ramBar = meter()
  const cpuVal = val(), gpuVal = val(), ramVal = val()
  const statusBig = (<label name="st-sys-status" label="GOOD" />) as Gtk.Label
  const statusWhy = (<label name="st-sys-why" label="" wrap justify={Gtk.Justification.CENTER} />) as Gtk.Label
  const battVal = val("-"), powerVal = val("-"), volVal = val("-"), wifiVal = val("-"), btVal = val("-")
  const disks = (<box vertical />) as Gtk.Box
  let diskFull: string[] = []
  const gothic = glassGothic() ? "gothic" : glassSigil() ? "sigil" : ""
  // "OMEN MAX Gaming Laptop 16-ah0xxx" → "Omen Max 16": short enough for a title
  const shortHost = host.replace(/\b(Gaming|Laptop|Notebook|Desktop|PC)\b/gi, "").replace(/-\S*/g, "").replace(/\s+/g, " ").trim()
    .replace(/\b[A-Z]{2,}\b/g, (w) => w[0] + w.slice(1).toLowerCase()) || host
  const who = GLib.get_user_name().replace(/^./, (c) => c.toUpperCase())

  const buildDisks = rebuilder(disks, () => {
    for (const [mount, pct] of diskRows) {
      const b = meter(); setMeter(b, pct)
      const name = mount === "/" ? "/" : mount.split("/").pop() ?? mount
      disks.add(tagRow(name.slice(0, 10), val(`${pct}%`)))
      disks.add(b)
    }
  })
  let diskRows: [string, number][] = []
  function vitals() {
    const b = readBattery()
    battVal.set_label(b ? `${Math.round(b.level)}%${b.plugged ? "  charging" : ""}` : "none")
    if (caps.powerProfiles) execAsync(["powerprofilesctl", "get"]).then((o) => powerVal.set_label(o.trim().replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()))).catch(() => {})
    const spk = Wp.get_default()?.audio?.default_speaker
    volVal.set_label(spk ? (spk.mute ? "muted" : `${Math.round(spk.volume * 100)}%`) : "-")
    const net = Network.get_default()
    wifiVal.set_label(net?.wifi?.ssid || (net?.wired?.internet === Network.Internet.CONNECTED ? "wired" : "off"))
    execAsync(["bluetoothctl", "devices", "Connected"]).then((o) => {
      const n = o.trim() ? o.trim().split("\n").length : 0
      btVal.set_label(n ? `${n} device${n > 1 ? "s" : ""}` : "none")
    }).catch(() => btVal.set_label("off"))
    execAsync(["df", "--output=target,pcent", "-x", "tmpfs", "-x", "devtmpfs", "-x", "efivarfs", "-x", "overlay", "-x", "squashfs"])
      .then((o) => {
        diskRows = o.trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((r) => r.length >= 2)
          .map((r) => [r[0], parseInt(r[1]) || 0] as [string, number]).slice(0, 5)
        diskFull = diskRows.filter(([, p]) => p >= 90).map(([m]) => `${m} is ${diskRows.find((d) => d[0] === m)![1]}% full`)
        buildDisks()
      }).catch(() => {})
    const why = [...diskFull]
    const t = tempPath ? Math.round(Number(readText(tempPath)) / 1000) : 0
    if (t >= HOT_C) why.push(`CPU at ${t}°`)
    if (memTotal && memUsed / memTotal >= 0.9) why.push("memory nearly full")
    if (b && !b.plugged && b.level <= 20) why.push("battery low")
    statusBig.set_label(why.length ? "WARN" : "GOOD")
    statusWhy.set_label(why.length ? why.join("\n") : "no warnings")
  }

  const widget = (
    <box name="st-page" class="st-sheet">
      <box vertical name="st-sys-col" class="left">
        {glassCard("",
          <box halign={Gtk.Align.CENTER}>{disc}</box> as Gtk.Widget,
          <label name="st-sys-name" class={gothic} label={who} /> as Gtk.Widget)}
        {grow(glassCard("STATUS", <box vexpand /> as Gtk.Widget, statusBig, <box name="st-sys-rule" halign={Gtk.Align.CENTER} /> as Gtk.Widget, statusWhy, <box vexpand /> as Gtk.Widget))}
      </box>
      <box vertical name="st-sys-col" hexpand>
        {glassCard("",
          <box><label name="st-sys-host" class={gothic} label={shortHost} xalign={0} hexpand />{uptime}</box> as Gtk.Widget,
          row("CPU", cpuVal), cpuBar, row("GPU", gpuVal), gpuBar, row("RAM", ramVal), ramBar)}
        {grow(glassCard("MACHINE",
          row("Host", val(host)), row("OS", val(os)), row("WM", wmLabel), row("Kernel", val(kernel)), row("CPU", val(cpuModel)), row("Graphics", gpuNameVal)))}
      </box>
      <box vertical name="st-sys-col" class="right">
        {grow(glassCard("VITALS",
          row("Battery", battVal), row("Power", powerVal), row("Volume", volVal),
          sub("LINKS"), tagRow("Wi-Fi", wifiVal), tagRow("BT", btVal),
          sub("DISKS"), disks))}
      </box>
    </box>
  ) as Gtk.Widget
  return { widget, start, stop }
}

// ── Audio ────────────────────────────────────────────────────────────────────

function AudioPage() {
  const wp = Wp.get_default()!
  const audio = wp.audio
  const outputs = (<box vertical />) as Gtk.Box
  const master = (<box vertical />) as Gtk.Box
  const apps = (<box vertical />) as Gtk.Box
  const mics = (<box vertical />) as Gtk.Box

  function activeHardwareSink() {
    const speakers = getHwSpeakers()
    const active = getActiveSinkId()
    return speakers.find((s: any) => s.id === active) ?? speakers[0]
  }

  const rebuildOutputs = rebuilder(outputs, () => {
    // the EQ filter is usually the default sink; mark the device behind it
    const active = activeHardwareSink()?.id
    for (const s of getHwSpeakers()) {
      const isActive = s.id === active
      outputs.add(
        <button name="st-row-btn" class={isActive ? "active" : ""} onClicked={() => { selectSink(s.id); later(rebuildAll) }}>
          <box>
            <label name="st-row-icon" label={isActive ? "\u{f0765}" : "\u{f0766}"} />
            <label label={sinkDesc(s)} xalign={0} hexpand ellipsize={3} />
          </box>
        </button> as Gtk.Widget)
    }
  })

  // The MASTER row follows the device live: the volume keys, the bar and the
  // headphones' own buttons all change it from outside this page.
  let masterWatch: { sp: any, ids: number[] } | null = null
  const rebuildMaster = rebuilder(master, () => {
    if (masterWatch) { for (const id of masterWatch.ids) masterWatch.sp.disconnect(id); masterWatch = null }
    const sp = activeHardwareSink()
    if (!sp) return
    const sinkId = String(sp.id)
    const mute = (<button name="st-mini-btn" class={sp.mute ? "active" : ""} onClicked={() => {
      execAsync(["wpctl", "set-mute", sinkId, "toggle"]).catch(() => {})
      later(rebuildMaster)
    }}>
      <label label={sp.mute ? "MUTED" : "MUTE"} />
    </button>) as Gtk.Widget
    const row = (<box name="st-slider-row" />) as Gtk.Box
    row.add(<label name="st-slider-label" label="MASTER" xalign={0} /> as Gtk.Widget)
    let syncing = false
    const scale = slider(sp.volume, 1.5, (v) => { if (!syncing) execAsync(["wpctl", "set-volume", sinkId, v.toFixed(2)]).catch(() => {}) })
    row.add(scale)
    row.add(mute)
    master.add(row)
    masterWatch = {
      sp,
      ids: [
        sp.connect("notify::volume", () => {
          if (Math.abs(scale.get_value() - sp.volume) < 0.005) return
          syncing = true; scale.set_value(sp.volume); syncing = false
        }),
        sp.connect("notify::mute", () => later(rebuildMaster)),
      ],
    }
  })

  const rebuildApps = rebuilder(apps, () => {
    // Skip the EQ filter-chain's own internal streams - they aren't apps.
    const streams = ((audio.get_streams?.() ?? audio.streams ?? []) as any[])
      .filter((st) => !/^Equalizer (Sink|Source)$/.test(st.description || ""))
    if (streams.length === 0) apps.add(<label name="st-empty" label="NOTHING PLAYING" xalign={0} /> as Gtk.Widget)
    for (const st of streams) {
      const row = (<box name="st-slider-row" />) as Gtk.Box
      row.add(<label name="st-slider-label" label={(st.description || st.name || "app").slice(0, 22)} xalign={0} ellipsize={3} /> as Gtk.Widget)
      row.add(slider(st.volume, 1.5, (v) => st.set_volume(v)))
      apps.add(row)
    }
  })

  const rebuildMics = rebuilder(mics, () => {
    const def = audio.default_microphone
    for (const m of (audio.get_microphones?.() ?? audio.microphones ?? []) as any[]) {
      const isDef = def && m.id === def.id
      mics.add(
        <button name="st-row-btn" class={isDef ? "active" : ""}
          onClicked={() => { execAsync(["wpctl", "set-default", String(m.id)]).catch(() => {}); later(rebuildMics) }}>
          <box>
            <label name="st-row-icon" label={isDef ? "\u{f0765}" : "\u{f0766}"} />
            <label label={m.description || m.name} xalign={0} hexpand ellipsize={3} />
          </box>
        </button> as Gtk.Widget)
    }
    if (def) {
      const row = (<box name="st-slider-row" />) as Gtk.Box
      row.add(<label name="st-slider-label" label="MIC LEVEL" xalign={0} /> as Gtk.Widget)
      row.add(slider(def.volume, 1.5, (v) => def.set_volume(v)))
      mics.add(row)
    }
  })

  // Bluetooth-style switch cards: sound / microphone on-off + what's playing where
  const quick = switchRow()
  const rebuildQuick = rebuilder(quick, () => {
    const sp = activeHardwareSink()
    const mic = audio.default_microphone
    if (sp) quick.add(switchCard("SOUND", !sp.mute, () => {
      execAsync(["wpctl", "set-mute", String(sp.id), "toggle"]).catch(() => {}); later(rebuildAll)
    }, "Mute / unmute the output device"))
    if (mic) quick.add(switchCard("MICROPHONE", !mic.mute, () => {
      execAsync(["wpctl", "set-mute", String(mic.id), "toggle"]).catch(() => {}); later(rebuildAll)
    }, "Mute / unmute the default microphone"))
    if (sp) quick.add(switchCard("PLAYING ON", false, null, "", `${sinkDesc(sp)}  ·  ${Math.round(sp.volume * 100)}%`))
  })
  function rebuildAll() { rebuildQuick(); rebuildOutputs(); rebuildMaster(); rebuildApps(); rebuildMics() }
  let active = false
  let pending = 0
  function later(fn: () => void) {
    if (pending) GLib.source_remove(pending)
    pending = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => { pending = 0; if (active) fn(); return GLib.SOURCE_REMOVE })
  }
  for (const sig of ["speaker-added", "speaker-removed", "stream-added", "stream-removed", "microphone-added", "microphone-removed", "notify::default-speaker", "notify::default-microphone"]) {
    try { audio.connect(sig, () => later(rebuildAll)) } catch {}
  }

  const widget = (
    <box vertical name="st-page">
      {quick}
      {glassCard("OUTPUT", outputs, master)}
      {glassCard("APPLICATIONS", apps)}
      {glassCard("INPUT", mics)}
    </box>
  ) as Gtk.Widget
  return { widget, start: () => { active = true; rebuildAll() }, stop: () => { active = false } }
}

// ── Tiling (Display → TILING) ────────────────────────────────────────────────
// Hyprland's window layout. Applied live, and written to custom/layout.lua so
// it survives a login (hyprland.lua optional_requires it).

const LAYOUT_LUA = HOME + "/.config/hypr/custom/layout.lua"
const LAYOUTS = [
  { id: "dwindle", label: "DWINDLE", desc: "Each new window splits the focused one in half" },
  { id: "master", label: "MASTER", desc: "One big main window, the rest stacked beside it" },
  { id: "scrolling", label: "SCROLLING", desc: "Columns on an endless strip; scroll sideways" },
]

// Miniature of each layout: grey tiles inside a screen outline.
function LayoutDiagram(id: string) {
  const da = new Gtk.DrawingArea()
  da.set_size_request(px(200), px(110))
  da.connect("draw", (_w: any, cr: any) => {
    const W = da.get_allocated_width(), H = da.get_allocated_height()
    const g = px(4)
    const tile = (x: number, y: number, w: number, h: number, a = 0.18) => {
      cr.rectangle(x + g / 2, y + g / 2, w - g, h - g)
      cr.setSourceRGBA(...rgbaOf(da, "fg", a, LIGHT_FALLBACK))
      cr.fill()
    }
    // scrolling's strip runs past the screen, so its screen is inset
    const sx = id === "scrolling" ? W * 0.2 : 0, sw = id === "scrolling" ? W * 0.6 : W
    if (id === "dwindle") {
      tile(0, 0, W / 2, H)
      tile(W / 2, 0, W / 2, H / 2)
      tile(W / 2, H / 2, W / 4, H / 2)
      tile(W * 3 / 4, H / 2, W / 4, H / 2)
    } else if (id === "master") {
      tile(0, 0, W * 0.6, H, 0.26)
      for (let i = 0; i < 3; i++) tile(W * 0.6, (H / 3) * i, W * 0.4, H / 3)
    } else {
      const cw = sw / 2
      for (let i = -1; i < 4; i++) {
        const onScreen = i === 0 || i === 1
        tile(sx + cw * i, 0, cw, H, onScreen ? 0.22 : 0.07)
      }
    }
    cr.rectangle(sx + 0.5, 0.5, sw - 1, H - 1)
    cr.setSourceRGBA(...rgbaOf(da, "fg_dim", 0.6, LIGHT_FALLBACK))
    cr.setLineWidth(1)
    cr.stroke()
    return false
  })
  da.show()
  return da
}

function TilingTab() {
  const row = (<box name="st-layout-row" homogeneous />) as Gtk.Box
  let cur = ""
  const build = rebuilder(row, () => {
    for (const l of LAYOUTS) {
      row.add(
        <button name="st-layout-card" class={l.id === cur ? "active" : ""} onClicked={() => apply(l.id)}>
          <box vertical>
            {LayoutDiagram(l.id)}
            <label name="st-layout-name" label={l.label} xalign={0} />
            <label name="st-layout-desc" label={l.desc} xalign={0} wrap />
          </box>
        </button> as Gtk.Widget)
    }
  })
  async function apply(id: string) {
    cur = id
    build()
    await hyprSetOption("general:layout", id)
    writeFile(LAYOUT_LUA,
      "-- Written by AGS Settings → Display → TILING. Window layout: dwindle | master | scrolling.\n" +
      `hl.config({ general = { layout = "${id}" } })\n`)
  }
  async function load() {
    try { cur = (await hyprJson("getoption", "general:layout")).str } catch { cur = "dwindle" }
    build()
  }
  const widget = (
    <box vertical name="st-tiling">
      {glassCard("WINDOW LAYOUT", row,
        <label name="st-layout-hint" xalign={0} wrap
          label="Applies to every workspace immediately and is remembered across logins. SUPER+H/J/K/L move focus in all three." /> as Gtk.Widget)}
    </box>
  ) as Gtk.Widget
  return { widget, load }
}

// ── Rain on the glass (live wallpaper) ───────────────────────────────────────
// livewall reads ~/.local/state/livewall/settings again whenever it changes, so
// every control here acts on the running wallpaper at once. Machine-local.

const RAIN_FILE = (GLib.getenv("XDG_STATE_HOME") || HOME + "/.local/state") + "/livewall/settings"
const RAIN_KNOBS = [
  { key: "rain-speed", label: "Rainfall", hint: "How fast drops gather and run", min: 0.05, max: 1, def: 0.35 },
  { key: "drop-size", label: "Drop size", hint: "", min: 0.2, max: 1.5, def: 0.47 },
  { key: "soften", label: "Glass blur", hint: "How far out of focus the wet glass is", min: 0, max: 8, def: 2 },
  { key: "dim", label: "Glass brightness", hint: "", min: 0.3, max: 1, def: 0.85 },
  { key: "shade", label: "Drop shading", hint: "Light and shadow on each drop", min: 0, max: 2, def: 0.6 },
]

function RainTab() {
  const host = (<box vertical />) as Gtk.Box
  let on = true
  const val: Record<string, number> = {}
  let saving = 0

  function read() {
    on = true
    for (const k of RAIN_KNOBS) val[k.key] = k.def
    for (const line of readText(RAIN_FILE).split("\n")) {
      const [k, v] = line.trim().split(/\s+/)
      const n = Number(v)
      if (!k || !Number.isFinite(n)) continue
      if (k === "rain") on = n !== 0
      else if (k in val) val[k] = n
    }
  }
  function save() {
    if (saving) GLib.source_remove(saving)
    saving = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
      saving = 0
      GLib.mkdir_with_parents(GLib.path_get_dirname(RAIN_FILE), 0o755)
      writeFile(RAIN_FILE, `rain ${on ? 1 : 0}\n` + RAIN_KNOBS.map((k) => `${k.key} ${val[k.key].toFixed(3)}\n`).join(""))
      return GLib.SOURCE_REMOVE
    })
  }
  const build = rebuilder(host, () => {
    const rows: Gtk.Widget[] = [
      kvRow("Rain behind terminals", (
        <box name="st-pills">
          {pill("On", on, () => { on = true; save(); build() })}
          {pill("Off", !on, () => { on = false; save(); build() })}
        </box>) as Gtk.Widget),
    ]
    for (const k of RAIN_KNOBS) {
      const shown = (<label name="st-info-value" label={val[k.key].toFixed(2)} xalign={1} />) as Gtk.Label
      shown.set_size_request(px(64), -1)
      const sc = slider(val[k.key] - k.min, k.max - k.min, (v) => {
        val[k.key] = Math.round((k.min + v) * 100) / 100
        shown.set_label(val[k.key].toFixed(2))
        save()
      })
      sc.set_hexpand(false)
      sc.set_size_request(px(380), -1)
      sc.set_sensitive(on)
      const ctl = (<box valign={Gtk.Align.CENTER} />) as Gtk.Box
      ctl.add(sc); ctl.add(shown)
      rows.push(k.hint
        ? kvRow(k.label, ctl, <label name="st-layout-hint" xalign={0} label={k.hint} /> as Gtk.Widget)
        : kvRow(k.label, ctl))
    }
    rows.push(kvRow("", pill("Reset", false, () => { on = true; for (const k of RAIN_KNOBS) val[k.key] = k.def; save(); build() })))
    host.add(glassCard("RAIN ON GLASS", ...rows,
      <label name="st-layout-hint" xalign={0} wrap
        label="Applies to the live wallpaper at once. Only live scenes have rain; a still wallpaper is not affected." /> as Gtk.Widget))
  })
  const widget = (<box vertical name="st-tiling">{host}</box>) as Gtk.Widget
  return { widget, load: () => { read(); build() } }
}

// Display → Keys: key presses shown on screen (components/KeyCast.ts).
function KeysTab(): Gtk.Widget {
  const row = switchRow()
  const build = rebuilder(row, () => {
    const on = keyCast.get()
    row.add(switchCard("SHOW KEY PRESSES", on, () => setKeyCast(!on),
      "Every key pressed is shown in a box in the bottom right corner"))
  })
  build()
  keyCast.subscribe(build)
  return (
    <box vertical name="st-tiling">
      {glassCard("KEY PRESSES ON SCREEN", row,
        <label name="st-layout-hint" xalign={0} wrap
          label="For recordings and for teaching the key bindings. Typing runs together as text; chords and named keys show as key caps. Passwords show too: switch it off before typing one." /> as Gtk.Widget)}
    </box>
  ) as Gtk.Widget
}

// ── Display ──────────────────────────────────────────────────────────────────

// `ags request toggle-settings display rain` opens the page on that tab.
let displayTab: ((id: string) => void) | null = null
export function openDisplayTab(id: string) { displayTab?.(id) }

function DisplayPage() {
  const arranger = DisplayLayout(true)
  const { layout, workspaces, actions } = arranger.parts
  // Screens + their workspace pins stay together: select a screen on the map,
  // then click workspaces below to pin/unpin them to it.
  const screens = (<box vertical name="st-screens">{layout}{workspaces}</box>) as Gtk.Widget
  const tiling = TilingTab()
  const rain = RainTab()
  const tabs = [
    { id: "layout", label: "SCREENS", widget: screens },
    { id: "tiling", label: "TILING", widget: tiling.widget },
    { id: "colour", label: "COLOUR", widget: ColourSettings() },
    { id: "rain", label: "RAIN", widget: rain.widget },
    { id: "keys", label: "KEYS", widget: KeysTab() },
  ]
  const stack = new Gtk.Stack({ transition_type: Gtk.StackTransitionType.CROSSFADE, transition_duration: 120, vexpand: false })
  stack.set_homogeneous(false)
  for (const t of tabs) stack.add_named(t.widget, t.id)
  stack.show_all()

  // APPLY/RESET belong to the screens tab, not colour
  const actionsHost = (<box name="st-sub-actions">{actions}</box>) as Gtk.Widget
  actionsHost.no_show_all = true

  const bar = (<box name="st-subtabs" />) as Gtk.Box
  let cur = "layout"
  const buildBar = rebuilder(bar, () => {
    for (const t of tabs) {
      bar.add(
        <button name="st-pill" class={t.id === cur ? "active" : ""} onClicked={() => select(t.id)}>
          <label label={t.label.charAt(0) + t.label.slice(1).toLowerCase()} />
        </button> as Gtk.Widget)
    }
  })
  function select(id: string) {
    if (!tabs.some((t) => t.id === id)) return
    cur = id
    stack.set_visible_child_name(id)
    actionsHost.set_visible(id === "layout")
    if (id === "layout") actionsHost.show_all()
    buildBar()
  }
  select("layout")
  displayTab = select

  const widget = (
    <box vertical name="st-page" class="st-display">
      {bar}
      {stack}
      {actionsHost}
    </box>
  ) as Gtk.Widget
  // Mid keep/revert countdown, Escape reverts the layout instead of closing.
  return { widget, start: () => { arranger.reload(); tiling.load(); rain.load() }, stop: () => {}, escape: (k: number) => !arranger.idle() && arranger.escape(k) }
}

// ── Network ──────────────────────────────────────────────────────────────────

function NetworkPage() {
  const net = Network.get_default()
  const wifi = net.wifi
  const top = (<box vertical />) as Gtk.Box
  const list = (<box vertical />) as Gtk.Box
  const notice = (<label name="st-notice" label="" xalign={0} wrap />) as Gtk.Label
  let saved = new Set<string>()
  let expanded = ""   // SSID whose password box is open
  let active = false

  function refreshSaved() {
    return execAsync(["nmcli", "-t", "-f", "NAME,TYPE", "connection", "show"])
      .then((o) => { saved = new Set(o.split("\n").filter((l) => l.includes("wireless")).map((l) => l.split(":")[0].replace(/\\:/g, ":"))) })
      .catch(() => {})
  }

  // A new secured network's password goes to NetworkManager over D-Bus
  // (AstalNetwork creates a wpa-psk profile and activates it), never on a
  // command line, where any process could read it from /proc.
  function connect(ap: any, password?: string) {
    const ssid: string = ap.ssid
    notice.set_label(`CONNECTING TO ${ssid.toUpperCase()}…`)
    const done = () => { notice.set_label(`CONNECTED TO ${ssid.toUpperCase()}`); expanded = ""; refreshSaved().then(rebuild) }
    const fail = (e: any) => notice.set_label(`FAILED: ${String(e?.message ?? e).replace(/^.*Error: /, "").slice(0, 80)}`)
    if (password && !saved.has(ssid)) {
      try {
        ap.activate(password, (_: any, res: any) => {
          try { ap.activate_finish(res); done() } catch (e) { fail(e) }
        })
      } catch (e) { fail(e) }
      return
    }
    const cmd = saved.has(ssid)
      ? ["nmcli", "connection", "up", "id", ssid]
      : ["nmcli", "device", "wifi", "connect", ssid]
    execAsync(cmd).then(done).catch(fail)
  }

  // Same switch cards as the Bluetooth adapter row (components/glass.tsx).
  let scanning = false
  const rebuildTop = rebuilder(top, () => {
    const row = switchRow()
    if (wifi) {
      row.add(switchCard("WI-FI", wifi.enabled, () => { wifi.set_enabled(!wifi.enabled); later() }, "Wi-Fi radio on/off"))
      row.add(switchCard("SCAN", scanning, () => {
        try { wifi.scan() } catch {}
        scanning = true; notice.set_label("SCANNING…"); rebuildTop()
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2500, () => { scanning = false; rebuildTop(); later(); return GLib.SOURCE_REMOVE })
      }, "Look for networks"))
      row.add(switchCard("CONNECTED TO", !!wifi.ssid, null, "", wifi.ssid ? `${wifi.ssid}  ·  ${wifi.strength}%` : "nothing"))
    }
    const wired = net.wired
    if (wired) row.add(switchCard("ETHERNET", wired.internet === Network.Internet.CONNECTED, null, "",
      wired.internet === Network.Internet.CONNECTED ? "connected" : "not connected"))
    top.add(row)
  })

  const rebuildList = rebuilder(list, () => {
    if (!wifi || !wifi.enabled) { list.add(<label name="st-empty" label="WI-FI IS OFF" xalign={0} /> as Gtk.Widget); return }
    const best = new Map<string, any>()
    for (const ap of wifi.get_access_points?.() ?? wifi.access_points ?? []) {
      if (!ap.ssid) continue
      if (!best.has(ap.ssid) || best.get(ap.ssid).strength < ap.strength) best.set(ap.ssid, ap)
    }
    const aps = [...best.values()].sort((a, b) =>
      Number(b.ssid === wifi.ssid) - Number(a.ssid === wifi.ssid) ||
      Number(saved.has(b.ssid)) - Number(saved.has(a.ssid)) || b.strength - a.strength)
    for (const ap of aps) {
      const current = ap.ssid === wifi.ssid
      const secure = (ap.flags ?? 0) !== 0 || (ap.rsn_flags ?? 0) !== 0 || (ap.wpa_flags ?? 0) !== 0
      const bars = ap.strength > 75 ? "\u{f0928}" : ap.strength > 50 ? "\u{f0925}" : ap.strength > 25 ? "\u{f0922}" : "\u{f091f}"
      const row = (<box name="st-net-row" class={current ? "active" : ""} />) as Gtk.Box
      row.add(<label name="st-row-icon" label={bars} /> as Gtk.Widget)
      row.add(<label label={ap.ssid} xalign={0} hexpand ellipsize={3} /> as Gtk.Widget)
      row.add(<label name="st-net-meta" label={`${secure ? "\u{f033e} " : ""}${ap.strength}%${saved.has(ap.ssid) ? "  · SAVED" : ""}`} /> as Gtk.Widget)
      if (current) {
        row.add(<button name="st-mini-btn" onClicked={() => execAsync(["nmcli", "connection", "down", "id", ap.ssid]).then(() => later()).catch(() => {})}>
          <label label="DISCONNECT" /></button> as Gtk.Widget)
      } else {
        row.add(<button name="st-mini-btn" class="primary" onClicked={() => {
          if (saved.has(ap.ssid) || !secure) connect(ap)
          else { expanded = expanded === ap.ssid ? "" : ap.ssid; rebuildList() }
        }}><label label="CONNECT" /></button> as Gtk.Widget)
      }
      if (saved.has(ap.ssid)) {
        row.add(<button name="st-mini-btn" class="danger" tooltipText="Forget this network"
          onClicked={() => execAsync(["nmcli", "connection", "delete", "id", ap.ssid]).then(() => refreshSaved().then(rebuild)).catch(() => {})}>
          <label label="FORGET" /></button> as Gtk.Widget)
      }
      list.add(row)
      if (expanded === ap.ssid) {
        const entry = new Gtk.Entry({ visibility: false, placeholder_text: `password for ${ap.ssid}`, hexpand: true })
        entry.set_name("st-entry")
        entry.connect("activate", () => connect(ap, entry.get_text()))
        const pw = (<box name="st-pw-row" />) as Gtk.Box
        pw.add(entry)
        pw.add(<button name="st-mini-btn" class="primary" onClicked={() => connect(ap, entry.get_text())}><label label="JOIN" /></button> as Gtk.Widget)
        list.add(pw)
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => { entry.grab_focus(); return GLib.SOURCE_REMOVE })
      }
    }
  })

  function rebuild() { rebuildTop(); rebuildList() }
  let pending = 0
  function later(ms = 400) {
    if (pending) GLib.source_remove(pending)
    pending = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { pending = 0; if (active) { rebuild(); notice.get_label().startsWith("SCANNING") && notice.set_label("") } return GLib.SOURCE_REMOVE })
  }
  if (wifi) for (const sig of ["notify::enabled", "notify::ssid", "notify::access-points", "notify::state"]) wifi.connect(sig, () => later())

  const widget = (
    <box vertical name="st-page">
      {top}
      {glassCard("NETWORKS", list, notice)}
    </box>
  ) as Gtk.Widget
  return {
    widget,
    start: () => { active = true; refreshSaved().then(rebuild); try { wifi?.scan() } catch {} },
    stop: () => { active = false; expanded = "" },
  }
}

// ── Bluetooth ────────────────────────────────────────────────────────────────

function BluetoothPage(isActive: () => boolean) {
  const bt = BluetoothManager(isActive)
  return { widget: bt.widget, start: bt.show, stop: bt.hide }
}

// ── Storage ──────────────────────────────────────────────────────────────────
// Mounted filesystems with usage bars. Clicking one opens what can be freed on
// that filesystem, from syscheck's report (~/.local/bin/syscheck, run once per
// login by syscheck.timer; the report is read from disk, never re-scanned here
// unless "Check now"). Root cleanups are copied as a command for a terminal;
// only user-level ones (caches, rebuildable containers) run from here, after a
// second "confirm" click. Data volumes and orphan removal are never buttons.

const SYSCHECK = GLib.get_home_dir() + "/.local/bin/syscheck"
const SYSCHECK_DIR = GLib.get_user_state_dir() + "/syscheck"
const SYSCHECK_CHECKS = [
  { id: "packages", label: "PACKAGES" },
  { id: "logs", label: "LOGS" },
  { id: "containers", label: "CONTAINERS" },
  { id: "caches", label: "CACHES" },
]
const NOTIFY_STEPS = [0, 5, 10, 20, 50]   // GB; 0 = never notify

interface SysItem {
  group: string, id: string, label: string, bytes: number, mount: string,
  root?: boolean, command?: string, clean?: string, report_only?: boolean, list?: string[]
}

function readJson<T>(path: string, fallback: T): T {
  try { return JSON.parse(readText(path) || "") as T } catch { return fallback }
}

// `ags request toggle-settings storage <mount>` / `:settings storage /` opens a drive.
let openDrive: ((mount: string) => void) | null = null
export function openStorageDrive(mount: string) { openDrive?.(mount) }

function StoragePage() {
  const body = (<box vertical />) as Gtk.Box
  const human = (b: number) => {
    const u = ["B", "K", "M", "G", "T"]; let i = 0
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++ }
    return `${b.toFixed(i >= 3 ? 1 : 0)}${u[i]}`
  }
  type Row = string[]
  let rows: Row[] = []
  let drive: string | null = null          // mount point shown in detail, null = list
  let status = ""
  let busy = false
  let armed = ""                           // clean group waiting for its confirm click
  const openLists = new Set<string>()

  const report = () => readJson<{ checked?: number, items?: SysItem[] }>(SYSCHECK_DIR + "/report.json", {})
  const config = () => {
    const c = readJson<any>(SYSCHECK_DIR + "/config.json", {})
    return { checks: { packages: true, logs: true, containers: true, caches: true, ...(c.checks ?? {}) },
             notify_gb: c.notify_gb ?? 10 }
  }
  const saveConfig = (c: any) => {
    GLib.mkdir_with_parents(SYSCHECK_DIR, 0o755)
    const old = readJson<any>(SYSCHECK_DIR + "/config.json", {})
    writeFile(SYSCHECK_DIR + "/config.json", JSON.stringify({ ...old, ...c }, null, 1) + "\n")
  }
  const freeable = (items: SysItem[]) => items.filter((i) => !i.report_only).reduce((a, i) => a + i.bytes, 0)
  const say = (t: string) => { status = t; rebuild() }

  function copy(text: string) {
    Gtk.Clipboard.get_default(Gdk.Display.get_default()!).set_text(text, -1)
    say("Copied. Paste it into a terminal.")
  }

  async function runSyscheck(args: string[], done: string) {
    busy = true; armed = ""; say("Working…")
    try {
      const out = args.length ? await execAsync([SYSCHECK, ...args]) : ""
      await execAsync([SYSCHECK, "--force"])
      status = out.trim() || done
    } catch (e) {
      status = `syscheck failed: ${e}`
    }
    busy = false
    loadDisks()
  }

  function diskList(items: SysItem[]) {
    const box = (<box vertical />) as Gtk.Box
    for (const [src, target, fs, size, used, pcent] of rows) {
      const pct = Number(pcent.replace("%", "")) || 0
      const bar = new Gtk.LevelBar({ min_value: 0, max_value: 100, value: pct, hexpand: true })
      bar.set_name("st-level")
      // no default offsets → no low/high/full block colours from the theme
      for (const o of ["low", "high", "full"]) bar.remove_offset_value(o)
      mono(bar)
      if (pct >= 90) bar.get_style_context().add_class("nearfull")
      const free = freeable(items.filter((i) => i.mount === target))
      box.add(
        <button name="st-disk-btn" onClicked={() => { drive = target; status = ""; armed = ""; rebuild() }}>
          <box vertical name="st-disk">
            <box>
              <label name="st-disk-name" label={target} xalign={0} hexpand />
              <label name="st-net-meta" label={`${human(Number(used))} / ${human(Number(size))}   ${pct}%`} />
            </box>
            {bar}
            <box>
              <label name="st-net-meta" label={`${src}  ·  ${fs}`} xalign={0} hexpand />
              {free > 0 ? <label name="st-free" label={`${human(free)} can be freed  ›`} /> : <label name="st-net-meta" label="›" />}
            </box>
          </box>
        </button> as Gtk.Widget)
    }
    return box
  }

  function itemRow(it: SysItem): Gtk.Widget {
    const right = (<box name="st-pills" halign={Gtk.Align.END} valign={Gtk.Align.CENTER} />) as Gtk.Box
    right.add(<label name="st-net-meta" label={human(it.bytes)} valign={Gtk.Align.CENTER} /> as Gtk.Widget)
    if (it.list?.length) right.add(pill(openLists.has(it.id) ? "Hide list" : "Show list", false, () => {
      openLists.has(it.id) ? openLists.delete(it.id) : openLists.add(it.id); rebuild()
    }))
    if (it.root && it.command) right.add(pill("Copy command", false, () => copy(it.command!), !busy))
    if (it.report_only) right.add(<label name="st-net-meta" label="kept" valign={Gtk.Align.CENTER} /> as Gtk.Widget)
    const below: Gtk.Widget[] = []
    if (openLists.has(it.id) && it.list) {
      below.push(<label name="st-list" label={it.list.join("  ")} xalign={0} wrap selectable /> as Gtk.Widget)
      if (it.id === "orphans") below.push(<label name="st-list" xalign={0} wrap
        label="Check before removing: toolchains you use directly (go, rust, …) are listed as orphans when nothing depends on them." /> as Gtk.Widget)
    }
    return kvRow(it.label, right, ...below)
  }

  function detail(items: SysItem[], checked?: number) {
    const mine = items.filter((i) => i.mount === drive)
    const when = checked ? GLib.DateTime.new_from_unix_local(checked).format("%a %H:%M") : "never"
    const nav = (<box name="st-pills" halign={Gtk.Align.END} valign={Gtk.Align.CENTER} />) as Gtk.Box
    nav.add(pill("‹ Drives", false, () => { drive = null; status = ""; armed = ""; rebuild() }))
    nav.add(pill(busy ? "Checking…" : "Check now", false, () => runSyscheck([], "Checked."), !busy))
    const head = glassCard(`DRIVE  ${drive}   ·   CHECKED ${when.toUpperCase()}`,
      kvRow(`${human(freeable(mine))} can be freed`, nav,
        ...(status ? [<label name="st-status" label={status} xalign={0} wrap /> as Gtk.Widget] : [])))
    const cards: Gtk.Widget[] = []
    for (const g of SYSCHECK_CHECKS) {
      const its = mine.filter((i) => i.group === g.id)
      if (!its.length) continue
      const rowsW = its.map(itemRow)
      const cleanable = its.filter((i) => i.clean && !i.report_only)
      if (cleanable.length) {
        const kind = cleanable[0].clean!
        const total = freeable(cleanable)
        rowsW.push(kvRow(kind === "caches" ? "Delete these caches (they rebuild)" : "Prune unused images, rebuildable volumes, build cache",
          (<box name="st-pills" halign={Gtk.Align.END} valign={Gtk.Align.CENTER}>
            {pill(armed === kind ? `Confirm: free ${human(total)}` : "Clean", armed === kind,
              () => armed === kind ? runSyscheck(["clean", kind], "Done.") : (armed = kind, rebuild()), !busy)}
          </box>) as Gtk.Widget))
      }
      cards.push(glassCard(g.label + (its.some((i) => i.root) ? "   ·   needs root" : ""), ...rowsW))
    }
    if (!cards.length) cards.push(glassCard("", <label name="st-net-meta" xalign={0}
      label={checked ? "Nothing to clean on this drive." : "No report yet: press Check now."} /> as Gtk.Widget))

    const cfg = config()
    const checks = switchRow()
    for (const c of SYSCHECK_CHECKS) checks.add(switchCard(c.label, cfg.checks[c.id as keyof typeof cfg.checks], () => {
      saveConfig({ checks: { ...cfg.checks, [c.id]: !cfg.checks[c.id as keyof typeof cfg.checks] } }); rebuild()
    }))
    const notify = (<box name="st-pills" halign={Gtk.Align.END} valign={Gtk.Align.CENTER} />) as Gtk.Box
    for (const gb of NOTIFY_STEPS) notify.add(pill(gb ? `${gb} GB` : "Off", cfg.notify_gb === gb, () => { saveConfig({ notify_gb: gb }); rebuild() }, true, true))

    // settings first, then this drive's findings
    return [glassCard("CHECK AT LOGIN", checks, kvRow("Notify when more can be freed than", notify)),
      head, ...cards]
  }

  const rebuild = rebuilder(body, () => {
    const r = report()
    const items = r.items ?? []
    if (drive) for (const w of detail(items, r.checked)) body.add(w)
    else body.add(glassCard("FILESYSTEMS", diskList(items)))
  })

  function loadDisks() {
    execAsync(["df", "-B1", "--output=source,target,fstype,size,used,pcent",
      "-x", "tmpfs", "-x", "devtmpfs", "-x", "efivarfs", "-x", "overlay", "-x", "squashfs"])
      .then((o) => {
        const seen = new Set<string>()
        rows = o.trim().split("\n").slice(1).map((l) => l.trim().split(/\s+/))
          .filter((r) => r.length >= 6 && !seen.has(r[0]) && seen.add(r[0]))
        rebuild()
      })
      .catch((e) => print(`settings: df failed: ${e}`))
  }
  function start() { loadDisks() }
  openDrive = (mount) => { drive = mount; status = ""; armed = ""; rebuild() }
  return { widget: (<box vertical name="st-page">{body}</box>) as Gtk.Widget, start, stop: () => { drive = null; armed = "" } }
}

// ── Configs ──────────────────────────────────────────────────────────────────

const CONFIGS: [string, string][] = [
  ["Hyprland", "~/.config/hypr/hyprland.lua"],
  ["Keybindings", "~/.config/hypr/keybindings.lua"],
  ["Window rules", "~/.config/hypr/rules.lua"],
  ["Displays (generated)", "~/.config/hypr/custom/displays.lua"],
  ["Machine general", "~/.config/hypr/custom/general.lua"],
  ["Machine env", "~/.config/hypr/custom/env.lua"],
  ["Idle / lock", "~/.config/hypr/hypridle.conf"],
  ["AGS app", "~/.config/ags/app.tsx"],
  ["AGS styles", "~/.config/ags/theme.ts"],
  ["Foot terminal", "~/.config/foot/foot.ini"],
  ["Fish shell", "~/.config/fish/config.fish"],
  ["Neovim", "~/.config/nvim/init.lua"],
  ["Dunst", "~/.config/dunst/dunstrc"],
]

function ConfigsPage() {
  const list = (<box vertical />) as Gtk.Box
  const expand = (p: string) => p.replace(/^~/, HOME)
  const rebuild = rebuilder(list, () => {
    for (const [label, path] of CONFIGS) {
      if (!GLib.file_test(expand(path), GLib.FileTest.EXISTS)) continue
      list.add(
        <button name="st-row-btn" tooltipText={`Open in nvim`}
          onClicked={() => { GLib.spawn_async(null, ["foot", "-e", "nvim", expand(path)], null, GLib.SpawnFlags.SEARCH_PATH, null); setSettingsVisible(false) }}>
          <box>
            <label name="st-row-icon" label={"\u{f0219}"} />
            <label label={label} xalign={0} hexpand />
            <label name="st-net-meta" label={path} />
          </box>
        </button> as Gtk.Widget)
    }
  })
  return { widget: (<box vertical name="st-page">{glassCard("CONFIG FILES", list)}</box>) as Gtk.Widget, start: rebuild, stop: () => {} }
}

// Herald (notifications): the look of the cards (follow the colour theme, or one look
// whatever the theme), sounds, pause, and a sample of each level to try them.
function NotificationsPage() {
  const body = (<box vertical />) as Gtk.Box
  const LOOKS: [NotifyLook, string][] = [["theme", "Follow Theme"], ["stained", "Stained Glass"], ["kitt", "K.I.T.T."], ["sigil", "Leviathan"]]
  const SAMPLES: [string, string[], string, string][] = [
    ["Low", ["-u", "low"], "Low", "A quiet note, like a saved screenshot."],
    ["Normal", [], "Normal", "An ordinary notification."],
    ["Reminder", ["-c", "reminder", "-i", "x-office-calendar"], "Up next", "A reminder: something to do now."],
    ["Deadline", ["-c", "deadline"], "Deadline", "A date that cannot move."],
  ]
  const sample = (args: string[], title: string, text: string) =>
    GLib.spawn_async(null, ["notify-send", "-a", "Settings", ...args, "--", title, text], null, GLib.SpawnFlags.SEARCH_PATH, null)
  // The volume slider is moved without rebuilding the page (a rebuild would take
  // the slider from under the pointer): it is saved once the hand rests, and the
  // normal sound is played at the new volume to hear it.
  const shape = () => JSON.stringify({ ...notifyConfig.get(), volume: 0 })   // all but the volume
  const percent = (v: number) => `${Math.round(v * 100)}%`
  let built = "", volScale: Gtk.Scale | null = null, volLabel: Gtk.Label | null = null, volTimer = 0, syncing = false
  const volumeRow = (cfg: { volume: number }) => {
    const row = (<box name="st-slider-row" />) as Gtk.Box
    row.add(<label name="st-slider-label" label="VOLUME" xalign={0} /> as Gtk.Widget)
    volLabel = (<label name="st-kv-val" label={percent(cfg.volume)} widthChars={5} xalign={1} />) as Gtk.Label
    volScale = slider(cfg.volume, 1, (v) => {
      volLabel?.set_label(percent(v))
      if (syncing) return
      if (volTimer) GLib.source_remove(volTimer)
      volTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
        volTimer = 0
        setNotifyConfig({ volume: v })
        playSound(levelSound("normal", themeLook()))
        return GLib.SOURCE_REMOVE
      })
    })
    row.add(volScale)
    row.add(volLabel)
    return row
  }
  const changed = () => {
    if (shape() !== built) return rebuild()
    const v = notifyConfig.get().volume   // only the volume moved (here, or by `ags request notify-volume`)
    if (volScale && !volTimer && Math.abs(volScale.get_value() - v) > 0.011) { syncing = true; volScale.set_value(v); syncing = false }
  }
  const rebuild = rebuilder(body, () => {
    const cfg = notifyConfig.get()
    built = shape()
    const looks = (<box name="st-pills" halign={Gtk.Align.END} />) as Gtk.Box
    for (const [id, label] of LOOKS) looks.add(pill(label, cfg.look === id, () => setNotifyConfig({ look: id }), true, true))
    const row = switchRow()
    row.add(switchCard("SOUNDS", cfg.sounds, () => setNotifyConfig({ sounds: !cfg.sounds }), "A short sound when a card appears; low cards are silent"))
    row.add(switchCard("PAUSE", notifyPaused.get(), () => setNotifyPaused(!notifyPaused.get()), "Hold new cards until resumed; a deadline still shows"))
    const samples = (<box name="st-pills" halign={Gtk.Align.END} />) as Gtk.Box
    for (const [label, args, title, text] of SAMPLES) samples.add(pill(label, false, () => sample(args, title, text)))
    const centre = (<box name="st-pills" halign={Gtk.Align.END} />) as Gtk.Box
    centre.add(pill("Open", false, () => { setSettingsVisible(false); setCenterVisible(true) }))
    // Size: a multiple of what the screen itself gives a card, shown as it comes out here.
    const sizes = (<box name="st-pills" halign={Gtk.Align.END} />) as Gtk.Box
    for (const [s, label] of NOTIFY_SIZES) sizes.add(pill(label, cfg.size === s, () => setNotifyConfig({ size: s })))
    const k = cardScale()
    const comes = `${Math.round(CARD_WIDTH * k)} \u00d7 ${Math.round(CARD_HEIGHT * k)} on this screen`
    body.add(glassCard("LOOK", kvRow("Cards are drawn as", looks), kvRow(`Card size (${comes})`, sizes)))
    body.add(glassCard("BEHAVIOUR", row, volumeRow(cfg)))
    // The clip the stained glass look sings for each level: step through the
    // clips in assets/sounds (and the system's sound), and hear the one chosen.
    const choices = chantChoices()
    const said = (name: string) => name === "system" ? "System sound" : name.replace(/\.oga$/, "").replace(/-/g, " ")
    const soundRow = (which: "chant" | "kitt") => (level: ChantLevel) => {
      const look = lookFor(which === "chant" ? "stained" : "kitt")
      const at = Math.max(0, choices.indexOf(cfg[which][level]))
      const step = (by: number) => {
        const name = choices[(at + by + choices.length) % choices.length]
        setNotifyConfig({ [which]: { ...cfg[which], [level]: name } })
        playSound(levelSound(level, look))
      }
      const pick = (<box name="st-pills" halign={Gtk.Align.END} />) as Gtk.Box
      pick.add(pill("\u2039", false, () => step(-1), choices.length > 1, true))
      pick.add(<label name="st-kv-val" label={said(cfg[which][level])} widthChars={24} xalign={0.5} /> as Gtk.Widget)
      pick.add(pill("\u203a", false, () => step(1), choices.length > 1, true))
      pick.add(pill("Play", false, () => playSound(levelSound(level, look))))
      return kvRow(level[0].toUpperCase() + level.slice(1), pick)
    }
    body.add(glassCard("STAINED GLASS SOUNDS", ...CHANT_LEVELS.map(soundRow("chant"))))
    body.add(glassCard("K.I.T.T. SOUNDS", ...CHANT_LEVELS.map(soundRow("kitt"))))
    body.add(glassCard("TRY IT", kvRow("Send a sample", samples), kvRow("Clerestory (SUPER+U)", centre)))
  })
  let unsubs: (() => void)[] = []
  return {
    widget: (<box vertical name="st-page">{body}</box>) as Gtk.Widget,
    start: () => { rebuild(); unsubs = [notifyConfig.subscribe(changed), notifyPaused.subscribe(rebuild)] },
    stop: () => {
      unsubs.forEach((u) => u()); unsubs = []
      if (volTimer) { GLib.source_remove(volTimer); volTimer = 0; if (volScale) setNotifyConfig({ volume: volScale.get_value() }) }
    },
  }
}

// Colour themes (~/.config/themes/*.json). Moved here from the wallpaper
// carousel, which now uses its chip row for category filters.
// Spaces -> no-break spaces: a label with a space got a two-line height on
// its first layout and sat taller than its neighbours.
const nb = (t: string) => t.replace(/ /g, "\u00a0")

function ThemePage() {
  const list = (<box vertical />) as Gtk.Box
  // A strip of the theme's colours, drawn (per-theme colours can't be static CSS).
  const strip = (cols: string[]) => {
    const da = new Gtk.DrawingArea()
    da.set_size_request(-1, px(40))
    da.connect("draw", (_w: any, cr: any) => {
      const W = da.get_allocated_width(), H = da.get_allocated_height(), r = px(6)
      cr.newSubPath()
      cr.arc(W - r, r, r, -Math.PI / 2, 0); cr.arc(W - r, H - r, r, 0, Math.PI / 2)
      cr.arc(r, H - r, r, Math.PI / 2, Math.PI); cr.arc(r, r, r, Math.PI, 1.5 * Math.PI)
      cr.closePath(); cr.clip()
      cols.forEach((c, i) => {
        const rgba = new Gdk.RGBA(); rgba.parse(c)
        cr.setSourceRGBA(rgba.red, rgba.green, rgba.blue, 1)
        cr.rectangle((W * i) / cols.length, 0, W / cols.length + 1, H); cr.fill()
      })
      return false
    })
    da.show()
    return da
  }
  const rebuild = rebuilder(list, () => {
    const cur = currentTheme.get()
    const themes = listThemes()
    for (let i = 0; i < themes.length; i += 5) {
      const row = (<box name="st-theme-row" homogeneous />) as Gtk.Box
      for (const t of themes.slice(i, i + 5)) {
        const c = t.colors
        row.add(
          <button name="st-theme-tile" class={t.name === cur ? "active" : ""} onClicked={() => switchTheme(t.name)}>
            <box vertical>
              {strip([c.bg_dark, c.bg_lighter, c.accent, c.fg, c.red])}
              <label name="st-theme-name" label={nb(t.displayName)} xalign={0} />
            </box>
          </button> as Gtk.Widget)
      }
      list.add(row)
    }
  })
  // ── Keyboard ──
  // Which theme's keyboard look to light the board with. "Follow" = the colour
  // theme's own; anything else is kept in KEYBOARD_THEME_FILE, which
  // keyboard-lights / keyboard-reactive / kitt all read (keyboard_theme()).
  const kbList = (<box vertical />) as Gtk.Box
  const kbMsg = (<label name="st-layout-hint" xalign={0} label="" />) as Gtk.Label
  const say = (text: string) => { kbMsg.label = text; kbMsg.set_visible(!!text) }
  const kbOverride = () => (readText(KEYBOARD_THEME_FILE) || "").trim()
  const kbColours = (name: string): string[] => {
    try {
      const t = JSON.parse(readText(`${THEMES_DIR}/${name}.json`))
      const c = t.colors ?? {}, look = t.look ?? {}
      const style = look.keyboardStyle ?? "theme"
      if (style === "drpepper") return ["#C01010", "#C01010", "#C01010", c.accent]
      if (style === "translucent")
        return [look.keyboardColor ?? c.accent, look.keyboardColor ?? c.accent, look.keyboardColor ?? c.accent,
          look.keyboardHighlight ?? c.green_bright ?? c.fg_bright]
      return [c.accent, c.red, c.blue, c.magenta]
    } catch { return ["#000000"] }
  }
  function setKeyboardTheme(name: string) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(KEYBOARD_THEME_FILE), 0o755)
    writeFile(KEYBOARD_THEME_FILE, name)
    rebuildKb(); buildBar()
    say("")
    execAsync(["python3", `${THEMES_DIR}/keyboard-apply.py`, currentTheme.get()])
      .catch((e) => say(`Could not light the keyboard: ${String(e).split("\n").pop()}`))
  }
  const rebuildKb = rebuilder(kbList, () => {
    const over = kbOverride()
    const themes = listThemes()
    const valid = over && themes.some((t) => t.name === over)
    const entries = [{ name: "", label: "Follow theme", cols: kbColours(currentTheme.get()) },
      ...themes.map((t) => ({ name: t.name, label: t.displayName, cols: kbColours(t.name) }))]
    for (let i = 0; i < entries.length; i += 5) {
      const row = (<box name="st-theme-row" homogeneous />) as Gtk.Box
      for (const e of entries.slice(i, i + 5)) {
        const active = valid ? e.name === over : e.name === ""
        row.add(
          <button name="st-theme-tile" class={active ? "active" : ""} onClicked={() => setKeyboardTheme(e.name)}>
            <box vertical>
              {strip(e.cols)}
              <label name="st-theme-name" label={nb(e.label)} xalign={0} />
            </box>
          </button> as Gtk.Widget)
      }
      // keep the last row's tiles the same width as the full rows
      for (let k = entries.slice(i, i + 5).length; k < 5; k++) row.add(<box /> as Gtk.Widget)
      kbList.add(row)
    }
  })

  // ── Front light bar ──
  // The state lives with the root helper (system/usr/local/bin/omen-lightbar),
  // which re-applies it at boot and after resume; the two oneshot units are
  // what the polkit rule (50-omen-lightbar.rules) lets this session start.
  const barRow = switchRow()
  let barMode = ""
  let barBusy = false
  const buildBar = rebuilder(barRow, () => {
    const on = barMode === "on"
    if (caps.lightbar) barRow.add(switchCard("FRONT LIGHT_FALLBACK", on, barBusy ? null : () => setBarMode(on ? "off" : "on"), "The light bar on the front edge"))
    if (caps.keyboardRgb) {
      const over = kbOverride()
      const t = listThemes().find((t) => t.name === (over || currentTheme.get()))
      barRow.add(switchCard("KEYBOARD", false, null, "Pick below which theme's lighting the keyboard uses",
        over && t ? t.displayName : `Following ${t?.displayName ?? "theme"}`))
    }
  })
  function loadBarMode() {
    if (caps.lightbar) barMode = readText(LIGHTBAR_STATE_FILE).trim() === "on" ? "on" : "off"
    buildBar()
  }
  async function setBarMode(id: string) {
    if (id === barMode || barBusy) return
    barBusy = true
    buildBar()
    try {
      await execAsync(["systemctl", "--no-ask-password", "start", `omen-lightbar-${id}.service`])
      say("")
    } catch (e) {
      say(/authenticat|access denied|not authorized|not found/i.test(String(e)) ? POLKIT_HINT : `Could not switch: ${e}`)
    }
    barBusy = false
    loadBarMode()
  }

  const kbCard = caps.keyboardRgb || caps.lightbar
    ? glassCard("KEYBOARD & LIGHTS",
      barRow,
      caps.keyboardRgb ? kbList : <box /> as Gtk.Widget,
      kbMsg)
    : <box /> as Gtk.Widget

  let unsub: (() => void) | null = null
  return {
    widget: (<box vertical name="st-page">{glassCard("COLOUR THEMES", list)}{kbCard}</box>) as Gtk.Widget,
    start: () => {
      rebuild(); rebuildKb(); loadBarMode(); say(kbMsg.label)
      unsub = currentTheme.subscribe(() => { rebuild(); rebuildKb(); buildBar() })
    },
    stop: () => { unsub?.(); unsub = null },
  }
}

// ── Window ───────────────────────────────────────────────────────────────────

interface Page { widget: Gtk.Widget, start: () => void, stop: () => void, escape?: (k: number) => boolean }

function Settings() {
  const isOn = (id: string) => () => settingsVisible.get() && settingsPage.get() === id
  const pages: Record<string, Page> = {
    system: SystemPage(),
    power: PowerPage(),
    audio: AudioPage(),
    display: DisplayPage(),
    bar: BarStudioPage(),
    theme: ThemePage(),
    notifications: NotificationsPage(),
    network: NetworkPage(),
    bluetooth: BluetoothPage(isOn("bluetooth")),
    storage: StoragePage(),
    configs: ConfigsPage(),
    tutorials: TutorialsPage(),
  }

  const stack = new Gtk.Stack({ transition_type: Gtk.StackTransitionType.CROSSFADE, transition_duration: 150 })
  for (const p of PAGES) {
    const scroll = new Gtk.ScrolledWindow({
      hscrollbar_policy: Gtk.PolicyType.NEVER,
      vscrollbar_policy: Gtk.PolicyType.AUTOMATIC,
      hexpand: true, vexpand: true,
    })
    scroll.add(pages[p.id].widget)
    stack.add_named(scroll, p.id)
  }
  stack.show_all()

  const pageTitle = (<label name="st-page-title" label="" xalign={0} hexpand />) as Gtk.Label
  const clock = (<label name="st-clock" label="" valign={Gtk.Align.END} />) as Gtk.Label
  const nav = (<box name="st-tabs" vertical valign={Gtk.Align.CENTER} />) as Gtk.Box

  // Tab lengths. The shut length fits the longest label (PERFORMANCE) and the
  // column is held at the open length, so no tab sticks out past the others
  // and the column never changes width (which would shift the whole window,
  // since tabs and frame are centred together).
  const TAB_SHUT = 204, TAB_OPEN = 232
  nav.set_size_request(px(TAB_OPEN), -1)

  // A page tab: a flat arrow pointing at the frame; the open page's is longer
  // and filled with the accent.
  function tab(p: typeof PAGES[number], on: boolean): Gtk.Widget {
    const b = (
      <button name="st-tab" class={on ? "active" : ""} halign={Gtk.Align.START} onClicked={() => setSettingsPage(p.id)}>
        <label label={nb(p.label.toUpperCase())} xalign={1} hexpand />  {/* nb: a plain space made the tab taller until hovered */}
      </button>
    ) as Gtk.Button
    b.set_size_request(px(on ? TAB_OPEN : TAB_SHUT), px(38))
    b.connect("draw", (_w: any, cr: any) => {
      const W = b.get_allocated_width(), H = b.get_allocated_height(), tip = px(16)
      const shape = (i: number) => {
        cr.moveTo(i, i); cr.lineTo(W - tip - i * 0.4, i); cr.lineTo(W - i * 1.4, H / 2); cr.lineTo(W - tip - i * 0.4, H - i); cr.lineTo(i, H - i); cr.closePath()
      }
      shape(1)
      cr.setSourceRGBA(...(on ? rgbaOf(b, "st_accent", 1) : rgbaOf(b, "st_panel", 1)))
      cr.fillPreserve()
      const focus = b.has_visible_focus()
      cr.setSourceRGBA(...rgbaOf(b, "fg_bright", on || focus ? 0.9 : 0.24, LIGHT_FALLBACK))
      cr.setLineWidth(focus ? 3 : 2)
      cr.stroke()
      if (!on) { cr.rectangle(1, 1, px(4), H - 2); cr.setSourceRGBA(...rgbaOf(b, "st_accent", 0.55)); cr.fill() }
      return false
    })
    return b
  }

  const buildNav = rebuilder(nav, () => {
    const cur = settingsPage.get()
    for (const p of PAGES) nav.add(tab(p, p.id === cur))
  })

  let current = ""
  function show() {
    const id = PAGES.some((p) => p.id === settingsPage.get()) ? settingsPage.get() : "system"
    if (current && current !== id) pages[current].stop()
    if (current !== id) pane = "nav"
    current = id
    stack.set_visible_child_name(id)
    const gothic = glassGothic()
    const name = PAGES.find((p) => p.id === id)!.label
    pageTitle.set_label(gothic ? name : name.toUpperCase())
    const tc = pageTitle.get_style_context()
    if (gothic) tc.add_class("gothic"); else tc.remove_class("gothic")
    if (glassSigil()) tc.add_class("sigil"); else tc.remove_class("sigil")
    buildNav()
    if (pane === "nav") focusNav()
    pages[id].start()
  }

  // ── Keyboard navigation ────────────────────────────────────────────────────
  // Two panes: the page list ("nav") and the showing page ("content"). Inside a
  // page, hjkl move between controls by where they sit on screen (vimNav.ts).
  let pane: "nav" | "content" = "nav"
  let gAt = 0

  const pageRoot = () => pages[current]?.widget ?? null
  const pageScroll = () => stack.get_visible_child() as Gtk.ScrolledWindow | null
  const focusOf = (): Gtk.Widget | null => {
    const top = overlay.get_toplevel() as any
    return top?.get_focus ? top.get_focus() : null
  }

  const pageStep = () => pageScroll()?.get_vadjustment()?.get_page_size() ?? 0
  const contentNav = spatialNav(pageRoot, {
    scroller: pageScroll,
    // h past the first control goes back to the page list
    onEdge: (k) => { if (k !== Gdk.KEY_h) return false; focusNav(); return true },
  })
  const focusContent = (first = false) => {
    if (first) contentNav.reset()
    if (contentNav.focusNearest()) pane = "content"
  }

  function focusNav() {
    pane = "nav"
    const i = PAGES.findIndex((p) => p.id === (current || settingsPage.get()))
    const btn = nav.get_children()[Math.max(0, i)]
    btn?.grab_focus()
    markFocusCard(btn ?? null)
  }

  // A page rebuilt its list (poll, signal) and the focused control went with
  // it: land on whatever now sits where the focus was.
  onRebuilt = (box) => {
    if (box === nav || pane !== "content" || !settingsVisible.get()) return
    GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
      const f = focusOf()
      const root = pageRoot()
      if (pane === "content" && settingsVisible.get() && root && !(f && f.is_ancestor(root))) focusContent()
      return GLib.SOURCE_REMOVE
    })
  }

  function navKey(k: number): boolean {
    const i = PAGES.findIndex((p) => p.id === current)
    const go = (n: number) => { setSettingsPage(PAGES[Math.max(0, Math.min(PAGES.length - 1, n))].id); focusNav() }
    switch (k) {
      case Gdk.KEY_j: go(i + 1); return true
      case Gdk.KEY_k: go(i - 1); return true
      case Gdk.KEY_g: go(0); return true
      case Gdk.KEY_G: go(PAGES.length - 1); return true
      case Gdk.KEY_h: case Gdk.KEY_H: case Gdk.KEY_BackSpace: focusNav(); return true
      case Gdk.KEY_l: case Gdk.KEY_Return: case Gdk.KEY_KP_Enter: case Gdk.KEY_space:
        focusContent(true)
        return true
    }
    return false
  }

  function contentKey(k: number, focus: Gtk.Widget | null): boolean {
    if (k === Gdk.KEY_H || k === Gdk.KEY_BackSpace) { focusNav(); return true }
    return contentNav.key(k, focus)
  }

  let clockTimer = 0
  const tickClock = () => { clock.set_label(GLib.DateTime.new_now_local().format("%H:%M:%S") ?? ""); return GLib.SOURCE_CONTINUE }
  settingsVisible.subscribe(() => {
    if (settingsVisible.get()) {
      show()
      tickClock()
      if (!clockTimer) clockTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, tickClock)
    } else {
      if (current) pages[current].stop()
      current = ""
      pane = "nav"
      contentNav.reset()
      if (clockTimer) { GLib.source_remove(clockTimer); clockTimer = 0 }
    }
  })
  settingsPage.subscribe(() => { if (settingsVisible.get()) show() })

  // The frame: thin lines, cut corners, a diamond in each corner and a small
  // pointed crest top and bottom. Drawn, because CSS cannot cut a corner.
  const overlay = new Gtk.Overlay()
  const frame = (
    <box name="st-frame" vertical>
      <box name="st-header">
        {pageTitle}
        <label name="st-title" label="SETTINGS" valign={Gtk.Align.END} />
        {clock}
      </box>
      <box name="st-content" hexpand vexpand>{stack}</box>
    </box>
  ) as Gtk.Box
  frame.connect("draw", (_w: any, cr: any) => {
    const W = frame.get_allocated_width(), H = frame.get_allocated_height()
    const cut = px(28), m = px(18)
    const path = (i: number, c: number) => {
      cr.moveTo(i + c, i); cr.lineTo(W - i - c, i); cr.lineTo(W - i, i + c); cr.lineTo(W - i, H - i - c)
      cr.lineTo(W - i - c, H - i); cr.lineTo(i + c, H - i); cr.lineTo(i, H - i - c); cr.lineTo(i, i + c); cr.closePath()
    }
    path(m, cut)
    cr.setSourceRGBA(...rgbaOf(frame, "st_frame", 1)); cr.fillPreserve()
    cr.setSourceRGBA(...rgbaOf(frame, "bg_dark", 1)); cr.setLineWidth(px(10)); cr.strokePreserve()
    cr.setSourceRGBA(...rgbaOf(frame, "fg_bright", 0.46, LIGHT_FALLBACK)); cr.setLineWidth(2); cr.stroke()
    path(m + px(8), cut - px(4))
    cr.setSourceRGBA(...rgbaOf(frame, "fg_bright", 0.2, LIGHT_FALLBACK)); cr.setLineWidth(1); cr.stroke()
    const accent = rgbaOf(frame, "st_accent", 1)
    const d = px(7), o = m + cut / 2
    for (const [x, y] of [[o, o], [W - o, o], [o, H - o], [W - o, H - o]]) {
      cr.moveTo(x, y - d); cr.lineTo(x + d, y); cr.lineTo(x, y + d); cr.lineTo(x - d, y); cr.closePath()
      cr.setSourceRGBA(...accent); cr.fill()
    }
    for (const [y, s] of [[m, 1], [H - m, -1]]) {
      const x = W / 2
      cr.moveTo(x - px(70), y); cr.lineTo(x - px(14), y); cr.lineTo(x, y - px(16) * s); cr.lineTo(x + px(14), y); cr.lineTo(x + px(70), y)
      cr.lineTo(x + px(50), y + px(10) * s); cr.lineTo(x - px(50), y + px(10) * s); cr.closePath()
      cr.setSourceRGBA(...rgbaOf(frame, "st_frame", 1)); cr.fillPreserve()
      cr.setSourceRGBA(...rgbaOf(frame, "fg_bright", 0.46, LIGHT_FALLBACK)); cr.setLineWidth(2); cr.stroke()
      cr.moveTo(x, y - px(6) * s); cr.lineTo(x + px(6), y + px(1) * s); cr.lineTo(x, y + px(8) * s); cr.lineTo(x - px(6), y + px(1) * s); cr.closePath()
      cr.setSourceRGBA(...accent); cr.fill()
    }
    return false
  })
  overlay.add((<box>{nav}{frame}</box>) as Gtk.Widget)
  overlay.set_halign(Gtk.Align.CENTER)
  overlay.set_valign(Gtk.Align.CENTER)
  overlay.set_hexpand(true)
  overlay.set_vexpand(true)
  overlay.show_all()

  const key = (keyval: number, state = 0) => {
    const focus = focusOf()
    if (keyval === Gdk.KEY_Escape) {
      if (pages[current]?.escape?.(keyval)) return true
      if (focus && isTyping(focus)) {
        // leave the text field, stay in the window
        focusContent()
        if (pane !== "content") focusNav()
        return true
      }
      setSettingsVisible(false)
      return true
    }
    if (focus && isTyping(focus)) return false
    const M = Gdk.ModifierType
    if (state & (M.MOD1_MASK | M.SUPER_MASK | M.MOD4_MASK)) return false
    if (state & M.CONTROL_MASK) {
      if (keyval === Gdk.KEY_d) { contentNav.scrollBy(pageStep() / 2); return true }
      if (keyval === Gdk.KEY_u) { contentNav.scrollBy(-pageStep() / 2); return true }
      return false
    }
    let k = ARROWS[keyval] ?? keyval
    if (k === Gdk.KEY_q) { setSettingsVisible(false); return true }
    // gg: the second g within 600 ms goes to the top
    if (k === Gdk.KEY_g) {
      const now = GLib.get_monotonic_time()
      if (now - gAt > 600_000) { gAt = now; return true }
      gAt = 0
    } else gAt = 0

    const top = overlay.get_toplevel() as any
    top?.set_focus_visible?.(true)
    const root = pageRoot()
    if (focus && focus.is_ancestor(nav)) pane = "nav"
    else if (focus && root && focus.is_ancestor(root)) pane = "content"
    return pane === "nav" ? navKey(k) : contentKey(k, focus)
  }
  // Card highlight follows whatever holds focus after each key (hjkl, Tab, …)
  // and once the window has opened.
  const markSoon = () => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => { markFocusCard(focusOf()); return GLib.SOURCE_REMOVE })
  settingsVisible.subscribe(() => { if (settingsVisible.get()) { markSoon(); GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => { markFocusCard(focusOf()); return GLib.SOURCE_REMOVE }) } })
  const keyAndMark = (k: number, st: number) => { const r = key(k, st); markSoon(); return r }
  return { widget: overlay as Gtk.Widget, key: keyAndMark }
}

export default function SettingsWindow(gdkMonitor: number | any) {
  const { TOP, LEFT, BOTTOM, RIGHT } = Astal.WindowAnchor
  const ui = Settings()
  return (
    <window
      name="settings"
      namespace="settings"
      visible={settingsVisible}
      monitor={gdkMonitor}
      anchor={TOP | LEFT | BOTTOM | RIGHT}
      exclusivity={Astal.Exclusivity.IGNORE}
      keymode={Astal.Keymode.EXCLUSIVE}
      application={app}
      layer={Astal.Layer.OVERLAY}
      onKeyPressEvent={(_, event) => ui.key(event.get_keyval()[1], event.get_state()[1])}
      $={(self: Gtk.Window) => trackFocusCards(self)}
    >
      <eventbox name="st-overlay" expand hexpand vexpand
        onButtonPressEvent={(self, event) => {
          // click on the dimmed backdrop (outside the frame) closes
          const [, ex, ey] = event.get_coords()
          const a = ui.widget.get_allocation()
          if (ex < a.x || ey < a.y || ex > a.x + a.width || ey > a.y + a.height) { setSettingsVisible(false); return true }
          return false
        }}>
        <box>{ui.widget}</box>
      </eventbox>
    </window>
  )
}
