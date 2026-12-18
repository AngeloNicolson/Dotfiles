import { createState } from "ags"
import { execAsync } from "ags/process"
import { writeFile, readFile } from "ags/file"
import { type Accessor } from "gnim"
import GLib from "gi://GLib"
import caps from "../capabilities"
import { readText } from "../fsutil"
import Gtk from "gi://Gtk"

const TEMP_MIN = 2500
const TEMP_MAX = 6500
const GAMMA_MIN = 0.5
const GAMMA_MAX = 1.5
const RGB_MIN = 0.5
const RGB_MAX = 1.0
const CAP_MIN = 0.3
const CAP_MAX = 1.0

// Machine-local state lives in the XDG state dir, not the (git-tracked) config dir.
const STATE_DIR = GLib.get_user_state_dir() + "/ags"
const CONF_PATH = STATE_DIR + "/display-eq.json"
const LEGACY_CONF_PATH = GLib.get_home_dir() + "/.config/ags/display-eq.json"
GLib.mkdir_with_parents(STATE_DIR, 0o755)
const SHADER_PATH = GLib.get_home_dir() + "/.config/hypr/shaders/rgb-tint.glsl"

const COLOR_PROFILES: Record<string, { label: string, temp: number, gamma: number, rgb: [number, number, number], cap: number }> = {
  default: { label: "DEF",  temp: 6500, gamma: 1.0, rgb: [1.0, 1.0, 1.0], cap: 1.0 },
  warm:    { label: "WARM", temp: 4500, gamma: 1.0, rgb: [1.0, 1.0, 1.0], cap: 1.0 },
  night:   { label: "NITE", temp: 3500, gamma: 0.9, rgb: [1.0, 0.9, 0.8], cap: 0.7 },
  vivid:   { label: "VIVD", temp: 6500, gamma: 1.2, rgb: [1.0, 1.0, 1.0], cap: 1.0 },
}

const [relayAvailable, setRelayAvailable] = createState(false)
const [temperature, setTemperature] = createState(6500)
const [gamma, setGamma] = createState(1.0)
const [rgbR, setRgbR] = createState(1.0)
const [rgbG, setRgbG] = createState(1.0)
const [rgbB, setRgbB] = createState(1.0)
const [whiteCap, setWhiteCap] = createState(1.0)
export const [activeProfile, setActiveProfile] = createState("default")

// Load saved settings
try {
  let saved = ""
  try { saved = readFile(CONF_PATH) || "" } catch {}
  if (!saved) { try { saved = readFile(LEGACY_CONF_PATH) || "" } catch {} }
  if (saved) {
    const parsed = JSON.parse(saved)
    if (parsed.temperature) setTemperature(parsed.temperature)
    if (parsed.gamma) setGamma(parsed.gamma)
    if (parsed.profile) setActiveProfile(parsed.profile)
    if (parsed.rgb) {
      setRgbR(parsed.rgb[0] ?? 1.0)
      setRgbG(parsed.rgb[1] ?? 1.0)
      setRgbB(parsed.rgb[2] ?? 1.0)
    }
    if (parsed.cap != null) setWhiteCap(parsed.cap)
  }
} catch {}

function ensureRelay() {
  execAsync(["busctl", "--user", "status", "rs.wl-gammarelay"])
    .then(() => {
      setRelayAvailable(true)
      const temp = temperature.get()
      const gam = gamma.get()
      if (temp !== 6500) applyTemp(temp)
      if (gam !== 1.0) applyGamma(gam)
    })
    .catch(() => {
      execAsync(["which", "wl-gammarelay-rs"])
        .then(() => {
          execAsync(["bash", "-c", "wl-gammarelay-rs &"]).catch(() => {})
          GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            execAsync(["busctl", "--user", "status", "rs.wl-gammarelay"])
              .then(() => {
                setRelayAvailable(true)
                const temp = temperature.get()
                const gam = gamma.get()
                if (temp !== 6500) applyTemp(temp)
                if (gam !== 1.0) applyGamma(gam)
              })
              .catch(() => setRelayAvailable(false))
            return GLib.SOURCE_REMOVE
          })
        })
        .catch(() => setRelayAvailable(false))
    })
}
ensureRelay()

// Apply saved shader on startup
{
  const r = rgbR.get(), g = rgbG.get(), b = rgbB.get(), cap = whiteCap.get()
  if (r < 0.99 || g < 0.99 || b < 0.99 || cap < 0.99) applyShader(r, g, b, cap)
}

function applyTemp(kelvin: number) {
  execAsync(["busctl", "--user", "set-property", "rs.wl-gammarelay", "/", "rs.wl.gammarelay", "Temperature", "q", String(Math.round(kelvin))]).catch(() => {})
}
function applyGamma(value: number) {
  execAsync(["busctl", "--user", "set-property", "rs.wl-gammarelay", "/", "rs.wl.gammarelay", "Gamma", "d", String(value.toFixed(2))]).catch(() => {})
}
function applyShader(r: number, g: number, b: number, cap: number) {
  if (r >= 0.99 && g >= 0.99 && b >= 0.99 && cap >= 0.99) {
    execAsync(["hyprshade", "off"]).catch(() => {})
    return
  }
  const shader = `#version 300 es
precision highp float;

in vec2 v_texcoord;
uniform sampler2D tex;
out vec4 fragColor;

const vec3 RGB_TINT = vec3(${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)});
const float WHITE_CAP = ${cap.toFixed(3)};

void main() {
    vec4 c = texture(tex, v_texcoord);
    c.rgb *= RGB_TINT;
    c.rgb = min(c.rgb, vec3(WHITE_CAP));
    fragColor = c;
}
`
  try {
    writeFile(SHADER_PATH, shader)
    execAsync(["hyprshade", "on", SHADER_PATH]).catch(() => {})
  } catch {}
}

let persistTimer: number | null = null
function persistSettings() {
  if (persistTimer) GLib.source_remove(persistTimer)
  persistTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
    persistTimer = null
    try {
      writeFile(CONF_PATH, JSON.stringify({
        temperature: temperature.get(),
        gamma: gamma.get(),
        rgb: [rgbR.get(), rgbG.get(), rgbB.get()],
        cap: whiteCap.get(),
        profile: activeProfile.get(),
      }))
    } catch {}
    return GLib.SOURCE_REMOVE
  })
}

function detectProfile() {
  const t = temperature.get(), g = gamma.get()
  const r = rgbR.get(), gv = rgbG.get(), b = rgbB.get(), cap = whiteCap.get()
  const match = Object.entries(COLOR_PROFILES).find(([_, p]) =>
    Math.abs(p.temp - t) < 50 && Math.abs(p.gamma - g) < 0.05 &&
    Math.abs(p.rgb[0] - r) < 0.03 && Math.abs(p.rgb[1] - gv) < 0.03 && Math.abs(p.rgb[2] - b) < 0.03 &&
    Math.abs(p.cap - cap) < 0.03
  )
  setActiveProfile(match ? match[0] : "")
}

function setTemp(kelvin: number) {
  const clamped = Math.max(TEMP_MIN, Math.min(TEMP_MAX, Math.round(kelvin)))
  setTemperature(clamped)
  applyTemp(clamped)
  detectProfile()
  persistSettings()
}
function setGam(value: number) {
  const clamped = Math.max(GAMMA_MIN, Math.min(GAMMA_MAX, Math.round(value * 100) / 100))
  setGamma(clamped)
  applyGamma(clamped)
  detectProfile()
  persistSettings()
}
function setRChannel(value: number) {
  const v = Math.max(RGB_MIN, Math.min(RGB_MAX, Math.round(value * 100) / 100))
  setRgbR(v)
  applyShader(v, rgbG.get(), rgbB.get(), whiteCap.get())
  detectProfile()
  persistSettings()
}
function setGChannel(value: number) {
  const v = Math.max(RGB_MIN, Math.min(RGB_MAX, Math.round(value * 100) / 100))
  setRgbG(v)
  applyShader(rgbR.get(), v, rgbB.get(), whiteCap.get())
  detectProfile()
  persistSettings()
}
function setBChannel(value: number) {
  const v = Math.max(RGB_MIN, Math.min(RGB_MAX, Math.round(value * 100) / 100))
  setRgbB(v)
  applyShader(rgbR.get(), rgbG.get(), v, whiteCap.get())
  detectProfile()
  persistSettings()
}
function setCapValue(value: number) {
  const v = Math.max(CAP_MIN, Math.min(CAP_MAX, Math.round(value * 100) / 100))
  setWhiteCap(v)
  applyShader(rgbR.get(), rgbG.get(), rgbB.get(), v)
  detectProfile()
  persistSettings()
}

export function applyProfile(key: string) {
  const p = COLOR_PROFILES[key]
  if (!p) return
  setTemperature(p.temp); setGamma(p.gamma)
  setRgbR(p.rgb[0]); setRgbG(p.rgb[1]); setRgbB(p.rgb[2])
  setActiveProfile(key)
  setWhiteCap(p.cap)
  applyTemp(p.temp); applyGamma(p.gamma)
  applyShader(p.rgb[0], p.rgb[1], p.rgb[2], p.cap)
  persistSettings()
}

// Panel brightness, read straight from sysfs. Polled only while the Colour
// controls are on screen (brightness keys change it behind our back).
const [brightness, setBrightnessState] = createState(1)
function readBrightness() {
  if (!caps.backlight) return
  const cur = parseInt(readText(`${caps.backlight}/brightness`))
  const max = parseInt(readText(`${caps.backlight}/max_brightness`))
  if (max > 0 && Number.isFinite(cur)) setBrightnessState(cur / max)
}
function setBrightness(val: number) {
  if (!caps.backlight) return
  const dev = caps.backlight.split("/").pop()!
  execAsync(["brightnessctl", "-d", dev, "set", `${Math.round(val * 100)}%`]).catch(() => {})
}

// ── Settings → Display → Colour: glass cards with slider rows.
export function ColourSettings(): Gtk.Widget {
  const card = (title: string, ...kids: Gtk.Widget[]) => {
    const c = (<box name="st-card" vertical><label name="st-card-title" label={title} xalign={0} /></box>) as Gtk.Box
    kids.forEach((k) => c.add(k))
    return c as Gtk.Widget
  }
  const row = (label: string, min: number, max: number, step: number, state: Accessor<number>, set: (v: number) => void,
               fmt: (v: number) => string, disabled?: Accessor<boolean>, tip = "") => {
    const scale = new Gtk.Scale({
      orientation: Gtk.Orientation.HORIZONTAL,
      adjustment: new Gtk.Adjustment({ lower: min, upper: max, step_increment: step, page_increment: step * 5 }),
      draw_value: false, hexpand: true, visible: true,
    })
    scale.set_name("st-slider")
    const value = (<label name="deq-value" label={fmt(state.get())} xalign={1} />) as Gtk.Label
    let syncing = false
    scale.set_value(state.get())
    scale.connect("value-changed", () => { value.set_label(fmt(scale.get_value())); if (!syncing) set(scale.get_value()) })
    state.subscribe(() => {
      const v = state.get()
      if (Math.abs(scale.get_value() - v) < step / 2) return
      syncing = true; scale.set_value(v); value.set_label(fmt(v)); syncing = false
    })
    const r = (
      <box name="st-slider-row" tooltipText={tip}>
        <label name="st-slider-label" label={label} xalign={0} />
        {scale}
        {value}
      </box>
    ) as Gtk.Widget
    if (disabled) { const upd = () => r.set_sensitive(!disabled.get()); upd(); disabled.subscribe(upd) }
    return r
  }

  const pills = (<box name="st-pills" halign={Gtk.Align.END} />) as Gtk.Box
  const buildPills = () => {
    pills.get_children().forEach((c) => c.destroy())
    const cur = activeProfile.get()
    for (const [key, p] of Object.entries(COLOR_PROFILES)) {
      const names: Record<string, string> = { default: "Default", warm: "Warm", night: "Night", vivid: "Vivid" }
      const b = new Gtk.Button({ visible: true })
      b.set_name("st-pill")
      if (key === cur) b.get_style_context().add_class("active")
      b.add(new Gtk.Label({ label: names[key] ?? p.label, visible: true }))
      b.connect("clicked", () => applyProfile(key))
      pills.add(b)
    }
  }
  buildPills()
  activeProfile.subscribe(buildPills)

  const noRelay = relayAvailable.as((a) => !a)
  const relayTip = "Needs hyprsunset running"
  const pct = (v: number) => `${Math.round(v * 100)}%`
  const widget = (
    <box vertical name="st-colour">
      {card("PRESET",
        <box name="st-kv"><label name="st-kv-key" label="Profile" xalign={0} hexpand />{pills}</box> as Gtk.Widget)}
      {card("SCREEN",
        row("Brightness", 0, 1, 0.01, brightness, setBrightness, pct),
        row("Temperature", TEMP_MIN, TEMP_MAX, 50, temperature, setTemp, (v) => `${Math.round(v / 50) * 50} K`, noRelay, relayTip),
        row("Gamma", GAMMA_MIN, GAMMA_MAX, 0.01, gamma, setGam, (v) => v.toFixed(2), noRelay, relayTip),
        row("White cap", CAP_MIN, CAP_MAX, 0.01, whiteCap, setCapValue, pct))}
      {card("CHANNELS",
        row("Red", RGB_MIN, RGB_MAX, 0.01, rgbR, setRChannel, pct),
        row("Green", RGB_MIN, RGB_MAX, 0.01, rgbG, setGChannel, pct),
        row("Blue", RGB_MIN, RGB_MAX, 0.01, rgbB, setBChannel, pct))}
    </box>
  ) as Gtk.Widget
  let poll = 0
  widget.connect("map", () => {
    readBrightness()
    if (!poll) poll = GLib.timeout_add(GLib.PRIORITY_LOW, 1000, () => { readBrightness(); return GLib.SOURCE_CONTINUE })
  })
  widget.connect("unmap", () => { if (poll) { GLib.source_remove(poll); poll = 0 } })
  return widget
}
