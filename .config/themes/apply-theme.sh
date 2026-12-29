#!/bin/bash
# Theme companion script - the parts of a theme switch that live outside AGS.
# Usage: apply-theme.sh <theme-name>
#
# The AGS theme switcher (ags/theme.ts applyTheme - CORE page, SUPER+W carousel,
# `ags request theme <name>`) writes the shell CSS, foot/colors.ini, GTK gsettings,
# hypr/custom/theme.lua (+ live hyprctl eval), the Firefox chrome and
# themes/.current itself, then runs this script (ThemeSelector.tsx) for what
# is left: dunst's look (dunst-apply.py) and the live-reload hooks for running apps.
# Run it by hand only to re-trigger those; use `ags request theme <name>` to
# switch themes.

THEME_DIR="$HOME/.config/themes"
THEME_NAME="${1:-templar}"
THEME_FILE="$THEME_DIR/$THEME_NAME.json"

if [[ ! -f "$THEME_FILE" ]]; then
  echo "Theme not found: $THEME_FILE"
  exit 1
fi

echo "Applying theme (dunst + reload hooks): $THEME_NAME"

# --- DUNST --- colours and corners, written to dunstrc.d/90-theme.conf (the
# tracked dunstrc is never rewritten); a running dunst reloads in place.
echo "  Updating dunst..."
python3 "$THEME_DIR/dunst-apply.py" "$THEME_NAME" || echo "    dunst colours failed"

# --- Live reload running apps ---

# foot has no config reload (since 1.23 SIGUSR1 only toggles colors-dark/light),
# so recolour open terminals with OSC 4/10/11 written to the tty of every
# foot child (works through tmux too: its client runs on that tty). New
# terminals read ~/.config/foot/colors.ini, which theme.ts has already written.
echo "  Recolouring open foot terminals..."
FOOT_COLORS="$HOME/.config/foot/colors.ini"
if [[ -f "$FOOT_COLORS" ]]; then
  osc=$(awk -F= '
    /^\[/ { sect = $0; next }
    sect != "[colors-dark]" { next }
    { gsub(/[ \t]/, "", $1); gsub(/[ \t]|#.*/, "", $2) }
    $1 == "foreground" { printf "\033]10;#%s\033\\", $2 }
    $1 == "background" { printf "\033]11;#%s\033\\", $2 }
    $1 ~ /^regular[0-7]$/ { printf "\033]4;%d;#%s\033\\", substr($1, 8),     $2 }
    $1 ~ /^bright[0-7]$/  { printf "\033]4;%d;#%s\033\\", substr($1, 7) + 8, $2 }
  ' "$FOOT_COLORS")
  declare -A seen=()
  for foot_pid in $(pgrep -u "$UID" -x foot); do
    for child in $(pgrep -P "$foot_pid"); do
      tty=$(readlink "/proc/$child/fd/0" 2>/dev/null) || continue
      [[ $tty == /dev/pts/* && -O $tty && -z ${seen[$tty]} ]] || continue
      seen[$tty]=1
      printf '%s' "$osc" > "$tty" 2>/dev/null
    done
  done
fi

# nvim needs no hook: themesetup.lua watches ~/.config/themes/.current.

echo "  Repainting TUIs..."
for app in ncmpcpp grimoire candor; do
  pkill -WINCH -x "$app" 2>/dev/null
done

# --- Keyboard lighting (keyboard-apply.py picks the backend: Omen per-key,
# OpenRGB, or a kernel RGB backlight; nothing happens on a plain keyboard).
# A failure (udev rule missing, keyboard busy) is reported and never blocks
# the theme switch.
timeout 30 python3 "$THEME_DIR/keyboard-apply.py" "$THEME_NAME" 2>&1 | sed 's/^/  /' \
  || echo "    keyboard lighting failed (udev rule not installed, or keyboard busy)"

echo "Theme applied: $THEME_NAME"
