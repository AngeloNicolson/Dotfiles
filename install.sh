#!/bin/bash
# Dotfiles Installation Script
# Usage: ./install.sh [--dry-run] [--yes] [module ...]
#   no module    = full interactive install
#   --dry-run    = print what would change, touch nothing
#   --verbose/-v = list everything already in place and show package manager output
#                  (normally counted / kept in ~/.local/state/dotfiles-install.log)
#   --yes / -y   = non-interactive (optional components default to "no" unless
#                  OPT_NVIDIA=y etc. are set in the environment)
#   doctor       = check this machine against what the config expects
#   update       = git pull, then re-run only the modules whose inputs changed
# Modules: packages symlinks scripts templates dirs services ags theme nvim tmux
#          shell wallpapers hostconfig firefox ollama printing update doctor lock
#          fonts - download the theme fonts (Unifraktur, Anurati) when missing
#          safesearch - asks "Are you Christian?"; on Y blocks porn sites and forces
#                       safe search (system/safe-search.sh, sudo)
#          livewall - install the live wallpaper renderer and its scenes (part of a full install and of update)
#          ink - install the pen drawing pane for notes (part of a full install and of update)
#          omen (alias: keyboard-rgb) - HP Omen Max 16 machine profile
#          (The tablet component only installs packages; no module of its own.)

set +e

DOTFILES_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DRY_RUN="${DRY_RUN:-0}"
VERBOSE="${VERBOSE:-0}"
ASSUME_YES="${ASSUME_YES:-0}"

# Minimum versions the tracked config relies on (syntax/protocol features).
#   hyprland  0.57  Lua-only config (hyprland.lua; hyprlang .conf and
#                   `hyprctl keyword` are gone - scripts assume hyprctl eval)
#   foot      1.27  built-in blur (ext-background-effect) + include support
declare -A MIN_VERSIONS=( [hyprland]=0.57.0 [foot]=1.27.0 )

# Run a mutating command, or just print it under --dry-run.
run() {
    if [[ "$DRY_RUN" == "1" ]]; then
        echo -e "  \033[2m(dry-run) $*\033[0m"
        return 0
    fi
    "$@"
}

# true if $1 >= $2 (dotted versions)
version_ge() { [[ "$(printf '%s\n' "$2" "$1" | sort -V | head -n1)" == "$2" ]]; }

# ─── Components ────────────────────────────────────────────────────────────
# Everything beyond the required core is a component the setup screen asks
# about. Each has a package list packages/<distro>/<id>.txt (if it installs
# anything) and may gate installer modules / doctor checks.
#   id | default | one-line description shown in the prompt
COMPONENTS=(
    "themes|y|Themed look: adw-gtk3 GTK theme + Bibata cursor (the config is written for these)"
    "idle|y|Idle management: lock + dim after 7 min, screen off after 77 min (hypridle)"
    "lockscreen|n|Lock screen: hyprlock on lid-close / power key (skip if you never lock)"
    "neovim|y|Neovim: editor with LSP/Treesitter, plugins pinned by lazy-lock.json"
    "tmux|y|Tmux: multiplexer with powerline + tpm plugins"
    "zathura|y|Zathura: PDF viewer"
    "maintenance|y|Maintenance: syscheck reports reclaimable disk space (orphans, package cache, containers, caches) once per login, shown in Settings → Storage"
    "printing|y|Printing: CUPS + driverless USB/network printers (ipp-usb, Ghostscript), USB printer added automatically"
    "media|y|Media: mpv, live video wallpapers (mpvpaper), cava visualiser, pavucontrol"
    "display|y|Display controls: colour temperature/gamma (wl-gammarelay), shaders (hyprshade)"
    "wallpapers|n|Wallpaper pack: download ~2 GB of images/videos from the GitHub release"
    "clojure|n|Clojure toolchain: JDK, clojure, babashka, clojure-lsp"
    "gpu-debug|n|GPU & JVM debugging: Nsight Compute/Systems, perf+hotspot, heaptrack, async-profiler, tracy, visualvm"
    "tablet|n|OpenTabletDriver: Wacom tablet support"
    "nvidia|n|NVIDIA: VA-API driver (libva-nvidia-driver)"
    "firefox|n|Firefox: browser + custom CSS / Sidebery theme"
    "zen|y|Zen Browser: Firefox-based browser with vertical tabs + workspaces (AUR)"
    "ntfs|n|NTFS: mount Windows drives (ntfs-3g)"
    "ollama|n|Ollama: enable the service + ask about the model download (ollama itself is a manual install, see packages/arch/ollama.txt)"
)
REQUIRED_SUMMARY="Hyprland, AGS shell, foot + fish, fonts, PipeWire, wallpaper daemon, notifications, launcher/power menu, screenshot/clipboard/brightness tools"

# Machine profiles: hardware-specific pieces that are REQUIRED on that machine
# and meaningless anywhere else. Asked first on the setup screen (the default
# comes from auto-detection), saved to install.conf next to the components,
# OPT_<ID>=y|n overrides like a component.
#   id | question shown in the prompt
MACHINES=(
    "omen-max-16|Is this an HP Omen Max 16? Adds (required): per-key keyboard RGB stack, the EC keyboard-backlight switch (board is dark after boot/lid-open without it), keyboard USB autosuspend fix"
)
machine_ids()  { local m; for m in "${MACHINES[@]}"; do echo "${m%%|*}"; done; }
machine_desc() { local m; for m in "${MACHINES[@]}"; do [[ "${m%%|*}" == "$1" ]] && { echo "${m#*|}"; return; }; done; }
# Auto-detection (true = this machine). Omen Max 16: DMI board 8D41 / "OMEN MAX"
# product name, or its HP Gaming Keyboard II (USB 0d62:54bf) present.
detect_machine() {
    case "$1" in
        omen-max-16)
            grep -qs '^8D41$' /sys/class/dmi/id/board_name && return 0
            grep -qsi 'OMEN MAX' /sys/class/dmi/id/product_name && return 0
            local d
            for d in /sys/bus/usb/devices/*/; do
                [[ "$(cat "$d/idVendor" 2>/dev/null)" == "0d62" && "$(cat "$d/idProduct" 2>/dev/null)" == "54bf" ]] && return 0
            done
            return 1 ;;
    esac
    return 1
}
is_omen() { [[ "${CHOICE[omen-max-16]:-n}" == "y" ]]; }
CHOICES_FILE="$DOTFILES_DIR/install.conf"   # gitignored, per machine
declare -A CHOICE

comp_ids()     { local c; for c in "${COMPONENTS[@]}"; do echo "${c%%|*}"; done; }
comp_default() { local c; for c in "${COMPONENTS[@]}"; do [[ "${c%%|*}" == "$1" ]] && { c="${c#*|}"; echo "${c%%|*}"; return; }; done; echo n; }
comp_desc()    { local c; for c in "${COMPONENTS[@]}"; do [[ "${c%%|*}" == "$1" ]] && { echo "${c##*|}"; return; }; done; }
chosen()       { [[ "${CHOICE[$1]:-n}" == "y" ]]; }

# Precedence: OPT_<ID>=y|n in the environment > saved install.conf > default.
load_choices() {
    local id val
    for id in $(comp_ids); do CHOICE[$id]="$(comp_default "$id")"; done
    for id in $(machine_ids); do detect_machine "$id" && CHOICE[$id]=y || CHOICE[$id]=n; done
    if [[ -f "$CHOICES_FILE" ]]; then
        while IFS='=' read -r id val; do
            [[ -z "$id" || "$id" == \#* ]] && continue
            [[ -n "${CHOICE[$id]+x}" ]] && CHOICE[$id]="$val"
        done < "$CHOICES_FILE"
    fi
    for id in $(machine_ids) $(comp_ids); do
        local envvar="OPT_${id^^}"; envvar="${envvar//-/_}"   # gpu-debug -> OPT_GPU_DEBUG
        [[ -n "${!envvar:-}" ]] && CHOICE[$id]="${!envvar}"
    done
}

save_choices() {
    [[ "$DRY_RUN" == "1" ]] && return 0
    {
        echo "# Component choices for this machine - written by ./install.sh, read by"
        echo "# every later run (packages, doctor, wallpapers...). Edit or delete to re-ask."
        echo "# machine profiles (hardware-specific, required when y):"
        local id; for id in $(machine_ids); do echo "$id=${CHOICE[$id]}"; done
        echo "# optional components:"
        for id in $(comp_ids); do echo "$id=${CHOICE[$id]}"; done
    } > "$CHOICES_FILE"
}

# ─── Colors & output ───────────────────────────────────────────────────────

BOLD='\033[1m'
DIM='\033[2m'
GREEN='\033[0;32m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
NC='\033[0m'

info()    { echo -e "  ${BLUE}::${NC} $1"; }
success() { echo -e "  ${GREEN} ✓${NC} $1"; }
# Things already in place are counted, not listed (one line per module); --verbose lists them.
QUIET_COUNT=0
skip()    { if [[ "$VERBOSE" == "1" ]]; then echo -e "  ${DIM} ✓ $1${NC}"; else QUIET_COUNT=$((QUIET_COUNT + 1)); fi; }
flush_quiet() {   # $1 = what the count is of
    (( QUIET_COUNT > 0 )) && echo -e "  ${DIM} ✓ $QUIET_COUNT $1${NC}"
    QUIET_COUNT=0
}

# Run a talkative command (pacman, yay, makepkg ...): what it prints goes to the
# log, and one line on screen shows where it is. A failure prints the end of the
# log. Password prompts still show - sudo asks on the terminal itself.
# --verbose, or output that is not a terminal (CI), runs it plainly.
INSTALL_LOG="${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles-install.log"
quiet() {
    if [[ "$VERBOSE" == "1" || ! -t 1 ]]; then "$@"; return; fi
    mkdir -p "$(dirname "$INSTALL_LOG")"
    echo "── $(date '+%F %T')  $*" >> "$INSTALL_LOG"
    local status line width=$(( $(tput cols 2>/dev/null || echo 80) - 8 ))
    "$@" 2>&1 | tee -a "$INSTALL_LOG" | {
        while IFS= read -r line; do
            line="${line//[$'\t\r']/ }"
            printf '\r\033[K    \033[2m%s\033[0m' "${line:0:width}"
        done
        printf '\r\033[K'
    }
    status=${PIPESTATUS[0]}
    if (( status != 0 )); then
        echo -e "  ${DIM}   last lines (all of it: $INSTALL_LOG):${NC}"
        tail -n 12 "$INSTALL_LOG" | sed 's/^/      /'
    fi
    return "$status"
}
warn()    { echo -e "  ${YELLOW} !${NC} $1"; }
error()   { echo -e "  ${RED} ✗${NC} $1"; }

# Free space, in MB, on the filesystem holding $1 (the nearest folder that exists).
free_mb() {
    local p="$1"
    while [[ ! -e "$p" && "$p" != "/" ]]; do p="$(dirname "$p")"; done
    df -Pm "$p" 2>/dev/null | awk 'NR==2 {print $4}'
}
# need_space PATH MB WHAT: false, with the reason printed, when PATH has less than MB free.
need_space() {
    local free; free="$(free_mb "$1")"
    [[ -z "$free" ]] && return 0
    if (( free < $2 )); then
        error "Not enough free space for $3: $1 has $free MB free, about $2 MB needed"
        return 1
    fi
}
# Before a full install: packages go to /, the rest to $HOME. Asks before going on
# when either is short (with --yes it only warns).
space_preflight() {
    local root_need=8000 home_need=1500 short=0 free
    chosen wallpapers && home_need=$((home_need + 2500))
    free="$(free_mb /)"
    if [[ -n "$free" ]] && (( free < root_need )); then
        warn "/ has $free MB free - a full install wants about $root_need MB for packages"; short=1
    fi
    free="$(free_mb "$HOME")"
    if [[ -n "$free" ]] && (( free < home_need )); then
        warn "$HOME has $free MB free - about $home_need MB wanted (plugins, live wallpaper scenes$(chosen wallpapers && echo ", wallpaper pack"))"; short=1
    fi
    if (( short == 0 )); then
        success "Disk space: $(free_mb /) MB free on /, $(free_mb "$HOME") MB on $HOME"
        return 0
    fi
    [[ "$ASSUME_YES" == "1" || "$DRY_RUN" == "1" ]] && return 0
    [[ "$(ask_yn "Low on disk space - carry on anyway?" n)" == y ]]
}

MOD_INDEX=0
TOTAL_MODULES=0

header() {
    ((MOD_INDEX++))
    echo ""
    echo -e "  ${CYAN}${BOLD}[$MOD_INDEX/$TOTAL_MODULES]${NC} ${BOLD}$1${NC}"
    echo -e "  ${DIM}$(printf '%.0s─' $(seq 1 40))${NC}"
}

banner() {
    echo ""
    echo -e "${BOLD}  ┌─────────────────────────────────────┐${NC}"
    echo -e "${BOLD}  │${NC}       ${CYAN}${BOLD}Dotfiles Installer${NC}            ${BOLD}│${NC}"
    echo -e "${BOLD}  │${NC}  ${DIM}hyprland · ags · neovim · fish${NC}    ${BOLD}│${NC}"
    echo -e "${BOLD}  └─────────────────────────────────────┘${NC}"
    echo ""
    echo -e "  ${YELLOW}${BOLD}NOTE:${NC} This script is designed for a ${BOLD}fresh Arch install${NC}."
    echo -e "  ${DIM}Running on a system with an existing rice/DE may cause${NC}"
    echo -e "  ${DIM}package conflicts that cannot be automatically resolved.${NC}"
    echo ""
}

# ─── Distro detection ──────────────────────────────────────────────────────

detect_distro() {
    if [[ -f /etc/os-release ]]; then
        . /etc/os-release
        case "$ID" in
            arch|endeavouros|manjaro|garuda|cachyos)
                DISTRO="arch" ;;
            ubuntu|debian|pop|linuxmint|elementary|zorin)
                DISTRO="ubuntu" ;;
            fedora|nobara|ultramarine)
                DISTRO="fedora" ;;
            opensuse*|suse)
                DISTRO="opensuse" ;;
            void)
                DISTRO="void" ;;
            *)
                DISTRO="$ID" ;;
        esac
    else
        DISTRO="unknown"
    fi

    PKG_DIR="$DOTFILES_DIR/packages/$DISTRO"
}

# versions.lock lines: `name=version [sha256=<64 hex>]`, # comments allowed.
# Prints "name version sha256-or-empty" per entry.
lock_entries() {
    sed 's/#.*//' "$1" | awk 'NF {
        split($1, nv, "="); sha = ""
        for (i = 2; i <= NF; i++) if ($i ~ /^sha256=/) sha = substr($i, 8)
        print nv[1], nv[2], sha }'
}

# install_locked_aur LOCKFILE PKG... - see the call site in pkg_install.
install_locked_aur() {
    local lockfile="$1"; shift
    local release_url="https://github.com/AngeloNicolson/Dotfiles/releases/download/pkg-v1"
    local tmp asset_list fallback="" name version sha asset
    tmp="$(mktemp -d)"
    local -a files=()
    info "Installing locked AUR packages from the pkg-v1 release..."
    asset_list="$(curl -fsSL "https://api.github.com/repos/AngeloNicolson/Dotfiles/releases/tags/pkg-v1" 2>/dev/null \
        | grep '"name"' | sed 's/.*"name": "//;s/".*//' | grep '\.pkg\.tar\.zst$' | grep -v -- '-debug-')"
    for name in "$@"; do
        read -r _ version sha < <(lock_entries "$lockfile" | awk -v n="$name" '$1 == n')
        # Already here at the locked version: nothing to download.
        if [[ "$(pacman -Q "$name" 2>/dev/null | awk '{print $2}')" == "$version" ]]; then
            skip "$name $version"; continue
        fi
        # exact "<name>-<version>-<arch>.pkg.tar.zst" (GitHub turns an epoch's ':' into '.')
        asset=""
        local a rest
        while read -r a; do
            for rest in "${a#"${name}-${version}-"}" "${a#"${name}-${version/:/.}-"}"; do
                [[ "$rest" != "$a" && "$rest" == *.pkg.tar.zst && "${rest%.pkg.tar.zst}" != *-* ]] && { asset="$a"; break 2; }
            done
        done <<<"$asset_list"
        if [[ -z "$asset" ]]; then
            warn "$name $version not in the release cache - building from the AUR"
            fallback="$fallback $name"; continue
        fi
        if ! curl -fsSL "${release_url}/${asset}" -o "$tmp/$asset"; then
            warn "Download failed: $asset - building from the AUR"
            fallback="$fallback $name"; continue
        fi
        if [[ -n "$sha" ]] && [[ "$(sha256sum "$tmp/$asset" | cut -d' ' -f1)" != "$sha" ]]; then
            error "sha256 mismatch for $asset (lock: $sha) - discarded, building from the AUR"
            rm -f "$tmp/$asset"; fallback="$fallback $name"; continue
        fi
        files+=("$tmp/$asset")
    done
    if (( ${#files[@]} )); then
        info "Installing ${#files[@]} cached package(s)..."
        if quiet sudo pacman -U --needed --noconfirm "${files[@]}"; then
            success "Cached AUR packages installed"
        else
            warn "Cached packages failed to install - building them from the AUR"
            fallback="$fallback $*"
        fi
    fi
    rm -rf "$tmp"
    fallback="$(tr ' ' '\n' <<<"$fallback" | sed '/^$/d' | sort -u | xargs)"
    if [[ -n "$fallback" ]] && command -v yay &>/dev/null; then
        local pkg
        for pkg in $fallback; do
            quiet yay -S --needed --noconfirm "$pkg" || warn "Failed to install $pkg"
        done
    fi
}

pkg_install() {
    local pkgs="$1"
    [[ -z "$pkgs" ]] && return 0

    local failed=""
    case "$DISTRO" in
        arch)
            # Ensure yay exists and is functional
            if ! command -v yay &>/dev/null || ! yay --version &>/dev/null; then
                info "Installing yay..."
                quiet sudo pacman -S --needed --noconfirm base-devel curl
                local _yay_tmp="$(mktemp -d)"
                quiet git clone https://aur.archlinux.org/yay-bin.git "$_yay_tmp/yay-bin"
                (cd "$_yay_tmp/yay-bin" && quiet makepkg -si --noconfirm)
                rm -rf "$_yay_tmp"
                success "yay installed"
            fi

            # Split packages into repo and locked AUR
            local lockfile="$PKG_DIR/versions.lock"
            local repo_pkgs=""
            local locked_pkgs=""

            if [[ -f "$lockfile" ]]; then
                local locked_names
                locked_names="$(lock_entries "$lockfile" | awk '{print $1}')"

                for pkg in $pkgs; do
                    if echo "$locked_names" | grep -qx "$pkg"; then
                        locked_pkgs="$locked_pkgs $pkg"
                    else
                        repo_pkgs="$repo_pkgs $pkg"
                    fi
                done
            else
                repo_pkgs="$pkgs"
            fi

            # Install repo packages normally. No --overwrite: a file owned by
            # nothing (left by a manual install) makes pacman stop and name it,
            # which is the point - the user decides, it is not clobbered blindly.
            if [[ -n "$repo_pkgs" ]]; then
                info "Installing repo packages..."
                if command -v yay &>/dev/null && yay --version &>/dev/null; then
                    quiet yay -S --needed --noconfirm $repo_pkgs || failed="y"
                elif command -v paru &>/dev/null; then
                    quiet paru -S --needed --noconfirm $repo_pkgs || failed="y"
                else
                    quiet sudo pacman -S --needed --noconfirm $repo_pkgs || failed="y"
                fi

                if [[ "$failed" == "y" ]]; then
                    error "Repo package install failed - checking what's missing..."
                    for pkg in $repo_pkgs; do
                        if ! pacman -Qq "$pkg" &>/dev/null; then
                            error "  MISSING: $pkg"
                        fi
                    done
                else
                    success "Repo packages installed"
                fi
            fi

            # Locked AUR packages: prebuilt from the pkg-v1 release, but ONLY the
            # exact name+version pinned in versions.lock (never "whatever is in
            # the release"), -debug packages skipped, sha256 checked when the
            # lock line carries one. Anything missing or mismatched is built
            # from the AUR instead.
            if [[ -n "$locked_pkgs" ]]; then
                install_locked_aur "$lockfile" $locked_pkgs
            fi
            ;;
        ubuntu)
            quiet sudo apt-get update -qq
            quiet sudo apt-get install -y $pkgs || failed="y"
            ;;
        fedora)
            quiet sudo dnf install -y $pkgs || failed="y"
            ;;
        opensuse)
            quiet sudo zypper install -y $pkgs || failed="y"
            ;;
        void)
            quiet sudo xbps-install -y $pkgs || failed="y"
            ;;
        *)
            error "No package install method for distro: $DISTRO"
            return 1
            ;;
    esac

    if [[ "$failed" == "y" ]]; then
        warn "Some packages failed to install - check output above"
    fi
}

parse_packages() {
    local file="$1"
    [[ -f "$file" ]] || return 0
    sed 's/#.*//' "$file" | tr -s ' ' | sed 's/^ *//;s/ *$//' | grep -v '^$'
}

# ─── ensure_symlink ────────────────────────────────────────────────────────

ensure_symlink() {
    local target="$1"  # what the link points to (in dotfiles)
    local link="$2"    # where the link lives (in $HOME)

    # Source doesn't exist in dotfiles
    if [[ ! -e "$target" ]]; then
        warn "$(basename "$target") not found in dotfiles - skipping"
        return 1
    fi

    # Already correct
    if [[ -L "$link" ]] && [[ "$(readlink "$link")" == "$target" ]]; then
        skip "$(basename "$link")"
        return 0
    fi

    # Anything else (wrong symlink, real file/dir) - back up and replace.
    # Never onto an existing backup: `mv dir dir.old` with dir.old already a
    # directory would move it INSIDE the old backup instead.
    if [[ -L "$link" ]] || [[ -e "$link" ]]; then
        local backup="${link}.old"
        [[ -e "$backup" || -L "$backup" ]] && backup="${link}.old.$(date +%Y%m%d-%H%M%S)"
        run mv -T "$link" "$backup"
        warn "Backed up: $(basename "$link") -> $(basename "$backup")"
    fi

    run mkdir -p "$(dirname "$link")"
    run ln -s "$target" "$link"
    success "Linked: $(basename "$link")"
}

# ─── template_drift ────────────────────────────────────────────────────────
# Per-machine files are copied from a .example once and never touched again.
# When the template later changes in git (a pull brought a new option), say so
# instead of silently leaving the copy behind; the owner merges by hand.

template_drift() {
    local example="$1" conf="$2" ex_ts conf_ts
    ex_ts="$(git -C "$DOTFILES_DIR" log -1 --format=%ct -- "$example" 2>/dev/null)"
    conf_ts="$(stat -c %Y "$conf" 2>/dev/null)"
    [[ -n "$ex_ts" && -n "$conf_ts" ]] || return 0
    if (( ex_ts > conf_ts )); then
        warn "$(basename "$example") changed after $(basename "$conf") was made from it (kept as is) - review: diff $conf $example"
    fi
}

# ─── pdf_viewer_default ────────────────────────────────────────────────────
# The default PDF application is kept by the name of a plugin's .desktop file.
# After zathura-pdf-poppler is replaced by zathura-pdf-mupdf (which opens EPUB
# too) that name is gone, and PDFs fall to whatever else claims them (a
# browser). Pointed at the plugin that is installed; nothing is changed when
# the default is some other application the user chose.
pdf_viewer_default() {
    command -v xdg-mime &>/dev/null || return 0
    local have="" now
    for have in org.pwmt.zathura-pdf-mupdf.desktop org.pwmt.zathura-pdf-poppler.desktop; do
        [[ -f "/usr/share/applications/$have" ]] && break
        have=""
    done
    [[ -n "$have" ]] || return 0
    now="$(grep -h '^application/pdf=' "${XDG_CONFIG_HOME:-$HOME/.config}/mimeapps.list" 2>/dev/null | head -1 | cut -d= -f2 | cut -d';' -f1)"
    case "$now" in
        "$have") skip "PDFs open in zathura" ;;
        ""|org.pwmt.zathura*)
            if [[ "$DRY_RUN" == "1" ]]; then info "(dry-run) would make zathura ($have) the PDF viewer"
            else xdg-mime default "$have" application/pdf && success "PDFs open in zathura ($have)"; fi ;;
        *) skip "PDFs open in $now (your choice, kept)" ;;
    esac
}

# ─── resolve_conflicts (arch) ──────────────────────────────────────────────
# A wanted package that replaces something already installed (foo-git over foo,
# aylurs-gtk-shell-git over a package it `provides`) makes pacman stop with a
# conflict under --noconfirm. Find those up front, SHOW them and ask.
#   exact name pairs  foo <-> foo-git / -bin / -nightly / -nightly-bin:
#       removed with -Rdd. The replacement provides the same name, so anything
#       depending on foo is satisfied again as soon as the install below runs;
#       plain -R would refuse because of those very dependents.
#   other providers   an installed package whose name the wanted one provides,
#       or that it names under "Conflicts With" (zathura-pdf-mupdf over
#       zathura-pdf-poppler: the two plugins cannot both be installed):
#       removed with plain -R, so pacman refuses (and says why) if something
#       still depends on it - nothing is force-removed on a guess.
resolve_conflicts() {
    local pkgs="$1" installed wanted
    installed="$(pacman -Qq 2>/dev/null)"
    local -a missing=()
    for wanted in $pkgs; do grep -qx "$wanted" <<<"$installed" || missing+=("$wanted"); done
    (( ${#missing[@]} )) || { skip "No package conflicts (everything already installed)"; return 0; }

    info "Checking for package conflicts..."
    local pairs="" others="" alt base
    for wanted in "${missing[@]}"; do
        # foo wanted, foo-git (etc.) installed
        alt="$(grep -E "^${wanted}-(git|nightly|bin|nightly-bin)$" <<<"$installed" || true)"
        [[ -n "$alt" ]] && pairs="$pairs $alt"
        # foo-git (etc.) wanted, foo installed
        base="${wanted%-git}"; base="${base%-nightly-bin}"; base="${base%-nightly}"; base="${base%-bin}"
        if [[ "$base" != "$wanted" ]] && grep -qx "$base" <<<"$installed"; then
            pairs="$pairs $base"
        fi
    done

    # Provides of every missing package in ONE query (repo + AUR). Needs the
    # network, so it is skipped under --dry-run.
    if [[ "$DRY_RUN" == "1" ]]; then
        echo -e "  ${DIM}(dry-run) skipping the provides lookup (yay -Si) - only name variants checked${NC}"
    elif command -v yay &>/dev/null; then
        local prov_pairs name prov
        prov_pairs="$(yay -Si "${missing[@]}" 2>/dev/null | awk '
            /^Name[[:space:]]*:/     { name=$3; field=""; next }
            /^Provides[[:space:]]*:/ { field="p"; sub(/^Provides[[:space:]]*:[[:space:]]*/, ""); }
            /^Conflicts With[[:space:]]*:/ { field="p"; sub(/^Conflicts With[[:space:]]*:[[:space:]]*/, ""); }
            /^[A-Z][^:]*:/ && !/^Provides/ && !/^Conflicts With/ { field=""; next }
            field=="p" { for (i=1; i<=NF; i++) if ($i != "None") { v=$i; sub(/[<>=].*/, "", v); print name, v } }')"
        while read -r name prov; do
            [[ -z "$prov" || "$prov" == "$name" ]] && continue
            grep -qx "$prov" <<<"$installed" || continue
            [[ " $pairs " == *" $prov "* ]] && continue
            others="$others $prov"
        done <<<"$prov_pairs"
    fi

    pairs="$(tr ' ' '\n' <<<"$pairs" | sed '/^$/d' | sort -u | xargs)"
    others="$(tr ' ' '\n' <<<"$others" | sed '/^$/d' | sort -u | xargs)"
    if [[ -z "$pairs" && -z "$others" ]]; then
        success "No package conflicts"
        return 0
    fi

    warn "Installed packages that conflict with what is about to be installed:"
    local p
    for p in $pairs;  do echo -e "    ${DIM}$p${NC}  (replaced by its -git/-bin/stable variant)"; done
    for p in $others; do echo -e "    ${DIM}$p${NC}  (provided by, or in conflict with, a package in the lists)"; done
    local answer=y
    if [[ "$DRY_RUN" != "1" && "$ASSUME_YES" != "1" ]]; then
        answer="$(ask_yn "Remove them?" n)"
    fi
    if [[ "$answer" != "y" ]]; then
        warn "Kept - pacman will report the conflict when it reaches those packages"
        return 0
    fi
    [[ -n "$pairs" ]]  && { run sudo pacman -Rdd --noconfirm $pairs || warn "Could not remove: $pairs"; }
    [[ -n "$others" ]] && { run sudo pacman -R --noconfirm $others  || warn "pacman refused to remove: $others (something depends on it - see above)"; }
    return 0
}

# ─── Modules ───────────────────────────────────────────────────────────────

mod_packages() {
    header "Packages"

    if [[ ! -d "$PKG_DIR" ]]; then
        warn "No package lists for '$DISTRO' (packages/$DISTRO/ not found)"
        info "Skipping package install - create package lists to enable"
        info "See packages/arch/ for reference"
        return 0
    fi

    local pkgs=""
    pkgs="$(parse_packages "$PKG_DIR/core.txt")"

    local groups="core" id
    for id in $(machine_ids); do
        [[ "${CHOICE[$id]:-n}" == "y" && -f "$PKG_DIR/$id.txt" ]] || continue
        pkgs="$pkgs $(parse_packages "$PKG_DIR/$id.txt")"
        groups="$groups, $id"
    done
    for id in $(comp_ids); do
        chosen "$id" || continue
        [[ -f "$PKG_DIR/$id.txt" ]] || continue   # component with no packages (e.g. wallpapers)
        pkgs="$pkgs $(parse_packages "$PKG_DIR/$id.txt")"
        groups="$groups, $id"
    done

    # Deduplicate
    pkgs="$(echo "$pkgs" | tr ' ' '\n' | sort -u | tr '\n' ' ')"

    if [[ "$DISTRO" == "arch" ]]; then
        # Keyring first, then a full upgrade - the sequence the Arch wiki gives
        # for an outdated keyring. `-Sy pkg` on its own is a partial upgrade
        # (new libs against old dependents); following it straight away with
        # -Su brings the whole system to the same sync snapshot before anything
        # else is installed, so the packages below never land on a half-updated
        # system. --noconfirm only with --yes; otherwise pacman shows the upgrade.
        local -a noconfirm=()
        [[ "$ASSUME_YES" == "1" ]] && noconfirm=(--noconfirm)
        info "Updating keyring + system (pacman -Sy archlinux-keyring, then -Su)..."
        if run sudo pacman -Sy --needed "${noconfirm[@]}" archlinux-keyring \
            && run sudo pacman -Su "${noconfirm[@]}"; then
            success "Keyring and system up to date"
        else
            warn "Keyring refresh / system upgrade failed - package installs may hit signature errors"
        fi

        resolve_conflicts "$pkgs"
    fi
    local count
    count="$(echo "$pkgs" | wc -w)"

    info "Distro: $DISTRO"
    info "Groups: $groups ($count packages)"
    if [[ "$DRY_RUN" == "1" ]]; then
        info "(dry-run) would install: $pkgs"
        return 0
    fi
    pkg_install "$pkgs"

    # Final check - report any packages that are still missing
    local missing=""
    for pkg in $pkgs; do
        if ! pacman -Qq "$pkg" &>/dev/null; then
            missing="$missing $pkg"
        fi
    done
    pdf_viewer_default
    if [[ -n "$missing" ]]; then
        error "The following packages failed to install:"
        for pkg in $missing; do
            error "  $pkg"
        done
        warn "These must be resolved before continuing"
    else
        success "All $count packages installed"
    fi
}

mod_symlinks() {
    header "Symlinks"

    # Verify dotfiles source is intact
    if [[ ! -d "$DOTFILES_DIR/.config" ]]; then
        error "Dotfiles .config directory missing at: $DOTFILES_DIR/.config"
        info "The git clone may be incomplete or corrupted"
        info "Try: rm -rf $DOTFILES_DIR && git clone git@github.com:AngeloNicolson/Dotfiles.git $DOTFILES_DIR"
        return 1
    fi

    # gtk-3.0/gtk-4.0 hold only settings.ini (theme/cursor/font); a real
    # ~/.config/gtk-* dir from a DE or nwg-look is backed up to *.old like any
    # other conflict (bookmarks etc. inside it can be copied back from there).
    local config_dirs=(
        ags bat cava dunst fish foot gtk-3.0 gtk-4.0 hypr lazygit mpd mpv
        ncmpcpp nvim rofi swappy systemd themes tmux-powerline wireplumber
        wlogout yazi yt-x zathura OpenTabletDriver vulkan
    )

    info "Config directories"
    mkdir -p "$HOME/.config"
    for dir in "${config_dirs[@]}"; do
        if [[ ! -d "$DOTFILES_DIR/.config/$dir" ]]; then
            warn "$dir not found in dotfiles - skipping"
            continue
        fi
        ensure_symlink "$DOTFILES_DIR/.config/$dir" "$HOME/.config/$dir"
    done

    info "Config files"
    ensure_symlink "$DOTFILES_DIR/.config/starship.toml" "$HOME/.config/starship.toml"
    ensure_symlink "$DOTFILES_DIR/.tmux.conf" "$HOME/.tmux.conf"

    info "Scripts (.local/bin)"
    mkdir -p "$HOME/.local/bin"
    if [[ -d "$DOTFILES_DIR/.local/bin" ]]; then
        for script in "$DOTFILES_DIR/.local/bin/"*; do
            [[ -f "$script" ]] || continue
            local name="$(basename "$script")"
            ensure_symlink "$script" "$HOME/.local/bin/$name"
        done
    fi

    # Desktop entries for those scripts (mpv-url: the mpv: link handler).
    if [[ -d "$DOTFILES_DIR/.local/share/applications" ]]; then
        info "Desktop entries (.local/share/applications)"
        mkdir -p "$HOME/.local/share/applications"
        local entry
        for entry in "$DOTFILES_DIR/.local/share/applications/"*.desktop; do
            [[ -f "$entry" ]] || continue
            ensure_symlink "$entry" "$HOME/.local/share/applications/$(basename "$entry")"
        done
        command -v update-desktop-database &>/dev/null && run update-desktop-database "$HOME/.local/share/applications"
    fi
}

mod_scripts() {
    header "Permissions"

    if [[ -d "$DOTFILES_DIR/.config/hypr/scripts" ]]; then
        run find "$DOTFILES_DIR/.config/hypr/scripts" -type f \( -name "*.sh" -o -name "*.py" \) -exec chmod +x {} \;
        success "Hyprland scripts"
    fi

    if [[ -d "$DOTFILES_DIR/.local/bin" ]]; then
        run find "$DOTFILES_DIR/.local/bin" -type f -exec chmod +x {} \;
        success ".local/bin scripts"
    fi

    if [[ -d "$DOTFILES_DIR/.config/themes" ]]; then
        run find "$DOTFILES_DIR/.config/themes" -type f -name "*.sh" -exec chmod +x {} \;
        success "Theme scripts"
    fi
}

mod_templates() {
    header "Templates"

    # Hyprland reads hyprland.lua; per-machine files are custom/*.lua. A
    # hyprland.conf next to it is a leftover from a pre-Lua install - 0.57
    # ignores it, but it is not ours: move it aside so nothing looks for it.
    local hypr_dir="$DOTFILES_DIR/.config/hypr"
    if [[ -f "$hypr_dir/hyprland.lua" && -f "$hypr_dir/hyprland.conf" ]]; then
        run mv "$hypr_dir/hyprland.conf" "$hypr_dir/hyprland.conf.old"
        warn "Stale hyprland.conf found beside hyprland.lua - moved to hyprland.conf.old (the Lua config is the only one read from Hyprland 0.57)"
    fi
    local custom_dir="$DOTFILES_DIR/.config/hypr/custom"
    for example in "$custom_dir"/*.lua.example; do
        [[ -f "$example" ]] || continue
        local conf="${example%.example}"
        local name="$(basename "$conf")"
        if [[ -f "$conf" ]]; then
            skip "$name"
            template_drift "$example" "$conf"
        else
            run cp "$example" "$conf"
            success "Created: $name"
        fi
    done

    # Single-file templates (@HOME@ in the .example is substituted):
    #   fish system-local, foot host overrides + colours (foot refuses to start
    #   without either since both are `include`d; colors.ini is rewritten by the
    #   theme switcher), swappy config (the app rewrites it).
    local pair
    for pair in \
        "$DOTFILES_DIR/.config/fish/system-local.fish" \
        "$DOTFILES_DIR/.config/foot/host.ini" \
        "$DOTFILES_DIR/.config/foot/colors.ini" \
        "$DOTFILES_DIR/.config/swappy/config"; do
        local example="$pair.example"
        [[ -f "$example" ]] || continue
        if [[ -f "$pair" ]]; then
            skip "$(basename "$(dirname "$pair")")/$(basename "$pair")"
            template_drift "$example" "$pair"
        elif [[ "$DRY_RUN" == "1" ]]; then
            echo -e "  ${DIM}(dry-run) create $pair from template${NC}"
        else
            sed "s|@HOME@|$HOME|g" "$example" > "$pair"
            success "Created: $(basename "$(dirname "$pair")")/$(basename "$pair")"
        fi
    done
}

mod_dirs() {
    header "Directories"

    run mkdir -p "$HOME/.config/pipewire/filter-chain.conf.d"
    success "PipeWire filter-chain"

    run mkdir -p "$HOME/.config/hypr/shaders"
    success "Hyprland shaders"

    # XDG state dir used by AGS (ui-state.json, display-eq.json) - machine-local
    run mkdir -p "${XDG_STATE_HOME:-$HOME/.local/state}/ags"
    success "AGS state dir"
}

mod_services() {
    header "Services"

    if ! systemctl --user show-environment &>/dev/null; then
        warn "No user systemd session (container/TTY?) - skipping"
        return 0
    fi

    # Explicit list - NOT every unit in .config/systemd/user. A unit that is
    # shipped but left out here stays opt-in (enable it by hand).
    #   bluetooth-autoconnect.service  reconnect trusted BT devices at login
    #   lore-reindex.timer             nightly rebuild of Lore's shelves (needs lore)
    #   docs-refresh.timer             monthly check of the docs behind nvim <leader>lh (cppman, Vulkan)
    #   companion-remind.path/.service re-plan Companion reminders when practice or the day's
    #                                  plan changes (+ once at login) - only where the
    #                                  `companion` tool is installed (built from its own repo)
    #   keyboard-reactive.service      Omen Max 16 only (machine profile)
    #   syscheck.timer                 once per login: reclaimable-space report for
    #                                  Settings → Storage (maintenance component)
    #   lore-rerank.socket             opt-in: Lore's GPU reranker, started on demand and stopped after
    #                                  10 idle minutes; needs a CUDA llama-server in ~/.local/share/lore/llama
    #                                  and the model in ~/.local/share/lore/models
    #   mpd.service                    not enabled here (packaged unit; enable by hand if wanted)
    # The *.wants/ enable links are NOT tracked (gitignored): each machine's
    # enabled set comes from this list, never from another machine's links.
    local -a units=(bluetooth-autoconnect.service lore-reindex.timer docs-refresh.timer)
    command -v companion &>/dev/null && units+=(companion-remind.path companion-remind.service)
    chosen maintenance && units+=(syscheck.timer)
    is_omen && units+=(keyboard-reactive.service)
    local svc
    for svc in "${units[@]}"; do
        if [[ ! -f "$DOTFILES_DIR/.config/systemd/user/$svc" ]]; then
            warn "$svc not in repo - skipping"
            continue
        fi
        if systemctl --user is-enabled "$svc" &>/dev/null; then
            skip "$svc"
        else
            run systemctl --user enable "$svc" && success "Enabled: $svc"
        fi
    done
}

mod_ags() {
    header "AGS"

    if [[ -f "$DOTFILES_DIR/.config/ags/package.json" ]]; then
        if ! command -v npm &>/dev/null; then
            warn "npm not found - install nodejs/npm, then re-run: ./install.sh ags"
            return 0
        fi
        if [[ "$DRY_RUN" == "1" ]]; then
            info "(dry-run) would run npm install in .config/ags"
        else
            if (cd "$DOTFILES_DIR/.config/ags" && npm install --silent --no-package-lock 2>&1); then
                success "Dependencies installed"
            else
                error "npm install failed in .config/ags (offline?) - the shell will not start until it works: ./install.sh ags"
            fi
        fi

        # Apply gjs dbus compatibility patch if gjs >= 1.88
        local gjs_ver
        gjs_ver="$(gjs --version 2>/dev/null | grep -oP '[\d.]+')"
        local patch_file="$DOTFILES_DIR/.config/ags/gnim-dbus-fix.patch"
        if [[ "$DRY_RUN" == "1" ]]; then
            :
        elif [[ ! -f "$DOTFILES_DIR/.config/ags/node_modules/gnim/dist/dbus.ts" ]]; then
            # Without this check patch stops and asks "File to patch:".
            warn "node_modules/gnim is missing - npm install did not finish; re-run: ./install.sh ags"
        elif [[ -f "$patch_file" ]] && [[ "$(printf '%s\n' "1.88" "$gjs_ver" | sort -V | head -1)" == "1.88" ]]; then
            info "gjs $gjs_ver detected - applying dbus compatibility patch..."
            (cd "$DOTFILES_DIR/.config/ags" && patch -Np1 --forward --batch -r - -i "$patch_file" >/dev/null 2>&1) && success "gnim patch applied" || skip "gnim patch already applied"
        fi
    fi

    run rm -f "/run/user/$(id -u)/ags.js"
    success "Compiled bundle cleared"
    # Asked for by name: bring the running shell onto the new files now. (A full
    # install does this once at its end, update in its follow-ups.)
    [[ " ${EXPLICIT_MODULES[*]:-} " == *" ags "* ]] && restart_shell
    return 0
}

# Restart the AGS shell so what was just installed shows (.local/bin/ags-restart),
# or say how when that cannot be done from here.
restart_shell() {
    if ! command -v ags &>/dev/null; then
        return 0
    elif [[ -z "${HYPRLAND_INSTANCE_SIGNATURE:-}" ]]; then
        info "Not inside Hyprland - the shell starts with the new files at the next login"
    elif [[ "$DRY_RUN" == "1" ]]; then
        info "(dry-run) would restart the AGS shell (ags-restart)"
    elif "$DOTFILES_DIR/.local/bin/ags-restart" >/dev/null 2>&1; then
        success "AGS shell restarted on the new files"
    else
        warn "The AGS shell did not come back - run: ags-restart -f  (shows why)"
    fi
}

# Fonts the Templar and Leviathan themes draw with, fetched into ~/.local/share/fonts when
# missing (none is kept in this repo). Without them AGS still runs: the
# wallpaper clock draws its own letters and the cards use the default face.
#   UnifrakturMaguntia, UnifrakturCook  blackletter, SIL Open Font Licence (google/fonts)
#   Jost                                the Leviathan theme's geometric capitals, SIL Open Font Licence (google/fonts)
#   Anurati                             the wallpaper clock's day name; free for
#                                       personal use only (Emmeran Richard), from a mirror
FONTS=(
    # family | file kept | where from | the page it is linked from, if the site asks for one
    "UnifrakturMaguntia|UnifrakturMaguntia.ttf|https://github.com/google/fonts/raw/main/ofl/unifrakturmaguntia/UnifrakturMaguntia-Book.ttf"
    "UnifrakturCook|UnifrakturCook-Bold.ttf|https://github.com/google/fonts/raw/main/ofl/unifrakturcook/UnifrakturCook-Bold.ttf"
    "Jost|Jost.ttf|https://github.com/google/fonts/raw/main/ofl/jost/Jost%5Bwght%5D.ttf"
    "Anurati|Anurati-Regular.otf|https://font.download/dl/font/anurati.zip|https://font.download/font/anurati"
)
mod_fonts() {
    header "Fonts"

    local dir="$HOME/.local/share/fonts" entry family file url from tmp got=0
    if ! command -v curl &>/dev/null || ! command -v fc-scan &>/dev/null; then
        warn "curl or fontconfig not found - install them, then re-run: ./install.sh fonts"
        return 0
    fi
    for entry in "${FONTS[@]}"; do
        IFS='|' read -r family file url from <<<"$entry"
        if fc-list : family 2>/dev/null | grep -qix "$family"; then
            skip "$family already installed"
            continue
        fi
        if [[ "$DRY_RUN" == "1" ]]; then
            info "(dry-run) would download $family to $dir/$file"
            continue
        fi
        tmp="$(mktemp -d)"
        if ! curl -fsSL -m 60 -A "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0" ${from:+-e "$from"} -o "$tmp/got" "$url"; then
            warn "$family: download failed ($url)"
            rm -rf "$tmp"; continue
        fi
        if [[ "$url" == *.zip ]]; then   # the font is the one file wanted out of the archive
            python3 -I -c 'import sys, zipfile
z = zipfile.ZipFile(sys.argv[1])
name = next((n for n in z.namelist() if n.rsplit("/", 1)[-1] == sys.argv[2]), None)
if not name: sys.exit(1)
open(sys.argv[3], "wb").write(z.read(name))' "$tmp/got" "$file" "$tmp/font" 2>/dev/null \
                || { warn "$family: $file not in the archive"; rm -rf "$tmp"; continue; }
        else
            mv "$tmp/got" "$tmp/font"
        fi
        # keep it only if fontconfig reads it as the family asked for
        if fc-scan --format '%{family}\n' "$tmp/font" 2>/dev/null | grep -qi "^$family"; then
            mkdir -p "$dir" && install -m 644 "$tmp/font" "$dir/$file" && success "$family installed" && got=1
        else
            warn "$family: what came back is not that font; left out"
        fi
        rm -rf "$tmp"
    done
    [[ "$got" == "1" ]] && { fc-cache -f "$dir" 2>/dev/null; info "Restart AGS to use the new fonts"; }
    return 0
}

# safesearch: block porn sites and force safe search for every browser, through
# /etc/hosts (system/safe-search.sh; needs sudo). Part of a full install, and
# safe to run again: each run fetches the current site list.
# Undo: sudo system/safe-search.sh remove
mod_safesearch() {
    header "Safe search"

    local script="$DOTFILES_DIR/system/safe-search.sh"
    if [[ ! -x "$script" ]]; then
        warn "system/safe-search.sh not found in the dotfiles"
        return 1
    fi
    if ! command -v curl &>/dev/null; then
        warn "curl not found - install it, then re-run: ./install.sh safesearch"
        return 1
    fi
    # Asked every time; nothing is changed without a Y. Non-interactive runs
    # (--yes) take the answer from OPT_CHRISTIAN=y, else skip.
    local answer
    if [[ "$ASSUME_YES" == "1" ]]; then
        answer="${OPT_CHRISTIAN:-n}"
    else
        answer=$(ask_yn "Are you Christian?" n)
    fi
    # The answer also decides whether SUPER+V opens the verse of the day screen
    # (read by ags/components/VerseScreen.ts).
    local state="${XDG_STATE_HOME:-$HOME/.local/state}/ags"
    if [[ "$DRY_RUN" != "1" ]]; then
        mkdir -p "$state" && { [[ "$answer" == [Yy] ]] && echo y || echo n; } > "$state/christian"
    fi
    if [[ "$answer" != [Yy] ]]; then
        info "Skipped - nothing changed. To apply later: ./install.sh safesearch"
        return 0
    fi

    # Verse of the day: the day of the year picks a line of system/verses.txt.
    local verses="$DOTFILES_DIR/.config/ags/verses.txt" line count
    count=$(grep -cvE '^#|^$' "$verses" 2>/dev/null)
    if [[ "${count:-0}" -gt 0 ]]; then
        line=$(grep -vE '^#|^$' "$verses" | sed -n "$(( 10#$(date +%j) % count + 1 ))p")
        echo -e "    ${BOLD}${line#*|}${NC}" | fold -s -w 96 | sed '2,$s/^/    /'
        echo -e "    ${DIM}- ${line%%|*}${NC}"
    fi
    info "Applying (sudo)..."
    if run sudo "$script" apply; then
        [[ "$DRY_RUN" == "1" ]] || success "Done (restart browsers)"
    else
        error "could not apply - run: sudo $script apply"
        return 1
    fi
}

# The scenes livewall plays, from the livewall-v1 release (143 MB): only those not
# here yet are unpacked, so a scene's own settings and anything changed by hand stay.
livewall_release_scenes() {
    local url="https://github.com/AngeloNicolson/Dotfiles/releases/download/livewall-v1/livewall-scenes.tar.gz"
    local sum="4147685e406f0ac13b3d71baca83523f7f57f517c9915e44d5a40d8e2401cd91"
    local dest="${XDG_DATA_HOME:-$HOME/.local/share}/livewall" tmp dir scene added=0
    # The archive and its unpacked copy pass through the temp folder (often RAM) on the way.
    need_space "${TMPDIR:-/tmp}" 400 "the livewall scenes download" || return 0
    need_space "$dest" 250 "the livewall scenes" || return 0
    tmp="$(mktemp)"; dir="$(mktemp -d)"
    info "Downloading the livewall scenes (143 MB)..."
    if curl -fsSL "$url" -o "$tmp" && echo "$sum  $tmp" | sha256sum -c --status && tar -C "$dir" -xzf "$tmp"; then
        mkdir -p "$dest"
        for scene in "$dir"/*/; do
            [[ -e "$dest/$(basename "$scene")" ]] && continue
            cp -a "${scene%/}" "$dest/" && added=$((added + 1))
        done
        success "livewall: $added scene(s) added to $dest"
    else
        warn "livewall: could not download the scenes, or they did not match their checksum"
    fi
    rm -rf "$tmp" "$dir"
}

# livewall: the live wallpaper renderer (C++/GLES). Its source and scenes are in
# a private repo of their own, not in the dotfiles: looked for in $LIVEWALL_SRC
# (default ~/projects/personal/livewall) and cloned there when this machine's
# GitHub key is allowed to; without that the built program is downloaded from the
# livewall-v1 release, and the scenes with it (no source).
# Built out of the tree and installed to ~/.local, where wallpaperdaemon.sh and
# AGS look for it. Part of a full install; update re-runs it when install.sh
# changed (new release sums) or when livewall is not installed yet.
mod_livewall() {
    header "livewall"

    local src="${LIVEWALL_SRC:-$HOME/projects/personal/livewall}" build="${XDG_CACHE_HOME:-$HOME/.cache}/livewall-build"
    local repo="git@github.com:AngeloNicolson/livewall.git"
    if [[ ! -f "$src/CMakeLists.txt" ]]; then
        if [[ "$DRY_RUN" == "1" ]]; then
            info "(dry-run) would clone $repo to $src, or download the livewall-v1 release build"
            return 0
        fi
        if [[ -e "$src" ]] || ! GIT_SSH_COMMAND="ssh -o BatchMode=yes" git clone -q "$repo" "$src" 2>/dev/null; then
            # The source is not public. Everyone else gets the built program from the
            # livewall-v1 release (x86_64, Arch-current libraries), checked against the sum here.
            local url="https://github.com/AngeloNicolson/Dotfiles/releases/download/livewall-v1/livewall-linux-x86_64.tar.gz"
            local sum="a63b78acaff165b03a5411f02facbc429bbad666e03b262500507d2b794365c3" tmp
            if [[ "$(uname -m)" != "x86_64" ]]; then
                warn "livewall: the released build is x86_64 only - skipped"
                return 0
            fi
            tmp="$(mktemp)"
            if curl -fsSL "$url" -o "$tmp" && echo "$sum  $tmp" | sha256sum -c --status; then
                mkdir -p "$HOME/.local"
                tar -C "$HOME/.local" -xzf "$tmp" && success "livewall installed to ~/.local/bin from the livewall-v1 release"
                livewall_release_scenes
            else
                warn "livewall: could not download the livewall-v1 release, or it did not match its checksum - skipped"
            fi
            rm -f "$tmp"
            return 0
        fi
        success "livewall source cloned to $src"
    elif [[ -d "$src/.git" && "$DRY_RUN" != "1" ]]; then
        # Own checkout: take what is new when that is a plain fast-forward, else leave it be.
        GIT_SSH_COMMAND="ssh -o BatchMode=yes" git -C "$src" pull -q --ff-only 2>/dev/null || true
    fi
    local tool
    for tool in cmake pkg-config wayland-scanner; do
        if ! command -v "$tool" &>/dev/null; then
            warn "$tool not found - install it (cmake, pkgconf, wayland, wayland-protocols, libpng, mesa), then re-run: ./install.sh livewall"
            return 0
        fi
    done
    if [[ "$DRY_RUN" == "1" ]]; then
        info "(dry-run) would build $src in $build and install to ~/.local"
        return 0
    fi
    # A build folder made from another place (the source used to live in the dotfiles) cannot be reused.
    if [[ -f "$build/CMakeCache.txt" ]] && ! grep -qx "CMAKE_HOME_DIRECTORY:INTERNAL=$(realpath "$src")" "$build/CMakeCache.txt"; then
        rm -rf "$build"
    fi
    if cmake -S "$src" -B "$build" -DCMAKE_INSTALL_PREFIX="$HOME/.local" >/dev/null \
        && cmake --build "$build" -j >/dev/null \
        && cmake --install "$build" >/dev/null; then
        success "livewall built and installed to ~/.local/bin (a running one keeps the old build until restarted)"
        # The scenes kept with the source (scenes/): only those not here yet are copied, so
        # a scene's own settings and anything changed by hand stay as they are.
        local scene dest="${XDG_DATA_HOME:-$HOME/.local/share}/livewall" added=0
        for scene in "$src"/scenes/*/; do
            [[ -d "$scene" ]] || continue
            [[ -e "$dest/$(basename "$scene")" ]] && continue
            cp -a "$scene" "$dest/" && added=$((added + 1))
        done
        if (( added > 0 )); then success "livewall: $added scene(s) copied to $dest"; fi
    else
        error "livewall did not build - run: cmake -S $src -B $build && cmake --build $build"
    fi
}

# ink: the pen drawing app and Neovim side pane for notes (C++/SDL3/cairo). Like
# livewall its source is in a private repo of its own: looked for in $INK_SRC
# (default ~/projects/personal/ink) and cloned there when this machine's GitHub
# key is allowed to; without that the built program comes from the ink-v1 release.
# Installed to ~/.local/bin, where nvim (config/ink.lua) looks for it.
mod_ink() {
    header "ink"

    local src="${INK_SRC:-$HOME/projects/personal/ink}" build="${XDG_CACHE_HOME:-$HOME/.cache}/ink-build"
    local repo="git@github.com:AngeloNicolson/ink.git"
    if [[ ! -f "$src/CMakeLists.txt" ]]; then
        if [[ "$DRY_RUN" == "1" ]]; then
            info "(dry-run) would clone $repo to $src, or download the ink-v1 release build"
            return 0
        fi
        if [[ -e "$src" ]] || ! GIT_SSH_COMMAND="ssh -o BatchMode=yes" git clone -q "$repo" "$src" 2>/dev/null; then
            local url="https://github.com/AngeloNicolson/Dotfiles/releases/download/ink-v1/ink-linux-x86_64.tar.gz"
            local sum="854a2e67c2472cbc320aa18fb778f25d1f073a10a63aa96084aebff96533d9a0" tmp
            if [[ "$(uname -m)" != "x86_64" ]]; then
                warn "ink: the released build is x86_64 only - skipped"
                return 0
            fi
            tmp="$(mktemp)"
            if curl -fsSL "$url" -o "$tmp" && echo "$sum  $tmp" | sha256sum -c --status; then
                mkdir -p "$HOME/.local"
                tar -C "$HOME/.local" -xzf "$tmp" && success "ink installed to ~/.local/bin from the ink-v1 release"
                "$HOME/.local/bin/ink" --help &>/dev/null || warn "ink does not start - its libraries may be missing (sdl3, cairo, librsvg, gdk-pixbuf2): ./install.sh packages"
            else
                warn "ink: could not download the ink-v1 release, or it did not match its checksum - skipped"
            fi
            rm -f "$tmp"
            return 0
        fi
        success "ink source cloned to $src"
    elif [[ -d "$src/.git" && "$DRY_RUN" != "1" ]]; then
        GIT_SSH_COMMAND="ssh -o BatchMode=yes" git -C "$src" pull -q --ff-only 2>/dev/null || true
    fi
    local tool
    for tool in cmake pkg-config; do
        if ! command -v "$tool" &>/dev/null; then
            warn "$tool not found - install it (cmake, pkgconf, sdl3, cairo, librsvg, gdk-pixbuf2), then re-run: ./install.sh ink"
            return 0
        fi
    done
    if [[ "$DRY_RUN" == "1" ]]; then
        info "(dry-run) would build $src in $build and install to ~/.local"
        return 0
    fi
    if [[ -f "$build/CMakeCache.txt" ]] && ! grep -qx "CMAKE_HOME_DIRECTORY:INTERNAL=$(realpath "$src")" "$build/CMakeCache.txt"; then
        rm -rf "$build"
    fi
    if cmake -S "$src" -B "$build" -DCMAKE_INSTALL_PREFIX="$HOME/.local" >/dev/null \
        && cmake --build "$build" -j >/dev/null \
        && cmake --install "$build" >/dev/null; then
        success "ink built and installed to ~/.local/bin"
    else
        error "ink did not build - run: cmake -S $src -B $build && cmake --build $build"
    fi
}

mod_theme() {
    header "Theme"

    # The full theme (shell CSS, foot, GTK, Hyprland, Firefox) is applied by AGS
    # (ags/theme.ts). apply-theme.sh only does dunst + live-reload hooks.
    # The theme this machine already chose is kept; Templar on one that has none.
    local theme="templar" current
    current="$(tr -d '[:space:]' < "$DOTFILES_DIR/.config/themes/.current" 2>/dev/null)"
    [[ -n "$current" && -f "$DOTFILES_DIR/.config/themes/$current.json" ]] && theme="$current"
    if [[ -n "${WAYLAND_DISPLAY:-}" ]] && command -v ags &>/dev/null && ags request help &>/dev/null; then
        run ags request theme "$theme" && success "Applied via AGS: $theme"
    else
        info "AGS not running - theme is applied on its first start (themes/.current)"
    fi
    local theme_script="$DOTFILES_DIR/.config/themes/apply-theme.sh"
    if [[ -x "$theme_script" ]]; then
        run bash "$theme_script" "$theme"
        success "dunst colours: $theme"
    else
        warn "Theme script not found or not executable"
    fi
}

mod_firefox() {
    header "Firefox"

    # Every profile that has been started once (it holds a prefs.js), whatever
    # it is called: a renamed or extra profile gets the theme too.
    local profile_dir found=0
    for profile_dir in "$HOME/.mozilla/firefox"/*/; do
        profile_dir="${profile_dir%/}"
        [[ -f "$profile_dir/prefs.js" ]] || continue
        found=1
        ensure_symlink "$DOTFILES_DIR/.mozilla/firefox/chrome" "$profile_dir/chrome"
        ensure_symlink "$DOTFILES_DIR/.mozilla/firefox/user.js" "$profile_dir/user.js"
    done

    if [[ "$found" == 0 ]]; then
        warn "No Firefox profile found"
        info "Run Firefox once, then re-run: ./install.sh firefox"
        return 0
    fi
    success "Firefox theme installed"
}

mod_ollama() {
    header "Ollama"

    if ! command -v ollama &>/dev/null; then
        warn "Ollama not installed - run packages module first"
        return 0
    fi

    run sudo systemctl enable ollama
    run sudo systemctl start ollama
    success "Service enabled"

    # The model is big, so it is never fetched without a yes: asked here, default no.
    # Non-interactive runs (--yes) take OPT_OLLAMA_MODEL=y, else leave it.
    local model="qwen3-coder:30b" answer
    if ollama list 2>/dev/null | grep -q "^$model"; then
        skip "$model already downloaded"
        return 0
    fi
    if [[ "$ASSUME_YES" == "1" ]]; then
        answer="${OPT_OLLAMA_MODEL:-n}"
    else
        answer="$(ask_yn "Download the $model model now? (roughly 19 GB)" n)"
    fi
    if [[ "$answer" != [Yy] ]]; then
        info "Model left out - get it later with: ollama pull $model"
        return 0
    fi
    need_space "${OLLAMA_MODELS:-/var/lib/ollama}" 22000 "the $model model" || return 0
    sleep 2
    info "Pulling $model (this may take a while)..."
    run ollama pull "$model" && success "Model installed" || warn "Model download did not finish - retry: ollama pull $model"
}

mod_printing() {
    header "Printing"

    if ! command -v lpadmin &>/dev/null || ! command -v ipp-usb &>/dev/null; then
        warn "cups / ipp-usb not installed - run the packages module first"
        return 0
    fi

    local svc
    for svc in cups.service ipp-usb.service; do
        if systemctl is-enabled "$svc" &>/dev/null && systemctl is-active "$svc" &>/dev/null; then
            skip "$svc"
        else
            run sudo systemctl enable --now "$svc" && success "Enabled: $svc"
        fi
    done

    # A USB printer that speaks IPP-over-USB shows up at localhost:60000 via
    # ipp-usb. Add it once (driverless "everywhere" model) and make it the
    # default if there is none; an existing queue for that URI is left alone.
    local uri="ipp://localhost:60000/ipp/print"
    if lpstat -v 2>/dev/null | grep -q "localhost:60000"; then
        skip "USB printer queue already set up"
    elif [[ "$DRY_RUN" != "1" ]] && ! curl -s -o /dev/null --max-time 3 "http://localhost:60000/"; then
        info "No USB printer found (plug one in, then: ./install.sh printing)"
    else
        run sudo lpadmin -p USB_Printer -E -v "$uri" -m everywhere && success "Added printer: USB_Printer"
        lpstat -d 2>/dev/null | grep -q "system default destination" || run sudo lpadmin -d USB_Printer
    fi
}

mod_omen() {
    header "HP Omen Max 16"

    # Machine profile (setup screen / auto-detected): everything here is
    # REQUIRED on this laptop. Without it the keyboard is dark after every boot
    # and lid-open, drops keys after long sessions, and has no RGB control.
    if ! command -v uv &>/dev/null; then
        error "uv not installed - run the packages module first, then: ./install.sh omen"
        return 1
    fi

    # User side: omen-rgb (per-key RGB over USB HID) + evdev for the reactive daemon.
    local src="$HOME/projects/personal/omen-rgb-linux-src"
    if [[ ! -d "$src/.git" ]]; then
        info "Cloning arfelious/omen-rgb-linux..."
        run git clone -q --depth 1 https://github.com/arfelious/omen-rgb-linux "$src" || { error "clone failed"; return 1; }
    fi
    info "Installing omen-rgb (uv tool) + evdev for the reactive daemon..."
    run uv tool install --quiet "$src" || { error "uv tool install failed"; return 1; }
    run uv pip install --quiet --python "$HOME/.local/share/uv/tools/omen-rgb/bin/python" evdev
    success "omen-rgb installed"

    # Root side (system/, see system/README.md):
    #   70-omen-rgb.rules               USB + hidraw + input access for the login session
    #   50-hp-keyboard-nosuspend.rules  keyboard USB autosuspend off (key drops)
    #   50-bt-webcam-nosuspend.rules    Intel BT (8087:0036) + HP webcam (30c9:00d9) USB
    #                                   autosuspend off (headset audio/mic + camera drop out)
    #   omen-kbd-backlight + sleep hook + service + acpi_call autoload
    #                                   EC backlight switch: on at boot and after resume
    #   omen-lightbar + units + sleep hook + 50-omen-lightbar.rules
    #                                   front light bar: off at boot and after resume unless
    #                                   switched on in Settings → Power (polkit: start the
    #                                   on/off oneshots without a password)
    #   omen-fan + units + 50-omen-fan.rules
    #                                   fans at full speed or back to the firmware's curve
    #                                   from Settings → Performance (polkit: start the
    #                                   max/auto oneshots without a password)
    #   50-nvidia-powerd.rules          polkit: Settings → Power can start/stop
    #                                   nvidia-powerd (GPU Dynamic Boost) without a password
    #   50-omen-kbd-backlight.rules     polkit: lid-switch.sh can start the backlight
    #                                   oneshot on lid open without a password
    #   50-wifi-no-d3cold.rules         keep the Wi-Fi card powered in suspend (its PCIe
    #                                   link never came back from D3cold)
    #   wifi-resume-fix + service       revive the Wi-Fi card when it does not survive
    #                                   suspend (8 tries, then a desktop notification)
    local f mode udev_changed=0
    for f in etc/udev/rules.d/70-omen-rgb.rules etc/udev/rules.d/50-hp-keyboard-nosuspend.rules \
             etc/udev/rules.d/50-bt-webcam-nosuspend.rules etc/udev/rules.d/50-wifi-no-d3cold.rules etc/polkit-1/rules.d/50-omen-kbd-backlight.rules \
             usr/local/bin/omen-kbd-backlight etc/systemd/system-sleep/omen-kbd-backlight \
             etc/systemd/system/omen-kbd-backlight.service etc/modules-load.d/acpi_call.conf \
             etc/polkit-1/rules.d/50-nvidia-powerd.rules \
             usr/local/bin/omen-lightbar etc/systemd/system-sleep/omen-lightbar \
             etc/systemd/system/omen-lightbar.service etc/systemd/system/omen-lightbar-on.service \
             etc/systemd/system/omen-lightbar-off.service etc/polkit-1/rules.d/50-omen-lightbar.rules \
             usr/local/bin/omen-fan etc/systemd/system/omen-fan-max.service \
             etc/systemd/system/omen-fan-auto.service etc/polkit-1/rules.d/50-omen-fan.rules \
             usr/local/bin/wifi-resume-fix etc/systemd/system/wifi-resume-fix.service; do
        case "$f" in usr/local/bin/*|etc/systemd/system-sleep/*) mode=755 ;; *) mode=644 ;; esac
        if cmp -s "$DOTFILES_DIR/system/$f" "/$f"; then
            skip "/$f"
        else
            info "Installing /$f (sudo)..."
            run sudo install -Dm"$mode" "$DOTFILES_DIR/system/$f" "/$f" || { error "could not install /$f"; return 1; }
            [[ "$f" == etc/udev/* ]] && udev_changed=1
        fi
    done
    if [[ $udev_changed -eq 1 ]]; then
        run sudo udevadm control --reload
        run sudo udevadm trigger --subsystem-match=usb --subsystem-match=hidraw --subsystem-match=input
        run sudo udevadm trigger --subsystem-match=pci --attr-match=class=0x028000   # 50-wifi-no-d3cold
    fi
    success "udev rules in place"

    run sudo systemctl daemon-reload
    run sudo systemctl enable omen-kbd-backlight.service
    run sudo systemctl enable wifi-resume-fix.service
    run sudo systemctl enable omen-lightbar.service
    if [[ "$DRY_RUN" == "1" ]]; then
        info "(dry-run) would start omen-kbd-backlight.service"
    elif [[ -e /proc/acpi/call ]] || sudo modprobe acpi_call 2>/dev/null; then
        run sudo systemctl start omen-kbd-backlight.service \
            && success "EC backlight switch: on now, at boot and after resume" \
            || error "omen-kbd-backlight.service failed - see: systemctl status omen-kbd-backlight.service"
        run sudo systemctl start omen-lightbar.service \
            && success "Front light bar: $(/usr/local/bin/omen-lightbar status) now, at boot and after resume (Settings → Power)" \
            || error "omen-lightbar.service failed - see: systemctl status omen-lightbar.service"
    else
        warn "acpi_call cannot load into the running kernel (kernel upgraded, reboot pending) - the backlight switch works from the next boot"
    fi
    # keyboard-reactive.service is enabled by the services module (gated on this
    # machine); the theme module's first apply paints the layout.
}

mod_nvim() {
    header "Neovim plugins"

    if ! command -v nvim &>/dev/null; then
        warn "nvim not installed - run packages module first"
        return 0
    fi
    # Markdown formatter with the plugins that keep Obsidian notes intact (the bare
    # one mangles wikilinks, math, frontmatter and tables) - see .config/nvim/README.md.
    if command -v uv &>/dev/null; then
        run uv tool install --quiet mdformat --with mdformat-gfm --with mdformat-wikilink --with mdformat-myst \
            && success "mdformat (+gfm, wikilink, myst)" || warn "mdformat install failed - markdown formatting unavailable in nvim"
    else
        warn "uv not installed - skipping mdformat (markdown formatting in nvim)"
    fi
    # `Lazy! restore` installs exactly the versions in lazy-lock.json (tracked),
    # so a new machine gets the same plugin set as the last working one.
    if [[ "$DRY_RUN" == "1" ]]; then
        info "(dry-run) would run: nvim --headless '+Lazy! restore' +qa"
        return 0
    fi
    info "Restoring plugins from lazy-lock.json (first run can take a minute)..."
    if nvim --headless "+Lazy! restore" +qa 2>/dev/null; then
        success "Plugins restored"
    else
        warn "Lazy restore reported errors - open nvim and run :Lazy to inspect"
    fi
}

mod_tmux() {
    header "Tmux plugins"

    local tpm="$HOME/.tmux/plugins/tpm"
    if [[ -d "$tpm" ]]; then
        skip "tpm present"
    else
        run git clone -q https://github.com/tmux-plugins/tpm "$tpm" && success "tpm cloned"
    fi
    if [[ -x "$tpm/bin/install_plugins" ]]; then
        run "$tpm/bin/install_plugins" >/dev/null && success "Plugins installed"
    fi
}

mod_shell() {
    header "Login shell"

    local fish_bin
    fish_bin="$(command -v fish 2>/dev/null)"
    if [[ -z "$fish_bin" ]]; then
        warn "fish not installed - run packages module first"
        return 0
    fi
    local current
    current="$(getent passwd "$USER" | cut -d: -f7)"
    if [[ "$current" == "$fish_bin" ]]; then
        skip "fish is already the login shell"
        return 0
    fi
    if [[ "$DRY_RUN" == "1" ]]; then
        info "(dry-run) would run: chsh -s $fish_bin"
        return 0
    fi
    if [[ ! -t 0 ]]; then
        warn "No TTY - run manually: chsh -s $fish_bin"
        return 0
    fi
    if chsh -s "$fish_bin"; then
        success "Login shell set to fish (takes effect on next login)"
    else
        warn "chsh failed - run manually: chsh -s $fish_bin"
    fi
}

mod_wallpapers() {
    header "Wallpapers"

    # Wallpapers ship in the repo (.config/ags/wallpapers). awww keeps its
    # "current" state in ~/.config/awww; make sure the dir exists so hyprlock's
    # background path and the AGS selector never point at nothing, and leave a
    # generated default if the wallpaper dir is somehow empty.
    local walls="$DOTFILES_DIR/.config/ags/wallpapers"
    run mkdir -p "$HOME/.config/awww" "$walls"
    success "awww state dir"

    # Wallpapers are not in git (2 GB) - fetch them from the wallpapers-v1
    # release of this repo, skipping anything already present. Only when the
    # component was chosen, or this module was asked for by name.
    if ! chosen wallpapers && [[ " ${EXPLICIT_MODULES[*]:-} " != *" wallpapers "* ]]; then
        skip "wallpaper pack not selected (enable in ./install.sh, or run: ./install.sh wallpapers)"
    else
    local api="https://api.github.com/repos/AngeloNicolson/Dotfiles/releases/tags/wallpapers-v1"
    local dl="https://github.com/AngeloNicolson/Dotfiles/releases/download/wallpapers-v1"
    local assets
    assets="$(curl -fsSL "$api" 2>/dev/null | grep '"name"' | sed 's/.*"name": "//;s/".*//' | grep -vE '^(Wallpapers v1|wallpapers-v1)$' || true)"
    if [[ -z "$assets" ]]; then
        warn "Could not list the wallpapers-v1 release (offline, or not published yet)"
    elif [[ "$DRY_RUN" != "1" ]] && ! need_space "$walls" 2500 "the wallpaper pack"; then
        :
    else
        local asset got=0 have=0
        while read -r asset; do
            [[ -z "$asset" ]] && continue
            if [[ -f "$walls/$asset" ]]; then ((have++)); continue; fi
            if [[ "$DRY_RUN" == "1" ]]; then
                echo -e "  ${DIM}(dry-run) download $asset${NC}"; continue
            fi
            info "Downloading $asset..."
            if curl -fsSL "$dl/$asset" -o "$walls/$asset.part" && mv "$walls/$asset.part" "$walls/$asset"; then
                ((got++))
            else
                rm -f "$walls/$asset.part"; warn "Failed: $asset"
            fi
        done <<< "$assets"
        success "Wallpapers: $got downloaded, $have already present"
    fi
    fi

    if ! find -L "$walls" -maxdepth 1 -type f \( -iname '*.jpg' -o -iname '*.jpeg' -o -iname '*.png' -o -iname '*.webp' \) 2>/dev/null | grep -q .; then
        if command -v ffmpeg &>/dev/null; then
            run ffmpeg -loglevel error -y -f lavfi -i "gradients=s=2560x1600:c0=0x1a120b:c1=0x3a2a1a:nb_colors=2:x0=0:y0=0:x1=2560:y1=1600" -frames:v 1 "$walls/default.png" \
                && success "Generated default wallpaper (dir was empty)"
        else
            warn "No wallpapers and no ffmpeg to generate one - add images to $walls"
        fi
    else
        skip "wallpapers present"
    fi
}

mod_hostconfig() {
    header "Host config (monitors / scale)"

    local gen="$DOTFILES_DIR/.config/hypr/scripts/gen-host-config.sh"
    if [[ -z "${HYPRLAND_INSTANCE_SIGNATURE:-}" ]] || ! command -v hyprctl &>/dev/null; then
        info "Not inside a Hyprland session - monitors.lua stays at the template"
        info "After first login run: ~/.config/hypr/scripts/gen-host-config.sh && hyprctl reload"
        return 0
    fi
    if [[ "$DRY_RUN" == "1" ]]; then
        bash "$gen" --dry-run
        return 0
    fi
    bash "$gen" && success "monitors.lua / LAPTOP_SCALE generated from connected displays"
}

# A fresh clone checks out the remote's default branch (origin/HEAD, main by
# convention). When this machine works on another branch, everything not on
# the default branch is invisible to a new machine even though it is pushed.
# Prints "<default-branch> <commits it is behind HEAD>", or nothing when HEAD
# tracks the default branch itself (or there is no remote default to compare).
default_branch_lag() {
    local def up
    def="$(git -C "$DOTFILES_DIR" symbolic-ref -q --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)"
    git -C "$DOTFILES_DIR" rev-parse -q --verify "$def^{commit}" >/dev/null 2>&1 || return 0
    up="$(git -C "$DOTFILES_DIR" rev-parse --abbrev-ref '@{u}' 2>/dev/null)"
    [[ "$up" == "$def" ]] && return 0
    echo "$def $(git -C "$DOTFILES_DIR" rev-list --count "$def..HEAD" 2>/dev/null || echo 0)"
}

# ─── Update ───────────────────────────────────────────────────────────────
# Every config dir is a symlink into this clone and every per-machine file
# (hypr/custom/*.lua, foot/host.ini + colors.ini, fish/system-local.fish,
# swappy/config, install.conf, systemd *.wants/ links) is gitignored, so `git pull` IS the file update: it can only
# touch tracked files and can never overwrite a per-machine one. What a pull
# does not do is the follow-up - new npm deps, new .example templates, new
# units, system/ files, the stale AGS bundle, the running shell. That is this
# module: pull, then re-run only the modules whose inputs changed, then reload
# the live session.

mod_update() {
    header "Update"

    if ! command -v git &>/dev/null || [[ ! -d "$DOTFILES_DIR/.git" ]]; then
        error "$DOTFILES_DIR is not a git clone - nothing to pull (clone the repo, then ./install.sh)"
        return 1
    fi
    local -a g=(git -C "$DOTFILES_DIR")

    # Local edits to tracked files would be clobbered or conflict - refuse.
    local dirty
    dirty="$("${g[@]}" status --porcelain --untracked-files=no 2>/dev/null)"
    if [[ -n "$dirty" ]]; then
        error "Tracked files edited on this machine - not pulling over them:"
        sed 's/^/       /' <<<"$dirty"
        info "Commit and push them (so other machines get them), or drop them: git -C $DOTFILES_DIR stash"
        return 1
    fi

    local upstream before after ahead behind
    upstream="$("${g[@]}" rev-parse --abbrev-ref '@{u}' 2>/dev/null)"
    if [[ -z "$upstream" ]]; then
        error "No upstream branch (detached HEAD?) - run: git -C $DOTFILES_DIR checkout main"
        return 1
    fi
    before="$("${g[@]}" rev-parse HEAD)"
    info "Fetching $upstream..."
    if ! "${g[@]}" fetch -q; then
        error "fetch failed (offline? ssh key?) - nothing changed"
        return 1
    fi
    ahead="$("${g[@]}" rev-list --count "$upstream..HEAD")"
    behind="$("${g[@]}" rev-list --count "HEAD..$upstream")"
    if (( ahead > 0 )); then
        warn "$ahead local commit(s) not on $upstream - a machine cloning the repo gets the old config until: git -C $DOTFILES_DIR push"
    fi
    local def lag
    read -r def lag < <(default_branch_lag)
    if [[ -n "$def" ]] && (( lag > 0 )); then
        warn "$def (what a fresh clone checks out) is $lag commit(s) behind this branch - new machines get the old config until: git -C $DOTFILES_DIR push origin HEAD:${def#origin/}"
    fi
    if (( behind == 0 )); then
        skip "up to date with $upstream ($("${g[@]}" log -1 --format='%h %s'))"
        return 0
    fi

    info "$behind new commit(s):"
    "${g[@]}" log --format='%h %s' "HEAD..$upstream" | head -n 20 | while IFS= read -r line; do echo -e "     ${DIM}$line${NC}"; done
    (( behind > 20 )) && echo -e "     ${DIM}…${NC}"
    "${g[@]}" diff --shortstat "HEAD..$upstream" | sed 's/^/    /'
    if [[ "$DRY_RUN" == "1" ]]; then
        echo -e "  ${DIM}(dry-run) git pull --ff-only, then:${NC}"
        update_followups "HEAD" "$upstream"
        return 0
    fi
    if ! "${g[@]}" pull -q --ff-only; then
        error "pull --ff-only failed - local and remote history diverged; sort it out by hand: git -C $DOTFILES_DIR status"
        return 1
    fi
    after="$("${g[@]}" rev-parse HEAD)"
    success "Updated ${before:0:7} → ${after:0:7}"

    # The pull may have replaced this very script - hand over to the new one
    # for the follow-ups rather than finishing on stale code.
    if "${g[@]}" diff --name-only "$before" "$after" | grep -qx 'install.sh'; then
        info "install.sh itself changed - continuing with the new version"
        exec bash "$DOTFILES_DIR/install.sh" ${ASSUME_YES:+--yes} $([[ "$VERBOSE" == 1 ]] && echo --verbose) "--followups=$before..$after"
    fi
    update_followups "$before" "$after"
}

# Re-run the modules whose inputs changed between two commits (git diff
# --name-only), then reload what is running so the update shows without a
# logout. Modules that only act on first install (shell, tmux, wallpapers,
# hostconfig, theme) are left alone: they would reset per-machine choices.
update_followups() {
    local changed
    changed="$(git -C "$DOTFILES_DIR" diff --name-only "$1" "$2")"
    touched() { grep -qE "$1" <<<"$changed"; }

    local -a mods=()
    touched '^packages/'                                         && mods+=(packages)
    touched '^install\.sh$|^\.local/bin/|^\.local/share/applications/|^\.config/[^/]+/?$'    && mods+=(symlinks)
    touched '^install\.sh$|\.(sh|py)$'                           && mods+=(scripts)
    touched '^install\.sh$|\.example$'                           && mods+=(templates)
    touched '^install\.sh$'                                      && mods+=(dirs)
    touched '^install\.sh$|^\.config/systemd/'                   && mods+=(services)
    is_omen && touched '^system/'                                && mods+=(omen)
    touched '^\.config/ags/'                                     && mods+=(ags)
    chosen neovim && touched '^\.config/nvim/lazy-lock\.json$'   && mods+=(nvim)
    chosen firefox && touched '^\.mozilla/'                      && mods+=(firefox)
    if touched '^install\.sh$' || [[ ! -x "$HOME/.local/bin/livewall" ]]; then mods+=(livewall); fi
    if touched '^install\.sh$' || [[ ! -x "$HOME/.local/bin/ink" ]]; then mods+=(ink); fi
    mods+=(doctor)

    info "Changed: $(wc -l <<<"$changed") file(s) → modules: ${mods[*]}"
    TOTAL_MODULES=$(( TOTAL_MODULES + ${#mods[@]} ))
    local m
    for m in "${mods[@]}"; do run_module "$m"; done

    # Live session. The theme re-applies itself on AGS start (themes/.current),
    # so a restart is enough; nothing here changes which theme is on.
    if [[ -n "${HYPRLAND_INSTANCE_SIGNATURE:-}" ]] && command -v hyprctl &>/dev/null; then
        echo ""
        if touched '^\.config/hypr/'; then
            run hyprctl reload >/dev/null && success "Hyprland config reloaded"
        fi
        if touched '^\.config/ags/' && command -v ags &>/dev/null && ags request help &>/dev/null; then
            run ags quit
            [[ "$DRY_RUN" == "1" ]] || sleep 1
            run setsid -f bash -c "ags run '$HOME/.config/ags/app.tsx' >/dev/null 2>&1" \
                && success "AGS restarted on the new bundle"
        fi
    elif touched '^\.config/(hypr|ags)/'; then
        info "Not inside a Hyprland session - the new config applies at the next login"
    fi
    return 0
}

# ─── Doctor ───────────────────────────────────────────────────────────────
# Read-only. Exit 1 if anything the config depends on is missing/outdated.

DOCTOR_FAILS=0
D_SECTION=""
d_sec()  { if [[ "$VERBOSE" == "1" ]]; then info "$1"; else D_SECTION="$1"; fi; }
d_head() { [[ -n "$D_SECTION" ]] && info "$D_SECTION"; D_SECTION=""; }
d_ok()   { if [[ "$VERBOSE" == "1" ]]; then success "$1"; else QUIET_COUNT=$((QUIET_COUNT + 1)); fi; }
d_bad()  { d_head; error "$1"; ((DOCTOR_FAILS++)); }
d_warn() { d_head; warn "$1"; }

mod_doctor() {
    header "Doctor"
    DOCTOR_FAILS=0

    local on="" off="" id
    for id in $(machine_ids); do [[ "${CHOICE[$id]}" == y ]] && on="$on $id" || off="$off $id"; done
    info "Machine profiles on:${on:- (none)}"
    echo -e "     ${DIM}off:${off:- (none)}${NC}"
    on=""; off=""
    for id in $(comp_ids); do chosen "$id" && on="$on $id" || off="$off $id"; done
    info "Components on:${on:- (none)}"
    echo -e "     ${DIM}off:${off:- (none)}  - change with ./install.sh (setup screen) or edit install.conf${NC}"

    d_sec "Binaries"
    local bin
    for bin in Hyprland hyprctl foot fish ags gjs jq brightnessctl grim slurp wl-copy awww ffmpeg fc-list gsettings dunst rofi wlogout socat bluetoothctl; do
        if command -v "$bin" &>/dev/null; then d_ok "$bin"; else d_bad "$bin missing"; fi
    done
    if is_omen; then
        d_sec "HP Omen Max 16 (machine profile - all required)"
        command -v omen-rgb &>/dev/null && d_ok "omen-rgb" || d_bad "omen-rgb missing - run: ./install.sh omen"
        grep -qs 'SUBSYSTEM=="input"' /etc/udev/rules.d/70-omen-rgb.rules && d_ok "udev rule 70-omen-rgb (usb+hidraw+input)" || d_bad "udev rule missing or old: /etc/udev/rules.d/70-omen-rgb.rules - run: ./install.sh omen"
        cmp -s "$DOTFILES_DIR/system/etc/udev/rules.d/50-hp-keyboard-nosuspend.rules" /etc/udev/rules.d/50-hp-keyboard-nosuspend.rules && d_ok "udev rule 50-hp-keyboard-nosuspend" || d_bad "keyboard autosuspend rule missing or outdated (key drops) - run: ./install.sh omen"
        cmp -s "$DOTFILES_DIR/system/etc/udev/rules.d/50-bt-webcam-nosuspend.rules" /etc/udev/rules.d/50-bt-webcam-nosuspend.rules && d_ok "udev rule 50-bt-webcam-nosuspend" || d_bad "BT/webcam autosuspend rule missing or outdated (headset + camera drop out) - run: ./install.sh omen"
        [[ -x /usr/local/bin/omen-kbd-backlight && -x /etc/systemd/system-sleep/omen-kbd-backlight ]] && d_ok "EC backlight switch script + resume hook" || d_bad "EC backlight switch not installed (keyboard dark after boot/suspend) - run: ./install.sh omen"
        [[ "$(systemctl is-enabled omen-kbd-backlight.service 2>/dev/null)" == enabled ]] && d_ok "omen-kbd-backlight.service enabled" || d_bad "omen-kbd-backlight.service not enabled - run: ./install.sh omen"
        [[ -e /etc/polkit-1/rules.d/50-omen-kbd-backlight.rules ]] && d_ok "polkit rule 50-omen-kbd-backlight (backlight on lid open)" || d_bad "polkit rule 50-omen-kbd-backlight missing (keyboard dark when the lid opens after a lid-shut boot) - run: ./install.sh omen"
        [[ "$(cat /sys/bus/pci/devices/*/class 2>/dev/null | grep -c '^0x028000')" == 0 || "$(for d in /sys/bus/pci/devices/*; do [[ "$(cat "$d/class")" == 0x028000 ]] && cat "$d/d3cold_allowed"; done | sort -u)" == 0 ]] && d_ok "Wi-Fi card kept out of D3cold (survives suspend)" || d_bad "Wi-Fi card may be powered off in suspend (dead until reboot) - run: ./install.sh omen"
        [[ -x /usr/local/bin/wifi-resume-fix && "$(systemctl is-enabled wifi-resume-fix.service 2>/dev/null)" == enabled ]] && d_ok "wifi-resume-fix (Wi-Fi recovery after wake)" || d_bad "wifi-resume-fix not installed/enabled (Wi-Fi can stay dead after suspend) - run: ./install.sh omen"
        [[ -x /usr/local/bin/omen-lightbar && "$(systemctl is-enabled omen-lightbar.service 2>/dev/null)" == enabled ]] && d_ok "omen-lightbar (front light bar: $(/usr/local/bin/omen-lightbar status))" || d_bad "omen-lightbar not installed/enabled (front light bar stays lit) - run: ./install.sh omen"
        [[ -x /usr/local/bin/omen-fan && -e /etc/polkit-1/rules.d/50-omen-fan.rules ]] && d_ok "omen-fan (fans: $(/usr/local/bin/omen-fan status 2>/dev/null))" || d_bad "omen-fan not installed (no Fans switch in Settings → Performance) - run: ./install.sh omen"
        [[ -e /proc/acpi/call ]] && d_ok "acpi_call loaded" || d_bad "acpi_call not loaded (package missing, or reboot pending after a kernel upgrade)"
        [[ "$(systemctl --user is-enabled keyboard-reactive.service 2>/dev/null)" == enabled ]] && d_ok "keyboard-reactive.service enabled" || d_bad "keyboard-reactive.service not enabled - run: ./install.sh services"
        [[ "$(systemctl --user is-active keyboard-reactive.service 2>/dev/null)" == active ]] && d_ok "keyboard-reactive.service active" || d_warn "keyboard-reactive.service not active (starts with the graphical session)"
    fi
    for bin in npm git; do
        command -v "$bin" &>/dev/null && d_ok "$bin" || d_warn "$bin missing (optional but used)"
    done
    # Component binaries: required only if the component was chosen
    local cid cbin
    for cid in lockscreen:hyprlock idle:hypridle neovim:nvim tmux:tmux zathura:zathura printing:lp maintenance:syscheck media:mpv display:hyprshade; do
        cbin="${cid#*:}"; cid="${cid%%:*}"
        if chosen "$cid"; then
            command -v "$cbin" &>/dev/null && d_ok "$cbin ($cid)" || d_bad "$cbin missing but component '$cid' is on - run: ./install.sh packages"
        else
            command -v "$cbin" &>/dev/null && d_ok "$cbin (present; component '$cid' off)" || skip "$cbin - component '$cid' off"
        fi
    done

    d_sec "Minimum versions"
    local have
    if command -v Hyprland &>/dev/null; then
        have="$(Hyprland --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -n1)"
        if [[ -n "$have" ]] && version_ge "$have" "${MIN_VERSIONS[hyprland]}"; then
            d_ok "hyprland $have (>= ${MIN_VERSIONS[hyprland]})"
        else d_bad "hyprland ${have:-?} < ${MIN_VERSIONS[hyprland]} (Lua-only config, hyprctl eval in scripts) - update Hyprland"; fi
    fi
    if command -v foot &>/dev/null; then
        have="$(foot --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+(\.[0-9]+)?' | head -n1)"
        if [[ -n "$have" ]] && version_ge "$have" "${MIN_VERSIONS[foot]}"; then d_ok "foot $have (>= ${MIN_VERSIONS[foot]})"
        else d_bad "foot ${have:-?} < ${MIN_VERSIONS[foot]} (blur + include)"; fi
        foot --version 2>/dev/null | grep -q '+blur' && d_ok "foot built with +blur" || d_warn "foot built without blur - terminal blur won't render"
    fi

    d_sec "Fonts (fc-list)"
    local font
    for font in "JetBrainsMono Nerd Font" "CaskaydiaCove Nerd Font Mono" "Noto Sans CJK JP" "Symbols Nerd Font"; do
        if fc-list 2>/dev/null | grep -qi "$font"; then d_ok "$font"; else d_bad "font missing: $font"; fi
    done

    if chosen themes; then
    d_sec "Themes / cursors / icons"
    local d found
    for d in "themes/adw-gtk3-dark:GTK theme adw-gtk3-dark" "icons/Bibata-Modern-Ice:cursor Bibata-Modern-Ice"; do
        found=0
        for root in /usr/share "$HOME/.local/share" "$HOME/.themes" "$HOME/.icons"; do
            [[ -d "$root/${d%%:*}" || -d "$root/$(basename "${d%%:*}")" ]] && found=1
        done
        if [[ $found -eq 1 ]]; then d_ok "${d#*:}"; else d_bad "${d#*:} not installed"; fi
    done
    else
        skip "themes component off - GTK falls back to Adwaita/default cursor"
    fi

    d_sec "Machine-specific files"
    local f
    for f in "$DOTFILES_DIR"/.config/hypr/custom/*.lua.example; do
        [[ -f "${f%.example}" ]] && d_ok "$(basename "${f%.example}")" || d_bad "$(basename "${f%.example}") missing - run: ./install.sh templates"
    done
    [[ -f "$DOTFILES_DIR/.config/foot/host.ini" ]] && d_ok "foot host.ini" || d_bad "foot/host.ini missing (foot will not start) - run: ./install.sh templates"
    if [[ -f "$DOTFILES_DIR/.config/foot/colors.ini.example" ]]; then
        [[ -f "$DOTFILES_DIR/.config/foot/colors.ini" ]] && d_ok "foot colors.ini" || d_bad "foot/colors.ini missing (foot will not start) - run: ./install.sh templates"
    fi
    [[ -f "$DOTFILES_DIR/.config/fish/system-local.fish" ]] && d_ok "fish system-local.fish" || d_warn "fish/system-local.fish missing - run: ./install.sh templates"
    [[ -f "$DOTFILES_DIR/.config/swappy/config" ]] && d_ok "swappy config" || d_warn "swappy/config missing - run: ./install.sh templates"
    if grep -qE '^[[:space:]]*hl\.monitor\(' "$DOTFILES_DIR/.config/hypr/custom/monitors.lua" "$DOTFILES_DIR/.config/hypr/custom/general.lua" 2>/dev/null; then
        d_ok "monitor layout defined (custom/monitors.lua or general.lua)"
    else
        d_warn "no monitor lines yet - universal fallback in use; run gen-host-config.sh inside Hyprland"
    fi

    d_sec "Config parses"
    [[ -f "$DOTFILES_DIR/.config/hypr/hyprland.lua" ]] && d_ok "hyprland.lua present (Lua config, the only format Hyprland 0.57 reads)" || d_bad "hyprland.lua missing - Hyprland has no config to read (broken clone?)"
    if [[ -f "$DOTFILES_DIR/.config/hypr/hyprland.conf" ]]; then
        d_bad "stale hyprland.conf beside hyprland.lua (not part of these dotfiles; ignored by Hyprland 0.57) - run: ./install.sh templates"
    else
        d_ok "no stray hyprland.conf"
    fi
    if command -v Hyprland &>/dev/null; then
        # Hyprland aborts before parsing without XDG_RUNTIME_DIR (TTY/CI) - give it one.
        local xdg="${XDG_RUNTIME_DIR:-}"
        if [[ -z "$xdg" || ! -d "$xdg" ]]; then xdg="$(mktemp -d)"; fi
        if XDG_RUNTIME_DIR="$xdg" Hyprland --verify-config 2>&1 | grep -q 'config ok'; then d_ok "Hyprland --verify-config"; else d_bad "Hyprland --verify-config reports errors (run it to see them)"; fi
    fi
    if [[ -n "${HYPRLAND_INSTANCE_SIGNATURE:-}" ]] && command -v hyprctl &>/dev/null; then
        local cfgerr; cfgerr="$(hyprctl configerrors 2>/dev/null)"
        [[ -z "$cfgerr" || "$cfgerr" == "no errors" ]] && d_ok "hyprctl configerrors: none" || d_bad "hyprctl configerrors: $cfgerr"
    fi
    if command -v foot &>/dev/null; then
        if foot --check-config &>/dev/null; then d_ok "foot --check-config"; else d_bad "foot --check-config failed: $(foot --check-config 2>&1 | head -n1)"; fi
    fi

    d_sec "Clone"
    if [[ -d "$DOTFILES_DIR/.git" ]] && command -v git &>/dev/null; then
        local up ahead behind dirty
        up="$(git -C "$DOTFILES_DIR" rev-parse --abbrev-ref '@{u}' 2>/dev/null)"
        if [[ -n "$up" ]]; then
            ahead="$(git -C "$DOTFILES_DIR" rev-list --count "$up..HEAD" 2>/dev/null || echo 0)"
            behind="$(git -C "$DOTFILES_DIR" rev-list --count "HEAD..$up" 2>/dev/null || echo 0)"
            (( ahead == 0 )) && d_ok "nothing unpushed" || d_warn "$ahead commit(s) not pushed to $up - a new machine cloning the repo gets the old config: git -C $DOTFILES_DIR push"
            local def lag
            read -r def lag < <(default_branch_lag)
            if [[ -n "$def" ]]; then
                (( lag == 0 )) && d_ok "$def (what a fresh clone checks out) has everything on this branch" \
                    || d_warn "$def (what a fresh clone checks out) is $lag commit(s) behind this branch ($up) - new machines get the old config: git -C $DOTFILES_DIR push origin HEAD:${def#origin/}"
            fi
            (( behind == 0 )) && d_ok "up to date with $up (as of the last fetch)" || d_warn "$behind commit(s) behind $up - run: ./install.sh update"
            dirty="$(git -C "$DOTFILES_DIR" status --porcelain --untracked-files=no 2>/dev/null | wc -l)"
            (( dirty == 0 )) && d_ok "no uncommitted edits to tracked files" || d_warn "$dirty tracked file(s) edited but not committed - this machine only; blocks ./install.sh update"
        else
            d_warn "no upstream branch - ./install.sh update cannot pull"
        fi
    else
        d_warn "not a git clone - no update path (git clone the repo instead of copying it)"
    fi

    d_sec "Disk space"
    local where free
    for where in / "$HOME"; do
        free="$(free_mb "$where")"
        if [[ -z "$free" ]]; then continue
        elif (( free < 2000 )); then d_warn "$where has only $free MB free - updates and builds may fail"
        else d_ok "$where: $free MB free"; fi
    done

    d_sec "Symlinks"
    for d in hypr ags foot fish nvim themes; do
        if [[ -L "$HOME/.config/$d" && "$(readlink "$HOME/.config/$d")" == "$DOTFILES_DIR/.config/$d" ]]; then d_ok "~/.config/$d"; else d_bad "~/.config/$d not linked - run: ./install.sh symlinks"; fi
    done

    d_sec "AGS"
    [[ -d "$DOTFILES_DIR/.config/ags/node_modules" ]] && d_ok "node_modules present" || d_bad "ags/node_modules missing - run: ./install.sh ags"
    [[ -f "$DOTFILES_DIR/.config/nvim/lazy-lock.json" ]] && d_ok "nvim lazy-lock.json tracked" || d_warn "nvim lazy-lock.json missing"
    find -L "$DOTFILES_DIR/.config/ags/wallpapers" -maxdepth 1 -type f \( -iname '*.jpg' -o -iname '*.png' -o -iname '*.jpeg' -o -iname '*.webp' \) 2>/dev/null | grep -q . \
        && d_ok "wallpapers present" || d_warn "no wallpapers - run: ./install.sh wallpapers"

    D_SECTION=""
    flush_quiet "check(s) passed (--verbose lists them)"
    echo ""
    if [[ $DOCTOR_FAILS -eq 0 ]]; then
        success "Doctor: all checks passed"
        return 0
    else
        error "Doctor: $DOCTOR_FAILS problem(s) found"
        return 1
    fi
}

mod_lock() {
    header "Lock Versions"

    local lockfile="$PKG_DIR/versions.lock"
    local pkg_list="$PKG_DIR/core.txt"

    if [[ ! -f "$pkg_list" ]]; then
        error "No package list found"
        return 1
    fi

    info "Scanning installed AUR packages..."
    local aur_installed old_entries=""
    aur_installed="$(pacman -Qm)"
    # Keep a recorded sha256 when the version did not change.
    [[ -f "$lockfile" ]] && old_entries="$(lock_entries "$lockfile")"
    if [[ "$DRY_RUN" == "1" ]]; then
        info "(dry-run) would rewrite $lockfile"
        lockfile=/dev/null
    fi

    {
        echo "# Locked AUR package versions - generated from working system"
        echo "# Format: package=version [sha256=<hex of the .pkg.tar.zst in the pkg-v1 release>]"
        echo "#   install.sh downloads ONLY <package>-<version>-<arch>.pkg.tar.zst from the"
        echo "#   release; with sha256= it also refuses a file whose hash differs. To add one:"
        echo "#   sha256sum ~/.cache/yay/<package>/<package>-<version>-*.pkg.tar.zst"
        echo "# Update by running: ./install.sh lock (keeps sha256 while the version is unchanged)"
    } > "$lockfile"

    local count=0
    while read -r pkg; do
        [[ -z "$pkg" ]] && continue
        local ver
        ver="$(echo "$aur_installed" | awk -v p="$pkg" '$1 == p {print $2}')"
        if [[ -n "$ver" ]]; then
            local sha
            sha="$(awk -v p="$pkg" -v v="$ver" '$1 == p && $2 == v {print $3}' <<<"$old_entries")"
            echo "$pkg=$ver${sha:+ sha256=$sha}" >> "$lockfile"
            success "$pkg=$ver${sha:+ (sha256 kept)}"
            ((count++))
        fi
    done <<< "$(for f in "$PKG_DIR"/*.txt; do parse_packages "$f"; done | sort -u)"   # every list: mpvpaper/hyprshade live outside core.txt

    success "Locked $count AUR packages"
    info "Lockfile: $lockfile"
    info "Run 'gh release upload pkg-v1 ~/.cache/yay/*/\*.pkg.tar.zst' to update cached packages"
}

# ─── Interactive prompts ───────────────────────────────────────────────────

ask_yn() {
    local prompt="$1" default="$2" reply hint
    [[ "$default" == "y" ]] && hint="[Y/n]" || hint="[y/N]"
    while true; do
        read -rp "    $prompt $hint " reply
        reply="${reply:-$default}"
        case "$reply" in
            [Yy]) echo "y"; return ;;
            [Nn]) echo "n"; return ;;
        esac
    done
}

interactive_prompts() {
    echo -e "  ${BOLD}Always installed (required by the config):${NC}"
    echo -e "    ${DIM}$REQUIRED_SUMMARY${NC}"
    echo ""
    local id def
    if [[ "$ASSUME_YES" == "1" ]]; then
        info "Non-interactive: machine profiles + components from OPT_<NAME>=y|n env, else install.conf, else auto-detect / defaults"
    else
        echo -e "  ${BOLD}Machine${NC} ${DIM}(hardware-specific pieces; required on a match, skipped otherwise)${NC}"
        echo ""
        for id in $(machine_ids); do
            if detect_machine "$id"; then
                echo -e "    ${DIM}detected: $(tr -d '\n' < /sys/class/dmi/id/product_name 2>/dev/null || echo "matching hardware")${NC}"
            fi
            CHOICE[$id]="$(ask_yn "$(machine_desc "$id")" "${CHOICE[$id]}")"
        done
        echo ""
        echo -e "  ${BOLD}Optional components${NC} ${DIM}(Enter keeps the default shown; saved to install.conf)${NC}"
        echo ""
        for id in $(comp_ids); do
            def="${CHOICE[$id]}"
            CHOICE[$id]="$(ask_yn "$(comp_desc "$id")" "$def")"
        done
    fi
    echo ""
    local on=""
    for id in $(machine_ids); do [[ "${CHOICE[$id]}" == y ]] && on="$on $id"; done
    info "Machine:${on:- generic}"
    on=""
    for id in $(comp_ids); do chosen "$id" && on="$on $id"; done
    info "Components:${on:- (none beyond required)}"
    save_choices
}

# ─── Module runner ─────────────────────────────────────────────────────────

run_module() {
    local mod="$1"
    case "$mod" in
        packages)  mod_packages ;;
        symlinks)  mod_symlinks ;;
        scripts)   mod_scripts ;;
        templates) mod_templates ;;
        dirs)      mod_dirs ;;
        services)  mod_services ;;
        ags)       mod_ags ;;
        theme)     mod_theme ;;
        livewall)  mod_livewall ;;
        ink)       mod_ink ;;
        fonts)     mod_fonts ;;
        safesearch) mod_safesearch ;;
        firefox)   mod_firefox ;;
        ollama)    mod_ollama ;;
        printing)  mod_printing ;;
        omen|keyboard-rgb) mod_omen ;;
        nvim)      mod_nvim ;;
        tmux)      mod_tmux ;;
        shell)     mod_shell ;;
        wallpapers) mod_wallpapers ;;
        hostconfig) mod_hostconfig ;;
        update)    mod_update ;;
        doctor)    mod_doctor ;;
        lock)      mod_lock ;;
        *)         error "Unknown module: $mod"; return 1 ;;
    esac
    local status=$?
    flush_quiet "already in place"
    if [[ "$mod" == "doctor" ]]; then DOCTOR_STATUS=$status; return $status; fi
    if [[ $status -ne 0 ]]; then
        error "Module '$mod' failed (exit $status)"
        warn "Continuing with remaining modules..."
    fi
}

# ─── Summary ───────────────────────────────────────────────────────────────

print_summary() {
    echo ""
    echo -e "  ${GREEN}${BOLD}Installation complete.${NC}"
    echo ""
    echo -e "  ${BOLD}Next steps:${NC}"
    echo -e "  ${DIM}1.${NC} Start Hyprland:"
    echo -e "     From TTY: ${CYAN}start-hyprland${NC}"
    echo -e "     From display manager: select ${CYAN}Hyprland${NC} from session list"
    echo -e "  ${DIM}2.${NC} Inside Hyprland, generate the monitor/scale config for this machine:"
    echo -e "     ${CYAN}~/.config/hypr/scripts/gen-host-config.sh && hyprctl reload${NC}"
    echo -e "  ${DIM}3.${NC} Tweak machine-specific files if needed:"
    echo -e "     ${DIM}~/.config/hypr/custom/*.lua  ·  ~/.config/foot/host.ini  ·  ~/.config/fish/system-local.fish${NC}"
    echo -e "  ${DIM}4.${NC} Check everything: ${CYAN}./install.sh doctor${NC}"
    chosen firefox && echo -e "  ${DIM}5.${NC} Restart Firefox to apply custom CSS"
    if is_omen && [[ ! -e /proc/acpi/call ]]; then
        echo -e "  ${YELLOW}!${NC} Omen Max 16: reboot once so acpi_call loads - until then the keyboard backlight needs Fn+F4 after boot/lid-open"
    fi
    echo ""
}

# ─── Main ──────────────────────────────────────────────────────────────────

ARGS=()
for arg in "$@"; do
    case "$arg" in
        --dry-run)     DRY_RUN=1 ;;
        --yes|-y)      ASSUME_YES=1 ;;
        --verbose|-v)  VERBOSE=1 ;;
        --followups=*) FOLLOWUPS="${arg#*=}" ;;   # internal: update re-execs into the pulled script
        -h|--help)     sed -n '2,16p' "$0"; exit 0 ;;
        --*)           echo "Unknown flag: $arg"; exit 2 ;;
        *)             ARGS+=("$arg") ;;
    esac
done
set -- "${ARGS[@]}"
[[ "$DRY_RUN" == "1" ]] && echo -e "  ${YELLOW}${BOLD}DRY RUN${NC} - nothing will be changed"

detect_distro
load_choices
EXPLICIT_MODULES=("$@")

if [[ -n "${FOLLOWUPS:-}" ]]; then
    TOTAL_MODULES=0
    update_followups "${FOLLOWUPS%..*}" "${FOLLOWUPS#*..}"
    echo ""
    exit "${DOCTOR_STATUS:-0}"
fi

if [[ $# -eq 0 ]]; then
    banner
    info "Detected distro: ${BOLD}$DISTRO${NC}"
    echo ""
    interactive_prompts
    space_preflight || { info "Stopped - nothing installed. Free some space, then run ./install.sh again"; exit 1; }

    # omen (machine profile) runs before theme: the theme's first apply paints the keyboard.
    CORE_MODULES=(packages symlinks scripts templates dirs wallpapers fonts livewall ink services)
    is_omen && CORE_MODULES+=(omen)
    CORE_MODULES+=(ags theme shell hostconfig safesearch)
    OPTIONAL_MODULES=()

    chosen neovim  && OPTIONAL_MODULES+=(nvim)
    chosen tmux    && OPTIONAL_MODULES+=(tmux)
    chosen firefox && OPTIONAL_MODULES+=(firefox)
    chosen ollama  && OPTIONAL_MODULES+=(ollama)
    chosen printing && OPTIONAL_MODULES+=(printing)

    ALL_MODULES=("${CORE_MODULES[@]}" "${OPTIONAL_MODULES[@]}" doctor)
    TOTAL_MODULES=${#ALL_MODULES[@]}

    for mod in "${ALL_MODULES[@]}"; do
        run_module "$mod"
    done

    echo ""
    restart_shell
    print_summary
else
    TOTAL_MODULES=$#
    for mod in "$@"; do
        run_module "$mod"
    done
    echo ""
fi

# `./install.sh doctor` (alone or with others) exits non-zero when checks fail,
# so it can gate CI or a shell prompt.
exit "${DOCTOR_STATUS:-0}"
