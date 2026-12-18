-- Loaded on demand as a noice.nvim dependency (popup_and_ui.lua, VeryLazy);
-- noice takes over vim.notify and renders through this plugin's "notify" view.
return {
	"rcarriga/nvim-notify",
	lazy = true,
	config = function()
		local notify = require("notify")
		notify.setup({
			background_colour = "#000000",
			fps = 60,
			icons = {
				DEBUG = "",
				ERROR = "",
				INFO = "",
				TRACE = "✎",
				WARN = "",
			},
			level = 2,
			minimum_width = 50,
			render = "compact",
			stages = "fade_in_slide_out",
			timeout = 3000,
			top_down = true,
		})
	end,
}
