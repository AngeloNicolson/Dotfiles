#!/usr/bin/env bash
# Restart the portals that are already running so they pick up this session's
# environment (WAYLAND_DISPLAY, XDG_CURRENT_DESKTOP, HYPRLAND_INSTANCE_SIGNATURE).
# A portal D-Bus-activated before Hyprland exported its env (greeter, an early
# app) would otherwise keep the stale one: no screenshare, wrong backend.
#
# Run from hyprland.lua right AFTER `dbus-update-activation-environment
# --systemd --all` (chained with &&, so the new env is in place). try-restart
# leaves portals that are not running alone — they start on first use with the
# right env anyway. Backend portals first, then the frontend that talks to them.
for unit in xdg-desktop-portal-hyprland xdg-desktop-portal-gtk xdg-desktop-portal; do
    systemctl --user try-restart "$unit.service" 2>/dev/null
done
exit 0
