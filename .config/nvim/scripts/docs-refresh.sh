#!/usr/bin/env bash
# Monthly check of the reference pages behind <leader>lh in Neovim
# (lua/config/cppdocs.lua). Run by docs-refresh.timer; safe to run by hand:
#
#   ~/.config/nvim/scripts/docs-refresh.sh            check and update
#   ~/.config/nvim/scripts/docs-refresh.sh --check    report only, download nothing
#
# C++     cppman: upgrade the tool (a new release carries a new page index)
#         and check it can still show a page. Pages are cached as you open them.
# Vulkan  scripts/vkdoc.py keeps its own copy of the pages from docs.vulkan.org:
#         refresh the name index, re-check the cached pages, fetch new ones.
# GLFW    scripts/glfwdoc.py: rebuild the name -> glfw.org anchor index.
#
# Nothing here needs a system package or root.
#
# The result goes to the journal (journalctl --user -u docs-refresh). A desktop
# notification appears only when something needs you.
set -u

check_only=0
[[ "${1:-}" == "--check" ]] && check_only=1

problems=()
note() { printf '%s\n' "$*"; }
problem() { problems+=("$*"); printf 'PROBLEM: %s\n' "$*"; }

# ---------------------------------------------------------------- C++ pages
cppman=()
if command -v cppman >/dev/null; then
    cppman=(cppman)
elif command -v uvx >/dev/null; then
    cppman=(uvx --from cppman cppman)
    note "cppman is not installed; using uvx (install it with: uv tool install cppman)"
else
    problem "cppman is not installed: uv tool install cppman"
fi

cache="${XDG_CACHE_HOME:-$HOME/.cache}/cppman/cppreference.com"

if ((${#cppman[@]})); then
    if ((!check_only)) && command -v uv >/dev/null && uv tool list 2>/dev/null | grep -q '^cppman '; then
        uv tool upgrade cppman 2>&1 | tail -n 1
    fi
    # Pages are fetched one at a time, the first time each is opened, and kept.
    # No bulk download: cppreference.com blocks it (`cppman --cache-all` hangs).
    if timeout 60 "${cppman[@]}" --force-columns 80 std::vector >/dev/null 2>&1; then
        note "C++: cppman works; $(find "$cache" -type f 2>/dev/null | wc -l) pages kept on disk"
    else
        problem "cppman could not show std::vector (offline, or cppreference.com changed?)"
    fi
fi

# ------------------------------------------------------------- Vulkan pages
vkdoc="$(dirname "$(readlink -f "$0")")/vkdoc.py"
if ((check_only)); then
    python3 "$vkdoc" --status
else
    python3 "$vkdoc" --update || problem "Vulkan pages: update failed (offline?); the cached pages still work"
fi
if ! python3 "$vkdoc" vkCreateInstance 80 >/dev/null 2>&1; then
    problem "Vulkan pages cannot be read: run $vkdoc vkCreateInstance to see why"
fi

# --------------------------------------------------------------- GLFW links
# The GLFW pages themselves come from glfw3.h; only the glfw.org link index
# (scripts/glfwdoc.py) is downloaded.
glfwdoc="$(dirname "$(readlink -f "$0")")/glfwdoc.py"
if ((check_only)); then
    python3 "$glfwdoc" --status
else
    python3 "$glfwdoc" --update || problem "GLFW links: update failed (offline?); the cached index still works"
fi

# ------------------------------------------------------------------ report
if ((${#problems[@]})); then
    if command -v notify-send >/dev/null; then
        notify-send -a "Neovim docs" "Reference docs need attention" "$(printf '%s\n' "${problems[@]}")" || true
    fi
    exit 1
fi
note "Reference docs are up to date."
