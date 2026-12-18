#!/usr/bin/env bash
# Toggle the external monitor between landscape (transform 0) and portrait
# (transform 3). Monitor name, mode and position are auto-detected, so this works
# on any machine. Bound to the Copilot/Assistant key.
source "$(dirname "$0")/monitor-helpers.sh"
source "$(dirname "$0")/hypr-compat.sh"   # hypr_monitor (Lua IPC helper)

MON="$(mon_first_external)"
[ -z "$MON" ] && exit 0   # no external monitor connected

# Preserve the monitor's current position and scale; only flip the transform.
read -r x y scale <<<"$(hyprctl monitors -j | jq -r --arg n "$MON" \
    '.[] | select(.name == $n) | "\(.x) \(.y) \(.scale)"')"
x="${x:-0}"; y="${y:-0}"; scale="${scale:-1}"

if [ "$(mon_transform "$MON")" = "0" ]; then
    t=3   # landscape -> portrait
else
    t=0   # portrait  -> landscape
fi

hypr_monitor "$MON,preferred,${x}x${y},$scale,transform,$t"
