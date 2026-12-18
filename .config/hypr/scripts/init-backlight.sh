#!/usr/bin/env bash
# Set initial screen brightness without assuming a specific backlight device.
# Usage: init-backlight.sh [percent]   (default 20)
#
# Device: backlight-device.sh ($BACKLIGHT_DEVICE from custom/env.lua, else the
# first non-nvidia_* backlight). brightnessctl's own default can land on a
# keyboard LED, and on hybrid-GPU laptops nvidia_0 + intel_backlight both exist
# but only one drives the visible panel.
. "$(dirname "$0")/backlight-device.sh"

percent="${1:-20}"
device="$(backlight_device)"

if [ -n "$device" ]; then
    brightnessctl -d "$device" set "${percent}%"
else
    # No backlight device (e.g. desktop with an external monitor) — nothing to do.
    exit 0
fi
