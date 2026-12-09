--  GLOBAL VIM SETTINGS
-- vim.opt settings go here

-- Cursor settings
vim.opt.guicursor = "n-v-c:block-Cursor,i-ci-ve:ver25-Cursor,r-cr:hor20-Cursor"

-- Line numbers
vim.opt.nu = true
vim.opt.relativenumber = true

-- Indentation settings
vim.opt.tabstop = 4
vim.opt.softtabstop = 4
vim.opt.shiftwidth = 4
vim.opt.expandtab = true
vim.opt.smartindent = true

-- Line wrapping
vim.opt.wrap = false

-- File management
vim.opt.swapfile = false
vim.opt.backup = false
vim.opt.undodir = os.getenv("HOME") .. "/.vim/undodir"
vim.opt.undofile = true

-- Search settings
vim.opt.hlsearch = false
vim.opt.incsearch = true
vim.opt.ignorecase = true -- /vector finds Vector ...
vim.opt.smartcase = true -- ... unless the pattern has a capital (or \C)

-- UI settings
vim.opt.conceallevel = 1 -- needed for obsidian.nvim link/markup concealing
vim.opt.cursorline = true
vim.opt.termguicolors = true
vim.opt.scrolloff = 7
vim.opt.signcolumn = "yes"
vim.opt.isfname:append("@-@")

-- Performance tuning
-- CursorHold delay: the LSP "highlight this symbol" request fires after it.
-- 50 ms asked clangd on every brief pause.
vim.opt.updatetime = 200

-- Completion menu: at most 12 rows, so it cannot cover the whole window
vim.o.pumheight = 12
