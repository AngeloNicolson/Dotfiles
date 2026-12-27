#!/usr/bin/env bash
# Super+N: nvim inside the Obsidian vault, starting in yazi to pick a note, with the ink pane open.
# (<leader>nd inside nvim opens today's daily note.)
VAULT="${NOTES_VAULT:-$HOME/study/knowledge_vault/Study-Vault}"
cd "$VAULT" || exec "${SHELL:-bash}"
# The ink drawing pane opens beside it (it lands on the notes workspace, which is showing by now).
exec nvim -c 'lua require("config.ink").ensure()' -c 'lua require("lazy").load({ plugins = { "yazi.nvim" } })' -c 'Yazi cwd'
