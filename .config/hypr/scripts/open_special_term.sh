#!/usr/bin/env bash
# Toggle a special workspace that holds one terminal app, starting it on first use.
#   open_special_term.sh <name> <title> [shell command]
# e.g. open_special_term.sh candor Candor candor
# The window gets class "<name>-terminal" (routed by rules.lua). With no command
# it is a plain shell. When the app exits the window closes; the next press
# starts it again.
set -euo pipefail

NAME=${1:?workspace name}
TITLE=${2:-$NAME}
CMD=${3:-}
WORKSPACE="special:$NAME"
APP_ID="$NAME-terminal"
source "$(dirname "$0")/hypr-compat.sh"   # hypr_dispatch: .conf + Lua sessions

toggle() { hypr_dispatch "togglespecialworkspace $NAME" "hl.dsp.workspace.toggle_special(\"$NAME\")" 2>/dev/null || true; }

if hyprctl -j monitors | jq -e \
    --arg workspace "$WORKSPACE" \
    'any(.[]; (.specialWorkspace.name? == $workspace) or (.activeSpecialWorkspace.name? == $workspace))' \
    >/dev/null; then
    toggle
    exit 0
fi

if hyprctl -j clients | jq -e --arg app_id "$APP_ID" '.[] | select(.class == $app_id)' >/dev/null; then
    toggle
    hypr_dispatch "focuswindow class:$APP_ID" "hl.dsp.focus({ window = $(hypr_lua_str "class:$APP_ID") })" 2>/dev/null || true
    exit 0
fi

LAUNCH="foot -a $APP_ID -T $TITLE"
if [ -n "$CMD" ]; then
    LAUNCH="$LAUNCH sh -c $(printf '%q' "$CMD")"
fi

toggle
hypr_dispatch "exec [workspace $WORKSPACE silent] $LAUNCH" \
    "hl.dsp.exec_cmd($(hypr_lua_str "$LAUNCH"), { workspace = $(hypr_lua_str "$WORKSPACE silent") })"
