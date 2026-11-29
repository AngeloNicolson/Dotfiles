-- Automatic signature help that does not fight the completion menu:
-- a single-line window ABOVE the cursor line (cmp's menu opens below),
-- hidden while the menu is visible, no doc comment, current parameter bold.
return {
	"ray-x/lsp_signature.nvim",
	event = "InsertEnter",
	opts = {
		bind = true,
		doc_lines = 0, -- signature only; clangd's doc comment is what made the old popup huge
		floating_window = true,
		floating_window_above_cur_line = true,
		check_completion_visible = true, -- stay out of the way of nvim-cmp
		hint_enable = false, -- no inline virtual-text hint
		always_trigger = false,
		max_height = 4,
		max_width = 120,
		handler_opts = { border = "rounded" },
		toggle_key = "<C-k>", -- insert mode: show/hide on demand as before
		toggle_key_flip_floatwin_setting = true,
	},
}
