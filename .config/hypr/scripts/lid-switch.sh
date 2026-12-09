#!/usr/bin/env bash
# Lid open/close handler. Monitor names and resolutions are auto-detected, so this
# works on any laptop. Optional host overrides (set in custom/env.conf):
#   LAPTOP_SCALE  laptop panel scale on re-enable (default: auto = DPI-based)
#   LAPTOP_MODE   laptop panel mode on re-enable  (default: preferred)
#
#   lid-switch.sh close   lid shut: with an external screen connected the laptop
#                         becomes a docked box (its workspaces move to the
#                         external, the panel is disabled); otherwise the
#                         session locks and the panel blanks. It never suspends
#                         (lid-inhibit.sh); suspend is manual only.
#   lid-switch.sh open    panel back on, workspaces restored.
#   lid-switch.sh sync    re-check after a monitor was plugged/unplugged or the
#                         config reloaded (hooked up in hyprland.lua), so docked
#                         mode also kicks in when the screen is connected after
#                         the lid was shut, and the panel comes back if the
#                         external is pulled while docked.
source "$(dirname "$0")/monitor-helpers.sh"
source "$(dirname "$0")/hypr-compat.sh"   # hypr_monitor / hypr_dispatch: .conf + Lua sessions

LAPTOP="$(mon_laptop)"
[ -z "$LAPTOP" ] && exit 0   # no internal panel (desktop) — nothing to do

LAPTOP_SCALE="${LAPTOP_SCALE:-auto}"
LAPTOP_MODE="${LAPTOP_MODE:-preferred}"
EXTERNAL="$(mon_first_external)"
STATE_FILE="${XDG_RUNTIME_DIR:-/tmp}/hypr-lid-moved-workspaces"

# open | closed. LID_STATE_OVERRIDE is for testing without touching the lid.
lid_state() {
    if [ -n "${LID_STATE_OVERRIDE:-}" ]; then echo "$LID_STATE_OVERRIDE"; return; fi
    if grep -qs closed /proc/acpi/button/lid/*/state; then echo closed; else echo open; fi
}

ACTION="$1"
if [ "$ACTION" = "sync" ]; then
    # One at a time; events arrive in bursts and before the outputs settle.
    exec 9>"${XDG_RUNTIME_DIR:-/tmp}/hypr-lid-sync.lock"
    flock -n 9 || exit 0
    sleep 0.7
    EXTERNAL="$(mon_first_external)"
    [ "$(lid_state)" = "closed" ] || exit 0   # lid open: the open bind owns that
    if mon_connected "$LAPTOP"; then
        # Panel is live behind a shut lid (external just plugged in, or a config
        # reload re-enabled it): dock, if there is a screen to dock to.
        [ -n "$EXTERNAL" ] || exit 0
        ACTION=close
    elif [ -z "$EXTERNAL" ]; then
        # Docked and the external went away: bring the panel back (blanked), so
        # there is an output again and opening the lid shows a picture.
        # Lid shut with no screen left: lock, same as a plain lid close.
        loginctl lock-session
        hypr_eval "hl.monitor({ output = $(hypr_lua_str "$LAPTOP"), disabled = false })"
        hypr_dispatch "dpms off $LAPTOP" "hl.dsp.dpms({ action = \"off\", monitor = $(hypr_lua_str "$LAPTOP") })"
        exit 0
    else
        exit 0   # already docked
    fi
fi

if [ "$ACTION" = "open" ]; then
    DISPLAYS_LUA="$HOME/.config/hypr/custom/displays.lua"
    if [ -f "$DISPLAYS_LUA" ] && hypr_is_lua && grep -q "output = \"$LAPTOP\"" "$DISPLAYS_LUA"; then
        # A layout saved by the AGS display arranger wins. Apply it directly —
        # re-enabling the panel at 0x0 first would briefly overlap whatever
        # external sits at 0x0 and trip Hyprland's "monitors overlap" warning.
        hypr_eval "dofile($(hypr_lua_str "$DISPLAYS_LUA"))"
    else
        # Re-enable the laptop panel at 0x0; push the external to its right.
        hypr_monitor "$LAPTOP,$LAPTOP_MODE,0x0,$LAPTOP_SCALE"
        if [ -n "$EXTERNAL" ]; then
            x="$(mon_logical_width "$LAPTOP")"
            hypr_monitor "$EXTERNAL,preferred,${x}x0,1"
        fi
    fi
    # Under Lua, 'close' set disabled = true on the panel's rule, and a later
    # hl.monitor() that doesn't mention the flag leaves it set, so the panel
    # stayed off after reopening. Clear it explicitly; mode/position/scale
    # from the rule above are kept.
    hypr_eval "hl.monitor({ output = $(hypr_lua_str "$LAPTOP"), disabled = false })"
    hypr_dispatch "dpms on $LAPTOP" "hl.dsp.dpms({ action = \"on\", monitor = $(hypr_lua_str "$LAPTOP") })"
    # Omen Max 16: the EC keyboard-backlight switch does not come on when the
    # boot service ran behind a shut lid, so ask again now that it is open (and
    # once more for a slow EC). Root oneshot, allowed by polkit rule
    # 50-omen-kbd-backlight.rules; a silent no-op on machines without the unit.
    # Switching the keyboard backlight on (or just opening the lid) also relights
    # the front light bar, so re-send its saved state afterwards (off unless it
    # was switched on in Settings → Power; polkit rule 50-omen-lightbar.rules).
    ( for delay in 0 2; do
          sleep "$delay"
          systemctl --no-ask-password start omen-kbd-backlight.service
      done
      if command -v omen-lightbar >/dev/null; then
          sleep 0.5
          systemctl --no-ask-password start "omen-lightbar-$(omen-lightbar status).service"
      fi ) >/dev/null 2>&1 &
    # Move back exactly the workspaces we relocated when the lid closed.
    if [ -f "$STATE_FILE" ]; then
        while read -r ws; do
            [ -n "$ws" ] && hypr_dispatch "moveworkspacetomonitor $ws $LAPTOP" "hl.dsp.workspace.move({ workspace = $ws, monitor = $(hypr_lua_str "$LAPTOP") })"
        done < "$STATE_FILE"
        rm -f "$STATE_FILE"
    fi
else
    if [ -n "$EXTERNAL" ]; then
        # External present: move the laptop's workspaces onto it (recording them
        # so 'open' can restore them), then disable the panel.
        : > "$STATE_FILE"
        # Numbered workspaces only: special workspaces have no id, and "null"
        # here turned into "move the focused workspace" on both close and open.
        hyprctl workspaces -j | jq -r --arg m "$LAPTOP" \
            '.[] | select(.monitor == $m and (.id | type == "number")) | .id' | while read -r ws; do
            echo "$ws" >> "$STATE_FILE"
            hypr_dispatch "moveworkspacetomonitor $ws $EXTERNAL" "hl.dsp.workspace.move({ workspace = $ws, monitor = $(hypr_lua_str "$EXTERNAL") })"
        done
        hypr_monitor "$LAPTOP,disable"
        # Keep the external's mode/scale from a saved arranger layout; only fall
        # back to preferred@0x0 when there is none.
        if ! grep -qs "output = \"$EXTERNAL\"" "$HOME/.config/hypr/custom/displays.lua"; then
            hypr_monitor "$EXTERNAL,preferred,0x0,1"
        fi
    else
        # No external — lock and blank the panel. No suspend: that is manual
        # only (lid-inhibit.sh keeps logind from doing it on lid close).
        loginctl lock-session
        hypr_dispatch "dpms off $LAPTOP" "hl.dsp.dpms({ action = \"off\", monitor = $(hypr_lua_str "$LAPTOP") })"
    fi
fi
