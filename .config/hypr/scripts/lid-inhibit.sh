#!/usr/bin/env bash
# Stop logind from suspending the machine when the lid closes.
#
# logind's default (HandleLidSwitch=suspend) puts the laptop into s2idle on
# every lid close with no external screen. Suspend is manual only here (power
# key, power menu, `systemctl suspend`); a lid close just locks and blanks the
# panel — see lid-switch.sh. A block inhibitor does that without touching
# /etc: an active session may take handle-lid-switch without a password.
#
# The inhibitor lives exactly as long as this Hyprland instance, so the greeter
# and TTYs keep logind's own behaviour and a re-login does not stack a second
# one. Started from hyprland.lua (hyprland.start).
command -v systemd-inhibit >/dev/null 2>&1 || exit 0

lock="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/hypr/${HYPRLAND_INSTANCE_SIGNATURE:-}/hyprland.lock"
pid="$(head -n1 "$lock" 2>/dev/null)"
[[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null || pid="$(pgrep -u "$(id -u)" -ox Hyprland | head -n1)"
[ -n "$pid" ] || exit 0

exec systemd-inhibit --what=handle-lid-switch --mode=block --who=Hyprland \
    --why="Lid close locks instead of suspending (lid-switch.sh)" \
    tail --pid="$pid" -f /dev/null
