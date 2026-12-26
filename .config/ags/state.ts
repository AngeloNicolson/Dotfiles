import { createState } from "ags"
import { readFile, writeFile } from "ags/file"
import GLib from "gi://GLib"

// Persisted UI state — survives AGS restart / reboot. Lives in the XDG state
// dir (machine-local), NOT the config dir, which is a symlink into the dotfiles
// repo — state files don't belong in git.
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

export interface FrameConfig { thickness: number, radius: number, opacity: number, rail: number }
export interface ShieldConfig { color: "theme" | "reach" }
const FRAME_DEFAULTS: FrameConfig = { thickness: 6, radius: 14, opacity: 0.92, rail: 44 }
const SHIELD_DEFAULTS: ShieldConfig = { color: "reach" }

const [barStyle, setBarStyleState] = createState<BarStyle>(
  BAR_STYLES.includes(uiState.barStyle) ? uiState.barStyle : "shield"
)
const [frameConfig, setFrameConfigState] = createState<FrameConfig>({ ...FRAME_DEFAULTS, ...uiState.frame })
const [shieldConfig, setShieldConfigState] = createState<ShieldConfig>({ ...SHIELD_DEFAULTS, ...uiState.shield })
export { barStyle, frameConfig, shieldConfig, FRAME_DEFAULTS, SHIELD_DEFAULTS }

// Notifications (components/Notifications.tsx; Settings → Notifications).
// look "theme" follows the colour theme's own choice (look.notifications in
// its JSON); the others draw every card that way whatever the theme.
export const NOTIFY_LOOKS = ["theme", "stained", "kitt"] as const
export type NotifyLook = typeof NOTIFY_LOOKS[number]
export interface NotifyConfig { look: NotifyLook, sounds: boolean }
const NOTIFY_DEFAULTS: NotifyConfig = { look: "theme", sounds: true }
const [notifyConfig, setNotifyConfigState] = createState<NotifyConfig>({ ...NOTIFY_DEFAULTS, ...uiState.notify })
export { notifyConfig }
export function setNotifyConfig(patch: Partial<NotifyConfig>) {
  const next = { ...notifyConfig.get(), ...patch }
  if (!NOTIFY_LOOKS.includes(next.look)) return
  uiState.notify = next
  saveUiState()
  setNotifyConfigState(next)
}

export function setBarStyle(style: BarStyle) {
  if (!BAR_STYLES.includes(style)) return
  uiState.barStyle = style
  saveUiState()
  setBarStyleState(style)
}

export function setFrameConfig(patch: Partial<FrameConfig>) {
  const next = { ...frameConfig.get(), ...patch }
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
// monitor then (and only then — not while it closes).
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

