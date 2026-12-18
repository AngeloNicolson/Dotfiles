#!/usr/bin/env bash
# hypridle dim helper: `dim` saves the current level and drops to 5%,
# `restore` brings the saved level back.
#
# Device: backlight-device.sh, same as the brightness keys and init-backlight.sh
# ($BACKLIGHT_DEVICE from custom/env.lua, else the first non-nvidia_* backlight;
# brightnessctl's bare default can land on a phantom device, so always -d).
. "$(dirname "$0")/backlight-device.sh"

action="${1:-dim}"
device="$(backlight_device)"
[ -z "$device" ] && exit 0

case "$action" in
    dim)     brightnessctl -s -d "$device" set 5% ;;
    restore) brightnessctl -r -d "$device" ;;
esac
