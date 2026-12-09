return {
	{
		"nvim-telescope/telescope.nvim",
		-- Prefix ownership: <leader>s / <leader>h (Search/Help). Also the
		-- vim.ui.select backend (ui-select extension) and the LSP pickers.
		cmd = "Telescope",
		dependencies = {
			"nvim-lua/plenary.nvim",
			"nvim-telescope/telescope-ui-select.nvim",
		},
		keys = {
			{ "<leader>sf", function() require("telescope.builtin").find_files() end, desc = "Search files" },
			{ "<c-p>", function()
				-- git files inside a repo, every file outside one
				local b = require("telescope.builtin")
				if vim.fs.root(0, ".git") or vim.fs.root(vim.fn.getcwd(), ".git") then
					b.git_files()
				else
					b.find_files()
				end
			end, desc = "Search git files (all files outside a repo)" },
			-- grep for what the cursor is on; typing a pattern is <leader>sl
			{ "<leader>sg", function() require("telescope.builtin").grep_string() end, desc = "Search grep word under cursor" },
			{ "<leader>sg", function() require("telescope.builtin").grep_string() end, mode = "x", desc = "Search grep selection" },
			{ "<leader>sl", function() require("telescope.builtin").live_grep() end, desc = "Search live grep" },
			{ "<leader><leader>", function() require("telescope.builtin").buffers({ sort_mru = true, ignore_current_buffer = true }) end, desc = "Open buffers" },
			{ "<leader>so", function() require("telescope.builtin").oldfiles() end, desc = "Search old (recent) files" },
			{ "<leader>s.", function() require("telescope.builtin").resume() end, desc = "Search resume last picker" },
		},
		init = function()
			-- Route vim.ui.select through telescope even before the first picker:
			-- loading the plugin runs config() -> load_extension("ui-select"),
			-- which replaces vim.ui.select; fall back to the builtin otherwise.
			local builtin_select = vim.ui.select
			local lazy_select
			lazy_select = function(...)
				require("telescope")
				if vim.ui.select ~= lazy_select then
					return vim.ui.select(...)
				end
				return builtin_select(...)
			end
			vim.ui.select = lazy_select
		end,
		config = function()
			local telescope = require("telescope")
			telescope.setup({
				extensions = {
					["ui-select"] = { require("telescope.themes").get_dropdown({}) },
				},
			})
			telescope.load_extension("ui-select")
		end,
	},
}
