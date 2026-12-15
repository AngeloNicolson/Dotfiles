// Wallpaper library — one recursive scan of ~/.config/ags/wallpapers, split
// into categories for the carousel's filter chips, plus starred favourites.
//
// Layout on disk:
//   wallpapers/43pr-*.jpg              loose files, grouped by name prefix
//   wallpapers/destiny/01-earth/*.jpg  a set with sub-categories (NN- sorts them)
//   wallpapers/<set>-originals/        untouched sources, never listed
//   wallpapers/*.mp4                   live wallpapers (mpvpaper), group "live"
//
// Loose files whose prefix is shared by fewer than PREFIX_MIN files land in
// "misc" so one-off names don't each get their own chip.

import GLib from "gi://GLib"
import { execAsync } from "ags/process"
import { hyprSetOption } from "../compositor"
import { favouriteWallpapers, setFavouriteWallpapers } from "../state"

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

function listDir(dir: string): string[] {
  const out: string[] = []
  try {
    const d = GLib.Dir.open(dir, 0)
    let name: string | null
    while ((name = d.read_name()) !== null) if (!name.startsWith(".")) out.push(name)
    d.close()
  } catch {}
  return out.sort()
}

function walk(dir: string, into: string[]) {
  for (const name of listDir(dir)) {
    const full = `${dir}/${name}`
    if (GLib.file_test(full, GLib.FileTest.IS_DIR)) {
      if (!name.endsWith("-originals")) walk(full, into)
    } else if (isImage(name)) into.push(full)
  }
}

export function scanWallpapers(): Wallpaper[] {
  const files: string[] = []
  walk(WALLPAPER_DIR, files)

  const prefixOf = (name: string) => name.match(/^([^-_.]+)[-_]/)?.[1].toLowerCase() ?? ""
  const prefixCount = new Map<string, number>()
  const rel = files.map((f) => f.slice(WALLPAPER_DIR.length + 1).split("/"))
  for (const parts of rel) {
    if (parts.length !== 1) continue
    const p = prefixOf(parts[0])
    prefixCount.set(p, (prefixCount.get(p) ?? 0) + 1)
  }

  const images = files.map((path, i) => {
    const parts = rel[i]
    if (parts.length > 1) return { path, group: parts[0], sub: parts.slice(1, -1).join("/") }
    const p = prefixOf(parts[0])
    return { path, group: p && (prefixCount.get(p) ?? 0) >= PREFIX_MIN ? p : "misc", sub: "" }
  })
  const videos = listDir(WALLPAPER_DIR).filter(isVideo)
    .map((name) => ({ path: `${WALLPAPER_DIR}/${name}`, group: "live", sub: "" }))
  return [...images, ...videos]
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
    .map((r) => `${WALLPAPER_DIR}/${r}`)
    .filter((p) => GLib.file_test(p, GLib.FileTest.EXISTS))
}

// ── Applying ────────────────────────────────────────────────────────────────
// Stills go through awww (fade/wipe transitions), live wallpapers through
// mpvpaper. current.set / current-live.set in SWWW_DIR are what the session
// restores at login.
const SWWW_DIR = GLib.get_home_dir() + "/.config/awww"
const CURRENT_LIVE_FILE = GLib.get_user_runtime_dir() + "/mpvpaper-current"
// Older AGS builds kept a thumbnail per video here; used as the notification
// icon when present.
const VIDEO_THUMB_DIR = GLib.get_home_dir() + "/.cache/ags/video-thumbs"
function videoThumbPath(videoPath: string): string {
  return `${VIDEO_THUMB_DIR}/${GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, videoPath, -1)}.jpg`
}

export async function applyStaticWallpaper(path: string) {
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
    execAsync(["rm", "-f", `${SWWW_DIR}/current.set`]).catch(() => {})
    execAsync(["rm", "-f", `${SWWW_DIR}/current-live.set`]).catch(() => {})
    execAsync(["ln", "-sf", path, `${SWWW_DIR}/current.set`]).catch(() => {})
    execAsync([
      "dunstify", "Wallpaper changed",
      "-a", "Wallpaper", "-i", path, "-r", "91190", "-t", "2000"
    ]).catch(() => {})
  }).catch(() => {})
}

export async function applyLiveWallpaper(path: string) {
  // Force kill any existing mpvpaper (avoid killing pomodoro mpv)
  await execAsync(["pkill", "-9", "mpvpaper"]).catch(() => {})
  await execAsync(["pkill", "-9", "-f", "mpv.*no-audio.*loop.*panscan"]).catch(() => {})
  await new Promise(resolve => setTimeout(resolve, 100))

  // Get the target monitor name — prefer the focused one, else the first.
  let monitor = ""
  try {
    const result = await execAsync(["hyprctl", "monitors", "-j"])
    const monitors = JSON.parse(result)
    if (monitors.length > 0) {
      monitor = (monitors.find((m: any) => m.focused) || monitors[0]).name
    }
  } catch {
    // No monitor info — leave empty and let the caller fall back.
  }

  // Check if swww is running
  let swwwRunning = false
  try {
    await execAsync(["pgrep", "awww-daemon"])
    swwwRunning = true
  } catch {
    swwwRunning = false
  }

  // Set Hyprland background to black (fallback when swww dies)
  await hyprSetOption("misc:background_color", "0x000000").catch(() => {})
  await hyprSetOption("misc:disable_hyprland_logo", true).catch(() => {})
  await hyprSetOption("misc:disable_splash_rendering", true).catch(() => {})
  await hyprSetOption("misc:force_default_wallpaper", -1).catch(() => {})

  if (swwwRunning) {
    // Fade swww to black
    await execAsync([
      "awww", "clear", "000000",
      "--transition-type", "fade",
      "--transition-duration", "0.4",
      "--transition-fps", "60"
    ]).catch(() => {})

    // Wait for fade to complete
    await new Promise(resolve => setTimeout(resolve, 500))

    // Kill swww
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
  execAsync(["rm", "-f", `${SWWW_DIR}/current-live.set`]).catch(() => {})
  execAsync(["ln", "-sf", path, `${SWWW_DIR}/current-live.set`]).catch(() => {})

  // Get thumbnail for notification
  const thumbPath = videoThumbPath(path)
  const notifyIcon = GLib.file_test(thumbPath, GLib.FileTest.EXISTS) ? thumbPath : "video-x-generic"

  execAsync([
    "dunstify", "Live wallpaper set",
    "-a", "Wallpaper", "-i", notifyIcon, "-r", "91190", "-t", "2000"
  ]).catch(() => {})
}
