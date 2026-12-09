return {
	"Civitasv/cmake-tools.nvim",
	-- Prefix ownership: <leader>bc (Build -> CMake). Builds and runs go through
	-- Overseer; debugging through nvim-dap (codelldb).
	dependencies = { "nvim-lua/plenary.nvim", "stevearc/overseer.nvim" },
	ft = { "c", "cpp", "objc", "objcpp", "cuda", "cmake" },
	opts = {
		cmake_command = "cmake",
		ctest_command = "ctest",
		cmake_use_preset = true, -- Kondor ships CMakePresets.json (Debug/Release/ASan)
		cmake_regenerate_on_save = true,
		cmake_build_directory = "build/${variant:buildType}",
		cmake_generate_options = { "-DCMAKE_EXPORT_COMPILE_COMMANDS=1" },
		cmake_compile_commands_options = {
			action = "soft_link",
			target = vim.uv.cwd,
		},
		cmake_build_options = {},
		-- Builds: compiler errors land in the quickfix list, which opens only when
		-- the build fails. ]q / [q walk the errors.
		cmake_executor = {
			name = "overseer",
			opts = {
				new_task_opts = {
					-- plain buffer, not a terminal: a terminal wraps long lines at the
					-- window width, which cut file paths in half before they were parsed
					strategy = { "jobstart", use_terminal = false },
					components = {
						"default",
						{ "on_output_quickfix", items_only = true, open_on_exit = "failure", tail = false },
					},
				},
			},
		},
		cmake_runner = { name = "overseer" },
		cmake_dap_configuration = {
			name = "cpp",
			type = "codelldb",
			request = "launch",
			stopOnEntry = false,
			runInTerminal = true,
			console = "integratedTerminal",
		},
		cmake_variants_message = {
			short = { show = true },
			long = { show = true, max_length = 40 },
		},
	},
	config = function(_, opts)
		require("cmake-tools").setup(opts)

		-- Direct build/debug path
		vim.keymap.set("n", "<leader>bb", "<cmd>CMakeBuild<cr>", { desc = "Build CMake build" })
		vim.keymap.set("n", "<leader>br", "<cmd>CMakeRun<cr>", { desc = "Build CMake run" })
		vim.keymap.set("n", "<leader>bd", "<cmd>CMakeDebug<cr>", { desc = "Build CMake debug" })
		vim.keymap.set("n", "<leader>bt", "<cmd>CMakeRunTest<cr>", { desc = "Build CMake test" })

		-- Target and preset selection
		vim.keymap.set("n", "<leader>bcg", "<cmd>CMakeGenerate<cr>", { desc = "CMake generate" })
		vim.keymap.set("n", "<leader>bcy", "<cmd>CMakeSelectBuildType<cr>", { desc = "CMake build type" })
		vim.keymap.set("n", "<leader>bcp", "<cmd>CMakeSelectConfigurePreset<cr>", { desc = "CMake configure preset" })
		vim.keymap.set("n", "<leader>bcT", "<cmd>CMakeSelectBuildTarget<cr>", { desc = "CMake build target" })
		vim.keymap.set("n", "<leader>bcl", "<cmd>CMakeSelectLaunchTarget<cr>", { desc = "CMake launch target" })
		vim.keymap.set("n", "<leader>bco", "<cmd>CMakeOpen<cr>", { desc = "CMake open output (Overseer)" })
		vim.keymap.set("n", "<leader>bcc", "<cmd>CMakeClose<cr>", { desc = "CMake close output" })
		vim.keymap.set("n", "<leader>bcx", "<cmd>CMakeStop<cr>", { desc = "CMake stop" })
	end,
}
