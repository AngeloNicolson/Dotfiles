-- Peek at the wallpaper: while the key is held every window is fully
-- transparent (the wallpaper and its clock show through); letting go brings
-- them back. Nothing is moved, hidden or switched - windows keep their place
-- and the keyboard focus.
--
-- Opacity is set by a window rule with `override`, the same way the theme sets
-- it (custom/theme.lua), so it wins whatever the theme's own opacity is. Blur
-- and shadows are switched off for the hold: both are drawn behind a window
-- even when the window itself is invisible.

-- Kept in _G so a config reload switches the old rules off instead of leaving
-- them behind (and so a reload in the middle of a hold cannot leave it stuck).
local st = _G.__peek or {}
_G.__peek = st
for _, r in ipairs(st.rules or {}) do pcall(function() r:set_enabled(false) end) end
st.rules = nil

-- Among rules that match, the one made last wins, and the theme makes a new
-- opacity rule on every theme change. So ours are made on the first press (after
-- the whole config has loaded) and the theme's are switched off for the hold.
local THEME_RULES = { "__theme_opacity", "__theme_opacity_keep", "__theme_opacity_fs" }

local function rule(spec)
  local r = hl.window_rule(spec)
  r:set_enabled(false)
  return r
end

local function rules()
  if not st.rules then
    st.rules = {
      rule({ name = "peek", match = { class = ".*" }, opacity = "0.0 override 0.0 override" }),
      rule({ name = "peek-fullscreen", match = { class = ".*", fullscreen_state_internal = 2 }, opacity = "0.0 override 0.0 override" }),
    }
  end
  return st.rules
end

local function theme_rules(on)
  for _, k in ipairs(THEME_RULES) do
    local r = _G[k]
    if r then pcall(function() r:set_enabled(on) end) end
  end
end

-- livewall draws rain-streaked glass on the wallpaper where the terminals are;
-- while this file exists it leaves the glass out (livewall/src/main.cpp).
local FLAG = (os.getenv("XDG_RUNTIME_DIR") or "/tmp") .. "/livewall-peek"
os.remove(FLAG)  -- left over from a hold that never ended

local function restore_decoration()
  if not st.saved then return end
  hl.config({ decoration = { blur = { enabled = st.saved.blur }, shadow = { enabled = st.saved.shadow } } })
  st.saved = nil
end
restore_decoration()  -- reloaded during a hold

local function show()
  if not st.saved then
    st.saved = {
      blur   = hl.get_config("decoration.blur.enabled"),
      shadow = hl.get_config("decoration.shadow.enabled"),
    }
  end
  hl.config({ decoration = { blur = { enabled = false }, shadow = { enabled = false } } })
  local f = io.open(FLAG, "w")
  if f then f:close() end
  theme_rules(false)
  for _, r in ipairs(rules()) do r:set_enabled(true) end
end

local function hide()
  for _, r in ipairs(st.rules or {}) do r:set_enabled(false) end
  os.remove(FLAG)
  theme_rules(true)
  restore_decoration()
end

st.show, st.hide = show, hide
return { show = show, hide = hide }
