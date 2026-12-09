return {
	"rgroli/other.nvim",
	-- Prefix ownership: <leader>o (Open/Tasks)
	cmd = { "Other", "OtherSplit", "OtherVSplit", "OtherClear" },
	keys = {
		{ "<leader>oo", function()
			-- clangd knows the real header/source pair (include/ vs src/ trees);
			-- other.nvim's same-folder patterns are the fallback elsewhere.
			if #vim.lsp.get_clients({ bufnr = 0, name = "clangd" }) > 0 then
				vim.cmd("LspClangdSwitchSourceHeader")
			else
				vim.cmd("Other")
			end
		end, desc = "Open related file (header <-> source)" },
		{ "<leader>oh", "<cmd>OtherSplit<cr>", desc = "Open related file (split)" },
		{ "<leader>ov", "<cmd>OtherVSplit<cr>", desc = "Open related file (vsplit)" },
		{ "<leader>oc", "<cmd>OtherClear<cr>", desc = "Clear other.nvim cache" },
	},
	config = function()
		require("other-nvim").setup({
			mappings = {
				-- C/C++ mappings
				{
					pattern = "/(.*)%.cpp$",
					target = "/%1.h",
					context = "header",
				},
				{
					pattern = "/(.*)%.c$",
					target = "/%1.h",
					context = "header",
				},
				{
					pattern = "/(.*)%.h$",
					target = {
						{ target = "/%1.cpp", context = "implementation" },
						{ target = "/%1.c", context = "implementation" },
					},
				},
				-- Header variants (.hpp, .hh)
				{
					pattern = "/(.*)%.cpp$",
					target = {
						{ target = "/%1.h", context = "header" },
						{ target = "/%1.hpp", context = "header" },
						{ target = "/%1.hh", context = "header" },
					},
				},
				{
					pattern = "/(.*)%.hpp$",
					target = "/%1.cpp",
					context = "implementation",
				},
				{
					pattern = "/(.*)%.hh$",
					target = "/%1.cpp",
					context = "implementation",
				},
				-- Test files
				{
					pattern = "/src/(.*)%.cpp$",
					target = "/test/%1_test.cpp",
					context = "test",
				},
				{
					pattern = "/test/(.*)_test%.cpp$",
					target = "/src/%1.cpp",
					context = "source",
				},
			},
			style = {
				border = "rounded",
				seperator = "|",
				width = 0.7,
				minHeight = 2,
			},
		})
	end,
}
