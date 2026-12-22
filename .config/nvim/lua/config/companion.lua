-- Companion in a side window: the real program in a terminal, so chats, tools,
-- library search, roles and approvals are the same as outside the editor, and a
-- chat started in one place can be carried on in the other.
--
--   <A-c>        show / hide it (from anywhere, also while typing in it)
--   <leader>ac   the same; with a selection: put the code in the message (also ga)
--   <leader>as   pick a saved chat        <leader>an   new chat here
--   <leader>ae   explain the selection, or the function under the cursor
--
-- Hiding the window leaves the chat running. One chat runs at a time: Companion
-- lets only one session per folder change files.
local M = {}

local WIDTH = 0.42
local chat = nil -- { buf, job, ready, queue }

local function window()
	if not chat then return nil end
	for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
		if vim.api.nvim_win_get_buf(win) == chat.buf then return win end
	end
end

local function show()
	local win = window()
	if win then
		vim.api.nvim_set_current_win(win)
	else
		vim.cmd("botright vsplit")
		win = vim.api.nvim_get_current_win()
		vim.api.nvim_win_set_buf(win, chat.buf)
		vim.api.nvim_win_set_width(win, math.max(60, math.floor(vim.o.columns * WIDTH)))
		for opt, value in pairs({ number = false, relativenumber = false, signcolumn = "no", foldcolumn = "0",
			spell = false, list = false, cursorline = false, winfixwidth = true, scrolloff = 0, sidescrolloff = 0 }) do
			vim.api.nvim_set_option_value(opt, value, { win = win, scope = "local" })
		end
	end
	vim.cmd.startinsert()
end

local function hide()
	local win = window()
	if not win then return end
	if #vim.api.nvim_tabpage_list_wins(0) == 1 then vim.cmd("leftabove vnew") end -- never the last window
	vim.api.nvim_win_close(win, false)
	vim.cmd.stopinsert()
end

-- Files Companion edits show up in their buffers. Driven by its output, at most
-- every two seconds; nothing runs while it is quiet.
local reload_waiting = false
local function reload_soon()
	if reload_waiting then return end
	reload_waiting = true
	vim.defer_fn(function()
		reload_waiting = false
		if vim.fn.getcmdwintype() == "" then vim.cmd("silent! checktime") end
	end, 2000)
end

local function flush(c)
	if not c.ready then return end
	for _, text in ipairs(c.queue) do vim.fn.chansend(c.job, text) end
	c.queue = {}
end

local function start(args, cwd)
	if vim.fn.executable("companion") ~= 1 then
		vim.notify("companion is not on PATH", vim.log.levels.ERROR)
		return false
	end
	local c = { buf = vim.api.nvim_create_buf(false, true), ready = false, queue = {} }
	vim.bo[c.buf].bufhidden = "hide"
	chat = c
	show() -- first, so the terminal starts at the size it will have
	c.job = vim.fn.jobstart(vim.list_extend({ "companion" }, args or {}), {
		term = true,
		cwd = cwd,
		on_stdout = function(_, data)
			-- Its input line is up once it asks for bracketed paste.
			if not c.ready and table.concat(data):find("?2004h", 1, true) then
				c.ready = true
				vim.defer_fn(function() flush(c) end, 100)
			end
			reload_soon()
		end,
		on_exit = function(_, code)
			vim.schedule(function()
				if chat == c then
					if code == 0 or c.stopping then hide() end
					chat = nil
				end
				if (code == 0 or c.stopping) and vim.api.nvim_buf_is_valid(c.buf) then
					vim.api.nvim_buf_delete(c.buf, { force = true })
				end -- after an error the window stays, so its message can be read
			end)
		end,
	})
	vim.bo[c.buf].filetype = "companion"
	vim.cmd.startinsert()
	return true
end

-- Ends the running chat. Companion saves after every step, so at most the reply
-- being written is lost, and only after asking.
local function stop()
	if not chat then return true end
	if vim.fn.confirm("Close the chat that is open? It is saved and can be picked again.", "&Yes\n&No", 1) ~= 1 then return false end
	local c = chat
	c.stopping = true
	vim.fn.jobstop(c.job)
	vim.fn.jobwait({ c.job }, 3000)
	hide()
	chat = nil
	return true
end

local function workspace()
	return vim.fs.root(0, ".git") or vim.fn.getcwd()
end

function M.toggle()
	if window() then hide()
	elseif chat then show()
	else start({}, workspace()) end
end

function M.new()
	local dir = workspace()
	if stop() then start({ "--new" }, dir) end
end

-- Puts text in the message box; `submit` also sends it.
function M.send(text, submit)
	if chat then show() elseif not start({}, workspace()) then return end
	table.insert(chat.queue, "\27[200~" .. text .. "\27[201~")
	if submit then table.insert(chat.queue, "\r") end
	flush(chat)
end

local function code(first, last)
	local lines = vim.api.nvim_buf_get_lines(0, first - 1, last, false)
	local name = vim.api.nvim_buf_get_name(0)
	local where = name ~= "" and ("%s, lines %d-%d%s"):format(name, first, last, vim.bo.modified and " (not saved yet)" or "") or "An unsaved buffer"
	return ("%s:\n```%s\n%s\n```\n"):format(where, vim.bo.filetype, table.concat(lines, "\n"))
end

local function selected()
	local a, b = vim.fn.line("v"), vim.fn.line(".")
	vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "nx", false)
	return math.min(a, b), math.max(a, b)
end

function M.add_selection()
	M.send(code(selected()), false)
end

local FUNCTIONS = {
	function_definition = true, function_declaration = true, method_definition = true, method_declaration = true,
	function_item = true, lambda_expression = true, arrow_function = true, function_expression = true, list_lit = true,
}
function M.explain(visual)
	local first, last
	if visual then
		first, last = selected()
	else
		local ok, node = pcall(vim.treesitter.get_node)
		node = ok and node or nil
		while node and not FUNCTIONS[node:type()] do node = node:parent() end
		if not node then
			vim.notify("Companion: not inside a function; select the code and try again", vim.log.levels.WARN)
			return
		end
		local from, _, to = node:range()
		first, last = from + 1, to + 1
	end
	M.send("Explain this code clearly and concisely.\n" .. code(first, last), true)
end

-- `companion sessions` prints "ID  MM-DD HH:MM  title  folder · role · messages", newest first.
function M.sessions()
	vim.system({ "companion", "sessions" }, { text = true, stdin = false }, vim.schedule_wrap(function(res)
		if res.code ~= 0 then
			vim.notify("companion sessions: " .. vim.trim(res.stderr or ""), vim.log.levels.ERROR)
			return
		end
		local items = {}
		for line in vim.gsplit(res.stdout or "", "\n") do
			local id, label = line:match("^(%d+%-%d+%-%d+)%s+(.+)$")
			-- Not worth a place in the list: one-off tasks, test runs in /tmp, folders that are gone.
			if id and not label:find("(one task)", 1, true) and not label:find("(folder gone)", 1, true) and not label:find("  /tmp/", 1, true) then
				items[#items + 1] = { id = id, label = label }
			end
		end
		if #items == 0 then
			vim.notify("Companion: no saved chats", vim.log.levels.INFO)
			return
		end
		vim.ui.select(items, { prompt = "Companion chats", format_item = function(i) return i.label end }, function(item)
			if item and stop() then start({ "--session", item.id }) end
		end)
	end))
end

function M.setup()
	local map = vim.keymap.set
	map({ "n", "i", "t" }, "<A-c>", M.toggle, { desc = "Companion show/hide" })
	map("n", "<leader>ac", M.toggle, { desc = "Companion show/hide" })
	map("x", "<leader>ac", M.add_selection, { desc = "Companion: add selection to the message" })
	map("x", "ga", M.add_selection, { desc = "Companion: add selection to the message" })
	map("n", "<leader>as", M.sessions, { desc = "Companion: pick a chat" })
	map("n", "<leader>an", M.new, { desc = "Companion: new chat" })
	map("n", "<leader>ae", function() M.explain(false) end, { desc = "Companion: explain function" })
	map("x", "<leader>ae", function() M.explain(true) end, { desc = "Companion: explain selection" })
	vim.api.nvim_create_user_command("Companion", M.toggle, { desc = "Show or hide Companion" })
	vim.api.nvim_create_user_command("CompanionSessions", M.sessions, { desc = "Pick a Companion chat" })
end

return M
