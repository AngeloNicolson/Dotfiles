#!/usr/bin/env python3
"""Light the keyboard with a theme's keyboard look, on whatever this machine has.

    keyboard-apply.py <colour-theme>   apply (honours the Settings keyboard override)
    keyboard-apply.py --probe          print the backend in use; exit 1 if there is none

Called by apply-theme.sh on every theme switch and by AGS Settings -> Theme ->
Keyboard & Lights. Backends, first one found wins:

  omen     Omen per-key RGB (omen-rgb uv tool): the full per-key layout, via
           keyboard-lights.py on omen-rgb's own interpreter
  openrgb  any board OpenRGB knows: one static colour on its Keyboard devices
  sysfs    a kernel RGB backlight (/sys/class/leds/*kbd_backlight* with
           multi_intensity: ASUS, System76, Tuxedo, ...): one colour, if this
           user may write it (needs a udev rule otherwise)

Single-colour backends get the theme's base keyboard colour at full strength
with the theme's brightness as the level: a dimmed hex reads as off on LEDs.
"""
import glob, importlib.util, json, os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OMEN_PY = os.path.expanduser("~/.local/share/uv/tools/omen-rgb/bin/python")

def _kl():
    spec = importlib.util.spec_from_file_location("keyboard_lights", os.path.join(HERE, "keyboard-lights.py"))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m

def sysfs_led():
    for d in sorted(glob.glob("/sys/class/leds/*kbd_backlight*")):
        mi = os.path.join(d, "multi_intensity")
        if os.path.exists(mi) and os.access(mi, os.W_OK) and os.access(os.path.join(d, "brightness"), os.W_OK):
            return d
    return None

def openrgb_keyboards():
    try:
        out = subprocess.run(["openrgb", "--noautoconnect", "--list-devices"], capture_output=True,
                             text=True, timeout=20).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    idx, found = None, []
    for line in out.splitlines():
        head = line.split(":", 1)[0].strip()
        if head.isdigit(): idx = int(head)
        elif line.strip().lower().startswith("type:") and "keyboard" in line.lower() and idx is not None:
            found.append(idx)
    return found

def probe():
    if os.access(OMEN_PY, os.X_OK): return "omen"
    if subprocess.run(["sh", "-c", "command -v openrgb"], capture_output=True).returncode == 0 and openrgb_keyboards():
        return "openrgb"
    if sysfs_led(): return "sysfs"
    return None

def one_colour(KL, theme):
    """(r, g, b) at full strength and a 0..1 level for single-colour boards."""
    _, base, _, level = KL.build_frame(theme, brightness=1.0)
    with open(os.path.join(KL.THEME_DIR, theme + ".json")) as f:
        level = float(json.load(f).get("look", {}).get("keyboardBrightness", 0.3))
    top = max(base) or 1
    return tuple(round(c * 255 / top) for c in base), level

def main():
    args = sys.argv[1:]
    backend = probe()
    if args == ["--probe"]:
        print(backend or "none"); sys.exit(0 if backend else 1)
    if not args:
        sys.exit("usage: keyboard-apply.py <theme> | --probe")
    if not backend:
        print("keyboard: no RGB keyboard backend on this machine"); return
    if backend == "omen":
        os.execv(OMEN_PY, [OMEN_PY, os.path.join(HERE, "keyboard-lights.py"), *args])
    KL = _kl()
    theme = KL.keyboard_theme(args[0])
    rgb, level = one_colour(KL, theme)
    hexc = "%02X%02X%02X" % rgb
    if backend == "openrgb":
        for i in openrgb_keyboards():
            subprocess.run(["openrgb", "--noautoconnect", "-d", str(i), "-m", "static", "-c", hexc,
                            "-b", str(round(level * 100))], capture_output=True, timeout=20)
    else:
        d = sysfs_led()
        top = int(open(os.path.join(d, "max_brightness")).read())
        # channels are 0..max_brightness on most drivers
        open(os.path.join(d, "multi_intensity"), "w").write(" ".join(str(round(c * top / 255)) for c in rgb))
        open(os.path.join(d, "brightness"), "w").write(str(max(1, round(level * top))))
    print(f"keyboard: {backend}, {theme} keyboard colour #{hexc} at {level:.2f}")

if __name__ == "__main__":
    main()
