#!/usr/bin/env bash
# Shared backlight device picker — source it, then call backlight_device.
# Used by brightnesscontrol.sh, init-backlight.sh and idle-brightness.sh so the
# keys, the login level and the idle dim all drive the same panel.
#
# Order:
#   1. $BACKLIGHT_DEVICE if set (host override in custom/env.lua)
#   2. the first "backlight" class device that is not nvidia_* — on hybrid-GPU
#      laptops nvidia_0 is listed first but drives nothing visible
#   3. whatever backlight device exists
# Prints nothing when there is no backlight (desktop with external monitors).
# (brightnessctl's bare default can pick a keyboard LED, so callers always pass -d.)
backlight_device() {
    if [ -n "${BACKLIGHT_DEVICE:-}" ]; then
        printf '%s\n' "$BACKLIGHT_DEVICE"
        return
    fi
    local list
    list="$(brightnessctl --class=backlight --list --machine-readable 2>/dev/null | cut -d, -f1)"
    { grep -v '^nvidia_' <<<"$list"; printf '%s\n' "$list"; } | sed '/^$/d' | head -n1
}
