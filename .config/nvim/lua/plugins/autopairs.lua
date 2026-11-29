return {
	"windwp/nvim-autopairs",
	event = "InsertEnter",
	dependencies = { "hrsh7th/nvim-cmp" },
	config = function()
		require("nvim-autopairs").setup({})

		-- Integrate with cmp so pairs insert after confirming a completion
		local cmp_autopairs = require("nvim-autopairs.completion.cmp")
		require("cmp").event:on("confirm_done", cmp_autopairs.on_confirm_done())

		-- Allman-style brace expansion for C/C++: Enter between `{|}` that follow
		-- code on the same line moves the brace onto its own line. Done as the
		-- pair's Enter rule, not an insert-mode `{<CR>` mapping (that made every
		-- `{` wait for timeoutlen and only existed in buffers opened later).
		local default_cr = "<c-g>u<CR><CMD>normal! ====<CR><up><end><CR>"
		local strip_head = "<CMD>lua local l = vim.fn.line('.') - 2; "
			.. "vim.fn.setline(l, (vim.fn.getline(l):gsub('%s+$', '')))<CR>"
		for _, rule in ipairs(require("nvim-autopairs").get_rules("{")) do
			rule:replace_map_cr(function(opts)
				local ft = vim.bo[opts.bufnr or 0].filetype
				local col = vim.api.nvim_win_get_cursor(0)[2] -- bytes before the cursor, `{` included
				local head = (opts.line or ""):sub(1, math.max(col - 1, 0))
				if (ft == "c" or ft == "cpp" or ft == "cuda") and head:find("%S") then
					return "<c-g>u<BS><CR>{" .. default_cr .. strip_head
				end
				return default_cr
			end)
		end
	end,
}
