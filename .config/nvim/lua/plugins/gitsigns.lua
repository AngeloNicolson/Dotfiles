-- Changed lines in the sign column, and hunk-level git without leaving the
-- buffer. Prefix ownership: <leader>g (Git), shared with fugitive / lazygit.
return {
	"lewis6991/gitsigns.nvim",
	event = { "BufReadPost", "BufNewFile" },
	opts = {
		on_attach = function(buf)
			local gs = require("gitsigns")
			local function map(mode, lhs, rhs, desc)
				vim.keymap.set(mode, lhs, rhs, { buffer = buf, desc = desc })
			end
			-- ]c / [c stay vim's own in diff mode
			map("n", "]c", function()
				if vim.wo.diff then vim.cmd.normal({ "]c", bang = true }) else gs.nav_hunk("next") end
			end, "Next git change")
			map("n", "[c", function()
				if vim.wo.diff then vim.cmd.normal({ "[c", bang = true }) else gs.nav_hunk("prev") end
			end, "Previous git change")
			map("n", "<leader>gp", gs.preview_hunk, "Git preview change")
			map("n", "<leader>ga", gs.stage_hunk, "Git add (stage) change")
			map("n", "<leader>gr", gs.reset_hunk, "Git reset change")
			map("x", "<leader>ga", function() gs.stage_hunk({ vim.fn.line("."), vim.fn.line("v") }) end, "Git add selected lines")
			map("x", "<leader>gr", function() gs.reset_hunk({ vim.fn.line("."), vim.fn.line("v") }) end, "Git reset selected lines")
			map("n", "<leader>gb", function() gs.blame_line({ full = true }) end, "Git blame line")
			map("n", "<leader>gd", gs.diffthis, "Git diff this file")
			map({ "o", "x" }, "ih", gs.select_hunk, "Git change (text object)")
		end,
	},
}
