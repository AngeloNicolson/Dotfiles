return {
	{
		"ThePrimeagen/harpoon",
		-- Keys: <leader>fa add, <C-e> menu, <leader>1..4 jump to a slot,
		-- <C-j>/<C-k> cycle.
		branch = "harpoon2",
		dependencies = { "nvim-lua/plenary.nvim" },
		keys = { "<leader>fa", "<C-e>", "<C-k>", "<C-j>", "<leader>1", "<leader>2", "<leader>3", "<leader>4" },
		config = function()
			local harpoon = require("harpoon")
			harpoon:setup()

			vim.keymap.set("n", "<leader>fa", function()
				harpoon:list():add()
			end, { desc = "Files add to harpoon" })

			vim.keymap.set("n", "<C-e>", function()
				harpoon.ui:toggle_quick_menu(harpoon:list())
			end, { desc = "Harpoon: Toggle menu" })

			-- Jump straight to a slot
			for i = 1, 4 do
				vim.keymap.set("n", "<leader>" .. i, function()
					harpoon:list():select(i)
				end, { desc = "Harpoon file " .. i })
			end

			-- Cycle through harpoon list
			vim.keymap.set("n", "<C-k>", function()
				harpoon:list():prev()
			end, { desc = "Harpoon: Previous" })

			vim.keymap.set("n", "<C-j>", function()
				harpoon:list():next()
			end, { desc = "Harpoon: Next" })
		end,
	},
}
