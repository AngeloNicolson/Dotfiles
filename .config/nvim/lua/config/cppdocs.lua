-- Reference pages beside the code: <leader>lh opens the cppman page
-- (cppreference.com as a man page) for the symbol under the cursor in a split.
--
-- clangd is asked for the symbol's full name first, so `emplace_back` on a
-- std::vector opens std::vector::emplace_back and not the first match for the
-- bare word. Without clangd the word under the cursor is looked up as is.
--
-- Diagnostics feed it too: on an error whose own word has no page (a
-- misspelt member, a literal), the names quoted in the message are tried, so
-- "No member named 'emplace_bak' in 'std::vector<int>'" opens std::vector.
-- clang-tidy warnings link to a page about the check; <leader>lH opens that
-- in the browser.
--
-- GLFW names (glfw..., GLFW...) open the docs written in glfw3.h itself; in
-- that split `o` opens the same page on glfw.org and <CR> follows a name or
-- guide link. <leader>lH on a GLFW name or error opens glfw.org directly
-- (exact anchors from scripts/glfwdoc.py).
--
-- Vulkan names (vk..., Vk..., VK_...) open the Vulkan reference page instead,
-- rendered by scripts/vkdoc.py, which downloads the pages from docs.vulkan.org
-- into its own cache (no system package involved). On a struct member
-- (surfaceCapabilities.maxImageExtent) the struct's page opens at that member.
--
-- Needs `cppman` (`uv tool install cppman`, or the AUR package); until it is
-- installed the tool is run through `uvx`. Each page is fetched the first time
-- it is opened and kept on disk after that (bulk `cppman -c` is blocked by
-- cppreference.com, so it is not used).
local M = {}

local WIDTH = 84

local function command()
	if vim.fn.executable("cppman") == 1 then
		return { "cppman" }
	elseif vim.fn.executable("uvx") == 1 then
		return { "uvx", "--from", "cppman", "cppman" }
	end
end

-- std::__cxx11::basic_string<char>::size -> std::basic_string::size
local function clean(name)
	name = name:gsub("%b<>", "") -- template arguments
	name = name:gsub("__%w+::", "") -- libstdc++ / libc++ inline namespaces
	return name
end

local diagnostics_here -- defined below

local VKDOC = vim.fn.stdpath("config") .. "/scripts/vkdoc.py"

local function is_vulkan(name)
	return name:match("^vk%u") or name:match("^Vk%u") or name:match("^VK_")
end

-- GLFW (glfw..., GLFW..., GLFW_...): read from the Doxygen comments in
-- glfw3.h itself, so the page always matches the installed version. The
-- system header is used, else the first glfw3.h under the working directory
-- (a vendored copy).
local function is_glfw(name)
	return name:match("^glfw%u") or name:match("^GLFW%u") or name:match("^GLFW_")
end

local function glfw_header()
	for _, path in ipairs({ "/usr/include/GLFW/glfw3.h", "/usr/local/include/GLFW/glfw3.h" }) do
		if vim.uv.fs_stat(path) then
			return path
		end
	end
	return vim.fs.find("glfw3.h", { path = vim.fn.getcwd(), type = "file", limit = 1 })[1]
end

local GLFW_SECTIONS = {
	param = "PARAMETERS", ["return"] = "RETURNS", errors = "ERRORS", remark = "REMARKS",
	pointer_lifetime = "POINTER LIFETIME", thread_safety = "THREAD SAFETY", sa = "SEE ALSO",
	since = "SINCE", deprecated = "DEPRECATED", note = "NOTE", reentrancy = "REENTRANCY",
	callback_signature = "CALLBACK SIGNATURE", analysis = "ANALYSIS", par = "",
}

-- The rendered page for a GLFW name, or nil.
local function glfw_page(name)
	local path = glfw_header()
	if not path then
		return nil
	end
	local src = vim.fn.readfile(path)
	local pat = "^GLFWAPI .-%f[%w_]" .. vim.pesc(name) .. "%s*%("
	local alt = { "^#define%s+" .. vim.pesc(name) .. "%f[^%w_]", "^typedef .-%f[%w_]" .. vim.pesc(name) .. "%f[^%w_]" }
	local at
	for i, l in ipairs(src) do
		if l:match(pat) or l:match(alt[1]) or l:match(alt[2]) then
			at = i
			break
		end
	end
	if not at then
		return nil
	end
	-- the declaration (a prototype can run over several lines)
	local decl = { src[at] }
	local j = at
	while not src[j]:find(";", 1, true) and not src[j]:match("^#define") and j < at + 6 do
		j = j + 1
		decl[#decl + 1] = src[j]
	end
	-- the /*! ... */ block right above it
	local stop = at - 1
	while stop > 0 and src[stop]:match("^%s*$") do
		stop = stop - 1
	end
	local body = {}
	if src[stop] and src[stop]:match("%*/%s*$") then
		local start = stop
		while start > 1 and not src[start]:find("/*!", 1, true) do
			start = start - 1
		end
		for k = start, stop do
			local l = src[k]:gsub("^%s*/%*!%s?", ""):gsub("%s*%*/%s*$", ""):gsub("^%s*%*%s?%s?", "")
			body[#body + 1] = l
		end
	end
	local out = { "NAME", "     " .. name, "", "SYNOPSIS", "     #include <GLFW/glfw3.h>", "" }
	for _, l in ipairs(decl) do
		out[#out + 1] = "     " .. l
	end
	out[#out + 1] = ""
	out[#out + 1] = "DESCRIPTION"
	local section
	for _, l in ipairs(body) do
		l = l:gsub("@ref%s+([%w_]+)", "%1"):gsub("@[ca]%s+([%w_]+)", "%1"):gsub("@p%s+([%w_]+)", "%1")
		local tag, rest = l:match("^@([%w_]+)%s*(.*)$")
		if tag == "brief" then
			l = rest
		elseif tag == "ingroup" or tag == "{" or tag == "}" or tag == "code" or tag == "endcode" then
			l = nil
		elseif tag and GLFW_SECTIONS[tag] then
			local head = GLFW_SECTIONS[tag]
			if tag == "param" then
				local pname, desc = rest:match("^%[?[%w,]*%]?%s*([%w_]+)%s*(.*)$")
				rest = (pname or "") .. "  " .. (desc or rest)
			end
			if head ~= "" and head ~= section then
				if out[#out] ~= "" then
					out[#out + 1] = ""
				end
				out[#out + 1] = head
				section = head
			end
			l = rest
		end
		if l and not (l == "" and out[#out] == "") then
			out[#out + 1] = (l == "" and "" or "     " .. l)
		end
	end
	out[#out + 1] = ""
	out[#out + 1] = "     (from " .. path .. ")"
	return out
end

-- glfw.org links: scripts/glfwdoc.py keeps an index (name or guide section ->
-- URL with the exact anchor) as JSON in the cache; read here directly so a
-- link costs no process. Built in the background the first time it is missing.
local GLFWDOC = vim.fn.stdpath("config") .. "/scripts/glfwdoc.py"
local GLFW_INDEX = (vim.env.XDG_CACHE_HOME or (vim.env.HOME .. "/.cache")) .. "/glfwdoc/index.json"
local glfw_index, glfw_index_mtime, glfw_building

local function glfw_url(name)
	local stat = vim.uv.fs_stat(GLFW_INDEX)
	if not stat then
		if not glfw_building then
			glfw_building = true
			vim.system({ "python3", GLFWDOC, "--update" }, { text = true }, function()
				glfw_building = false
			end)
		end
		return nil
	end
	if stat.mtime.sec ~= glfw_index_mtime then
		local ok, data = pcall(function()
			return vim.json.decode(table.concat(vim.fn.readfile(GLFW_INDEX), "\n"))
		end)
		glfw_index = ok and data or nil
		glfw_index_mtime = stat.mtime.sec
	end
	if not glfw_index then
		return nil
	end
	local target = glfw_index.names[name] or glfw_index.refs[name]
	return target and glfw_index.base .. target or nil
end
M.glfw_url = glfw_url

local function open_url(url, what)
	vim.ui.open(url)
	vim.notify("opened " .. (what or url) .. " on glfw.org", vim.log.levels.INFO, { title = "Docs" })
end

-- In a GLFW page: the guide link ([text](ref)) under the cursor, else the word.
local function glfw_target_here()
	local line = vim.api.nvim_get_current_line()
	local col = vim.api.nvim_win_get_cursor(0)[2] + 1
	local from = 1
	while true do
		local a, b, ref = line:find("%[[^%]]*%]%(([%w_]+)%)", from)
		if not a then
			break
		end
		if col >= a and col <= b then
			return ref
		end
		from = b + 1
	end
	return vim.fn.expand("<cword>")
end

local function show(lines, title, jump)
	local buf = vim.fn.bufnr("cppdocs://page")
	if buf == -1 then
		buf = vim.api.nvim_create_buf(false, true)
		vim.api.nvim_buf_set_name(buf, "cppdocs://page")
		vim.bo[buf].bufhidden = "hide"
		vim.bo[buf].swapfile = false
		vim.keymap.set("n", "q", "<cmd>close<cr>", { buffer = buf, desc = "Close C++ docs" })
		-- GLFW pages: o opens this page on glfw.org; <CR> follows the GLFW name
		-- under the cursor (its page here) or a guide link (in the browser)
		vim.keymap.set("n", "o", function()
			local name = vim.b[buf].glfw_name
			local url = name and glfw_url(name)
			if url then
				open_url(url, name)
			elseif name then
				vim.notify("glfw.org index not ready yet (building); try again in a moment", vim.log.levels.INFO, { title = "Docs" })
			end
		end, { buffer = buf, desc = "Open this page on glfw.org" })
		vim.keymap.set("n", "<CR>", function()
			if not vim.b[buf].glfw_name then
				return
			end
			local target = glfw_target_here()
			if is_glfw(target) then
				local doc = glfw_page(target)
				if doc then
					return show(doc, target)
				end
			end
			local url = glfw_url(target)
			if url then
				open_url(url, target)
			end
		end, { buffer = buf, desc = "Follow GLFW name or guide link" })
	end
	local win = vim.fn.bufwinid(buf)
	if win == -1 then
		vim.cmd("botright vertical " .. WIDTH .. "split")
		win = vim.api.nvim_get_current_win()
		vim.api.nvim_win_set_buf(win, buf)
		vim.wo[win].number = false
		vim.wo[win].relativenumber = false
		vim.wo[win].signcolumn = "no"
		vim.wo[win].list = false
		vim.wo[win].wrap = false
	else
		vim.api.nvim_set_current_win(win)
	end
	vim.bo[buf].modifiable = true
	vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
	vim.bo[buf].modifiable = false
	vim.bo[buf].filetype = "man"
	vim.api.nvim_win_set_cursor(win, { 1, 0 })
	vim.b[buf].glfw_name = is_glfw(title) and title or nil
	vim.wo[win].winbar = " docs: " .. title
		.. (vim.b[buf].glfw_name and "   (q closes · o glfw.org · <CR> follows link)" or "   (q closes)")
	if jump then
		-- the line that describes this member / value, else its first mention
		if vim.fn.search("\\V• " .. jump .. "\\>", "cW") == 0 then
			vim.fn.search("\\V\\<" .. jump .. "\\>", "cW")
		end
		vim.cmd("normal! zt")
	end
end

-- cppman answers every query with its nearest fuzzy match ("y" opens an
-- is-integer-like page, "counter" std::philox_engine::set_counter), so a
-- page found for a bare word only counts when its title is that name. The
-- title can be cut short ("std::list...:push_back"): the visible ends must
-- fit. Qualified std:: names come from clangd or the compiler and are
-- trusted (std::string's page is titled std::basic_string).
local function title_fits(title, name)
	if name:match("^std::") then
		return true
	end
	title = title:gsub("%b()", ""):gsub("%b<>", ""):gsub("%s+$", "")
	local pre, post = title:match("^(.-)%.%.%.(.*)$")
	if not pre then
		return title == name or title == "std::" .. name or title:sub(-#name - 2) == "::" .. name
	end
	local full = "std::" .. name
	return pre:match("^std::") ~= nil
		and (full:sub(1, #pre) == pre or name:sub(1, #pre) == pre or post:match("::" .. vim.pesc(name) .. "$") ~= nil)
		and (post == "" or ("::" .. name):sub(-#post) == post or post:match("::" .. vim.pesc(name) .. "$") ~= nil)
end

-- Try each name in turn; the first one with a page wins.
local function lookup(names, i)
	local name = names[i]
	if not name then
		local here = diagnostics_here and diagnostics_here() or {}
		local msg = "no reference page for " .. table.concat(names, ", ")
		if #here > 0 then
			msg = msg .. "\n(the error is about your own code, not a library name, so cppreference has nothing on it)"
		end
		return vim.notify(msg, vim.log.levels.INFO, { title = "Docs" })
	end
	if is_glfw(name) then
		local doc = glfw_page(name)
		if doc then
			return show(doc, name)
		end
		return lookup(names, i + 1)
	end
	local cmd, page, jump
	-- VkSurfaceCapabilitiesKHR::maxImageExtent -> that struct's page, at the member
	local owner, member = name:match("^(Vk%u[%w_]*)::([%w_]+)$")
	if owner then
		page, jump = owner, member
	elseif is_vulkan(name) then
		page, jump = name, name:match("^VK_") and name or nil
	end
	if page then
		cmd = { "python3", VKDOC, page, tostring(WIDTH - 4) }
	else
		cmd = command()
		if not cmd then
			return vim.notify("cppman not found: `uv tool install cppman`", vim.log.levels.WARN, { title = "Docs" })
		end
		cmd = vim.list_extend(vim.deepcopy(cmd), { "--force-columns", tostring(WIDTH - 4), name })
	end
	vim.system(cmd, { text = true }, function(res)
		vim.schedule(function()
			local lines = vim.split(res.stdout or "", "\n", { trimempty = true })
			if res.code ~= 0 or #lines < 3 then
				return lookup(names, i + 1)
			end
			if not page and not title_fits(lines[1]:match("^(.-)%(3%)") or "", name) then
				return lookup(names, i + 1)
			end
			show(vim.split(res.stdout, "\n"), page or name, jump)
		end)
	end)
end

-- Diagnostics under the cursor; failing that, every one on the line.
function diagnostics_here()
	local pos = vim.api.nvim_win_get_cursor(0)
	local line = vim.diagnostic.get(0, { lnum = pos[1] - 1 })
	local under = vim.tbl_filter(function(d)
		return pos[2] >= d.col and pos[2] < math.max(d.end_col or d.col + 1, d.col + 1)
	end, line)
	return #under > 0 and under or line
end

local BUILTIN = {
	int = true, char = true, bool = true, void = true, double = true, float = true, long = true,
	short = true, unsigned = true, signed = true, auto = true, const = true,
}

-- Type and function names a diagnostic message puts in quotes.
local function quoted_names(diags)
	local names = {}
	for _, d in ipairs(diags) do
		for quoted in d.message:gmatch("'([^']+)'") do
			local name = clean(quoted):gsub("^const%s+", ""):gsub("^struct%s+", ""):gsub("[%s%*&]+$", "")
			if name:match("^[%a_][%w_:]*$") and not BUILTIN[name] and (name:find("::", 1, true) or #name > 3) then
				names[#names + 1] = name
			end
		end
	end
	return names
end

local function add(names, name)
	if name and name ~= "" and not vim.tbl_contains(names, name) then
		names[#names + 1] = name
	end
end

function M.open()
	local word = vim.fn.expand("<cword>")
	local from_diagnostics = quoted_names(diagnostics_here())
	local function go(first)
		local names = {}
		-- on an error, the library names it quotes come first: on
		-- `std::string s = 5;` the page wanted is std::string, not `s`
		for _, d in ipairs(diagnostics_here()) do
			for _, n in ipairs(M.library_names(d)) do
				add(names, n)
			end
		end
		add(names, first)
		if word:match("^[%a_]") then
			add(names, word)
		end
		for _, n in ipairs(from_diagnostics) do
			add(names, n)
		end
		if #names > 0 then
			lookup(names, 1)
		end
	end
	local client = vim.lsp.get_clients({ bufnr = 0, name = "clangd" })[1]
	if not client then
		return go(nil)
	end
	local params = vim.lsp.util.make_position_params(0, client.offset_encoding)
	client:request("textDocument/symbolInfo", params, function(_, res)
		local sym = type(res) == "table" and res[1]
		local full
		if type(sym) == "table" and type(sym.name) == "string" then
			full = clean((type(sym.containerName) == "string" and sym.containerName or "") .. sym.name)
		end
		vim.schedule(function()
			go(full)
		end)
	end, 0)
end

-- The page a diagnostic links to (clang-tidy checks do), or nil.
function M.link(diag)
	local lsp = diag.user_data and diag.user_data.lsp
	local href = type(lsp) == "table" and type(lsp.codeDescription) == "table" and lsp.codeDescription.href
	if type(href) == "string" then
		return href
	end
	-- a GLFW name the message quotes: its spot on glfw.org
	for _, name in ipairs(quoted_names({ diag })) do
		if is_glfw(name) then
			local url = glfw_url(name)
			if url then
				return url
			end
		end
	end
end

-- Library names (std::..., Vulkan) a diagnostic's message quotes: the ones
-- that have a reference page. "Use of undeclared identifier 'y'" has none.
function M.library_names(diag)
	return vim.tbl_filter(function(name)
		return name:match("^std::") or is_vulkan(name) or is_glfw(name)
	end, quoted_names({ diag }))
end

-- The key that opens docs for this diagnostic, or nil when there are none:
-- <leader>lh for a library name it quotes, <leader>lH for a linked page.
function M.doc_key(diag)
	if #M.library_names(diag) > 0 then
		return "<leader>lh"
	elseif M.link(diag) then
		return "<leader>lH"
	end
end

-- Open the page about the warning under the cursor in the browser.
function M.open_check()
	for _, d in ipairs(diagnostics_here()) do
		local href = M.link(d)
		if href then
			vim.ui.open(href)
			return vim.notify("opened " .. href, vim.log.levels.INFO, { title = "C++ docs" })
		end
	end
	local word = vim.fn.expand("<cword>")
	if is_glfw(word) then
		local url = glfw_url(word)
		if url then
			return open_url(url, word)
		end
		return vim.notify("glfw.org index not ready yet (building); try again in a moment", vim.log.levels.INFO, { title = "Docs" })
	end
	vim.notify("the problem here has no linked page (only clang-tidy checks and GLFW names do); <leader>lh looks up the symbol", vim.log.levels.INFO, { title = "C++ docs" })
end

return M
