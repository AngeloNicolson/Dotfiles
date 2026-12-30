#!/bin/bash
# Start the awww wallpaper daemon and restore the last wallpaper.
#
# On a fresh machine nothing is cached yet, so `awww restore` leaves the desktop
# black - fall back to the first image in the repo's wallpaper dir instead.
WALLS="${XDG_CONFIG_HOME:-$HOME/.config}/ags/wallpapers"

if ! awww query &>/dev/null; then
    awww-daemon --format xrgb &
    sleep 0.5
fi

awww restore 2>/dev/null || true

# Nothing on screen? Pick a default.
if ! awww query 2>/dev/null | grep -q 'image: '; then
    first="$(find -L "$WALLS" -maxdepth 1 -type f \
        \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' \) 2>/dev/null \
        | sort | head -n1)"
    if [ -n "$first" ]; then
        awww img "$first" --transition-type none
    fi
fi

# A machine that has never chosen a wallpaper gets the Templar live scene, when
# livewall and the scene are installed (./install.sh livewall).
AWWW_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/awww"
templar="${XDG_DATA_HOME:-$HOME/.local/share}/livewall/templar/preview.jpg"
if [ ! -L "$AWWW_DIR/current-live.set" ] && [ ! -L "$AWWW_DIR/current.set" ] \
    && command -v livewall >/dev/null && [ -f "$templar" ]; then
    mkdir -p "$AWWW_DIR" && ln -sfn "$templar" "$AWWW_DIR/current-live.set"
fi

# A live scene was on when the session ended: put it back. livewall draws over
# awww, so the still above stays as what shows if it is ever stopped.
live="$(readlink "${XDG_CONFIG_HOME:-$HOME/.config}/awww/current-live.set" 2>/dev/null)"
case "$live" in
    */livewall/*/preview.jpg)
        scene="$(basename "$(dirname "$live")")"
        if command -v livewall >/dev/null && ! pgrep -x livewall >/dev/null; then
            # Same options as AGS gives it (WallpaperLibrary.ts SCENE_ARGS).
            setsid -f livewall "$scene" --overlay "${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/livewall-clock.png" --no-layer-blur frame-backdrop --rain-class ink --rain-class ink-pane \
                --rain-class notes-terminal --rain-class candor-terminal --rain-class org.pwmt.zathura >/dev/null 2>&1
        fi
        ;;
esac
