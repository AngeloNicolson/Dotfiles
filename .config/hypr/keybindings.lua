-- ╻┏ ┏━╸╻ ╻┏┓ ╻┏┓╻╺┳┓╻┏┓╻┏━╸┏━┓
-- ┣┻┓┣╸ ┗┳┛┣┻┓┃┃┗┫ ┃┃┃┃┗┫┃╺┓┗━┓
-- ╹ ╹┗━╸ ╹ ┗━┛╹╹ ╹╺┻┛╹╹ ╹┗━┛┗━┛

local lib = require("lib")

local mainMod = "SUPER" -- windows key
local dsp = hl.dsp

-- Modifier rules:
--   SUPER                - focus & navigate (workspaces, windows, desktop UI)
--   SUPER + SHIFT        - move & send (push windows to workspaces/positions)
--   SUPER + CTRL         - window properties (resize, float, pin, fullscreen, kill, layout)
--   RIGHT ALT / MOD5     - app launching & standard shortcuts (Tab, F4)

local function bind(mods, key, dispatcher, opts)
  local keys = (mods ~= "" and (mods .. " + ") or "") .. key
  return hl.bind(keys, dispatcher, opts)
end

-- ── Focus & Navigate (SUPER + HJKL / 1-7) ──────────────────────────────────

bind(mainMod, "H", dsp.focus({ direction = "l" }))
bind(mainMod, "L", dsp.focus({ direction = "r" }))
bind(mainMod, "K", dsp.focus({ direction = "u" }))
bind(mainMod, "J", dsp.focus({ direction = "d" }))

for _, ws in ipairs({ 1, 2, 3, 4, 5, 6, 7 }) do
  bind(mainMod, tostring(ws), dsp.focus({ workspace = ws }))
end

bind(mainMod, "mouse_down", dsp.focus({ workspace = "e+1" }))
bind(mainMod, "mouse_up",   dsp.focus({ workspace = "e-1" }))

-- Special workspaces
bind(mainMod, "B", dsp.workspace.toggle_special("browser"))
bind(mainMod, "D", dsp.workspace.toggle_special("document"))
bind(mainMod, "M", dsp.workspace.toggle_special("media"))
-- Terminal apps in their own scratchpad (started on first press)
bind(mainMod, "C", dsp.exec_cmd("~/.config/hypr/scripts/open_special_term.sh candor Candor candor"))
bind(mainMod, "N", dsp.exec_cmd("~/.config/hypr/scripts/open_special_term.sh notes Notes ~/.config/hypr/scripts/notes.sh"))
bind(mainMod, "S", dsp.workspace.toggle_special())
bind(mainMod, "V", dsp.exec_cmd("ags request verse"))  -- verse of the day screen (only if the installer was answered Y)
-- Peek at the wallpaper: windows go transparent while SUPER+Z is held (peek.lua)
bind(mainMod, "Z", require("peek").show)
bind(mainMod, "Z", require("peek").hide, { release = true })

-- ── Move & Send (SUPER + SHIFT + HJKL / 1-7) ───────────────────────────────

bind(mainMod .. " + SHIFT", "H", dsp.window.move({ direction = "l" }))
bind(mainMod .. " + SHIFT", "L", dsp.window.move({ direction = "r" }))
bind(mainMod .. " + SHIFT", "K", dsp.window.move({ direction = "u" }))
bind(mainMod .. " + SHIFT", "J", dsp.window.move({ direction = "d" }))

for _, ws in ipairs({ 1, 2, 3, 4, 5, 6, 7 }) do
  bind(mainMod .. " + SHIFT", tostring(ws), dsp.window.move({ workspace = ws, follow = false }))
end

bind(mainMod .. " + SHIFT", "B", dsp.window.move({ workspace = "special:browser",  follow = false }))
bind(mainMod .. " + SHIFT", "D", dsp.window.move({ workspace = "special:document", follow = false }))
bind(mainMod .. " + SHIFT", "M", dsp.window.move({ workspace = "special:media",    follow = false }))
bind(mainMod .. " + SHIFT", "N", dsp.window.move({ workspace = "special:notes",    follow = false }))
bind(mainMod .. " + SHIFT", "S", dsp.window.move({ workspace = "special",          follow = false }))

-- ── Window Properties (SUPER + CTRL) ────────────────────────────────────────

-- Resize (HJKL / arrows)
for key, delta in pairs({
  H = { -30, 0 }, L = { 30, 0 }, K = { 0, -30 }, J = { 0, 30 },
  left = { -30, 0 }, right = { 30, 0 }, up = { 0, -30 }, down = { 0, 30 },
}) do
  bind(mainMod .. " + CTRL", key, dsp.window.resize({ x = delta[1], y = delta[2], relative = true }), { repeating = true })
end

bind(mainMod .. " + CTRL", "X", dsp.window.close())
bind(mainMod .. " + CTRL", "W", function()
  lib.toggle_floating({ kitty = { 0.45, 0.50 } }, { 0.75, 0.80 })
end)
bind(mainMod .. " + CTRL", "P",      dsp.window.pin())
bind(mainMod .. " + CTRL", "Return", dsp.window.fullscreen())
bind(mainMod .. " + CTRL", "T",      dsp.layout("togglesplit")) -- dwindle

-- Mouse move/resize
bind(mainMod, "mouse:272", dsp.window.drag(),   { mouse = true })
bind(mainMod, "mouse:273", dsp.window.resize(), { mouse = true })

-- ── Desktop UI (SUPER) ──────────────────────────────────────────────────────

-- AGS
bind(mainMod,             "G",   dsp.workspace.toggle_special("kondor"))
bind(mainMod,             "T",   dsp.exec_cmd("ags request toggle-periodic-table"))
bind(mainMod .. " + SHIFT", "P",   dsp.exec_cmd("ags request toggle-displays")) -- arrange screens / pin workspaces
bind(mainMod,             "W",   dsp.exec_cmd("ags request toggle-wallpapers"))  -- wallpaper carousel + themes
bind(mainMod,             "U",   dsp.exec_cmd("ags request toggle-clerestory"))  -- Clerestory: the notification centre
bind(mainMod,             "comma", dsp.exec_cmd("ags request toggle-settings"))  -- settings window
bind(mainMod .. " + SHIFT", "code:47", dsp.exec_cmd("ags request cmdline"))   -- `:` command bar (nvim-style); keycode, since SHIFT turns the keysym into colon
bind(mainMod,             "grave", dsp.exec_cmd("~/.config/hypr/scripts/wlogout.sh"))  -- power menu (wlogout, 43PR style)
bind(mainMod,             "space", dsp.exec_cmd("~/.config/hypr/scripts/launcher.sh"))  -- app launcher (rofi, 43PR style)
bind(mainMod,             "A",   dsp.exec_cmd("ags request toggle-destination"))  -- Destiny-style Destination menu
bind(mainMod .. " + SHIFT", "A",   dsp.exec_cmd("ags request toggle-galaxy"))       -- Galaxy overlay
bind(mainMod,             "slash", dsp.exec_cmd("~/.config/hypr/scripts/keybinds-menu.sh"))  -- keybind cheat sheet
bind(mainMod,             "P",   dsp.exec_cmd("ags request toggle-planner"))  -- planner + pomodoro popup

-- Screenshot
bind(mainMod,             "I", dsp.exec_cmd("~/.config/hypr/scripts/screenshot.sh s"))  -- drag to snip / click window
bind(mainMod .. " + CTRL",  "I", dsp.exec_cmd("~/.config/hypr/scripts/screenshot.sh sf")) -- frozen screen snip
bind(mainMod .. " + SHIFT", "I", dsp.exec_cmd("~/.config/hypr/scripts/screenshot.sh m"))  -- print focused monitor
bind("",                  "print", dsp.exec_cmd("~/.config/hypr/scripts/screenshot.sh p")) -- print all monitors



-- ── App Launching (RIGHT ALT / MOD5) ────────────────────────────────────────

bind("MOD5", "Return", dsp.exec_cmd("foot"))
bind("MOD5", "F",      dsp.exec_cmd("firefox"))
-- Right-Alt+B - Zen on the browser overlay. rules.lua routes the window to
-- special:browser; zen-overlay starts it only if it isn't already running and
-- then reveals the overlay. SUPER+B remains the plain show/hide toggle.
-- (qutebrowser is still reachable through the Right-Alt+W profile chord.)
bind("MOD5", "B",      dsp.exec_cmd("$HOME/.local/bin/zen-overlay"))
bind("MOD5", "E",      dsp.exec_cmd("nemo"))  -- optional app, not in the package lists (pacman -S nemo)
bind("MOD5", "A",      dsp.exec_cmd("$HOME/.local/bin/armorpaint"))

-- Browser profiles - leader chord: Right-Alt+W, then w=work / p=personal / d=dev
-- (qutebrowser is an optional app, not in the package lists: pacman -S qutebrowser)
bind("MOD5", "W", dsp.submap("browser"))
hl.define_submap("browser", function()
  local function launch(key, cmd)
    hl.bind(key, function()
      hl.dispatch(dsp.exec_cmd(cmd))
      hl.dispatch(dsp.submap("reset"))
    end)
  end
  -- `--qt-flag disable-gpu` removed 2026-09-08: it was masking a QtWebEngine
  -- crash in Mesa's libgallium at the cost of CPU-only rendering. The real fix
  -- now lives in qutebrowser's config.py (QSG_RHI_BACKEND=vulkan plus
  -- --use-gl=angle --use-angle=vulkan), so the GPU can be used again.
  -- Routed through qb-overlay so each profile reveals the browser overlay and,
  -- crucially, is checked for *per profile*: pressing these with another
  -- profile already open still starts the one you asked for. Each profile keeps
  -- its own cookies, history and named sessions (<basedir>/data/sessions).
  launch("W", "$HOME/.local/bin/qb-overlay work")
  launch("P", "$HOME/.local/bin/qb-overlay personal")
  launch("D", "$HOME/.local/bin/qb-overlay dev")
  hl.bind("escape", dsp.submap("reset"))
end)

bind("MOD5", "Y",  dsp.exec_cmd("foot -e ttyper"))  -- optional app, not in the package lists (pacman -S ttyper)
bind("MOD5", "V",  dsp.exec_cmd("~/.config/hypr/scripts/yt-x.sh"))  -- yt-x: YouTube in the terminal
bind("MOD5", "N",  dsp.exec_cmd("blender"))        -- optional app, not in the package lists (pacman -S blender)
bind("MOD5", "C",  dsp.window.cycle_next())
bind("MOD5", "X",  dsp.window.close())
bind("MOD5", "F4", dsp.exec_cmd("hyprctl kill"))

-- ── Hardware & System ────────────────────────────────────────────────────────

-- Blur cycle (light → default → heavy) - "transparency button"
bind("", "XF86Calculator", lib.cycle_blur)

-- Rotate the external monitor (auto-detected, first non-laptop output) landscape <-> portrait
bind("SUPER + SHIFT", "XF86Assistant", dsp.exec_cmd("~/.config/hypr/scripts/rotate_external.sh"))
bind("SUPER + SHIFT", "code:201",      dsp.exec_cmd("~/.config/hypr/scripts/rotate_external.sh"))

-- Brightness
bind("", "XF86MonBrightnessUp",   dsp.exec_cmd("~/.config/hypr/scripts/brightnesscontrol.sh i"), { repeating = true, locked = true })
bind("", "XF86MonBrightnessDown", dsp.exec_cmd("~/.config/hypr/scripts/brightnesscontrol.sh d"), { repeating = true, locked = true })

-- Lid switch: bound in hyprland.lua (scripts/lid-switch.sh)
-- Power key: suspend (hypridle's before_sleep_cmd locks first). logind's own
-- HandlePowerKey (poweroff) is inhibited by scripts/lid-inhibit.sh, so this is
-- the only action; locked = true keeps it working on the lock screen.
bind("", "XF86PowerOff", dsp.exec_cmd("systemctl suspend"), { locked = true })

-- Lock screen: scripts/lock.sh enters this submap for as long as hyprlock runs
-- and resets it when the locker exits. Space is swallowed here (locked = true so
-- it fires under the session lock) - it is the "press Space to start" key for
-- the keyboard scanner's password-entry mode and must not land in hyprlock's
-- password field. Every other key passes through to hyprlock as normal. kitt
-- resets this submap once entry mode starts (so only the first Space is eaten)
-- and re-enters it when the scanner resumes; see scripts/lock.sh.
-- (Injecting a stand-in key with send_key_state to wake a fade_on_empty field
-- was tried 2026-10-31 and garbled the input; the field is simply always shown.)
hl.define_submap("locked", function()
  hl.bind("space", function() end, { locked = true })
end)

