#!/usr/bin/env bash
# Brightness keys (keybindings.lua): brightnesscontrol.sh i|d  — ±5 % on the
# panel backlight picked by backlight-device.sh (never brightnessctl's default).
. "$(dirname "$0")/backlight-device.sh"

device="$(backlight_device)"
[ -n "$device" ] || exit 0   # no backlight (external monitors only)

case "${1:-}" in
    i) brightnessctl -q -d "$device" set +5% ;;
    d) brightnessctl -q -d "$device" set 5%- ;;
    *) echo "usage: $(basename "$0") i|d   (increase / decrease brightness by 5%)" >&2; exit 2 ;;
esac
