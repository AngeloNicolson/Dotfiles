-- Inline FIM ghost text from the local Ollama (qwen2.5-coder:1.5b-base). Pull the model
-- with `ollama pull qwen2.5-coder:1.5b-base`; until it exists minuet just warns.
-- `api_key = "TERM"`: minuet insists on the NAME of a non-empty env var even
-- for keyless local servers, and $TERM is always set in a terminal.
return {
	"milanglacier/minuet-ai.nvim",
	-- Off: its model's GPU memory goes to Companion's longer context instead. The
	-- plugin stays installed; delete this line to have ghost text back.
	cond = false,
	event = "InsertEnter",
	dependencies = { "nvim-lua/plenary.nvim", "hrsh7th/nvim-cmp" },
	keys = {
		{ "<leader>aV", "<cmd>Minuet virtualtext toggle<cr>", desc = "AI ghost text toggle" },
		{ "<leader>aC", "<cmd>Minuet cmp toggle<cr>", desc = "AI cmp source toggle" },
	},
	config = function()
		require("minuet").setup({
			provider = "openai_fim_compatible",
			n_completions = 1, -- local model: one candidate keeps latency sane
			context_window = 4096,
			throttle = 800,
			debounce = 300,
			request_timeout = 10, -- first request after idle cold-loads the model (~3 s)
			notify = "warn",
			provider_options = {
				openai_fim_compatible = {
					api_key = "TERM",
					name = "Ollama",
					end_point = "http://localhost:11434/v1/completions",
					model = "qwen2.5-coder:1.5b-base",
					optional = { max_tokens = 96, top_p = 0.9, stop = { "\n\n" } }, -- base model: stop at a blank line or it writes the next function
				},
			},
			-- Ghost text appears on its own in these filetypes; <leader>aV toggles it
			-- per buffer, <C-]> / <A-]> asks for one explicitly.
			virtualtext = {
				auto_trigger_ft = { "c", "cpp", "cuda", "glsl", "lua", "python", "clojure" },
				show_on_completion_menu = false, -- one thing at a time: menu open = no ghost text
				keymap = {
					-- Alt keys: nothing collides with cmp's <Tab>/<CR>/<C-n>/<C-p>
					accept = "<A-a>",
					accept_line = "<A-l>",
					accept_n_lines = "<A-z>",
					prev = "<A-[>",
					next = "<A-]>",
					dismiss = "<A-e>",
				},
			},
			cmp = { enable_auto_complete = false }, -- cmp source is manual: <A-y>
		})
		-- Keep the FIM model resident. Ollama unloads after 5 min idle and the
		-- OpenAI-style endpoint ignores keep_alive, so poke the native API (no
		-- prompt = load only) when entering insert mode, at most every 20 min.
		-- The plugin only arms auto-trigger from a FileType autocmd it registers in
		-- setup(); buffers opened before this lazy load (the file nvim started
		-- with) never see that event, so arm them here.
		local cfg = require("minuet").config.virtualtext
		for _, buf in ipairs(vim.api.nvim_list_bufs()) do
			if vim.api.nvim_buf_is_loaded(buf) and vim.tbl_contains(cfg.auto_trigger_ft, vim.bo[buf].filetype) then
				vim.b[buf].minuet_virtual_text_auto_trigger = true
			end
		end

		local WARM_FT = cfg.auto_trigger_ft
		local last_warm = 0
		vim.api.nvim_create_autocmd("InsertEnter", {
			group = vim.api.nvim_create_augroup("minuet-keep-warm", { clear = true }),
			callback = function()
				if require("config.og").on() then return end -- OG mode: leave the model unloaded
				if not vim.tbl_contains(WARM_FT, vim.bo.filetype) then return end
				local now = os.time()
				if now - last_warm < 1200 then return end
				last_warm = now
				vim.system({ "curl", "-s", "-m", "30", "http://localhost:11434/api/generate",
					"-d", '{"model":"qwen2.5-coder:1.5b-base","keep_alive":"1h"}' }, { detach = false })
			end,
		})

		-- Second manual trigger that is a plain control byte, for terminals or
		-- layers where Alt is awkward. Same action as <A-]>.
		vim.keymap.set("i", "<C-]>", function() require("minuet.virtualtext").action.next() end,
			{ desc = "AI ghost text: request / next suggestion" })

		-- Manual cmp trigger for the minuet source (see plugins/autocomplete.lua sources)
		local ok, cmp = pcall(require, "cmp")
		if ok then
			cmp.setup({
				mapping = cmp.mapping.preset.insert({ ["<A-y>"] = require("minuet").make_cmp_map() }),
			})
		end
	end,
}
