return {
	"neovim/nvim-lspconfig",
	event = { "BufReadPre", "BufNewFile" },
	dependencies = {
		"williamboman/mason.nvim",
		"williamboman/mason-lspconfig.nvim",
		"WhoIsSethDaniel/mason-tool-installer.nvim",
		"hrsh7th/cmp-nvim-lsp",
	},
	config = function()
		-- Diagnostics -----------------------------------------------------------
		vim.diagnostic.config({
			virtual_text = { prefix = "●", source = true, spacing = 4 },
			signs = {
				text = {
					[vim.diagnostic.severity.ERROR] = "",
					[vim.diagnostic.severity.WARN] = "",
					[vim.diagnostic.severity.INFO] = "",
					[vim.diagnostic.severity.HINT] = "",
				},
			},
			update_in_insert = false,
			underline = true,
			severity_sort = true,
			float = {
				focusable = false, style = "minimal", border = "rounded", source = true, header = "", prefix = "",
				-- the code as usual, plus where its docs are when it links to a page
				suffix = function(diag)
					local text = diag.code and (" [%s]"):format(diag.code) or ""
					if require("config.cppdocs").link(diag) then
						text = text .. "  <leader>lH opens its page"
					end
					return text, "Comment"
				end,
			},
		})

		-- Rest the cursor on a diagnostic (normal mode) and its message pops up in
		-- a box; it closes when the cursor moves. In C/C++ buffers, when the
		-- message names a library type (std::..., Vk...) the footer shows
		-- <leader>lh, which opens its reference page (<leader>lH for a clang-tidy
		-- check's page). Errors about your own names get no footer: there is
		-- no page to open. On in OG mode too:
		-- an error is the one thing worth volunteering.
		local DOC_FT = { c = true, cpp = true, cuda = true, objc = true, objcpp = true }
		vim.api.nvim_create_autocmd("CursorHold", {
			group = vim.api.nvim_create_augroup("diagnostic-hover", { clear = true }),
			callback = function(ev)
				if vim.api.nvim_get_mode().mode ~= "n" then
					return
				end
				local pos = vim.api.nvim_win_get_cursor(0)
				if #vim.diagnostic.get(ev.buf, { lnum = pos[1] - 1 }) == 0 then
					return
				end
				-- don't cover a hover/signature box the user opened by hand
				for _, win in ipairs(vim.api.nvim_tabpage_list_wins(0)) do
					local cfg = vim.api.nvim_win_get_config(win)
					if cfg.relative ~= "" and cfg.focusable and not vim.w[win].diagnostic_hover then
						return
					end
				end
				local _, win = vim.diagnostic.open_float({ scope = "cursor", focus = false })
				if not win then
					return
				end
				vim.w[win].diagnostic_hover = true
				if DOC_FT[vim.bo[ev.buf].filetype] then
					-- only offer docs when there is a page to open
					local docs = require("config.cppdocs")
					for _, d in ipairs(vim.diagnostic.get(ev.buf, { lnum = pos[1] - 1 })) do
						local key = pos[2] >= d.col and pos[2] < math.max(d.end_col or d.col + 1, d.col + 1) and docs.doc_key(d)
						if key then
							pcall(vim.api.nvim_win_set_config, win, { footer = " " .. key .. " docs ", footer_pos = "right" })
							break
						end
					end
				end
			end,
		})

		-- Keymaps + per-buffer behaviour -----------------------------------------
		vim.api.nvim_create_autocmd("LspAttach", {
			group = vim.api.nvim_create_augroup("lsp-attach", { clear = true }),
			callback = function(event)
				local client = vim.lsp.get_client_by_id(event.data.client_id)
				if not client then
					return
				end
				-- Formatting is conform's job wherever it has a formatter
				-- (clang-format/stylua/...). Filetypes it can't format (rust, clojure,
				-- bash, ...) keep the server's, which <leader>lf reaches through
				-- conform's lsp_format = "fallback".
				local ok_conform, conform = pcall(require, "conform")
				if ok_conform and #conform.list_formatters(event.buf) > 0 then
					client.server_capabilities.documentFormattingProvider = false
					client.server_capabilities.documentRangeFormattingProvider = false
				end

				local map = function(keys, func, desc, mode)
					vim.keymap.set(mode or "n", keys, func, { buffer = event.buf, desc = "LSP: " .. desc })
				end
				local tb = function(fn)
					return function()
						require("telescope.builtin")[fn]()
					end
				end
				map("gd", tb("lsp_definitions"), "[G]oto [D]efinition")
				-- nowait: Neovim's own grr / grn / gra / gri / grt share the prefix, and
				-- without it `gr` sat out the whole timeoutlen before opening the list.
				-- (Those built-ins are unreachable here; <leader>lr / la / ld cover them.)
				vim.keymap.set("n", "gr", tb("lsp_references"), { buffer = event.buf, nowait = true, desc = "LSP: [G]oto [R]eferences" })
				map("gI", tb("lsp_implementations"), "[G]oto [I]mplementation")
				map("<leader>ld", tb("lsp_type_definitions"), "Type [D]efinition")
				map("<leader>ls", tb("lsp_document_symbols"), "[D]ocument [S]ymbols")
				map("<leader>lS", tb("lsp_dynamic_workspace_symbols"), "[W]orkspace [S]ymbols")
				-- Signature help: lsp_signature.nvim auto-opens it above the line while
				-- typing arguments and owns <C-k> in insert mode (plugins/lsp_signature.lua).
				-- Normal-mode fallback only; <C-k>/<C-j> in normal mode belong to harpoon.
				map("<leader>lk", vim.lsp.buf.signature_help, "Signature help")
				map("<leader>lr", vim.lsp.buf.rename, "[R]ename")
				map("<leader>la", vim.lsp.buf.code_action, "Code [A]ction", { "n", "v" })
				map("K", vim.lsp.buf.hover, "Hover Documentation")
				map("gD", vim.lsp.buf.declaration, "[G]oto [D]eclaration")
				map("<leader>lwa", vim.lsp.buf.add_workspace_folder, "[W]orkspace [A]dd Folder")
				map("<leader>lwr", vim.lsp.buf.remove_workspace_folder, "[W]orkspace [R]emove Folder")
				map("<leader>lwl", function()
					print(vim.inspect(vim.lsp.buf.list_workspace_folders()))
				end, "[W]orkspace [L]ist Folders")

				if client:supports_method("textDocument/inlayHint") then
					if not require("config.og").on() then -- OG mode: hints only via <leader>li
						vim.lsp.inlay_hint.enable(true, { bufnr = event.buf })
					end
					map("<leader>li", function()
						local on = not vim.lsp.inlay_hint.is_enabled({ bufnr = event.buf })
						vim.lsp.inlay_hint.enable(on, { bufnr = event.buf })
						vim.notify("Inlay hints " .. (on and "on" or "off"), vim.log.levels.INFO)
					end, "Toggle [I]nlay hints")
				end

				if client:supports_method("textDocument/documentHighlight") then
					local grp = vim.api.nvim_create_augroup("lsp-highlight-" .. event.buf, { clear = true })
					vim.api.nvim_create_autocmd({ "CursorHold", "CursorHoldI" }, {
						group = grp,
						buffer = event.buf,
						callback = vim.lsp.buf.document_highlight,
					})
					vim.api.nvim_create_autocmd({ "CursorMoved", "CursorMovedI" }, {
						group = grp,
						buffer = event.buf,
						callback = vim.lsp.buf.clear_references,
					})
				end
			end,
		})

		-- Server configs (vim.lsp.config merges over nvim-lspconfig's lsp/*.lua) ---
		local capabilities = vim.tbl_deep_extend(
			"force",
			vim.lsp.protocol.make_client_capabilities(),
			require("cmp_nvim_lsp").default_capabilities()
		)
		vim.lsp.config("*", { capabilities = capabilities })

		local servers = {
			clangd = {
				cmd = {
					-- the distro clangd tracks the installed compiler and its headers;
					-- Mason's (first on PATH inside nvim) lags a release behind
					vim.fn.executable("/usr/bin/clangd") == 1 and "/usr/bin/clangd" or "clangd",
					"--background-index",
					"--clang-tidy",
					"--header-insertion=iwyu",
					"--completion-style=detailed",
					"--function-arg-placeholders",
					"--query-driver=/usr/bin/g++,/usr/bin/clang++,/opt/cuda/bin/nvcc",
				},
				filetypes = { "c", "cpp", "objc", "objcpp", "cuda", "proto" },
				root_markers = { "compile_commands.json", ".clangd", "CMakePresets.json", "CMakeLists.txt", ".git" },
				capabilities = { offsetEncoding = { "utf-16" } },
				init_options = { usePlaceholders = true, completeUnimported = true, clangdFileStatus = true },
			},
			glsl_analyzer = {
				filetypes = { "glsl", "vert", "frag", "geom", "comp", "tesc", "tese" },
				root_markers = { "compile_commands.json", "CMakePresets.json", "CMakeLists.txt", ".git" },
			},
			lua_ls = {
				settings = {
					Lua = {
						runtime = { version = "LuaJIT" },
						workspace = { checkThirdParty = false, library = { vim.env.VIMRUNTIME } },
						completion = { callSnippet = "Replace" },
						telemetry = { enable = false },
						diagnostics = { disable = { "missing-fields" } },
						hint = { enable = true },
					},
				},
			},
			pylsp = {
				settings = {
					pylsp = {
						plugins = {
							pyflakes = { enabled = false },
							pycodestyle = { enabled = false },
							autopep8 = { enabled = false },
							yapf = { enabled = false },
							mccabe = { enabled = false },
							pylsp_mypy = { enabled = false },
							pylsp_black = { enabled = false },
							pylsp_isort = { enabled = false },
						},
					},
				},
			},
			jdtls = { settings = { java = { format = { enabled = false } } } },
			clojure_lsp = {},
			rust_analyzer = {},
			ts_ls = {
				filetypes = { "javascript", "javascriptreact", "typescript", "typescriptreact" },
				root_markers = { "package.json", "tsconfig.json", ".git" },
				workspace_required = true, -- was single_file_support = false
				settings = {
					typescript = {
						inlayHints = {
							includeInlayParameterNameHints = "all",
							includeInlayParameterNameHintsWhenArgumentMatchesName = false,
							includeInlayFunctionParameterTypeHints = true,
							includeInlayVariableTypeHints = true,
							includeInlayPropertyDeclarationTypeHints = true,
							includeInlayFunctionLikeReturnTypeHints = true,
							includeInlayEnumMemberValueHints = true,
						},
					},
					javascript = {
						inlayHints = {
							includeInlayParameterNameHints = "all",
							includeInlayParameterNameHintsWhenArgumentMatchesName = false,
							includeInlayFunctionParameterTypeHints = true,
							includeInlayVariableTypeHints = true,
							includeInlayPropertyDeclarationTypeHints = true,
							includeInlayFunctionLikeReturnTypeHints = true,
							includeInlayEnumMemberValueHints = true,
						},
					},
				},
			},
			bashls = {},
			dockerls = {},
			docker_compose_language_service = {},
			jsonls = {},
			sqlls = {},
			terraformls = {},
			yamlls = {},
		}

		for name, cfg in pairs(servers) do
			vim.lsp.config(name, cfg)
		end

		-- Mason only installs; enabling is ours (automatic_enable would also call
		-- vim.lsp.enable, which is harmless since vim.lsp.config above is what it reads).
		require("mason").setup()
		require("mason-tool-installer").setup({ ensure_installed = { "stylua" } })
		-- The installer only runs on VimEnter, which has already passed by the time
		-- this lazy-loaded config runs, so missing tools were never fetched.
		vim.schedule(function() pcall(vim.cmd, "MasonToolsInstall") end)
		-- Servers that run a distro binary when present: don't also fetch Mason's.
		local system_bin = { clangd = "/usr/bin/clangd" }
		local mason_servers = vim.tbl_filter(function(name)
			return not (system_bin[name] and vim.fn.executable(system_bin[name]) == 1)
		end, vim.tbl_keys(servers))
		require("mason-lspconfig").setup({
			ensure_installed = mason_servers,
			automatic_enable = false,
		})
		vim.lsp.enable(vim.tbl_keys(servers))
	end,
}
