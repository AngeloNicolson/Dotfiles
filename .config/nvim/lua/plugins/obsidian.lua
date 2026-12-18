-- obsidian-nvim/obsidian.nvim: the maintained community fork of the archived
-- epwalsh/obsidian.nvim. Loads only for markdown inside the vaults (or via the
-- <leader>n keys from anywhere), not for every markdown file.
local VAULT_ROOT = vim.fn.expand("~/study/knowledge_vault")

return {
	"obsidian-nvim/obsidian.nvim",
	version = "*",
	event = {
		"BufReadPre " .. VAULT_ROOT .. "/**.md",
		"BufNewFile " .. VAULT_ROOT .. "/**.md",
	},
	dependencies = {
		-- optional in the fork; telescope is the picker below
		"nvim-telescope/telescope.nvim",
		"nvim-treesitter/nvim-treesitter",
	},
	opts = {
		-- New `:Obsidian <subcommand>` form only (the old :ObsidianX names go in 4.0)
		legacy_commands = false,

		workspaces = {
			{ name = "study", path = VAULT_ROOT .. "/Study-Vault" },
			{ name = "bible", path = VAULT_ROOT .. "/Bible_Vault" },
		},

		-- Use telescope for pickers
		picker = {
			name = "telescope.nvim",
		},

		-- Daily notes
		daily_notes = {
			folder = "daily",
			date_format = "%Y-%m-%d",
		},

		-- New notes (<leader>nn) are created in the folder you are in, named by
		-- their title (no timestamp ids), and linked as plain [[Title]] — the
		-- vault's rules (Study-Vault/Notes Rules.md) rely on unique note titles.
		-- (link.style/format replace the old wiki_link_func = "use_alias_only".)
		new_notes_location = "current_dir",
		note_id_func = function(title)
			if title and title ~= "" then
				return (title:gsub('[/\\:*?"<>|]', "-"))
			end
			return os.date("%Y-%m-%d %H%M")
		end,
		link = {
			style = "wiki",
			format = "shortest",
		},

		-- Templates
		templates = {
			folder = "templates",
			date_format = "%Y-%m-%d",
			time_format = "%H:%M",
		},

		-- URLs open with vim.ui.open (xdg-open) by default.
		-- Completion comes from the plugin's built-in LSP server (cmp-nvim-lsp
		-- picks it up); the old completion.nvim_cmp switch is gone.
		completion = {
			min_chars = 2,
		},

		-- Checkbox glyphs are the plugin defaults; this is the toggle cycle.
		checkbox = {
			order = { " ", "x", ">", "~" },
		},

		ui = {
			enabled = true,
		},
	},
	keys = {
		-- Prefix ownership: <leader>n (Notes)
		{ "<leader>nn", "<cmd>Obsidian new<cr>",          desc = "New note" },
		{ "<leader>no", "<cmd>Obsidian open<cr>",         desc = "Open in Obsidian app" },
		{ "<leader>nf", "<cmd>Obsidian quick_switch<cr>", desc = "Find note" },
		{ "<leader>ns", "<cmd>Obsidian search<cr>",       desc = "Search notes" },
		{ "<leader>nb", "<cmd>Obsidian backlinks<cr>",    desc = "Backlinks" },
		{ "<leader>nt", "<cmd>Obsidian tags<cr>",         desc = "Tags" },
		{ "<leader>nm", "<cmd>Obsidian template<cr>",     desc = "Insert template" },
		{ "<leader>nd", "<cmd>Obsidian today<cr>",        desc = "Daily note (today)" },
		{ "<leader>ny", "<cmd>Obsidian yesterday<cr>",    desc = "Daily note (yesterday)" },
		{ "<leader>nw", "<cmd>Obsidian workspace<cr>",    desc = "Switch workspace" },
		{ "<leader>nl", "<cmd>Obsidian links<cr>",        desc = "List links" },
		{ "<leader>ni", "<cmd>Obsidian paste_img<cr>",    desc = "Paste image" },
		{ "<leader>nk", "<cmd>Obsidian follow_link<cr>",  desc = "Follow link" },
		-- Visual: `:` (not <Cmd>) so the command gets the '<,'> range it reads the selection from
		{ "<leader>nL", ":Obsidian link_new<cr>",         desc = "Link selection to new note", mode = "v" },
		{ "<leader>ne", ":Obsidian extract_note<cr>",     desc = "Extract selection to note",  mode = "v" },
	},
}
