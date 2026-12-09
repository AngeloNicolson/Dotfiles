-- Structural editing: text objects and jumps from the syntax tree, and
-- surround. No UI; they only add operators and motions.
--
--   af / if   a function / its body        daf  vif  yaf
--   ac / ic   a class or struct / its body
--   aa / ia   an argument (with / without its comma)   cia  daa
--   ]m / [m   next / previous function start   (]M / [M: function end)
--   <leader>ra / <leader>rA   swap the argument with the next / previous one
--   ys{motion}{char}  ds{char}  cs{old}{new}   surround; S{char} in visual
return {
	{
		"nvim-treesitter/nvim-treesitter-textobjects",
		branch = "main", -- pairs with nvim-treesitter `main` (plugins/treesitter.lua)
		dependencies = { "nvim-treesitter/nvim-treesitter" },
		event = { "BufReadPost", "BufNewFile" },
		config = function()
			require("nvim-treesitter-textobjects").setup({
				select = { lookahead = true }, -- `cia` before the argument jumps to it
				move = { set_jumps = true }, -- ]m / [m are undoable with <C-o>
			})

			local function select(key, query)
				vim.keymap.set({ "x", "o" }, key, function()
					require("nvim-treesitter-textobjects.select").select_textobject(query, "textobjects")
				end, { desc = "Select " .. query })
			end
			select("af", "@function.outer")
			select("if", "@function.inner")
			select("ac", "@class.outer")
			select("ic", "@class.inner")
			select("aa", "@parameter.outer")
			select("ia", "@parameter.inner")

			local function move(key, fn, desc)
				vim.keymap.set({ "n", "x", "o" }, key, function()
					require("nvim-treesitter-textobjects.move")[fn]("@function.outer", "textobjects")
				end, { desc = desc })
			end
			move("]m", "goto_next_start", "Next function start")
			move("[m", "goto_previous_start", "Previous function start")
			move("]M", "goto_next_end", "Next function end")
			move("[M", "goto_previous_end", "Previous function end")

			vim.keymap.set("n", "<leader>ra", function()
				require("nvim-treesitter-textobjects.swap").swap_next("@parameter.inner")
			end, { desc = "Refactor swap argument with next" })
			vim.keymap.set("n", "<leader>rA", function()
				require("nvim-treesitter-textobjects.swap").swap_previous("@parameter.inner")
			end, { desc = "Refactor swap argument with previous" })
		end,
	},
	{
		"kylechui/nvim-surround",
		event = "VeryLazy",
		opts = {},
	},
}
