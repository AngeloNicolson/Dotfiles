// Audio: the 7-band EQ filter chain (PipeWire filter-chain, gains saved in
// its conf) and hardware sink selection / volume / mute for the bar and
// Settings → Audio. Level control always acts on the hardware sink, never on
// the EQ sink (see setEqAsDefault).
import { createState } from "ags"
import { execAsync } from "ags/process"
import { writeFile, readFile } from "ags/file"
import GLib from "gi://GLib"
import Wp from "gi://AstalWp"

const EQ_BANDS = [
  { label: "60", type: "bq_lowshelf", freq: 60 },
  { label: "100", type: "bq_peaking", freq: 100 },
  { label: "250", type: "bq_peaking", freq: 250 },
  { label: "1K", type: "bq_peaking", freq: 1000 },
  { label: "2K", type: "bq_peaking", freq: 2000 },
  { label: "5K", type: "bq_peaking", freq: 5000 },
  { label: "10K", type: "bq_highshelf", freq: 10000 },
]

const NUM_BANDS = EQ_BANDS.length

const CONF_DIR = GLib.get_home_dir() + "/.config/pipewire/filter-chain.conf.d"
const CONF_PATH = CONF_DIR + "/sink-eq7.conf"

const [gains, setGains] = createState<number[]>(new Array(NUM_BANDS).fill(0))

let startTimer: number | null = null

// Load saved gains (and the hw sink the saved chain targets, so the initial
// sync can pick the device that's actually playing while the EQ is default)
let savedTargetNodeName = ""
try {
  const saved = readFile(CONF_PATH)
  if (saved) {
    const target = saved.match(/target\.object = "([^"]+)"/)
    if (target) savedTargetNodeName = target[1]
    const match = saved.match(/# gains: (.+)/)
    if (match) {
      const parsed = JSON.parse(match[1])
      if (Array.isArray(parsed) && parsed.length === NUM_BANDS) {
        setGains(parsed)
      }
    }
  }
} catch {}

function buildConfFile(g: number[]): string {
  const nodes = EQ_BANDS.map((band, i) =>
    `                    { type = builtin name = eq_band_${i} label = ${band.type} control = { "Freq" = ${band.freq}.0 "Q" = 1.0 "Gain" = ${g[i].toFixed(1)} } }`
  ).join("\n")
  const links = EQ_BANDS.slice(0, -1).map((_, i) =>
    `                    { output = "eq_band_${i}:Out" input = "eq_band_${i + 1}:In" }`
  ).join("\n")

  return `# gains: ${JSON.stringify(g)}
context.modules = [
    { name = libpipewire-module-filter-chain
        args = {
            node.description = "Equalizer Sink"
            media.name       = "Equalizer Sink"
            filter.graph = {
                nodes = [
${nodes}
                ]
                links = [
${links}
                ]
            }
            audio.channels = 2
            audio.position = [ FL FR ]
            capture.props = { node.name = "effect_input.eq6" media.class = Audio/Sink }
            playback.props = {
                node.name = "effect_output.eq6"
                node.passive = true
${selectedSinkNodeName ? `                target.object = "${selectedSinkNodeName}"` : ""}
            }
        }
    }
]
`
}

// Default-sink handling goes through `wpctl set-default` (WirePlumber's
// *configured* default) and never writes default.audio.sink directly.
// WirePlumber owns that key: it rewrites it from the configured default on
// every rescan (any Audio node added/removed, Route change), so a direct
// write naming effect_input.eq6 was lost whenever a rescan landed after it
// (EQ silently bypassed). Clearing the key was worse: WirePlumber doesn't
// refill it until the next rescan, and meanwhile streams drift to the
// highest-priority sink — hence "audio only switches device after I hit
// mute" (mute = Route change = rescan).
function findEqSinkId(): Promise<string> {
  return execAsync(["bash", "-c", "wpctl status | grep -oP '\\d+(?=\\. effect_input\\.eq6)' | head -1"])
    .then((id) => {
      const trimmed = id.trim()
      if (!trimmed) throw new Error("effect_input.eq6 not found")
      return trimmed
    })
}

function setEqAsDefault() {
  findEqSinkId()
    .then((id) => execAsync(["wpctl", "set-default", id]).then(() => id))
    .then((id) => {
      print("EQ: set as configured default sink")
      // The EQ sink must be transparent: 100% and unmuted. WirePlumber's
      // restore-stream persists this node's volume/mute by media.name
      // ("Equalizer Sink") and re-applies it to every freshly started chain —
      // one stray mute of the default sink and every later restart came back
      // silent. Level control belongs to the hardware sink (setHwVolume).
      execAsync(["wpctl", "set-volume", id, "1.0"]).catch(() => {})
      execAsync(["wpctl", "set-mute", id, "0"]).catch(() => {})
    })
    .catch((e) => print(`EQ: set-default failed: ${e}`))
}

// Hand the configured default back to the selected hardware sink, so while
// the chain is down WirePlumber routes streams there — not to whichever sink
// has the highest priority.
function clearEqDefault() {
  if (!selectedSinkId) return
  execAsync(["wpctl", "set-default", String(selectedSinkId)]).catch(() => {})
}

function waitForEqNode(retries: number, delay: number): Promise<void> {
  return execAsync(["bash", "-c", "wpctl status | grep -q 'effect_input.eq6'"])
    .catch(() => {
      if (retries <= 0) return Promise.reject("EQ node never appeared")
      return new Promise((resolve) =>
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => { resolve(undefined); return GLib.SOURCE_REMOVE })
      ).then(() => waitForEqNode(retries - 1, delay))
    })
}

function startFilterChain(g: number[]) {
  clearEqDefault()
  execAsync(["pkill", "-f", "pipewire -c filter-chain.conf"]).catch(() => {})
  // Coalesce overlapping starts (e.g. a sink-change and a gain reload landing
  // together on a Bluetooth reconnect) — otherwise each spawns its own chain
  // and two effect_input.eq6 sinks fight over the default.
  if (startTimer) GLib.source_remove(startTimer)
  startTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
    startTimer = null
    print("EQ: starting filter chain...")
    try {
      GLib.spawn_command_line_async("pipewire -c filter-chain.conf")
    } catch (e) { print(`EQ: failed to start: ${e}`); return GLib.SOURCE_REMOVE }
    // Poll until the node actually appears, then set as default
    waitForEqNode(10, 300)
      .then(() => setEqAsDefault())
      .catch((e) => print(`EQ: gave up waiting for node: ${e}`))
    return GLib.SOURCE_REMOVE
  })
}

// Use AstalWp to manage audio sinks
const wp = Wp.get_default()!
const wpAudio = wp.audio

const [localVol, setLocalVol] = createState(0)
const [localMuted, setLocalMuted] = createState(false)

// Track selected hw sink by ID and node.name (not the EQ sink)
let selectedSinkId = 0
let selectedSinkNodeName = ""
// Known sink IDs — used to detect newly plugged devices
let knownSinkIds = new Set<number>()
let initialSyncDone = false

function isEqSink(s: any): boolean {
  return s.description === "Equalizer Sink" || s.name === "effect_input.eq6" || s.name === "effect_output.eq6"
}

// The hardware output actually playing: the default sink, or — while the EQ
// filter is the default — the device the EQ feeds.
export function getActiveSinkId(): number {
  const def = wpAudio.get_default_speaker()
  return def && def.id && !isEqSink(def) ? def.id : selectedSinkId
}

export function getHwSpeakers(): any[] {
  return (wpAudio.get_speakers() as any[]).filter((s: any) => !isEqSink(s))
}

export function sinkDesc(s: any): string {
  const raw = s.description || s.name || `Sink ${s.id}`
  // Strip common device prefix — e.g. "800 Series ACE (Audio Context Engine) Headphones" → "Headphones"
  return raw.replace(/^.+\)\s*/, "") || raw
}

function syncFromSink(sink: any) {
  selectedSinkId = sink.id
  // Resolve node.name for filter chain targeting
  execAsync(["bash", "-c", `wpctl inspect ${sink.id} | grep -oP '(?<=node\\.name = ").*(?=")'`])
    .then((name) => { selectedSinkNodeName = name.trim() })
    .catch(() => { selectedSinkNodeName = "" })
  // Query wpctl for accurate volume/mute (AstalWp properties can be stale at startup)
  execAsync(["wpctl", "get-volume", String(sink.id)])
    .then((out) => {
      const parts = out.trim().split(" ")
      setLocalVol(parseFloat(parts[1]) || 0)
      setLocalMuted(out.includes("[MUTED]"))
    })
    .catch(() => {
      setLocalVol(sink.volume)
      setLocalMuted(sink.mute)
    })
}

export function selectSink(sinkId: number) {
  const speakers = getHwSpeakers()
  const sink = speakers.find((s: any) => s.id === sinkId)
  if (!sink) return
  syncFromSink(sink)
  // Resolve node.name first, then set default and restart filter chain
  execAsync(["bash", "-c", `wpctl inspect ${sinkId} | grep -oP '(?<=node\\.name = ").*(?=")'`])
    .then((name) => {
      selectedSinkNodeName = name.trim()
      execAsync(["wpctl", "set-default", String(sinkId)]).catch(() => {})
      if (gains.get().some((v) => v !== 0)) {
        // Rewrite config with new target and restart
        try { writeFile(CONF_PATH, buildConfFile(gains.get())) } catch {}
        startFilterChain(gains.get())
      }
    })
    .catch(() => {
      execAsync(["wpctl", "set-default", String(sinkId)]).catch(() => {})
    })
}

// Initial sync — delayed to let WirePlumber finish enumerating
GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
  const speakers = getHwSpeakers()
  knownSinkIds = new Set(speakers.map((s: any) => s.id))
  const def = wpAudio.get_default_speaker()
  const initial = (def && def.id && !isEqSink(def)) ? def
    : speakers.find((s: any) => s.name === savedTargetNodeName) ?? speakers.find((s: any) => s.id)
  if (initial && initial.id) {
    syncFromSink(initial)
  }
  initialSyncDone = true
  return GLib.SOURCE_REMOVE
})

// Auto-switch on hot-plug only (not during initial enumeration)
wpAudio.connect("speaker-added", (_audio: any, speaker: any) => {
  if (isEqSink(speaker)) return
  knownSinkIds.add(speaker.id)
  if (initialSyncDone) selectSink(speaker.id)
})
wpAudio.connect("speaker-removed", (_audio: any, speaker: any) => {
  if (isEqSink(speaker)) return
  knownSinkIds.delete(speaker.id)
  // Fall back if our selected sink was removed
  if (speaker.id === selectedSinkId) {
    const remaining = getHwSpeakers()
    if (remaining.length > 0) selectSink(remaining[0].id)
  }
})

export function setHwVolume(vol: number) {
  if (!selectedSinkId) return
  const clamped = Math.max(0, Math.min(1, vol))
  setLocalVol(clamped)
  execAsync(["wpctl", "set-volume", String(selectedSinkId), String(clamped.toFixed(2))]).catch(() => {})
}
export function toggleHwMute() {
  if (!selectedSinkId) return
  setLocalMuted(!localMuted.get())
  execAsync(["wpctl", "set-mute", String(selectedSinkId), "toggle"]).catch(() => {})
}

export function stepHwVolume(delta: number) {
  setHwVolume(localVol.get() + delta)
}

export { localMuted, localVol }
