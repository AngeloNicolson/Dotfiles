import { createState } from "ags"
import { readFile, writeFile } from "ags/file"
import GLib from "gi://GLib"

// Persisted UI state - survives AGS restart / reboot. Lives in the XDG state
// dir (machine-local), NOT the config dir, which is a symlink into the dotfiles
// repo - state files don't belong in git.
const STATE_DIR = GLib.get_user_state_dir() + "/ags"
const UI_STATE_FILE = STATE_DIR + "/ui-state.json"
const LEGACY_UI_STATE_FILE = GLib.get_user_config_dir() + "/ags/ui-state.json"

function tryRead(path: string): string {
  try {
    return readFile(path) || ""
  } catch {
    return ""
  }
}

function loadUiState(): Record<string, any> {
  try {
    const raw = tryRead(UI_STATE_FILE) || tryRead(LEGACY_UI_STATE_FILE)
    if (raw) return JSON.parse(raw)
  } catch {}
  return {}
}

const uiState = loadUiState()

function saveUiState() {
  try {
    GLib.mkdir_with_parents(STATE_DIR, 0o755)
    writeFile(UI_STATE_FILE, JSON.stringify(uiState))
  } catch (e) {
    console.error("Failed to persist UI state:", e)
  }
}

// Bar visibility state. Starts true: the bars are shown at startup.
export const [barVisible, setBarVisible] = createState(true)

// Destination menu visibility state
export const [destinationVisible, setDestinationVisible] = createState(false)

// Galaxy overlay visibility state
export const [galaxyVisible, setGalaxyVisible] = createState(false)

// Periodic table visibility state
export const [periodicTableVisible, setPeriodicTableVisible] = createState(false)

// Settings window (SettingsWindow.tsx) and its current page
export const [settingsVisible, setSettingsVisible] = createState(false)
export const [settingsPage, setSettingsPage] = createState("system")
export function toggleSettings(page?: string) {
  if (page) setSettingsPage(page)
  setSettingsVisible(page ? true : !settingsVisible.get())
}

// Wallpaper carousel overlay (WallpaperCarousel.tsx)
export const [wallpapersVisible, setWallpapersVisible] = createState(false)
export function toggleWallpapers() {
  setWallpapersVisible(!wallpapersVisible.get())
}

// Starred wallpapers, stored relative to the wallpaper dir so they survive a
// home-dir rename. Shown first in the carousel and in the CORE page list.
export const [favouriteWallpapers, setFavouriteWallpapersState] = createState<string[]>(
  Array.isArray(uiState.favouriteWallpapers) ? uiState.favouriteWallpapers : [],
)
export function setFavouriteWallpapers(list: string[]) {
  uiState.favouriteWallpapers = list
  setFavouriteWallpapersState(list)
  saveUiState()
}

// Key presses shown on screen in a corner box (components/KeyCast.ts), for
// recordings and teaching. Settings → Display → Keys. Never saved: it shows
// passwords too, so it is off at every start and has to be switched on.
export const [keyCast, setKeyCastState] = createState<boolean>(false)
export function setKeyCast(on: boolean) { setKeyCastState(on) }

// Live wallpapers (scenes and videos) stop while the machine runs on battery and
// come back when it is plugged in. Settings → Power.
export const [liveOffOnBattery, setLiveOffOnBatteryState] = createState<boolean>(uiState.liveOffOnBattery !== false)
export function setLiveOffOnBattery(on: boolean) {
  uiState.liveOffOnBattery = on
  setLiveOffOnBatteryState(on)
  saveUiState()
}

// Who draws the mouse pointer. hardware: the display chip lays it over the
// picture, so moving it costs no redraw. software: Hyprland paints it into the
// picture (always works). auto: Hyprland's own choice, software on NVIDIA screens.
export const POINTER_MODES = ["auto", "hardware", "software"] as const
export type PointerMode = typeof POINTER_MODES[number]
// Hyprland's cursor:no_hardware_cursors value for each.
export const POINTER_OPTION: Record<PointerMode, number> = { auto: 2, hardware: 0, software: 1 }
export const [pointerMode, setPointerModeState] = createState<PointerMode>(
  POINTER_MODES.includes(uiState.pointerMode) ? uiState.pointerMode : "auto",
)
export function setPointerMode(mode: PointerMode) {
  if (!POINTER_MODES.includes(mode)) return
  uiState.pointerMode = mode
  setPointerModeState(mode)
  saveUiState()
}

// Display arranger overlay visibility state
export const [displaysVisible, setDisplaysVisible] = createState(false)

// Break popup visibility state (Pomodoro)
export const [breakPopupVisible, setBreakPopupVisible] = createState(false)

// PlanSync state
export const [syncConnected, setSyncConnected] = createState(false)
export const [syncPeerCount, setSyncPeerCount] = createState(0)
export const [pendingChangeRequests, setPendingChangeRequests] = createState(0)
export const [syncDialogVisible, setSyncDialogVisible] = createState(false)

// ── Bar style (Settings → Bar Studio) ───────────────────────────────────────
// frame:   Sumi-style band round the desktop + left rail
// shield:  Halo-themed top bar: three pills, workspace compass in the centre
// nanosuit: suit-HUD strip (mode tiles, suit energy, honeycomb workspaces)
export type BarStyle = "frame" | "shield" | "nanosuit"
export const BAR_STYLES: BarStyle[] = ["frame", "shield", "nanosuit"]

// look: how the rail is drawn (railArt.ts). "theme" follows the colour theme's
// own choice (look.bar in its JSON, glass when it names none); "compass" is
// the plain rail of small widgets with the workspace compass.
export const BAR_LOOKS = ["theme", "glass", "lancet", "dash", "compass"] as const
export type BarLook = typeof BAR_LOOKS[number]
export interface FrameConfig { thickness: number, radius: number, opacity: number, rail: number, look: BarLook }
export interface ShieldConfig { color: "theme" | "reach" }
const FRAME_DEFAULTS: FrameConfig = { thickness: 6, radius: 14, opacity: 0.92, rail: 56, look: "theme" }
const SHIELD_DEFAULTS: ShieldConfig = { color: "reach" }

const [barStyle, setBarStyleState] = createState<BarStyle>(
  BAR_STYLES.includes(uiState.barStyle) ? uiState.barStyle : "frame"
)
const [frameConfig, setFrameConfigState] = createState<FrameConfig>({
  ...FRAME_DEFAULTS, ...uiState.frame,
  look: BAR_LOOKS.includes(uiState.frame?.look) ? uiState.frame.look : FRAME_DEFAULTS.look,
})
const [shieldConfig, setShieldConfigState] = createState<ShieldConfig>({ ...SHIELD_DEFAULTS, ...uiState.shield })
export { barStyle, frameConfig, shieldConfig, FRAME_DEFAULTS, SHIELD_DEFAULTS }

// Notifications (components/Notifications.tsx; Settings → Notifications).
// look "theme" follows the colour theme's own choice (look.notifications in
// its JSON); the others draw every card that way whatever the theme.
export const NOTIFY_LOOKS = ["theme", "stained", "kitt"] as const
export type NotifyLook = typeof NOTIFY_LOOKS[number]
// chant: the clip the stained glass look sings for each level, a file name in
// assets/sounds/ or "system" for the system's own sound (Settings → Herald).
export const CHANT_LEVELS = ["normal", "reminder", "deadline"] as const
export type ChantLevel = typeof CHANT_LEVELS[number]
export const CHANT_NAME = /^(system|[a-z0-9][a-z0-9-]*\.oga)$/   // a bare name: never a path
// kitt: the same for the K.I.T.T. look ("system" until a clip is picked).
// size: how large the cards are drawn, as a multiple of the size the screen
// itself gives them (scale.ts: a fraction of the screen's short side).
export const NOTIFY_SIZES: [number, string][] = [[0.8, "Small"], [1, "Normal"], [1.25, "Large"], [1.5, "Huge"]]
// volume: how loud the sounds are played, 0 to 1 (1 = the clip as it is).
export interface NotifyConfig {
  look: NotifyLook, sounds: boolean, size: number, volume: number
  chant: Record<ChantLevel, string>, kitt: Record<ChantLevel, string>
}
const NOTIFY_DEFAULTS: NotifyConfig = {
  look: "theme", sounds: true, size: 1, volume: 1,
  chant: { normal: "dux-vitae-mortuus.oga", reminder: "regnat-vivus.oga", deadline: "victimae-paschali-laudes.oga" },
  kitt: { normal: "system", reminder: "system", deadline: "system" },
}
const [notifyConfig, setNotifyConfigState] = createState<NotifyConfig>({
  ...NOTIFY_DEFAULTS, ...uiState.notify,
  chant: { ...NOTIFY_DEFAULTS.chant, ...uiState.notify?.chant }, kitt: { ...NOTIFY_DEFAULTS.kitt, ...uiState.notify?.kitt },
})
if (!Number.isFinite(notifyConfig.get().volume)) setNotifyConfigState({ ...notifyConfig.get(), volume: NOTIFY_DEFAULTS.volume })
export { notifyConfig }
export function setNotifyConfig(patch: Partial<NotifyConfig>) {
  const next = { ...notifyConfig.get(), ...patch }
  if (!NOTIFY_LOOKS.includes(next.look)) return
  if (!CHANT_LEVELS.every((l) => CHANT_NAME.test(next.chant?.[l] ?? "") && CHANT_NAME.test(next.kitt?.[l] ?? ""))) return
  if (!NOTIFY_SIZES.some(([s]) => s === next.size)) return
  if (!Number.isFinite(next.volume)) return
  next.volume = Math.round(Math.min(1, Math.max(0, next.volume)) * 100) / 100
  uiState.notify = next
  saveUiState()
  setNotifyConfigState(next)
}

// The time and day written on the wallpaper (components/DeskClock.tsx).
const [deskClock, setDeskClockState] = createState<boolean>(uiState.deskClock !== false)
export { deskClock }
export function setDeskClock(on: boolean) {
  uiState.deskClock = on
  saveUiState()
  setDeskClockState(on)
}

export function setBarStyle(style: BarStyle) {
  if (!BAR_STYLES.includes(style)) return
  uiState.barStyle = style
  saveUiState()
  setBarStyleState(style)
}

export function setFrameConfig(patch: Partial<FrameConfig>) {
  const next = { ...frameConfig.get(), ...patch }
  if (!BAR_LOOKS.includes(next.look)) return
  uiState.frame = next
  saveUiState()
  setFrameConfigState(next)
}

export function setShieldConfig(patch: Partial<ShieldConfig>) {
  const next = { ...shieldConfig.get(), ...patch }
  uiState.shield = next
  saveUiState()
  setShieldConfigState(next)
}

// Planner + pomodoro popup (PlannerWindow.tsx)
export const [plannerVisible, setPlannerVisible] = createState(false)
export function togglePlanner() { setPlannerVisible(!plannerVisible.get()) }

// Shield morph panel (ShieldBar.tsx): which surface is grown out, or null.
export type ShieldPanel = "media" | "calendar" | "controls" | null
export const [shieldPanel, setShieldPanel] = createState<ShieldPanel>(null)

// Bluetooth manager overlay visibility state
export const [bluetoothWindowVisible, setBluetoothWindowVisible] = createState(false)

// Bumped on every open so the overlay's monitor binding re-reads the focused
// monitor then (and only then - not while it closes).
export const [bluetoothOpens, setBluetoothOpens] = createState(0)
export const [displaysOpens, setDisplaysOpens] = createState(0)

export function toggleBluetoothWindow() {
  if (bluetoothWindowVisible.get()) return setBluetoothWindowVisible(false)
  setBluetoothOpens(bluetoothOpens.get() + 1)
  setBluetoothWindowVisible(true)
}

export function toggleDisplays() {
  if (displaysVisible.get()) return setDisplaysVisible(false)
  setDisplaysOpens(displaysOpens.get() + 1)
  setDisplaysVisible(true)
}

export function togglePeriodicTable() {
  const newVisible = !periodicTableVisible.get()
  print(`togglePeriodicTable: setting visible to ${newVisible}`)
  setPeriodicTableVisible(newVisible)
}

export function toggleDestination() {
  const newVisible = !destinationVisible.get()
  print(`toggleDestination: setting visible to ${newVisible}`)
  // Close galaxy if opening destination
  if (newVisible && galaxyVisible.get()) {
    setGalaxyVisible(false)
  }
  setDestinationVisible(newVisible)
}

export function toggleGalaxy() {
  const newVisible = !galaxyVisible.get()
  print(`toggleGalaxy: setting visible to ${newVisible}`)
  // Close destination if opening galaxy
  if (newVisible && destinationVisible.get()) {
    setDestinationVisible(false)
  }
  setGalaxyVisible(newVisible)
}

export function toggleBar() {
  setBarVisible(!barVisible.get())
}

