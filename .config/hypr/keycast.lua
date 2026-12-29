-- Key presses on screen (the shell's "show keys" switch, Settings → Display → Keys).
--
-- While the switch is on, every key press and release is passed to the shell
-- as a custom compositor event ("keycast,<keycode>,<1|0>"); the shell turns the
-- codes into names and draws them (ags/components/KeyCast.ts). Nothing is
-- written to disk and nothing is sent while the switch is off.
--
-- Only the shell switches it: keycast_set(true|false). The listener is dropped
-- whenever this file loads (compositor start, config reload), so it is never
-- on unless a running shell has just asked for it; the shell asks again after
-- a reload if its switch is still on.

-- Kept in _G so a config reload cannot leave a listener behind.
local st = _G.__keycast or {}
_G.__keycast = st
if st.sub then pcall(function() st.sub:remove() end); st.sub = nil end

function keycast_set(on)
  if on and not st.sub then
    st.sub = hl.on("input.keyboard.key", function(code, _, state)
      hl.dispatch(hl.dsp.event("keycast," .. tostring(code) .. "," .. tostring(state)))
    end)
  elseif not on and st.sub then
    pcall(function() st.sub:remove() end)
    st.sub = nil
  end
  return st.sub and "on" or "off"
end
