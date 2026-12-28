#!/usr/bin/env bash
# Block porn for every browser and every private tab on this machine,
# without a filtering DNS service. Two parts, both in /etc/hosts:
#
#   1. Porn sites: a porn-only site list (about 77,000 names) is pointed
#      at nothing. Only sites on that list are blocked.
#   2. Searches: the search engines' own names are pointed at the addresses
#      they publish for enforced safe search, so the engine itself drops
#      explicit results and the setting cannot be switched off.
#
# Run "apply" again now and then to pick up newly listed sites.
#
#   sudo ./safe-search.sh apply            turn it on (safe to run again)
#   sudo ./safe-search.sh apply --lock     also block search engines that
#                                          have no enforced safe search
#   sudo ./safe-search.sh remove           take it all out again
#   ./safe-search.sh status                show whether it is on
set -euo pipefail

HOSTS=/etc/hosts
BEGIN="# >>> safe-search (managed by safe-search.sh)"
END="# <<< safe-search"
SITES_URL=https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/porn-only/hosts
CHROMIUM_POLICY=/etc/chromium/policies/managed/safe-search.json

# Engines with no enforced safe search; only blocked with --lock.
UNENFORCED=(search.brave.com www.startpage.com startpage.com yandex.com
            www.yandex.com yandex.ru www.ecosia.org search.yahoo.com
            www.qwant.com searx.be www.mojeek.com)

need_root() {
    [ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
}

# First IPv4 address of a name, or the fallback given.
addr() {
    local ip
    ip=$(getent ahostsv4 "$1" 2>/dev/null | awk 'NR==1 {print $1}')
    echo "${ip:-$2}"
}

strip() {
    sed -i "/^${BEGIN}\$/,/^${END}\$/d" "$HOSTS"
}

apply() {
    need_root
    local lock=${1:-}
    # Resolve before touching the hosts file, while the names are still real.
    local google bing ddg domains
    google=$(addr forcesafesearch.google.com 216.239.38.120)
    bing=$(addr strict.bing.com 150.171.27.16)
    ddg=$(addr safe.duckduckgo.com 40.89.244.237)
    # Every country domain Google searches from (.google.com, .google.co.nz…).
    domains=$(curl -fs --max-time 10 https://www.google.com/supported_domains \
              || printf '.google.com\n.google.co.nz\n.google.com.au\n.google.co.uk\n.google.ca\n')

    # Porn-only site list. Keep nothing but plain "0.0.0.0 name" lines, so
    # a tampered download cannot redirect a name somewhere else.
    local sites
    sites=$(curl -fsS --max-time 120 "$SITES_URL" \
            | sed 's/[[:space:]]*#.*$//' \
            | grep -E '^0\.0\.0\.0 [a-z0-9._-]+$' | sort -u) || true
    if [ "$(wc -l <<< "$sites")" -lt 1000 ]; then
        echo "could not download the site list; nothing changed" >&2
        exit 1
    fi

    strip
    {
        echo "$BEGIN"
        while read -r d; do
            [ -n "$d" ] && echo "$google ${d#.} www.${d#.}"
        done <<< "$domains"
        echo "$bing bing.com www.bing.com"
        echo "$ddg duckduckgo.com www.duckduckgo.com start.duckduckgo.com"
        if [ "$lock" = "--lock" ]; then
            for h in "${UNENFORCED[@]}"; do echo "0.0.0.0 $h"; done
        fi
        echo "$sites"
        echo "$END"
    } >> "$HOSTS"

    install -d "$(dirname "$CHROMIUM_POLICY")"
    echo '{ "ForceGoogleSafeSearch": true }' > "$CHROMIUM_POLICY"
    echo "$(wc -l <<< "$sites") porn sites blocked, safe search forced; restart your browsers"
}

remove() {
    need_root
    strip
    rm -f "$CHROMIUM_POLICY"
    echo "porn sites unblocked, safe search no longer forced; restart your browsers"
}

status() {
    if grep -qF "$BEGIN" "$HOSTS"; then
        echo "on: $(sed -n "/^${BEGIN}\$/,/^${END}\$/p" "$HOSTS" | grep -vc '^#') host entries"
        grep -q '^0\.0\.0\.0 search\.brave\.com' "$HOSTS" && echo "other engines blocked (--lock)"
    else
        echo "off"
    fi
}

case "${1:-}" in
    apply)  apply "${2:-}" ;;
    remove) remove ;;
    status) status ;;
    *) sed -n '2,18p' "$0" | sed 's/^# \?//'; exit 1 ;;
esac
