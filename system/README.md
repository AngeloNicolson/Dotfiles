# system/ - root-owned files to stage by hand

Nothing here is symlinked by `install.sh`; these live outside `$HOME` and need
root. Copy them in with `install` (keeps mode/owner sane), then activate.

## GPU profiling counters (Nsight Compute / Nsight Systems)

```sh
sudo install -m644 system/etc/modprobe.d/nvidia-profiling.conf /etc/modprobe.d/nvidia-profiling.conf
sudo mkinitcpio -P      # nvidia modules are in the initramfs, so the option must be baked in
# reboot (the module option is read at driver load; rmmod nvidia is not practical on a laptop)
```

Check after reboot: `cat /proc/driver/nvidia/params | grep RestrictProfilingToAdminUsers` -> `0`.

## perf / hotspot / async-profiler

```sh
sudo install -m644 system/etc/sysctl.d/99-perf.conf /etc/sysctl.d/99-perf.conf
sudo sysctl --system    # applies immediately, no reboot
```

Check: `sysctl kernel.perf_event_paranoid` -> `1`.

`1` lets an unprivileged user profile their own processes with kernel-side
samples (perf record/stat on a PID, hotspot, async-profiler) without opening
CPU-wide sampling or kernel addresses to every local user. For a session that
needs more (system-wide `perf record -a`, resolved kernel frames), relax it
temporarily - it reverts on reboot or `sudo sysctl --system`:

```sh
sudo sysctl kernel.perf_event_paranoid=-1 kernel.kptr_restrict=0
```

The GPU counters setting above loosens security slightly too (any local user can
profile the GPU). Fine for a single-user dev laptop; don't stage on shared boxes.

## hyprlock without the 3-second wrong-password pause

`etc/pam.d/hyprlock` replaces the stock one-liner (`auth include login`) with the
same chain but `pam_unix.so nodelay`, so the lock screen reports a wrong
password immediately. faillock still applies (3 misses in 15 min = 10 min lock).

```sh
sudo install -m644 system/etc/pam.d/hyprlock /etc/pam.d/hyprlock
```

No reload needed; the next unlock uses it. Revert with `sudo pacman -S hyprlock`
(it owns the original file) or restore the one-liner by hand.

## Keyboard RGB (Omen Max 16, HP Gaming Keyboard II 0d62:54bf)

Handled by `./install.sh`'s `omen` module, which runs when the setup screen's
"Is this an HP Omen Max 16?" is answered yes (auto-detected from DMI board 8D41 /
USB 0d62:54bf; saved in install.conf as `omen-max-16=y`). Everything in it is
required on that machine. It clones arfelious/omen-rgb-linux to
`~/projects/personal/omen-rgb-linux-src`, installs it with `uv tool install`
(+ evdev), installs the udev rules (`70-omen-rgb.rules` below and
`50-hp-keyboard-nosuspend.rules`, which turns USB autosuspend off for the
keyboard - it drops keys, backspace especially, after long sessions otherwise:
and `50-bt-webcam-nosuspend.rules`, the same for the Intel Bluetooth adapter and
the webcam, which otherwise drop headset audio/mic and the camera mid-call),
stages the EC backlight switch (next section), and the services module enables
`keyboard-reactive.service`. By hand:

```sh
cd ~/projects/personal/omen-rgb-linux-src && uv tool install . \
  && uv pip install --python ~/.local/share/uv/tools/omen-rgb/bin/python evdev
sudo install -m644 system/etc/udev/rules.d/70-omen-rgb.rules system/etc/udev/rules.d/50-hp-keyboard-nosuspend.rules \
  system/etc/udev/rules.d/50-bt-webcam-nosuspend.rules /etc/udev/rules.d/
sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=usb --subsystem-match=hidraw --subsystem-match=input
systemctl --user enable --now keyboard-reactive.service
```

The rule grants the login session the USB device node (omen-rgb's bundled
hidapi is the libusb build), the hidraw nodes, and the keyboard's input event
nodes (the reactive daemon reads key presses over evdev).

What runs: every theme switch applies the theme's layout (`keyboard-lights.py`,
look.keyboardStyle/Color/Highlight/Brightness in the theme JSON; the keyboard
stores it in flash so it survives reboots); `keyboard-reactive.service` flashes
pressed keys, shows Super keybind hints and crossfades the layout in from the
theme's lock look after a wake (hypridle's after_sleep_cmd sends it SIGUSR2);
`kitt` runs the lock-screen animation - one per theme via look.keyboardSleepAnimation:
`kitt` K.I.T.T. scanner (kit), `blood` blood runs on a black board (halloween),
`visor` Master Chief's visor with a sweeping glint (halo); base/head from the theme's keyboard style, override
with look.keyboardSleep / look.keyboardSleepHighlight; while locked the
first typed key (hyprlock says "Press Space to start"; lock.sh holds Hyprland in
the `locked` submap so Space is swallowed, not typed; kitt resets it once entry
mode starts so later Spaces type, and re-enters it when the scanner resumes) stops the scanner and
lights the keypad digits for password entry (Escape or 30 s idle resumes the
scanner; $XDG_RUNTIME_DIR/kitt.entry flags entry mode for the hyprlock label)
and lock.sh runs it while locked. 

### The front light bar

Off by default. `system/usr/local/bin/omen-lightbar off | on [RRGGBB] | apply | status`
sends HP's light bar WMI command (`\_SB.WMID.WMAA`, command `0x20009`, type 11,
128-byte payload) through acpi_call - the stock hp-wmi driver has no light bar
support, and the patched one from omen-fan-control is not needed for off / one
static colour. The choice is saved in `/var/lib/omen-lightbar/`;
`omen-lightbar.service` re-applies it at boot and the systemd-sleep hook after
resume (the firmware lights the bar by itself). AGS Settings → Power → FRONT
LIGHT starts `omen-lightbar-on.service` / `omen-lightbar-off.service`, which
`50-omen-lightbar.rules` (polkit) allows for the local wheel session without a
password. Change the "on" colour with `sudo omen-lightbar on 4cc810`.

### Fans at full speed (turbo)

`system/usr/local/bin/omen-fan max | auto | status` writes hp-wmi's
`pwm1_enable` (0 = both fans flat out, 2 = the firmware's own curve); the
driver's keep-alive stops the firmware taking full speed back. Nothing is
saved: every boot starts in auto. AGS Settings → Performance → Fans starts
`omen-fan-max.service` / `omen-fan-auto.service`, which `50-omen-fan.rules`
(polkit) allows for the local wheel session without a password. The page reads
the real state from `pwm1_enable`, so a change made by hand shows there too.
No fixed speeds on purpose: a fan held too slow cooks the machine.

### The backlight power switch (dark after boot / lid open)

The LEDs' power switch is not in the RGB controller but in the embedded
controller (EC) - it is what Fn+F4 toggles - and it comes up OFF after a cold
boot and after s2idle suspend (lid close). The USB interface cannot flip it:
the controller acks every command and reports "lit" (`0x80` status byte `0xC8`)
while the board stays dark (verified 2026-10-31 with `0x09 01`+pages and `0x0C`).
Omen Gaming Hub turns it on through HP's WMI BIOS method
(`\_SB.WMID.WMAA`, command `0x20009`, query `0x05`, byte `0xE4`; the hp-wmi
keyboard-backlight patches use the same call but only register 1/4-zone
boards), so `system/usr/local/bin/omen-kbd-backlight on|off|status|wait-on`
makes that call through acpi_call. Installed by the `omen` module (`acpi_call`,
extra, prebuilt for the stock kernel, is in `packages/arch/omen-max-16.txt`); a
kernel upgrade in the same run means the module only loads after a reboot. By hand:

```sh
sudo pacman -S acpi_call && sudo modprobe acpi_call
sudo install -m755 system/usr/local/bin/omen-kbd-backlight /usr/local/bin/
sudo install -Dm755 system/etc/systemd/system-sleep/omen-kbd-backlight /etc/systemd/system-sleep/omen-kbd-backlight
sudo install -m644 system/etc/systemd/system/omen-kbd-backlight.service /etc/systemd/system/
sudo install -m644 system/etc/modules-load.d/acpi_call.conf /etc/modules-load.d/
sudo systemctl daemon-reload && sudo systemctl enable --now omen-kbd-backlight.service
```

`omen-kbd-backlight.service` switches it on at boot; the systemd-sleep hook
(`post`) switches it on as the machine wakes, before logind announces the wake,
so hypridle's after_sleep_cmd fade-in lands on a lit board. `sudo
omen-kbd-backlight status` reads the EC state. Fn+F4 still toggles by hand.

### Lid open after a lid-shut boot

The boot service can run while the lid is shut (docked reboot); the board was
then dark when the lid opened (2026-11-29). `lid-switch.sh open` therefore
starts `omen-kbd-backlight.service` again, and
`etc/polkit-1/rules.d/50-omen-kbd-backlight.rules` lets the local session do
that without a password. If the board is still dark and Fn+F4 does nothing, it
is the wedged controller after a warm reboot: power off, wait 10 s, power on.

## Wi-Fi dead after suspend (wifi-resume-fix)

On 2026-11-28 the Intel Wi-Fi card did not survive an s2idle suspend: the PCIe
link stayed down (`pcieport 0000:00:06.1: Data Link Layer Link Active not set`),
iwlwifi read `0xFFFFFFFF` from every register, and NetworkManager logged
`Couldn't initialize supplicant interface` until the reboot. Restarting
NetworkManager does nothing in that state.

`wifi-resume-fix.service` runs `usr/local/bin/wifi-resume-fix` after every wake.
It waits up to 20 s for the card to look healthy (PCI config readable, a
wireless interface exists, NetworkManager does not call it `unavailable`) and
exits if it does. Otherwise it tries 8 times: attempts 1-2 reload the driver
(`iwlmld`/`iwlwifi`), attempts 3-8 also remove the card from the PCI bus and
rescan. If all 8 fail it sends a critical desktop notification. It does nothing
when the Wi-Fi radio is switched off or NetworkManager is not running.

```sh
sudo install -m755 system/usr/local/bin/wifi-resume-fix /usr/local/bin/
sudo install -m644 system/etc/systemd/system/wifi-resume-fix.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable wifi-resume-fix.service
```

`./install.sh omen` installs it too. Check: `wifi-resume-fix check` (no root)
prints the health checks; `wifi-resume-fix notify-test` shows the failure
notification; `journalctl -u wifi-resume-fix` shows what each wake did.

### Root cause: the card is powered off in suspend (50-wifi-no-d3cold.rules)

The journal shows this on every suspend (9 of 9, Oct-Nov 2026, kernels 7.2 and
7.3, lid open or shut), and the 8 recovery attempts did not revive the card on
2026-11-29. The card and its root port `0000:00:06.1` share one ACPI power
resource; s2idle puts both in D3cold, which cuts it, and the link does not
retrain on wake. `etc/udev/rules.d/50-wifi-no-d3cold.rules` writes
`d3cold_allowed=0` on the card and the port so they stay in D3hot.

```sh
sudo install -m644 system/etc/udev/rules.d/50-wifi-no-d3cold.rules /etc/udev/rules.d/
sudo udevadm control --reload && sudo udevadm trigger --subsystem-match=pci --attr-match=class=0x028000
cat /sys/bus/pci/devices/0000:03:00.0/d3cold_allowed /sys/bus/pci/devices/0000:00:06.1/d3cold_allowed   # 0 0
```

After a suspend, `journalctl -k -b | grep 'Link Active not set'` should print
nothing new and `journalctl -u wifi-resume-fix -b` should say "card is fine".

## GPU Dynamic Boost switch without a password (polkit)

`etc/polkit-1/rules.d/50-nvidia-powerd.rules` lets the person at the machine
(active local session, group `wheel`) start and stop `nvidia-powerd.service`,
and nothing else. AGS Settings → Power → GPU uses it to switch Dynamic Boost
(BOOST = service running, ECO = stopped) with no sudo and no password prompt.
Remote (ssh) sessions, other units and enable/disable still need root.

```sh
sudo install -Dm644 system/etc/polkit-1/rules.d/50-nvidia-powerd.rules /etc/polkit-1/rules.d/50-nvidia-powerd.rules
```

polkit loads it immediately. `./install.sh omen` installs it too. Check: the
switch in Settings → Power → GPU works; without the rule it says how to install it.
Revert: `sudo rm /etc/polkit-1/rules.d/50-nvidia-powerd.rules`.
