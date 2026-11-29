-- nvim-treesitter `main` branch (the frozen `master` crashes on Neovim 0.12:
-- its markdown injection directive still expects the pre-0.12 match format,
-- which broke CodeCompanion chat buffers, render-markdown and the highlighter).
-- `main` has no configs.setup(); highlighting is started per buffer with the
-- core vim.treesitter API, and missing parsers are installed on first use.
-- Needs the `tree-sitter` CLI (>= 0.26.1), tar, curl and a C compiler.
local langs = {
	"bash",
	"c",
	"clojure",
	"cmake",
	"cpp",
	"cuda",
	"c_sharp",
	"glsl",
	"html",
	"javascript",
	"json",
	"lua",
	"markdown",
	"markdown_inline", -- codecompanion chat buffers
	"python",
	"query",
	"vim",
	"vimdoc",
	"yaml",
}

return {
	{
		"nvim-treesitter/nvim-treesitter",
		branch = "main",
		lazy = false,
		build = ":TSUpdate",
		config = function()
			local ts = require("nvim-treesitter")
			ts.install(langs)

			local function start(buf, lang)
				return pcall(vim.treesitter.start, buf, lang)
			end

			vim.api.nvim_create_autocmd("FileType", {
				group = vim.api.nvim_create_augroup("treesitter-start", { clear = true }),
				callback = function(ev)
					local lang = vim.treesitter.language.get_lang(ev.match)
					if not lang then return end
					if start(ev.buf, lang) then return end
					-- auto_install: fetch the parser once, then highlight this buffer.
					if not vim.tbl_contains(ts.get_available(), lang) then return end
					local ok, task = pcall(ts.install, { lang })
					if ok and task and task.await then
						task:await(function()
							if vim.api.nvim_buf_is_valid(ev.buf) then start(ev.buf, lang) end
						end)
					end
				end,
			})
		end,
	},
}
