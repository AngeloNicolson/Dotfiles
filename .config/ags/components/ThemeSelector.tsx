import GLib from "gi://GLib"
import { createState } from "ags"
import { readFile } from "ags/file"
import { execAsync } from "ags/process"
import { applyTheme, loadTheme, type Theme } from "../theme"

const THEME_DIR = GLib.get_home_dir() + "/.config/themes"
const APPLY_SCRIPT = THEME_DIR + "/apply-theme.sh"

export function listThemes(): Theme[] {
  const themes: Theme[] = []
  try {
    const dir = GLib.Dir.open(THEME_DIR, 0)
    let name: string | null
    while ((name = dir.read_name()) !== null) {
      if (!name.endsWith(".json")) continue
      const theme = loadTheme(name.slice(0, -5))
      if (theme) themes.push(theme)
    }
    dir.close()
  } catch {}
  return themes.sort((a, b) => a.name.localeCompare(b.name))
}

export const [currentTheme, setCurrentTheme] = createState(
  (readFile(`${THEME_DIR}/.current`) || "").trim(),
)

export function switchTheme(name: string) {
  setCurrentTheme(name)
  // applyTheme covers shell CSS/foot/GTK/Hyprland in-process; the script adds
  // dunst + nvim + TUI repaints. Run it after so foot.ini writes don't race.
  applyTheme(name)
    .then(() => execAsync([APPLY_SCRIPT, name]))
    .catch((e) => print(`ThemeSelector: ${e}`))
}
