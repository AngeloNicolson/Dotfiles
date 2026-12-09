#!/usr/bin/env python3
"""Where each GLFW name lives on glfw.org, so Neovim can open the exact spot.

    glfwdoc.py NAME       print the glfw.org URL for NAME (a function, type,
                          constant or a guide section such as window_hints);
                          builds the index on first use
    glfwdoc.py --update   rebuild the index (monthly, from docs-refresh.sh)
    glfwdoc.py --status   what is cached

The index is read from the API group pages (group__window.html, ...): every
entry there has a fixed anchor (#ga3555...), and the pages link to the guide
sections they mention (window_guide.html#window_hints). It is kept as JSON in
the cache; Neovim reads that file directly. The text of a page comes from
glfw3.h (lua/config/cppdocs.lua), this only supplies the links.

Exit status 1: no URL for NAME. Used by lua/config/cppdocs.lua (<leader>lH,
and `o` / <CR> in a GLFW docs split).
"""
import html
import json
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

BASE = "https://www.glfw.org/docs/latest/"
GROUPS = [
    "init", "errors", "window", "context", "vulkan", "monitor", "input",
    "keys", "mods", "buttons", "joysticks", "gamepad_buttons", "gamepad_axes",
    "hat_state", "shapes", "native",
]
CACHE = os.path.join(os.environ.get("XDG_CACHE_HOME") or os.path.expanduser("~/.cache"), "glfwdoc")
INDEX = os.path.join(CACHE, "index.json")

TITLE = re.compile(r'class="memtitle"><span class="permalink"><a href="#(\w+)">[^<]*</a></span>\s*([\w]+)')
GUIDE = re.compile(r'href="(\w+\.html)#(\w+)"')


def fetch(page):
    req = urllib.request.Request(BASE + page, headers={"User-Agent": "glfwdoc"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read().decode("utf-8", "replace")


def build():
    names, refs = {}, {}

    def one(group):
        page = f"group__{group}.html"
        try:
            return page, fetch(page)
        except Exception:
            return page, None

    with ThreadPoolExecutor(8) as pool:
        pages = list(pool.map(one, GROUPS))
    got = 0
    for page, text in pages:
        if text is None:
            continue
        got += 1
        names.setdefault(page[len("group__"):-len(".html")], page)
        for anchor, name in TITLE.findall(text):
            names.setdefault(html.unescape(name), f"{page}#{anchor}")
        for target, anchor in GUIDE.findall(text):
            if not target.startswith("group__"):
                refs.setdefault(anchor, f"{target}#{anchor}")
    if not got:
        sys.exit("glfwdoc: could not reach glfw.org")
    os.makedirs(CACHE, exist_ok=True)
    tmp = INDEX + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"built": int(time.time()), "base": BASE, "names": names, "refs": refs}, f)
    os.replace(tmp, INDEX)
    return names, refs


def load():
    try:
        with open(INDEX) as f:
            data = json.load(f)
        return data["names"], data["refs"]
    except (OSError, ValueError, KeyError):
        return build()


def main():
    args = sys.argv[1:]
    if args == ["--update"]:
        names, refs = build()
        print(f"GLFW: index of {len(names)} names and {len(refs)} guide sections")
    elif args == ["--status"]:
        if os.path.exists(INDEX):
            names, refs = load()
            age = (time.time() - os.path.getmtime(INDEX)) / 86400
            print(f"GLFW: {len(names)} names, {len(refs)} guide sections, built {age:.0f} days ago")
        else:
            print("GLFW: no index yet (built on first use)")
    elif len(args) == 1:
        names, refs = load()
        target = names.get(args[0]) or refs.get(args[0])
        if not target:
            sys.exit(1)
        print(BASE + target)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
