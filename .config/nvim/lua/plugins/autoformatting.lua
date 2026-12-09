return {
	{
		"stevearc/conform.nvim",
		event = { "BufReadPre", "BufNewFile" },
		config = function()
			local conform = require("conform")
			local clang_format_config = vim.fn.stdpath("config") .. "/format_configs/.clang-format"

			conform.setup({
				formatters_by_ft = {
					lua = { "stylua" },
					python = { "black" },
					c = { "clang_format" },
					cpp = { "clang_format" },
					cuda = { "clang_format" },
					java = { "astyle" },
					markdown = { "mdformat" },
					css = { "prettierd" },
					javascript = { "prettierd" },
					typescript = { "prettierd" },
					javascriptreact = { "prettierd" },
					typescriptreact = { "prettierd" },
					json = { "prettierd" },
					html = { "prettierd" },
					scss = { "prettierd" },
					less = { "prettierd" },
				},
				format_on_save = nil,
				formatters = {
					black = {
						prepend_args = { "--line-length", "80" },
					},
					clang_format = {
						prepend_args = function(_, ctx)
							local project_style = vim.fs.find(
								{ ".clang-format", "_clang-format" },
								{ path = ctx.filename, upward = true }
							)[1]

							if project_style then
								return {}
							end

							return {
								"--style=file:" .. clang_format_config,
								"--fallback-style=LLVM",
							}
						end,
					},
					astyle = {
						prepend_args = {
							"--style=allman",
							"--mode=java",
							"--indent=spaces=4",
							"--pad-oper",
							"--suffix=none",
						},
					},
					-- mdformat comes from `uv tool install` WITH plugins (see README), not
					-- from Mason: the bare formatter escapes [[wikilinks]] and $math$,
					-- turns YAML frontmatter into a heading and flattens tables.
					-- `--wrap keep`: a column limit re-flows adjacent lines into one
					-- paragraph, which merged the one-field-per-line note headers.
					mdformat = {
						prepend_args = { "--wrap", "keep" },
					},
					prettierd = {
						prepend_args = {
							"--no-semi",
							"--double-quote",
							"--jsx-single-quote",
							"--bracket-same-line",
						},
					},
				},
			})

			-- Normal mode: whole buffer. Visual mode: only the selected lines.
			vim.keymap.set({ "n", "x" }, "<leader>lf", function()
				conform.format({
					async = false,
					lsp_format = "fallback",
				})
				if vim.fn.mode():find("^[vV\22]") then
					vim.api.nvim_feedkeys(vim.keycode("<Esc>"), "n", false)
				end
			end, { desc = "LSP: format buffer / selection" })

			vim.api.nvim_create_user_command("Format", function()
				conform.format({
					async = false,
					lsp_format = "fallback",
				})
			end, { desc = "Format current buffer" })

			vim.api.nvim_create_user_command("Wf", function()
				conform.format({
					async = false,
					lsp_format = "fallback",
				})
				vim.cmd("write")
			end, { desc = "Format and save buffer" })
		end,
	},
}
