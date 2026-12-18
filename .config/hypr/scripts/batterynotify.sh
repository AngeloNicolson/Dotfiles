#!/usr/bin/env bash
# Battery notifications for the laptop's own battery (started from hyprland.lua).
#   low (20 %) / critical (10 %) while discharging — once per crossing: the
#   warning re-arms only after the level climbs 5 % back above the threshold
#   or the charger goes in, so a level hovering at 20 % does not spam.
#   charger plugged / unplugged, and "fully charged" once per charge.
#
# The battery is the first power_supply of type Battery whose scope is not
# "Device" — that excludes Bluetooth headsets, mice and other HID batteries.
# Events come from `upower --monitor` (any power change wakes the loop at
# once); a 60 s read timeout is the fallback poll. No battery = exit quietly.
#
# Usage: batterynotify.sh [--low N] [--critical N]
LOW=20 CRITICAL=10 REARM=5 POLL=60
while [ $# -gt 0 ]; do
    case "$1" in
        --low)      LOW="$2"; shift ;;
        --critical) CRITICAL="$2"; shift ;;
        -h|--help)  sed -n '2,13p' "$0"; exit 0 ;;
        *) echo "batterynotify: unknown option $1" >&2; exit 2 ;;
    esac
    shift
done

bat=""
for d in /sys/class/power_supply/*; do
    [ "$(cat "$d/type" 2>/dev/null)" = Battery ] || continue
    [ "$(cat "$d/scope" 2>/dev/null)" = Device ] && continue
    bat="$d"; break
done
[ -n "$bat" ] || exit 0

# One instance per session (a second start just exits).
exec 9>"${XDG_RUNTIME_DIR:-/tmp}/batterynotify.lock"
flock -n 9 || exit 0

notify() {   # urgency title body
    notify-send -a Battery -u "$1" -h string:x-dunst-stack-tag:battery "$2" "$3" 2>/dev/null
}

prev_status="" low_sent=0 crit_sent=0 full_sent=0
check() {
    local cap status
    cap="$(cat "$bat/capacity" 2>/dev/null)" || return
    status="$(cat "$bat/status" 2>/dev/null)"
    [[ "$cap" =~ ^[0-9]+$ ]] || return

    if [ -n "$prev_status" ] && [ "$status" != "$prev_status" ]; then
        if [ "$status" = Discharging ]; then
            notify normal "Charger unplugged" "Battery at ${cap}%"
        elif [ "$prev_status" = Discharging ]; then
            notify low "Charger plugged in" "Battery at ${cap}%"
        fi
    fi
    prev_status="$status"

    if [ "$status" = Discharging ]; then
        full_sent=0
        if [ "$cap" -le "$CRITICAL" ] && [ "$crit_sent" = 0 ]; then
            notify critical "Battery critical: ${cap}%" "Plug in the charger now"
            crit_sent=1 low_sent=1
        elif [ "$cap" -le "$LOW" ] && [ "$low_sent" = 0 ]; then
            notify normal "Battery low: ${cap}%" "Plug in the charger soon"
            low_sent=1
        fi
        [ "$cap" -gt $((CRITICAL + REARM)) ] && crit_sent=0
        [ "$cap" -gt $((LOW + REARM)) ] && low_sent=0
    else
        low_sent=0 crit_sent=0
        if { [ "$status" = Full ] || [ "$cap" -ge 100 ]; } && [ "$full_sent" = 0 ]; then
            notify low "Battery fully charged" "${cap}% — you can unplug the charger"
            full_sent=1
        fi
    fi
}

check
if command -v upower >/dev/null 2>&1; then
    # Each upower event line wakes the loop; the timeout keeps a 60 s poll.
    # upower exits with the session (it is our child via the pipe).
    while :; do
        IFS= read -r -t "$POLL" _
        rc=$?
        [ $rc -ne 0 ] && [ $rc -le 128 ] && break   # EOF: upower died — fall back to polling
        check
    done < <(upower --monitor 2>/dev/null)
fi
while :; do
    sleep "$POLL"
    check
done
