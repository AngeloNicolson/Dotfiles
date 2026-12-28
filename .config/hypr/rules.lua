-- Foot terminal - semi-transparent
-- Hyprland 0.56+: foot requests blur itself via ext-background-effect only when it is transparent client-side, so alpha lives in foot.ini now
-- hl.window_rule({ match = { class = "^foot$" }, opacity = "0.75 override 0.75 override" })

-- ink drawing pane (Neovim :InkPane): tiles beside the terminal that opened it
-- and leaves the keyboard there, so typing in the note carries on.
hl.window_rule({ match = { class = "^ink-pane$" }, no_initial_focus = true })

-- Swappy (screenshot editor) - float and center
hl.window_rule({
  match  = { class = "^swappy$" },
  float  = true,
  size   = { "monitor_w*0.8", "monitor_h*0.8" },
  center = true,
})

-- ╻ ╻┏━┓┏━┓╻┏ ┏━┓┏━┓┏━┓┏━╸┏━╸   ┏━┓╻ ╻╻  ┏━╸┏━┓
-- ┃╻┃┃ ┃┣┳┛┣┻┓┗━┓┣━┛┣━┫┃  ┣╸    ┣┳┛┃ ┃┃  ┣╸ ┗━┓
-- ┗┻┛┗━┛╹┗╸╹ ╹┗━┛╹  ╹ ╹┗━╸┗━╸   ╹┗╸┗━┛┗━╸┗━╸┗━┛

-- Overlays (browser/document/media) get wide gaps around the app; the
-- full-screen terminal/app scratchpads keep tight ones.
-- To pin a special workspace to one monitor, add `monitor = "<name>"` in the
-- gitignored custom/rules.lua (see custom/rules.lua.example) - not here.
for _, ws in ipairs({ "special", "special:browser", "special:document", "special:media" }) do
  hl.workspace_rule({ workspace = ws, gaps_in = 24, gaps_out = 64 })
end
for _, ws in ipairs({ "special:kondor", "special:notes", "special:candor" }) do
  hl.workspace_rule({ workspace = ws, gaps_in = 8, gaps_out = 16 })
end

-- Route apps to special workspaces
hl.window_rule({ match = { class = "^firefox$" }, workspace = "special:browser silent" })
-- Zen maps its main window floating (1200x720) - force it to tile like Firefox.
hl.window_rule({ match = { class = "^zen$" }, workspace = "special:browser silent", tile = true })

-- qutebrowser. Note the class is "org.qutebrowser.qutebrowser" (native Wayland),
-- NOT the bare "qutebrowser" it reported while it was still running on XWayland.
hl.window_rule({ match = { class = "^org\\.qutebrowser\\.qutebrowser$" }, workspace = "special:browser silent" })

-- Browser file-chooser (xdg-desktop-portal-gtk) is a separate toplevel, not a
-- child of Firefox, so it doesn't inherit the special:browser routing. Send it
-- to the same overlay and float it so it sits on top of Firefox - visible and
-- clickable. No pin (pinning made closing a dialog hide the overlay).
hl.window_rule({ match = { class = "^xdg-desktop-portal-gtk$" }, float = true, workspace = "special:browser silent" })
hl.window_rule({ match = { class = "^org\\.pwmt\\.zathura$" }, workspace = "special:document silent" })
hl.window_rule({ match = { class = "^mpv$" },          workspace = "special:media silent" })
hl.window_rule({ match = { class = "^blender$" },      workspace = "special:kondor silent", tile = true, maximize = true })
hl.window_rule({ match = { class = "^notes-terminal$" }, workspace = "special:notes silent",  tile = true, maximize = true })
hl.window_rule({ match = { class = "^candor-terminal$" }, workspace = "special:candor silent", tile = true, maximize = true })

-- ╻  ┏━┓╻ ╻┏━╸┏━┓   ┏━┓╻ ╻╻  ┏━╸┏━┓
-- ┃  ┣━┫┗┳┛┣╸ ┣┳┛   ┣┳┛┃ ┃┃  ┣╸ ┗━┓
-- ┗━╸╹ ╹ ╹ ┗━╸╹┗╸   ╹┗╸┗━┛┗━╸┗━╸┗━┛

hl.layer_rule({ match = { namespace = "logout" }, blur = true })   -- wlogout
hl.layer_rule({ match = { namespace = "workspace_osd" }, no_anim = true })

-- App launcher (rofi): blur behind its translucent box and pop it in smoothly
-- (43PR's layer rule + a popin animation).
hl.layer_rule({ match = { namespace = "rofi" }, blur = true, ignore_alpha = 0.15, animation = "popin 90%" })

-- AGS Settings window: frost the whole screen behind its dimmed backdrop.
hl.layer_rule({ match = { namespace = "settings" }, blur = true, ignore_alpha = 0.2 })
-- Every other glass popup (theme.ts @glass_*): frost what is behind it too.
for _, ns in ipairs({ "cmdline", "periodic", "bluetooth", "displays", "break-popup", "shield-panel", "notification-center" }) do
  hl.layer_rule({ match = { namespace = ns }, blur = true, ignore_alpha = 0.2 })
end

-- AGS planner + pomodoro popup: blur behind its glass panels.
hl.layer_rule({ match = { namespace = "planner" }, blur = true, ignore_alpha = 0.2 })
-- Herald (AGS notifications): blur behind the glass cards. dunst, the fallback
-- when AGS is down, uses the same namespace. No compositor animation: Herald
-- slides its own cards (down on arrival, off to the right when they go), and
-- the compositor's would stretch them.
hl.layer_rule({ match = { namespace = "notifications" }, blur = true, ignore_alpha = 0.2, no_anim = true })
-- AGS FRAME bar: same, the band + rail backdrop blurs like a terminal when translucent.
hl.layer_rule({ match = { namespace = "frame-backdrop" }, blur = true, ignore_alpha = 0.2 })

-- AGS wallpaper carousel (SUPER+W): the strips appear instantly (no_anim) over
-- a separate frosted backdrop layer that fades in - blur included - over 1.7s.
-- The carousel stretches fadeLayersIn for that one map (WallpaperCarousel.tsx).
hl.layer_rule({ match = { namespace = "wallpapers" }, no_anim = true })
hl.layer_rule({ match = { namespace = "wallpapers-backdrop" }, blur = true, ignore_alpha = 0.2, animation = "fade" })
