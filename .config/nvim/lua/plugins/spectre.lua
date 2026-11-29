return {
	"nvim-pack/nvim-spectre",
	-- Prefix ownership: <leader>s (Search)
	dependencies = { "nvim-lua/plenary.nvim" },
	cmd = "Spectre",
	keys = {
		{ "<leader>sr", function() require("spectre").toggle() end, desc = "Search replace panel" },
		{ "<leader>sw", function() require("spectre").open_visual({ select_word = true }) end, desc = "Search word" },
		{ "<leader>sw", function() require("spectre").open_visual() end, mode = "v", desc = "Search current word" },
		{ "<leader>sp", function() require("spectre").open_file_search({ select_word = true }) end, desc = "Search current file" },
	},
	-- Panel mappings and the rg/sed engines are the plugin defaults.
	opts = {
		line_sep_start = "┌-----------------------------------------",
		result_padding = "¦  ",
		line_sep = "└-----------------------------------------",
		highlight = { ui = "String", search = "DiffChange", replace = "DiffDelete" },
	},
}
