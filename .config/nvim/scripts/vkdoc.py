#!/usr/bin/env python3
"""Vulkan reference pages as plain text, man-page style. Self-managed: the
pages are downloaded from docs.vulkan.org into a cache this script owns, so
nothing depends on a system package.

    vkdoc.py NAME [WIDTH]    print the page for NAME (fetched on first use)
    vkdoc.py --update        monthly job: refresh the index, re-check every
                             cached page, download the pages not on disk yet
    vkdoc.py --status        what is cached

A name without its own page (an enum value such as
VK_PRESENT_MODE_MAILBOX_KHR) opens the page of the type that declares it; the
index for that comes from the Vulkan registry (vk.xml). Offline, cached pages
keep working; a page never fetched falls back to the vulkan-html-docs package
when that happens to be installed.

Exit status 1: no page. Used by lua/config/cppdocs.lua (<leader>lh) and
scripts/docs-refresh.sh.
"""
import email.utils
import json
import os
import re
import subprocess
import sys
import textwrap
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser

PAGES_URL = "https://docs.vulkan.org/refpages/latest/refpages/source/%s.html"
REGISTRY_URL = "https://raw.githubusercontent.com/KhronosGroup/Vulkan-Docs/main/xml/vk.xml"
CACHE = os.environ.get("VKDOC_CACHE") or os.path.join(
    os.environ.get("XDG_CACHE_HOME") or os.path.expanduser("~/.cache"), "nvim", "vkdocs")
INDEX = os.path.join(CACHE, "index.json")
SYSTEM = "/usr/share/doc/vulkan/man/html"   # optional fallback only
INDENT = "     "
PAGE_KINDS = ("struct", "union", "enum", "bitmask", "handle", "funcpointer", "basetype", "define")


def cached(name):
    return os.path.join(CACHE, name + ".html")


def download(url, since=None):
    """Body of `url`; None when it does not exist or has not changed since `since`."""
    request = urllib.request.Request(url, headers={"User-Agent": "vkdoc"})
    if since:
        request.add_header("If-Modified-Since", email.utils.formatdate(since, usegmt=True))
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.read()
    except urllib.error.HTTPError as error:
        if error.code in (304, 404):
            return None
        raise


def save(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".part"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)


def fetch_page(name, since=None):
    """Download one page into the cache. True if it now exists there."""
    if not re.fullmatch(r"\w+", name):
        return False
    data = download(PAGES_URL % name, since)
    if data:
        save(cached(name), data)
    return os.path.isfile(cached(name))


def build_index():
    """values: enum value -> the type whose page declares it. pages: every name with a page."""
    root = ET.fromstring(download(REGISTRY_URL))
    values, pages = {}, set()
    for group in root.iter("enums"):
        for value in group.findall("enum"):
            values[value.get("name")] = group.get("name")
    for value in root.iter("enum"):
        if value.get("extends"):
            values[value.get("name")] = value.get("extends")
    for node in root.iter("type"):
        if node.get("category") in PAGE_KINDS:
            pages.add(node.get("name") or node.findtext("name"))
    for node in root.iter("command"):
        pages.add(node.get("name") or node.findtext("proto/name"))
    for node in root.iter("extension"):
        pages.add(node.get("name"))
    patch = major_minor = ""
    for node in root.iter("type"):
        if node.get("api") == "vulkansc":
            continue
        text = "".join(node.itertext())
        if node.findtext("name") == "VK_HEADER_VERSION" and not patch:
            patch = text.split()[-1]
        elif node.findtext("name") == "VK_HEADER_VERSION_COMPLETE" and not major_minor:
            found = re.search(r"\(\s*\d+\s*,\s*(\d+)\s*,\s*(\d+)", text)
            major_minor = "%s.%s" % found.groups() if found else ""
    version = ".".join(v for v in (major_minor, patch) if v)
    index = {"version": version, "values": values, "pages": sorted(p for p in pages if p)}
    save(INDEX, json.dumps(index).encode())
    return index


def load_index(build=False):
    try:
        with open(INDEX, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return build_index() if build else None


def system_page(name):
    """The page in the vulkan-html-docs package, if that is installed."""
    path = os.path.join(SYSTEM, name + ".html")
    if os.path.isfile(path):
        return path
    if not os.path.isdir(SYSTEM) or not re.fullmatch(r"\w+", name):
        return None
    try:
        hits = subprocess.run(["grep", "-rlwF", "--include=*.html", name, SYSTEM],
                              capture_output=True, text=True, timeout=20).stdout.split("\n")
    except (OSError, subprocess.TimeoutExpired):
        return None
    word = re.compile(r"\b%s\b" % re.escape(name))
    for hit in sorted((h for h in hits if h), key=lambda h: os.path.basename(h).startswith("VK_")):
        html = open(hit, encoding="utf-8", errors="replace").read()
        if any(word.search(pre) for pre in re.findall(r"<pre.*?</pre>", html, re.S)):
            return hit
    return None


def find_page(name):
    if os.path.isfile(cached(name)):
        return cached(name)
    try:
        index = load_index()
        owner = index and index["values"].get(name)
        if not owner and not fetch_page(name):
            # not a page of its own: an enum value? (the index is built on first need)
            index = index or load_index(build=True)
            owner = index["values"].get(name)
        if owner:
            if os.path.isfile(cached(owner)) or fetch_page(owner):
                return cached(owner)
        elif os.path.isfile(cached(name)):
            return cached(name)
    except (OSError, ValueError, ET.ParseError):
        pass   # offline or upstream trouble
    return system_page(name)


def update():
    """Refresh the index, re-check cached pages, fetch the missing ones."""
    index = build_index()
    have = {f[:-5] for f in os.listdir(CACHE) if f.endswith(".html")}
    counts = {"new": 0, "updated": 0, "failed": 0}

    def one(name):
        path = cached(name)
        try:
            if name in have:
                before = os.path.getmtime(path)
                fetch_page(name, since=before)
                return "updated" if os.path.getmtime(path) != before else None
            return "new" if fetch_page(name) else None
        except (OSError, ValueError):
            return "failed"

    with ThreadPoolExecutor(max_workers=8) as pool:
        for result in pool.map(one, sorted(have | set(index["pages"]))):
            if result:
                counts[result] += 1
    total = sum(1 for f in os.listdir(CACHE) if f.endswith(".html"))
    print("Vulkan %s: %d pages cached (%d new, %d updated, %d failed)"
          % (index["version"], total, counts["new"], counts["updated"], counts["failed"]))
    return 1 if counts["failed"] > total // 10 else 0


def status():
    index = load_index()
    total = sum(1 for f in os.listdir(CACHE) if f.endswith(".html")) if os.path.isdir(CACHE) else 0
    print("Vulkan %s: %d pages cached of %s in %s"
          % (index["version"] if index else "(no index yet)", total,
             len(index["pages"]) if index else "?", CACHE))
    return 0


class Page(HTMLParser):
    def __init__(self, width):
        super().__init__(convert_charrefs=True)
        self.width = width
        self.out = []
        self.text = []        # inline text of the block being collected
        self.pre = False
        self.skip = 0         # inside <script> / the icon cell of a note
        self.heading = None
        self.lists = 0
        self.item_open = False
        self.note = None

    # -- block output
    def flush(self, bullet=False):
        text = re.sub(r"\s+", " ", "".join(self.text)).strip()
        self.text = []
        if not text:
            return
        first = INDENT + "  " * max(self.lists - 1, 0)
        rest = first
        if self.lists:
            first, rest = first + ("• " if bullet else "  "), first + "  "
        if self.note:
            text, self.note = self.note + ": " + text, None
        self.out.extend(textwrap.wrap(text, self.width, initial_indent=first, subsequent_indent=rest) or [""])
        self.out.append("")

    def handle_starttag(self, tag, attrs):
        cls = dict(attrs).get("class") or ""
        if tag == "script" or (tag == "td" and cls == "icon"):
            self.skip += 1
        elif tag in ("h1", "h2"):
            self.flush()
            self.heading = tag
        elif tag == "pre":
            self.flush()
            self.pre = True
        elif tag == "li":
            self.flush()
            self.item_open = True
        elif tag == "ul":
            self.flush(self.item_open)
            self.item_open = False
            self.lists += 1
        elif tag == "p":
            self.flush(self.item_open)
        elif tag == "div" and "admonitionblock" in cls:
            self.flush()
            self.note = cls.split()[-1].capitalize()

    def handle_endtag(self, tag):
        if tag == "script" or (tag == "td" and self.skip):
            self.skip = max(self.skip - 1, 0)
        elif tag in ("h1", "h2") and self.heading:
            title = re.sub(r"\s+", " ", "".join(self.text)).strip()
            self.text = []
            if self.heading == "h2":
                self.out.extend([title.upper()])
            self.heading = None
        elif tag == "pre":
            for line in "".join(self.text).strip("\n").split("\n"):
                self.out.append((INDENT + line).rstrip())
            self.out.append("")
            self.text = []
            self.pre = False
        elif tag == "p":
            self.flush(self.item_open)
            self.item_open = False
        elif tag == "li":
            self.flush(self.item_open)
            self.item_open = False
        elif tag == "ul":
            self.flush()
            self.lists = max(self.lists - 1, 0)
        elif tag in ("td", "div"):
            if self.text and not self.pre:
                self.flush()

    def handle_data(self, data):
        if not self.skip:
            self.text.append(data)


def main():
    if len(sys.argv) < 2:
        print(__doc__.strip(), file=sys.stderr)
        return 2
    if sys.argv[1] == "--update":
        return update()
    if sys.argv[1] == "--status":
        return status()
    name = sys.argv[1]
    width = int(sys.argv[2]) if len(sys.argv) > 2 else 80
    path = find_page(name)
    if not path:
        print("%s: no Vulkan reference page" % name, file=sys.stderr)
        return 1
    html = open(path, encoding="utf-8", errors="replace").read()
    # docs.vulkan.org wraps the page in site navigation; the package's copy does not
    start = html.find("<article")
    end = html.find("</article>")
    if start < 0:
        start, end = html.find("<body"), -1
    page = Page(width)
    page.feed(html[max(start, 0):end if end > 0 else len(html)])
    page.flush()
    title = os.path.basename(path)[:-5]
    head = "%s(3)" % title
    lines = [head + " " * max(1, width - 2 * len(head) - len("Vulkan API") >> 1) + "Vulkan API", ""]
    def is_heading(line):
        return bool(line) and not line.startswith(" ") and line == line.upper()

    body = [l for i, l in enumerate(page.out) if l != "" or (i > 0 and page.out[i - 1] != "")]
    for i, line in enumerate(body):
        if is_heading(line):
            following = next((l for l in body[i + 1:] if l != ""), None)
            if following is None or is_heading(following):
                continue  # a section with nothing in it
            if lines[-1] != "":
                lines.append("")
        lines.append(line)
    if title != name:
        lines[1:1] = ["", INDENT + "(%s is declared on this page)" % name]
    print("\n".join(lines).rstrip())
    return 0


if __name__ == "__main__":
    sys.exit(main())
