// Wallpaper library - one recursive scan of ~/.config/ags/wallpapers, split
// into categories for the carousel's filter chips, plus starred favourites.
//
// Layout on disk:
//   wallpapers/43pr-*.jpg              loose files, grouped by name prefix
//   wallpapers/destiny/01-earth/*.jpg  a set with sub-categories (NN- sorts them)
//   wallpapers/<set>-originals/        untouched sources, never listed
//   wallpapers/destiny/*.mp4           a live wallpaper (mpvpaper) in that set
//   wallpapers/*.mp4                   loose videos: the set their name starts with, else "misc"
//
// Scenes drawn by livewall (~/.local/share/livewall/NAME, made by
// livewall-import) are live too. A scene is listed by its preview.jpg and sits
// in the set named in its one-line `group` file ("misc" without one).
// The carousel shows stills or live wallpapers, never both (its STILL / LIVE switch).
//
// Loose files whose prefix is shared by fewer than PREFIX_MIN files land in
// "misc" so one-off names don't each get their own chip.

import GLib from "gi://GLib"
import { execAsync } from "ags/process"
import { hyprSetOption, hyprJson } from "../compositor"
import { listDir } from "../fsutil"
import { favouriteWallpapers, setFavouriteWallpapers, liveOffOnBattery } from "../state"
import caps, { powerSource } from "../capabilities"
import { onPowerSourceChange } from "../powerAuto"

export const WALLPAPER_DIR = GLib.get_home_dir() + "/.config/ags/wallpapers"
const IMAGE_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"]
const VIDEO_EXTENSIONS = [".mp4", ".webm", ".mkv", ".avi", ".mov"]
const PREFIX_MIN = 5

export interface Wallpaper {
  path: string
  group: string   // top-level set: "43pr", "destiny", "misc"
  sub: string     // sub-category dir ("01-earth"), "" for loose files
}

export interface Category {
  id: string      // group, or "group/sub"
  label: string
  count: number
}

const isImage = (name: string) => IMAGE_EXTENSIONS.some((e) => name.toLowerCase().endsWith(e))
export const isVideo = (name: string) => VIDEO_EXTENSIONS.some((e) => name.toLowerCase().endsWith(e))

const SCENE_DIR = GLib.get_user_data_dir() + "/livewall"
const SCENE_PREVIEW = "preview.jpg"
// "templar" for ~/.local/share/livewall/templar/preview.jpg, "" for anything else.
export function sceneOf(path: string): string {
  if (!path.startsWith(SCENE_DIR + "/") || !path.endsWith("/" + SCENE_PREVIEW)) return ""
  const name = path.slice(SCENE_DIR.length + 1, -SCENE_PREVIEW.length - 1)
  return name.includes("/") ? "" : name
}
export const isLive = (path: string) => isVideo(path) || sceneOf(path) !== ""
// What the carousel calls a wallpaper: the file name, or the scene's folder.
export const wallpaperName = (path: string) =>
  sceneOf(path) || (path.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "")

// Entries minus dotfiles, sorted.
const listVisible = (dir: string) => listDir(dir).filter((n) => !n.startsWith("."))

function walk(dir: string, into: string[]) {
  for (const name of listVisible(dir)) {
    const full = `${dir}/${name}`
    if (GLib.file_test(full, GLib.FileTest.IS_DIR)) {
      if (!name.endsWith("-originals")) walk(full, into)
    } else if (isImage(name) || isVideo(name)) into.push(full)
  }
}

export function scanWallpapers(): Wallpaper[] {
  const files: string[] = []
  walk(WALLPAPER_DIR, files)

  const prefixOf = (name: string) => name.match(/^([^-_.]+)[-_]/)?.[1].toLowerCase() ?? ""
  const prefixCount = new Map<string, number>()
  const rel = files.map((f) => f.slice(WALLPAPER_DIR.length + 1).split("/"))
  for (const parts of rel) {
    if (parts.length !== 1 || isVideo(parts[0])) continue
    const p = prefixOf(parts[0])
    prefixCount.set(p, (prefixCount.get(p) ?? 0) + 1)
  }

  const sets = new Set(rel.filter((parts) => parts.length > 1).map((parts) => parts[0]))
  const filed = files.map((path, i) => {
    const parts = rel[i]
    if (parts.length > 1) return { path, group: parts[0], sub: parts.slice(1, -1).join("/") }
    if (isVideo(parts[0])) {
      const name = parts[0].toLowerCase()
      return { path, group: [...sets].find((g) => name.startsWith(g.toLowerCase())) ?? "misc", sub: "" }
    }
    const p = prefixOf(parts[0])
    return { path, group: p && (prefixCount.get(p) ?? 0) >= PREFIX_MIN ? p : "misc", sub: "" }
  })
  const scenes = listVisible(SCENE_DIR)
    .map((name) => ({ name, path: `${SCENE_DIR}/${name}/${SCENE_PREVIEW}` }))
    .filter(({ path }) => GLib.file_test(path, GLib.FileTest.EXISTS))
    .map(({ name, path }) => ({ path, group: sceneGroup(name), sub: "" }))
  return [...filed, ...scenes]
}

function sceneGroup(name: string): string {
  try {
    const [, bytes] = GLib.file_get_contents(`${SCENE_DIR}/${name}/group`)
    return new TextDecoder().decode(bytes).trim().toLowerCase() || "misc"
  } catch { return "misc" }
}

// "01-earth" → "EARTH", "jovian-moons" → "JOVIAN MOONS"
function prettyName(s: string): string {
  return s.replace(/^\d+[-_. ]+/, "").replace(/[-_]+/g, " ").toUpperCase()
}

export function groupsOf(walls: Wallpaper[]): Category[] {
  const counts = new Map<string, number>()
  for (const w of walls) counts.set(w.group, (counts.get(w.group) ?? 0) + 1)
  return [...counts.keys()]
    .sort((a, b) => (a === "misc" ? 1 : b === "misc" ? -1 : a.localeCompare(b)))
    .map((g) => ({ id: g, label: prettyName(g), count: counts.get(g)! }))
}

export function subsOf(walls: Wallpaper[], group: string): Category[] {
  const counts = new Map<string, number>()
  for (const w of walls) if (w.group === group && w.sub) counts.set(w.sub, (counts.get(w.sub) ?? 0) + 1)
  return [...counts.keys()].sort()
    .map((s) => ({ id: `${group}/${s}`, label: prettyName(s.split("/").pop()!), count: counts.get(s)! }))
}

// ── Favourites ──
const relPath = (path: string) =>
  path.startsWith(WALLPAPER_DIR + "/") ? path.slice(WALLPAPER_DIR.length + 1) : path

export function isFavourite(path: string): boolean {
  return favouriteWallpapers.get().includes(relPath(path))
}

export function toggleFavourite(path: string) {
  const r = relPath(path)
  const cur = favouriteWallpapers.get()
  setFavouriteWallpapers(cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r])
}

// Favourites that still exist on disk, as absolute paths, in starred order.
export function favouritePaths(): string[] {
  return favouriteWallpapers.get()
    .map((r) => (r.startsWith("/") ? r : `${WALLPAPER_DIR}/${r}`))
    .filter((p) => GLib.file_test(p, GLib.FileTest.EXISTS))
}

// ── Applying ────────────────────────────────────────────────────────────────
// Stills go through awww (fade/wipe transitions), videos through mpvpaper,
// scenes through livewall. current.set / current-live.set in AWWW_DIR say what
// is on; hypr/scripts/wallpaperdaemon.sh reads them at login.
const stopScene = () => execAsync(["pkill", "-x", "livewall"]).catch(() => {})
const AWWW_DIR = GLib.get_home_dir() + "/.config/awww"
const CURRENT_LIVE_FILE = GLib.get_user_runtime_dir() + "/mpvpaper-current"
// Older AGS builds kept a thumbnail per video here; used as the notification
// icon when present.
const VIDEO_THUMB_DIR = GLib.get_home_dir() + "/.cache/ags/video-thumbs"
function videoThumbPath(videoPath: string): string {
  return `${VIDEO_THUMB_DIR}/${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, videoPath, -1)}.jpg`
}

export async function applyStaticWallpaper(path: string) {
  await stopScene()
  // Force kill any running mpvpaper (avoid killing pomodoro mpv)
  await execAsync(["pkill", "-9", "mpvpaper"]).catch(() => {})
  await execAsync(["pkill", "-9", "-f", "mpv.*no-audio.*loop.*panscan"]).catch(() => {})
  // Wait for processes to die
  await new Promise(resolve => setTimeout(resolve, 200))

  // Ensure awww-daemon is running
  try {
    await execAsync(["pgrep", "awww-daemon"])
  } catch {
    // awww-daemon not running, start it
    await execAsync(["awww-daemon"]).catch(() => {})
    // Give it a moment to initialize
    await new Promise(resolve => setTimeout(resolve, 500))
  }

  execAsync([
    "awww", "img", path,
    "--transition-type", "wipe",
    "--transition-angle", "30",
    "--transition-duration", "1.5",
    "--transition-fps", "60"
  ]).then(() => {
    execAsync(["rm", "-f", `${AWWW_DIR}/current.set`]).catch(() => {})
    execAsync(["rm", "-f", `${AWWW_DIR}/current-live.set`]).catch(() => {})
    execAsync(["ln", "-sf", path, `${AWWW_DIR}/current.set`]).catch(() => {})
    execAsync([
      "notify-send", "Wallpaper changed",
      "-a", "Wallpaper", "-i", path, "-r", "91190", "-t", "2000"
    ]).catch(() => {})
  }).catch(() => {})
}

// ── Off on battery ──────────────────────────────────────────────────────────
// A live wallpaper keeps the graphics chips busy, so it stops while the machine
// runs on battery (Settings → Power) and the last still shows instead. The
// choice stays in current-live.set; plugging in brings it back.
const onBattery = () => caps.battery !== null && powerSource() === null
const liveAllowed = () => !(liveOffOnBattery.get() && onBattery())
const running = (name: string) => execAsync(["pgrep", "-x", name]).then(() => true).catch(() => false)
const say = (title: string, body: string, icon = "battery") =>
  execAsync(["notify-send", title, body, "-a", "Wallpaper", "-i", icon, "-r", "91190", "-t", "3000"]).catch(() => {})

// Picked on battery: remembered, started later.
function heldForBattery(path: string): boolean {
  if (liveAllowed()) return false
  GLib.mkdir_with_parents(AWWW_DIR, 0o755)
  execAsync(["ln", "-sfn", path, `${AWWW_DIR}/current-live.set`]).catch(() => {})
  say("Live wallpaper is off on battery", "It starts when you plug in. Settings → Power changes this.")
  return true
}

// Makes what is running agree with the rule and the power source.
export async function syncLiveWallpaper(startIfAllowed = true) {
  const scene = await running("livewall"), video = await running("mpvpaper")
  if (!liveAllowed()) {
    if (!scene && !video) return
    await stopScene()
    if (video) {
      // The video had taken awww's place: bring the last still back.
      await execAsync(["pkill", "-9", "mpvpaper"]).catch(() => {})
      if (!(await running("awww-daemon"))) {
        execAsync(["awww-daemon", "--format", "xrgb"]).catch(() => {})
        await new Promise(resolve => setTimeout(resolve, 600))
      }
      await execAsync(["awww", "restore"]).catch(() => {})
    }
    say("On battery", "Live wallpaper stopped; it comes back when you plug in.")
    return
  }
  if (!startIfAllowed || scene || video) return
  let chosen = ""
  try { chosen = GLib.file_read_link(`${AWWW_DIR}/current-live.set`) } catch {}
  if (!chosen || !GLib.file_test(chosen, GLib.FileTest.EXISTS)) return
  if (sceneOf(chosen)) applyScene(chosen)
  else if (isVideo(chosen)) applyLiveWallpaper(chosen)
}

// Called once at startup. A session that begins on battery has had its scene
// started by wallpaperdaemon.sh already; that is put right here. Nothing is
// started at this point, so the two cannot both start one.
export function watchLiveWallpaperPower() {
  syncLiveWallpaper(false)
  onPowerSourceChange(() => { syncLiveWallpaper() })
  liveOffOnBattery.subscribe(() => { syncLiveWallpaper() })
}

// Hyprland blurs behind the FRAME bar's backdrop again for every wallpaper frame;
// while a scene runs that blur is off. Keep in step with hypr/scripts/wallpaperdaemon.sh.
// The rain glass sits behind terminals (livewall's default, class foot), the terminals of the
// special workspaces (open_special_term.sh names them NAME-terminal) and the ink drawing windows.
// --overlay: the clock picture deskClock.ts writes (only for the scenes that carry one).
export const CLOCK_OVERLAY = `${GLib.get_user_runtime_dir()}/livewall-clock.png`
const SCENE_ARGS = ["--overlay", CLOCK_OVERLAY, "--no-layer-blur", "frame-backdrop", "--rain-class", "ink", "--rain-class", "ink-pane", "--rain-class", "notes-terminal", "--rain-class", "candor-terminal", "--rain-class", "org.pwmt.zathura"]

// A livewall scene. It draws over awww, which stays up underneath, so the last
// still is there again the moment the scene stops. SIGTERM, not -9: livewall
// takes its Hyprland blur rule away on the way out.
export async function applyScene(path: string) {
  const name = sceneOf(path)
  if (!name) return
  if (heldForBattery(path)) return
  await execAsync(["pkill", "-9", "mpvpaper"]).catch(() => {})
  await stopScene()
  await new Promise(resolve => setTimeout(resolve, 300))
  execAsync(["setsid", "-f", "livewall", name, ...SCENE_ARGS]).catch((e) => print(`wallpaper: livewall failed: ${e}`))
  GLib.mkdir_with_parents(AWWW_DIR, 0o755)
  execAsync(["ln", "-sfn", path, `${AWWW_DIR}/current-live.set`]).catch(() => {})
  execAsync([
    "notify-send", "Live wallpaper set", name.replace(/[-_]+/g, " "),
    "-a", "Wallpaper", "-i", path, "-r", "91190", "-t", "2000"
  ]).catch(() => {})
}

export async function applyLiveWallpaper(path: string) {
  if (heldForBattery(path)) return
  await stopScene()
  // Force kill any existing mpvpaper (avoid killing pomodoro mpv)
  await execAsync(["pkill", "-9", "mpvpaper"]).catch(() => {})
  await execAsync(["pkill", "-9", "-f", "mpv.*no-audio.*loop.*panscan"]).catch(() => {})
  await new Promise(resolve => setTimeout(resolve, 100))

  // Get the target monitor name - prefer the focused one, else the first.
  let monitor = ""
  try {
    const monitors = await hyprJson("monitors")
    if (monitors.length > 0) {
      monitor = (monitors.find((m: any) => m.focused) || monitors[0]).name
    }
  } catch {
    // No monitor info - leave empty and let the caller fall back.
  }

  // Check if awww is running
  let awwwRunning = false
  try {
    await execAsync(["pgrep", "awww-daemon"])
    awwwRunning = true
  } catch {
    awwwRunning = false
  }

  // Set Hyprland background to black (fallback when awww dies)
  await hyprSetOption("misc:background_color", "0x000000").catch(() => {})
  await hyprSetOption("misc:disable_hyprland_logo", true).catch(() => {})
  await hyprSetOption("misc:disable_splash_rendering", true).catch(() => {})
  await hyprSetOption("misc:force_default_wallpaper", -1).catch(() => {})

  if (awwwRunning) {
    // Fade awww to black
    await execAsync([
      "awww", "clear", "000000",
      "--transition-type", "fade",
      "--transition-duration", "0.4",
      "--transition-fps", "60"
    ]).catch(() => {})

    // Wait for fade to complete
    await new Promise(resolve => setTimeout(resolve, 500))

    // Kill awww
    await execAsync(["pkill", "-9", "awww-daemon"]).catch(() => {})
    await new Promise(resolve => setTimeout(resolve, 50))
  }

  // Check if this is a different wallpaper than currently playing
  let currentPath = ""
  try {
    const contents = GLib.file_get_contents(CURRENT_LIVE_FILE)
    if (contents[0]) {
      currentPath = new TextDecoder().decode(contents[1]).trim()
    }
  } catch {
    // File doesn't exist, first time
  }

  const isNewWallpaper = currentPath !== path

  // Save current path
  GLib.file_set_contents(CURRENT_LIVE_FILE, path)

  if (isNewWallpaper) {
    // New wallpaper selection - use fade-in
    const ipcSocket = "/tmp/mpvpaper-ipc"
    execAsync(["rm", "-f", ipcSocket]).catch(() => {})
    execAsync([
      "mpvpaper", "-f", "-o", `hwdec=nvdec-copy no-audio loop panscan=1.0 stop-screensaver=no vf=fade=t=in:st=0:d=0.8 input-ipc-server=${ipcSocket}`,
      monitor, path
    ]).catch(() => {})

    // Remove fade filter after it completes
    setTimeout(() => {
      execAsync(["bash", "-c", `echo '{ "command": ["set_property", "vf", ""] }' | socat - ${ipcSocket}`]).catch(() => {})
    }, 1000)
  } else {
    // Same wallpaper (service restart) - no fade
    execAsync([
      "mpvpaper", "-f", "-o", "hwdec=nvdec-copy no-audio loop panscan=1.0 stop-screensaver=no",
      monitor, path
    ]).catch(() => {})
  }

  // Save current live wallpaper
  execAsync(["rm", "-f", `${AWWW_DIR}/current-live.set`]).catch(() => {})
  execAsync(["ln", "-sf", path, `${AWWW_DIR}/current-live.set`]).catch(() => {})

  // Get thumbnail for notification
  const thumbPath = videoThumbPath(path)
  const notifyIcon = GLib.file_test(thumbPath, GLib.FileTest.EXISTS) ? thumbPath : "video-x-generic"

  execAsync([
    "notify-send", "Live wallpaper set",
    "-a", "Wallpaper", "-i", notifyIcon, "-r", "91190", "-t", "2000"
  ]).catch(() => {})
}
