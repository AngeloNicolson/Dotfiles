-- Special workspaces open over a blank workspace.
--
-- A special workspace (browser, notes, candor, ...) is drawn on top of whatever
-- workspace is showing, so that workspace's windows sit behind it. Here, opening
-- one first moves the screen to an empty workspace, so nothing is behind it but
-- the wallpaper; closing it goes back to the workspace it was opened from.
--
-- It follows the event, not the keys, so every way of opening one is covered
-- (keybinds, open_special_term.sh, AGS). Rules:
--   * opened over a workspace that is already empty: nothing to do
--   * switching from one special straight to another keeps the same way back
--   * going to a normal workspace yourself while it is open (SUPER+3) puts the
--     special one away, and you stay on the workspace you went to
--   * if you put a window on the blank workspace, closing leaves you there

-- Kept in _G so a config reload neither forgets the way back nor listens twice.
local st = _G.__special_blank or { from = {}, blank = {} }
_G.__special_blank = st
if st.sub then pcall(function() st.sub:remove() end) end
if st.sub_ws then pcall(function() st.sub_ws:remove() end) end

local function sync()
  for _, m in ipairs(hl.get_monitors()) do
    local name, special, shown = m.name, m.active_special_workspace, m.active_workspace
    if special then
      if not st.from[name] and m.focused and shown and shown.id and shown.windows > 0 then
        st.from[name] = shown.id
        st.moving = true                                        -- this switch is ours, not the user's
        hl.dispatch(hl.dsp.focus({ workspace = "emptym" }))     -- an empty workspace on this monitor
        st.moving = false
        local blank = hl.get_active_workspace(name)
        st.blank[name] = blank and blank.id
        -- The switch takes the keyboard off the special workspace's window: give it back.
        if special.last_window then hl.dispatch(hl.dsp.focus({ window = special.last_window })) end
      end
    elseif st.from[name] then
      local back, blank = st.from[name], st.blank[name]
      st.from[name], st.blank[name] = nil, nil
      if shown and shown.id == blank and shown.windows == 0 then
        hl.dispatch(hl.dsp.focus({ workspace = back }))
      end
    end
  end
end

st.sub = hl.on("workspace.special_active", sync)

-- A normal workspace was switched to. If a special one is open over it and the
-- switch was not the move to the blank workspace above, put the special one away.
local function leave()
  if st.moving then return end
  for _, m in ipairs(hl.get_monitors()) do
    local special, shown = m.active_special_workspace, m.active_workspace
    if special and shown and shown.id ~= st.blank[m.name] then
      local name = special.name:gsub("^special:?", "")
      if name == "" then hl.dispatch(hl.dsp.workspace.toggle_special())
      else hl.dispatch(hl.dsp.workspace.toggle_special(name)) end
    end
  end
end

st.sub_ws = hl.on("workspace.active", leave)
