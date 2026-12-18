# Prompt comes from starship (~/.config/starship.toml).
if status is-interactive
    set fish_greeting
    starship init fish | source
end

#if test -f ~/.cache/ags/user/generated/terminal/sequences.txt
#    cat ~/.cache/ags/user/generated/terminal/sequences.txt
#end

# Universal aliases
alias pamcan=pacman
alias ls='eza --icons'
alias la='eza --icons -a'
alias ll='eza --icons -la'
alias lt='eza --icons --tree --level=2'
alias cat='bat'
alias lg='lazygit'

# Source machine-specific configuration
if test -f ~/.config/fish/system-local.fish
    source ~/.config/fish/system-local.fish
end

set -gx EDITOR nvim
set -gx VISUAL nvim

# System JDK (archlinux-java default). Android Studio uses its own bundled JBR regardless.
test -d /usr/lib/jvm/default; and set -gx JAVA_HOME (readlink -f /usr/lib/jvm/default)

# Go
set -x GOPATH $HOME/.local/share/go
set -x GOBIN $HOME/.local/bin

# CUDA (libraries come from /etc/ld.so.conf.d/cuda.conf, no LD_LIBRARY_PATH)
if test -d /opt/cuda
    set -gx CUDA_HOME /opt/cuda
    fish_add_path -g /opt/cuda/bin
end

# Local bin (fish_add_path is idempotent: nested shells don't stack duplicates)
fish_add_path -g ~/.local/bin
