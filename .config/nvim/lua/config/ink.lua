-- ink: the drawing pane beside your notes (~/projects/personal/ink).
--
-- While the pane is open, the picture linked nearest the cursor in a markdown
-- note is shown in it: ![[name.png]], ![[name.png|320]] or ![alt](path).
-- Drawings are .ink.svg files: plain SVGs that Obsidian and browsers show too.
--
--   :InkPane         open / close the pane          <leader>np
--   :InkNew [name]   new drawing, link it below the cursor, draw   <leader>nx
--   :InkEdit         draw on the drawing under the cursor          <leader>nX
--                    (on a picture: draws on a copy, the link moves to it)
--   :InkOpen         the drawing/picture under the cursor in its own window
local M = {}

local uv = vim.uv
local SOCK = (os.getenv("XDG_RUNTIME_DIR") or "/tmp") .. "/ink.sock"
local IMAGE = { png = true, jpg = true, jpeg = true, gif = true, webp = true, svg = true }
local SCAN = 40 -- lines above/below the cursor searched for a link

local last_sent = nil
local timer = nil
local found = {} -- vault root .. name -> path (basename search results)

-- One command to the pane; on_done(ok) is called on the main loop.
local function send(line, on_done)
	local pipe = uv.new_pipe(false)
	pipe:connect(SOCK, function(err)
		if err then
			pipe:close()
			if on_done then vim.schedule(function() on_done(false) end) end
			return
		end
		pipe:write(line .. "\n", function()
			pipe:shutdown(function()
				pipe:close()
				if on_done then vim.schedule(function() on_done(true) end) end
			end)
		end)
	end)
end

-- Retries while a just-started pane is still opening its socket.
local function send_when_ready(line, tries)
	tries = tries or 20
	send(line, function(ok)
		if not ok and tries > 1 then
			vim.defer_fn(function() send_when_ready(line, tries - 1) end, 150)
		elseif not ok then
			vim.notify("ink: the pane did not start (is `ink` on PATH?)", vim.log.levels.WARN)
		end
	end)
end

local function vault_root(file)
	local hit = vim.fs.find(".obsidian", { path = vim.fs.dirname(file), upward = true, type = "directory" })[1]
	return hit and vim.fs.dirname(hit) or nil
end

local function is_image(target)
	local ext = target:match("%.([%w]+)$")
	return ext and IMAGE[ext:lower()] or false
end

-- Links in one line: { target, s, e, size } with 1-based columns; size is
-- the "|320" of a wiki embed (kept when the link is rewritten).
local function links_in(line)
	local out = {}
	for s, inner, e in line:gmatch("()!%[%[([^%]]+)%]%]()") do
		local t = vim.trim(inner:gsub("|.*$", ""):gsub("#.*$", ""))
		if is_image(t) then out[#out + 1] = { t, s, e - 1, inner:match("|.*$") or "" } end
	end
	for s, inner, e in line:gmatch("()!%[[^%]]*%]%(([^)]+)%)()") do
		local t = vim.trim(inner:gsub('%s+".*"$', ""))
		t = t:gsub("^<(.*)>$", "%1"):gsub("%%(%x%x)", function(h) return string.char(tonumber(h, 16)) end)
		if not t:match("^%a+://") and is_image(t) then out[#out + 1] = { t, s, e - 1, "" } end
	end
	return out
end

-- The link the cursor is on, else the nearest one (ties go to the one above).
-- Returns the target, plus { lnum, s, e, size } for rewriting the link.
local function link_near_cursor()
	local row, col = unpack(vim.api.nvim_win_get_cursor(0))
	col = col + 1
	local here = links_in(vim.api.nvim_get_current_line())
	if #here > 0 then
		local best, bd = nil, math.huge
		for _, l in ipairs(here) do
			local d = (col < l[2] and l[2] - col) or (col > l[3] and col - l[3]) or 0
			if d < bd then best, bd = l, d end
		end
		return best[1], { row, best[2], best[3], best[4] }
	end
	local first = math.max(1, row - SCAN)
	local lines = vim.api.nvim_buf_get_lines(0, first - 1, row + SCAN, false)
	local best, at, bd = nil, nil, math.huge
	for i, line in ipairs(lines) do
		local lnum = first + i - 1
		local d = math.abs(lnum - row) + (lnum > row and 0.5 or 0)
		if d < bd then
			local l = links_in(line)[1]
			if l then best, at, bd = l[1], { lnum, l[2], l[3], l[4] }, d end
		end
	end
	return best, at
end

-- Obsidian's way: path as written (note-relative or vault-relative), else the
-- vault's assets/, else any file with that name in the vault.
local function resolve(target)
	local note = vim.api.nvim_buf_get_name(0)
	if target:sub(1, 1) == "/" then return target end
	if target:sub(1, 2) == "~/" then return vim.fn.expand(target) end
	local exists = function(p) return uv.fs_stat(p) ~= nil end
	local rel = vim.fs.normalize(vim.fs.dirname(note) .. "/" .. target)
	if exists(rel) then return rel end
	local root = vault_root(note)
	if not root then return nil end
	for _, p in ipairs({ root .. "/" .. target, root .. "/assets/" .. target }) do
		if exists(p) then return vim.fs.normalize(p) end
	end
	local name = vim.fs.basename(target)
	local key = root .. "\0" .. name
	if found[key] == nil or (found[key] and not exists(found[key])) then
		found[key] = vim.fs.find(name, { path = root, type = "file", limit = 1 })[1] or false
	end
	return found[key] or nil
end

local function follow()
	local target = link_near_cursor()
	local path = target and resolve(target)
	if path and path ~= last_sent then
		last_sent = path
		send("show " .. path)
	end
end

local function on_move()
	if not uv.fs_stat(SOCK) then return end -- no pane: nothing to do
	if timer then timer:stop() else timer = uv.new_timer() end
	timer:start(120, 0, vim.schedule_wrap(follow))
end

local function start_pane()
	if vim.fn.executable("ink") == 0 then
		vim.notify("ink is not installed (cmake --install build --prefix ~/.local)", vim.log.levels.ERROR)
		return false
	end
	vim.fn.jobstart({ "ink", "--pane" }, { detach = true })
	last_sent = nil
	return true
end

-- Opens the pane unless one is open already (the notes workspace starts with it).
function M.ensure()
	local pipe = uv.new_pipe(false)
	pipe:connect(SOCK, function(err)
		pipe:close()
		if err then vim.schedule(start_pane) end
	end)
end

function M.toggle()
	send("quit", function(was_running)
		if was_running then return end
		if start_pane() then
			vim.defer_fn(function()
				local target = link_near_cursor()
				local path = target and resolve(target)
				if path then
					last_sent = path
					send_when_ready("show " .. path)
				end
			end, 200)
		end
	end)
end

local function open(verb, path)
	send(verb .. " " .. path, function(ok)
		if not ok and start_pane() then send_when_ready(verb .. " " .. path) end
	end)
	last_sent = path
end

function M.new(name)
	local note = vim.api.nvim_buf_get_name(0)
	local root = vault_root(note) or vim.fs.dirname(note)
	name = (name and name ~= "") and name or os.date("drawing-%Y%m%d-%H%M%S")
	name = name:gsub("%.ink%.svg$", ""):gsub("[/\\]", "-")
	local rel = "assets/drawings/" .. name .. ".ink.svg"
	local path = root .. "/" .. rel
	if uv.fs_stat(path) then
		vim.notify("ink: " .. rel .. " already exists; :InkEdit on its link draws on it", vim.log.levels.WARN)
		return
	end
	local row = vim.api.nvim_win_get_cursor(0)[1]
	vim.api.nvim_buf_set_lines(0, row, row, false, { "![[" .. rel .. "]]" })
	vim.api.nvim_win_set_cursor(0, { row + 1, 0 })
	open("new", path)
end

-- Draw on a picture: ink copies it into assets/drawings/<name>.ink.svg (the
-- original file is never changed) and the link is switched to the copy.
-- `u` puts the old link back.
local function annotate(target, at)
	local src = resolve(target)
	if not src then return vim.notify("ink: can't find " .. target, vim.log.levels.WARN) end
	local note = vim.api.nvim_buf_get_name(0)
	local root = vault_root(note) or vim.fs.dirname(note)
	local stem = vim.fs.basename(src):gsub("%.[^.]+$", "")
	local rel = "assets/drawings/" .. stem .. ".ink.svg"
	local n = 1
	while uv.fs_stat(root .. "/" .. rel) do -- never reuse another picture's copy
		n = n + 1
		rel = "assets/drawings/" .. stem .. "-" .. n .. ".ink.svg"
	end
	local lnum, s, e, size = at[1], at[2], at[3], at[4]
	local line = vim.api.nvim_buf_get_lines(0, lnum - 1, lnum, false)[1]
	local link = "![[" .. rel .. size .. "]]"
	vim.api.nvim_buf_set_lines(0, lnum - 1, lnum, false, { line:sub(1, s - 1) .. link .. line:sub(e + 1) })
	open("annotate", src .. "\t" .. root .. "/" .. rel)
	last_sent = root .. "/" .. rel
end

function M.edit()
	local target, at = link_near_cursor()
	if not target then return vim.notify("ink: no picture link near the cursor", vim.log.levels.WARN) end
	if not target:match("%.ink%.svg$") then return annotate(target, at) end
	local path = resolve(target)
	if not path then -- link written by hand before the file exists
		local root = vault_root(vim.api.nvim_buf_get_name(0)) or vim.fn.expand("%:p:h")
		path = root .. "/" .. target
		return open("new", path)
	end
	open("edit", path)
end

function M.open_window()
	local target = link_near_cursor()
	local path = target and resolve(target)
	if not path then return vim.notify("ink: no picture link near the cursor", vim.log.levels.WARN) end
	if vim.fn.executable("ink") == 0 then return vim.notify("ink is not installed", vim.log.levels.ERROR) end
	vim.fn.jobstart({ "ink", path }, { detach = true })
end

function M.setup()
	vim.api.nvim_create_user_command("InkPane", M.toggle, { desc = "ink: open/close the drawing pane" })
	vim.api.nvim_create_user_command("InkNew", function(o) M.new(o.args) end, { nargs = "?", desc = "ink: new drawing here" })
	vim.api.nvim_create_user_command("InkOpen", M.open_window, { desc = "ink: open the drawing under the cursor in its own window" })
	vim.api.nvim_create_user_command("InkEdit", M.edit, { desc = "ink: draw on the drawing under the cursor" })
	vim.keymap.set("n", "<leader>np", M.toggle, { desc = "Drawing pane (ink)" })
	vim.keymap.set("n", "<leader>nx", function() M.new() end, { desc = "New drawing (ink)" })
	vim.keymap.set("n", "<leader>nX", M.edit, { desc = "Draw on drawing under cursor (ink)" })
	local group = vim.api.nvim_create_augroup("ink", { clear = true })
	vim.api.nvim_create_autocmd({ "CursorMoved", "BufEnter" }, {
		group = group,
		pattern = "*.md",
		callback = on_move,
	})
end

return M
