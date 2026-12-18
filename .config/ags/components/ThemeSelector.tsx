import GLib from "gi://GLib"
import { createState } from "ags"
import { readFile } from "ags/file"
import { execAsync } from "ags/process"
import { applyTheme, loadTheme, type Theme } from "../theme"
import { listDir } from "../fsutil"

const THEME_DIR = GLib.get_home_dir() + "/.config/themes"
const APPLY_SCRIPT = THEME_DIR + "/apply-theme.sh"

export function listThemes(): Theme[] {
  return listDir(THEME_DIR)
    .filter((n) => n.endsWith(".json"))
    .map((n) => loadTheme(n.slice(0, -5)))
    .filter((t): t is Theme => t !== null)
    .sort((a, b) => a.name.localeCompare(b.name))
}

export const [currentTheme, setCurrentTheme] = createState(
  (readFile(`${THEME_DIR}/.current`) || "").trim(),
)

export function switchTheme(name: string) {
  setCurrentTheme(name)
  // applyTheme covers shell CSS/foot/GTK/Hyprland in-process; the script adds
  // dunst + nvim + TUI repaints. Run it after so foot writes don't race.
  applyTheme(name)
    .then(() => execAsync([APPLY_SCRIPT, name]))
    .catch((e) => print(`ThemeSelector: ${e}`))
}
