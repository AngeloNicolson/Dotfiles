-- OG mode: the editor stops volunteering things. Nothing pops up or gets
-- written unless a key asks for it; everything stays reachable by hand.
--
--   off in OG mode                      still there on demand
--   AI ghost text while typing          <C-]> / <A-]> ask for one
--   completion menu while typing        <C-Space> opens it (Tab on the cmdline)
--   signature popup while typing        <C-k> (insert), <leader>lk (normal)
--   inlay hints                         <leader>li per buffer
--   warning/hint text beside the line   errors still shown inline; signs +
--                                       underline stay; <leader>xx lists all
--
-- Still volunteered: the error box that pops up when the cursor rests on a
-- diagnostic (lua/plugins/lsp.lua), with <leader>lh for its reference page.
--
-- LSP navigation, formatting, treesitter, autopairs and the AI chat keys are
-- untouched. Toggle with :OG or <leader>ao; the choice survives restarts.
-- NVIM_OG=1 / NVIM_OG=0 forces it for one session.
local M = {}

local state_file = vim.fn.stdpath("state") .. "/og-mode"
local on = vim.uv.fs_stat(state_file) ~= nil
if vim.env.NVIM_OG == "1" then
	on = true
elseif vim.env.NVIM_OG == "0" then
	on = false
end

local virtual_text = nil -- the full diagnostic virtual_text setting OG mode narrowed

function M.on()
	return on
end

-- Bring every plugin that is loaded right now in line with the mode. Safe to
-- call repeatedly: in OG mode it also runs after each lazy-loaded plugin's
-- config. (Outside OG mode it only runs on a toggle, so it never undoes a
-- per-buffer <leader>li or <C-k> choice.)
function M.apply()
	if package.loaded["cmp"] then
		local cmp = require("cmp")
		if on then
			cmp.setup({ completion = { autocomplete = false } })
			cmp.close()
		else
			cmp.setup({ completion = { autocomplete = { cmp.TriggerEvent.TextChanged } } })
		end
	end

	-- lsp_signature keeps its live settings in this global.
	if package.loaded["lsp_signature"] and _G._LSP_SIG_CFG then
		_G._LSP_SIG_CFG.floating_window = not on
		-- <C-k> normally flips the auto popup for good; in OG mode it only peeks.
		_G._LSP_SIG_CFG.toggle_key_flip_floatwin_setting = not on
	end

	-- Errors always stay beside the line; OG mode only drops the quieter ones.
	local current = vim.diagnostic.config().virtual_text
	-- (A plugin config such as lspconfig's can set the full one again after
	-- us, so re-narrow whenever it is not the errors-only one.)
	local narrowed = type(current) == "table" and current.severity == vim.diagnostic.severity.ERROR
	if on and not narrowed then
		virtual_text = current or virtual_text or { prefix = "●", source = true, spacing = 4 }
		local errors_only = type(virtual_text) == "table" and vim.deepcopy(virtual_text) or {}
		errors_only.severity = vim.diagnostic.severity.ERROR
		vim.diagnostic.config({ virtual_text = errors_only })
	elseif not on and virtual_text then
		vim.diagnostic.config({ virtual_text = virtual_text })
		virtual_text = nil
	end

	vim.lsp.inlay_hint.enable(not on)

	if package.loaded["minuet"] then
		local fts = require("minuet").config.virtualtext.auto_trigger_ft
		for _, buf in ipairs(vim.api.nvim_list_bufs()) do
			if vim.api.nvim_buf_is_loaded(buf) and vim.tbl_contains(fts, vim.bo[buf].filetype) then
				vim.b[buf].minuet_virtual_text_auto_trigger = not on
			end
		end
		if on then
			pcall(function()
				require("minuet.virtualtext").action.dismiss()
			end)
		end
	end
end

function M.set(value)
	on = value
	if on then
		local f = io.open(state_file, "w")
		if f then
			f:close()
		end
	else
		os.remove(state_file)
	end
	M.apply()
	pcall(function()
		require("lualine").refresh()
	end)
	vim.notify(on and "OG mode on: nothing appears unless you ask" or "OG mode off: suggestions back", vim.log.levels.INFO)
end

function M.toggle()
	M.set(not on)
end

function M.setup()
	local group = vim.api.nvim_create_augroup("og-mode", { clear = true })
	vim.api.nvim_create_autocmd("User", {
		group = group,
		pattern = "LazyLoad",
		callback = function()
			if on then
				M.apply()
			end
		end,
	})
	-- Minuet arms ghost text per buffer on FileType; disarm it again before its
	-- own InsertEnter handler (registered later, so it runs after this one).
	vim.api.nvim_create_autocmd("InsertEnter", {
		group = group,
		callback = function()
			if on then
				vim.b.minuet_virtual_text_auto_trigger = false
			end
		end,
	})
	vim.api.nvim_create_user_command("OG", function(opts)
		if opts.args == "on" then
			M.set(true)
		elseif opts.args == "off" then
			M.set(false)
		else
			M.toggle()
		end
	end, {
		nargs = "?",
		complete = function()
			return { "on", "off" }
		end,
		desc = "OG mode: no unasked completion, hints or AI text",
	})
	vim.keymap.set("n", "<leader>ao", M.toggle, { desc = "OG mode toggle (no unasked suggestions)" })
end

return M
