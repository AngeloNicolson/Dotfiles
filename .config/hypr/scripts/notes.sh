#!/usr/bin/env bash
# Super+N: nvim inside the Obsidian vault, starting in yazi to pick a note.
# (<leader>nd inside nvim opens today's daily note.)
VAULT="${NOTES_VAULT:-$HOME/study/knowledge_vault/Study-Vault}"
cd "$VAULT" || exec "${SHELL:-bash}"
exec nvim -c 'lua require("lazy").load({ plugins = { "yazi.nvim" } })' -c 'Yazi cwd'
