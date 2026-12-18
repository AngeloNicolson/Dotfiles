#!/bin/bash
# Theme companion script — the parts of a theme switch that live outside AGS.
# Usage: apply-theme.sh <theme-name>
#
# The AGS theme switcher (ags/theme.ts applyTheme — CORE page, SUPER+W carousel,
# `ags request theme <name>`) writes the shell CSS, foot/colors.ini, GTK gsettings,
# hypr/custom/theme.lua (+ live hyprctl eval), the Firefox chrome and
# themes/.current itself, then runs this script (ThemeSelector.tsx) for what
# is left: dunst colours and the live-reload hooks for running apps.
# Run it by hand only to re-trigger those; use `ags request theme <name>` to
# switch themes.

THEME_DIR="$HOME/.config/themes"
THEME_NAME="${1:-mech}"
THEME_FILE="$THEME_DIR/$THEME_NAME.json"

if [[ ! -f "$THEME_FILE" ]]; then
  echo "Theme not found: $THEME_FILE"
  exit 1
fi

# Helper to read JSON values (requires jq)
get() {
  jq -r "$1" "$THEME_FILE"
}

BG_DARK=$(get '.colors.bg_dark')
BG_LIGHTER=$(get '.colors.bg_lighter')
FG=$(get '.colors.fg')
ACCENT=$(get '.colors.accent')
RED_BRIGHT=$(get '.colors.red_bright')

echo "Applying theme (dunst + reload hooks): $THEME_NAME"

# --- DUNST ---
DUNST_CONFIG="$HOME/.config/dunst/dunstrc"
if [[ -f "$DUNST_CONFIG" ]]; then
  echo "  Updating dunst..."
  sed -i "s/^    background = .*/    background = \"$BG_DARK\"/" "$DUNST_CONFIG"
  sed -i "s/^    foreground = .*/    foreground = \"$FG\"/" "$DUNST_CONFIG"
  sed -i "/^\[urgency_normal\]/,/^\[/ s/^    frame_color = .*/    frame_color = \"$ACCENT\"/" "$DUNST_CONFIG"
  sed -i "/^\[urgency_low\]/,/^\[/ s/^    frame_color = .*/    frame_color = \"$BG_LIGHTER\"/" "$DUNST_CONFIG"
  sed -i "/^\[urgency_critical\]/,/^\[/ s/^    frame_color = .*/    frame_color = \"$RED_BRIGHT\"/" "$DUNST_CONFIG"
  sed -i "/^\[global\]/,/^\[/ s/^    frame_color = .*/    frame_color = \"$ACCENT\"/" "$DUNST_CONFIG"
  killall dunst 2>/dev/null   # dunst is D-Bus activated; it restarts on the next notification
fi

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
