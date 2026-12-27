#!/usr/bin/env python3
"""Tests the desktop's notifications end to end, as each real sender uses them.

    notify-test.py            run everything
    notify-test.py -k pause   only the tests whose name contains "pause"
    notify-test.py --slow     keep each test's cards up for a moment, to watch

Two kinds of test:

  source   reads the senders' code (the Planner, Companion, the battery
           watcher, ...) and checks each still names its level the way the
           notification system expects. Runs anywhere.
  live     sends real notifications with the senders' own arguments and asks
           the shell what it did with them (`ags request notify-list`): the
           level, how long it stays, its buttons; then presses buttons, pauses,
           closes and reads the history. Needs AGS to be the notification
           daemon (components/Notifications.tsx); skipped, and said so, when
           dunst is answering instead.

Cards flash up in the corner while it runs. Notifications already on screen
are closed first; the pause, look and sound settings are put back as they
were found, and the test cards are taken out of the history.
"""
import json, os, re, shutil, subprocess, sys, time

HOME = os.path.expanduser("~")
AGS = os.path.join(HOME, ".config/ags")
PERSONAL = os.path.join(HOME, "projects/personal")
COMPANION_SRC = os.path.join(PERSONAL, "kondor-companion")
MARK = "nt%d" % os.getpid()   # every test notification's title carries this
SLOW = "--slow" in sys.argv

results = []   # (name, "pass" | "fail" | "skip", detail)


# ── helpers ──────────────────────────────────────────────────────────────────
def run(cmd, timeout=10):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)

def ags(*args):
    return run(["ags", "request", *args]).stdout.strip()

def state():
    return json.loads(ags("notify-list"))

def title(name):
    return f"{name} {MARK}"

# Herald drops a flood (herald.ts), so the suite keeps itself under the limits
# it reads from the shell: it waits when one more would be one too many.
sent = []   # (app, time)
def pace(args):
    lim = pace.limits = getattr(pace, "limits", None) or state()["limits"]
    app = args[args.index("-a") + 1] if "-a" in args else ""
    while True:
        now = time.time()
        sent[:] = [s for s in sent if now - s[1] < lim["window"] + 0.5]
        if sum(1 for s in sent if s[0] == app) < lim["perApp"] - 1 and len(sent) < lim["all"] - 4:
            break
        time.sleep(0.25)
    sent.append((app, time.time()))

def send(name, *args, body="test"):
    """notify-send with a sender's own arguments; returns the title used."""
    t = title(name)
    pace(args)
    subprocess.run(["notify-send", *args, "--", t, body], check=True, timeout=5)
    return t

def card(t, wait=1.5):
    """The card showing title t, or None once `wait` seconds have passed."""
    end = time.time() + wait
    while True:
        for c in state()["cards"]:
            if c["summary"] == t:
                return c
        if time.time() >= end:
            return None
        time.sleep(0.05)

def gone(t, wait=1.5):
    end = time.time() + wait
    while time.time() < end:
        if not any(c["summary"] == t for c in state()["cards"]):
            return True
        time.sleep(0.05)
    return False

def clear():
    if SLOW:
        time.sleep(1.5)
    ags("notify-close-all")
    time.sleep(0.1)

class Fail(Exception):
    pass

def check(ok, what):
    if not ok:
        raise Fail(what)

def read(path):
    with open(path) as f:
        return f.read()

def daemon():
    r = run(["gdbus", "call", "--session", "--dest", "org.freedesktop.Notifications",
             "--object-path", "/org/freedesktop/Notifications",
             "--method", "org.freedesktop.Notifications.GetServerInformation"])
    m = re.search(r"\('([^']*)'", r.stdout)
    return m.group(1) if m else ""

TESTS = []
def test(kind):
    def add(fn):
        TESTS.append((fn.__name__.replace("_", " "), kind, fn))
        return fn
    return add


# ── source: each sender still names its level ────────────────────────────────
@test("source")
def planner_up_next_is_a_reminder():
    src = read(os.path.join(AGS, "components/Planner.tsx"))
    check(re.search(r'"notify-send", "-a", "Planner", "-c", "reminder"', src), 'Planner.tsx no longer sends -c reminder')

@test("source")
def companion_sends_a_category_and_no_colour():
    path = os.path.join(COMPANION_SRC, "src/remind.cpp")
    if not os.path.exists(path):
        return "skip: Companion's source is not at " + COMPANION_SRC
    src = read(path)
    check('"-c", remind_category(r)' in src, "remind.cpp no longer sends -c remind_category(r)")
    check(not re.search(r"frcolor|bgcolor|fgcolor", src), "remind.cpp sets a colour hint")
    check('return "deadline"' in src and 'return "reminder"' in src, "remind_category no longer names both levels")

@test("source")
def companion_deployed_signal_is_a_reminder():
    path = os.path.join(COMPANION_SRC, "deploy/systemd/owner/companion-notify.service")
    if not os.path.exists(path):
        return "skip: Companion's source is not at " + COMPANION_SRC
    check("-a Companion -c reminder" in read(path), "companion-notify.service no longer sends -c reminder")

@test("source")
def no_sender_sets_its_own_colours():
    senders = [
        os.path.join(AGS, "components/Planner.tsx"), os.path.join(AGS, "powerAuto.ts"),
        os.path.join(HOME, ".config/hypr/scripts/batterynotify.sh"), os.path.join(HOME, ".config/hypr/scripts/screenshot.sh"),
        os.path.join(HOME, ".local/bin/syscheck"), os.path.join(PERSONAL, "dps-watch/dps-watch.py"),
        "/usr/local/bin/wifi-resume-fix",
    ]
    bad = [p for p in senders if os.path.exists(p) and re.search(r"(frcolor|bgcolor|fgcolor|hlcolor)", read(p))]
    check(not bad, "these set colour hints: " + ", ".join(bad))

@test("source")
def every_theme_names_a_known_look():
    themes = os.path.join(HOME, ".config/themes")
    for name in sorted(os.listdir(themes)):
        if name.endswith(".json"):
            look = json.loads(read(os.path.join(themes, name))).get("look", {}).get("notifications", "stained")
            check(look in ("stained", "kitt"), f"{name}: look.notifications is {look!r}")

@test("source")
def the_level_sounds_and_their_player_are_installed():
    src = read(os.path.join(AGS, "components/Notifications.tsx"))
    names = re.findall(r'SOUNDS \+ "([^"]+)"', src)
    check(len(names) == 3, f"expected three level sounds in Notifications.tsx, found {names}")
    missing = [n for n in names if not os.path.exists("/usr/share/sounds/freedesktop/stereo/" + n)]
    check(not missing, "missing sound files: " + ", ".join(missing))
    check(shutil.which("pw-play"), "pw-play is not installed")

@test("source")
def the_stained_glass_chants_are_in_the_repo():
    src = read(os.path.join(AGS, "state.ts"))
    names = re.findall(r'(?:normal|reminder|deadline): "([a-z0-9-]+\.oga)"', src)
    check(len(names) == 3, f"expected three chant clips as the defaults in state.ts, found {names}")
    missing = [n for n in names if not os.path.exists(os.path.join(AGS, "assets/sounds", n))]
    check(not missing, "missing chant clips: " + ", ".join(missing))

@test("source")
def the_shell_config_bundles():
    out = os.path.join(os.environ.get("XDG_RUNTIME_DIR", "/tmp"), "ags-notify-test-bundle.js")
    r = run(["ags", "bundle", os.path.join(AGS, "app.tsx"), out], timeout=120)
    if os.path.exists(out):
        os.remove(out)
    check(r.returncode == 0, "ags bundle failed: " + (r.stderr or r.stdout).strip()[-300:])

@test("source")
def companion_binary_answers_a_dry_run():
    exe = shutil.which("companion") or os.path.join(HOME, ".local/bin/companion")
    if not os.path.exists(exe):
        return "skip: companion is not installed"
    r = run([exe, "remind", "--dry-run", "--no-arm"], timeout=60)
    check(r.returncode == 0, f"companion remind --dry-run exited {r.returncode}: {r.stderr.strip()[:200]}")


# notify-send -A waits for a button or a close, so those run in the background.
def waiting(name, *args, body="test"):
    t = title(name)
    pace(args)
    p = subprocess.Popen(["notify-send", *args, "--", t, body], stdout=subprocess.PIPE, text=True)
    return t, p

# ── live: levels, one test per real sender ───────────────────────────────────
def level_test(name, level, stay, *args):
    def fn():
        # with buttons notify-send waits for an answer, so it runs in the background
        t = waiting(name, *args)[0] if "-A" in args else send(name, *args)
        c = card(t)
        check(c, "no card appeared")
        check(c["level"] == level, f"level is {c['level']}, expected {level}")
        check(c["stay"] == stay, f"stays {c['stay']} ms, expected {stay}")
        clear()
    fn.__name__ = name.lower().replace(" ", "_")
    TESTS.append((f"{name}: {level}, {stay // 1000 if stay >= 1000 else stay / 1000:g}s", "live", fn))

level_test("Planner up next", "reminder", 7000, "-a", "Planner", "-c", "reminder", "-i", "x-office-calendar")
level_test("Companion reminder", "reminder", 600000, "-a", "Companion", "-c", "reminder", "-i", "accessories-dictionary",
           "-A", "practice=Practice", "-t", "600000")
level_test("Companion deadline", "deadline", 600000, "-a", "Companion", "-c", "deadline", "-i", "accessories-dictionary",
           "-A", "plan=Plan tomorrow", "-A", "practice=Practice", "-t", "600000")
level_test("Companion deployed signal", "reminder", 7000, "-a", "Companion", "-c", "reminder", "-i", "accessories-dictionary")
level_test("Battery low", "deadline", 30000, "-a", "Battery", "-u", "critical", "-h", "string:x-dunst-stack-tag:battery")
level_test("Battery charging", "normal", 7000, "-a", "Battery", "-u", "normal", "-h", "string:x-dunst-stack-tag:battery")
level_test("Performance", "normal", 7000, "-a", "Performance", "-i", "battery")
level_test("Wi-Fi", "deadline", 30000, "-u", "critical", "-a", "Wi-Fi", "-i", "network-wireless-offline")
level_test("Storage", "normal", 7000, "-a", "Storage", "-i", "drive-harddisk")
level_test("Screenshot", "normal", 2200, "-a", "Screenshot", "-t", "2200")
level_test("dps-watch urgent", "deadline", 30000, "-a", "dps-watch", "-u", "critical")
level_test("Low urgency", "low", 5000, "-a", "Test", "-u", "low")

@test("live")
def companion_practice_button_reaches_companion():
    t, p = waiting("Practice button", "-a", "Companion", "-c", "reminder", "-A", "practice=Practice", "-t", "600000")
    c = card(t)
    check(c, "no card appeared")
    check(c["actions"] == ["practice"], f"buttons are {c['actions']}")
    check(ags("notify-invoke", "practice") == "invoked", "the button could not be pressed")
    out = p.communicate(timeout=5)[0].strip()
    check(out == "practice", f"Companion would read {out!r}, expected 'practice'")   # remind.cpp compares this
    check(gone(t), "the card stayed after its button was pressed")

@test("live")
def companion_plan_tomorrow_button():
    t, p = waiting("Plan button", "-a", "Companion", "-c", "deadline", "-A", "plan=Plan tomorrow", "-A", "practice=Practice", "-t", "600000")
    c = card(t)
    check(c and c["actions"] == ["plan", "practice"], f"buttons are {c and c['actions']}")
    check(ags("notify-invoke", "plan") == "invoked", "the button could not be pressed")
    check(p.communicate(timeout=5)[0].strip() == "plan", "notify-send did not report 'plan'")

@test("live")
def closing_a_card_presses_no_button():
    t, p = waiting("Closed unanswered", "-a", "Companion", "-c", "reminder", "-A", "practice=Practice", "-t", "600000")
    check(card(t), "no card appeared")
    ags("notify-close")
    out = p.communicate(timeout=5)[0].strip()
    check(out == "", f"closing reported {out!r}; Companion would open a lesson nobody asked for")

@test("live")
def a_card_leaves_when_its_time_is_up():
    t, p = waiting("Expires", "-a", "Test", "-A", "x=X", "-t", "700")
    check(card(t), "no card appeared")
    check(gone(t, wait=2.5), "still up 2.5 s after a 0.7 s timeout")
    check(p.communicate(timeout=5)[0].strip() == "", "an expired card reported a button")

@test("live")
def a_title_starting_with_a_dash_and_markup_in_the_body():
    t = "-" + title("dash")   # Companion passes "--" so a plan title like "-5 marks" stays a title
    pace(["-a", "Companion"])
    subprocess.run(["notify-send", "-a", "Companion", "-c", "reminder", "--", t, "a &lt; b &amp; c"], check=True, timeout=5)
    c = card(t)
    check(c, "no card appeared")
    check(c["body"] == "a < b & c", f"Companion's escaped body reads {c['body']!r}")
    clear()

@test("live")
def battery_notifications_replace_each_other():
    args = ["-a", "Battery", "-h", "string:x-dunst-stack-tag:battery"]
    first = send("Battery 20", *args)
    check(card(first), "no card appeared")
    second = send("Battery 10", *args)
    check(card(second), "the second card did not appear")
    check(gone(first), "the first battery card stayed beside the second")
    clear()

@test("live")
def no_more_than_five_cards():
    for i in range(7):
        send(f"Many {i}", "-a", f"Sender {i}")
    time.sleep(0.4)
    n = len(state()["cards"])
    check(n == 5, f"{n} cards are up")
    check(card(title("Many 6")), "the newest card was the one dropped")
    clear()

@test("live")
def pause_holds_cards_but_a_deadline_still_shows():
    ags("notify-pause", "on")
    try:
        quiet = send("Held", "-a", "Planner", "-c", "reminder")
        loud = send("Deadline through pause", "-a", "Companion", "-c", "deadline")
        check(card(loud), "the deadline did not show while paused")
        check(not card(quiet, wait=0.5), "a reminder showed while paused")
        check(state()["held"] == 1, f"{state()['held']} held, expected 1")
    finally:
        ags("notify-pause", "off")
    check(card(quiet), "the held card did not show when the pause ended")
    check(state()["held"] == 0, "cards are still held after the pause ended")
    clear()

@test("live")
def closed_cards_go_to_the_history_and_come_back():
    t = send("Remember me", "-a", "Planner", "-c", "reminder")
    check(card(t), "no card appeared")
    ags("notify-close-all")
    check(gone(t), "close-all left it up")
    check(t in ags("notify-history").splitlines()[0], "the newest history line is not the card just closed")
    check(ags("notify-history-pop") == "shown again", "history-pop had nothing")
    c = card(t)
    check(c, "the card did not come back")
    check(ags("notify-history").count(t) == 1, "showing it again left two copies in the history")
    check(c["level"] == "reminder", f"it came back as {c['level']}")
    clear()

KEPT_FILE = os.path.join(os.environ.get("XDG_STATE_HOME", os.path.join(HOME, ".local/state")), "ags/notifications.json")

@test("live")
def every_notification_is_kept_until_cleared():
    kept = lambda t: any(p["summary"] == t for p in json.loads(read(KEPT_FILE)))
    shown = send("Kept shown", "-a", "Test", "-t", "600")
    check(card(shown), "no card appeared")
    check(kept(shown), "a card still on screen is not in the saved list")
    check(gone(shown, wait=2.5), "the card did not expire")
    check(kept(shown), "an expired card left the saved list")
    ags("notify-pause", "on")
    try:
        held = send("Kept held", "-a", "Test")
        time.sleep(0.3)
        check(kept(held), "a card held by the pause is not in the saved list")
    finally:
        ags("notify-pause", "off")
    clear()
    check(kept(held) and kept(shown), "closing the cards removed them from the saved list")
    check(shown in ags("notify-history") and held in ags("notify-history"), "the history does not list them")
    ags("notify-forget", "Kept shown")
    check(not kept(shown) and kept(held), "forgetting one did not remove exactly that one")

# ── live: nothing a sender says is trusted ───────────────────────────────────
def hinted(name, dest, *args):
    return card(send(name, "-a", "Test", "-h", "string:x-herald-open:" + dest, *args))

@test("live")
def a_senders_text_is_cleaned_and_cut():
    t = title("Clean")
    pace(["-a", "Test"])
    subprocess.run(["notify-send", "-a", "Test", "--", t + "\x07\x1b[31m" + "x" * 400,
                    '<span size="90000" foreground="red">HUGE</span> then ' + "y" * 5000], check=True, timeout=5)
    c = None
    for _ in range(30):   # its title was cut, so it is found by how it starts
        c = next((x for x in state()["cards"] if x["summary"].startswith(t)), None)
        if c:
            break
        time.sleep(0.05)
    check(c, "no card appeared")
    check(len(c["summary"]) <= 120, f"the title is {len(c['summary'])} characters")
    check("\x07" not in c["summary"] and "\x1b" not in c["summary"], "control characters are still in the title")
    check(c["body"].startswith("HUGE then y"), f"markup was not reduced to its words: {c['body'][:40]!r}")
    check(len(c["body"]) <= 600, f"the body is {len(c['body'])} characters")
    clear()

@test("live")
def a_click_only_leads_to_an_allowed_kind_of_place():
    canary = f"/tmp/herald-canary-{os.getpid()}"
    note = f"/tmp/herald-note-{os.getpid()}.txt"
    script = f"/tmp/herald-script-{os.getpid()}.sh"
    for path, text in ((note, "a note\n"), (script, f"#!/bin/sh\ntouch {canary}\n")):
        with open(path, "w") as f:
            f.write(text)
    os.chmod(script, 0o755)
    try:
        good = ["panel:planner", "panel:settings:power", "panel:clerestory", "workspace:3", "workspace:special:notes",
                "https://example.org/a/b?c=1", "file:" + note, "launcher:companion-learn", "launcher:companion-learn:Linear Algebra"]
        bad = [f"touch {canary}", f"sh -c 'touch {canary}'", f"exec:touch {canary}", f"launcher:sh:-c touch {canary}",
               f"launcher:companion-learn:$(touch {canary})", f"launcher:companion-learn:x; touch {canary}",
               f"launcher:companion-learn:`touch {canary}`", "launcher:companion-learn:--help", "launcher:no-such-launcher",
               "file:" + script, "file:/etc/passwd", "file:/usr/bin/sh", "file:relative.txt", "file:/tmp/../etc/passwd",
               "javascript:alert(1)", "https://exa mple.org", "https://example.org/\"; touch x", "ftp://example.org/x",
               "panel:settings:../../x", "panel:shell", "workspace:99", "workspace:special:a;b"]
        for dest in good:
            c = hinted("Place", dest)
            check(c and c["open"] == dest, f"{dest!r} was refused (kept as {c and c['open']!r})")
            clear()
        for dest in bad:
            c = hinted("Bad place", dest)
            check(c, "no card appeared")
            check(c["open"] == "", f"{dest!r} was accepted as a destination")
            check(ags("notify-follow") == "closed", f"a click on {dest!r} did more than close the card")
        time.sleep(0.5)
        check(not os.path.exists(canary), "a sender got a command run")
    finally:
        for path in (canary, note, script):
            if os.path.exists(path):
                os.remove(path)

@test("live")
def a_click_goes_to_the_place_and_closes_the_card():
    t = send("Go", "-a", "Test", "-h", "string:x-herald-open:panel:clerestory")
    check(card(t), "no card appeared")
    check(ags("notify-follow") == "went to Clerestory", "the click did not go to Clerestory")
    check(gone(t), "the card stayed after the click")
    time.sleep(0.3)
    ags("toggle-clerestory")   # it is open now; close it

@test("live")
def senders_that_name_no_place_get_one_from_the_rules():
    for app, want in (("Planner", "panel:planner"), ("Battery", "panel:settings:power"), ("Wi-Fi", "panel:settings:network"),
                      ("Storage", "panel:settings:storage"), ("Companion", "launcher:companion-learn")):
        c = card(send(f"Rule {app}", "-a", app))
        check(c and c["open"] == want, f"{app} leads to {c and c['open']!r}, expected {want}")
        clear()
    c = card(send("No rule", "-a", "Some Program"))
    check(c and c["open"] == "", "a sender with no rule was given a destination")
    clear()

@test("live")
def a_sender_cannot_keep_a_card_up_for_ever_or_add_endless_buttons():
    c = card(send("Forever", "-a", "Test", "-t", "0"))
    check(c and c["stay"] == 600000, f"-t 0 stays {c and c['stay']} ms, expected the 10 minute cap")
    c = card(send("Days", "-a", "Test", "-t", "999999999"))
    check(c and c["stay"] == 600000, f"a huge timeout stays {c and c['stay']} ms")
    c = card(send("Deadline forever", "-a", "Test", "-c", "deadline", "-t", "0"))
    check(c and c["stay"] == 0, "a deadline may stay until closed, but was given a time")
    clear()
    t, p = waiting("Buttons", "-a", "Test", *[x for i in range(8) for x in ("-A", f"b{i}=Button {i} " + "z" * 60)])
    c = card(t)
    check(c and len(c["actions"]) == 3, f"{c and len(c['actions'])} buttons are on the card")
    clear()
    p.communicate(timeout=5)

@test("live")
def a_sender_cannot_have_any_file_played_as_its_sound():
    was = state()["sounds"]
    try:
        ags("notify-sounds", "on")
        time.sleep(1.3)
        c = card(send("Own sound", "-a", "Test", "-h", "string:sound-file:/tmp/not-a-system-sound.oga"))
        check(c and c["sound"].endswith(("message.oga", state()["chant"]["normal"])), f"played {c and c['sound']!r}")
        clear()
    finally:
        ags("notify-sounds", "on" if was else "off")

@test("live")
def a_flood_from_one_sender_is_dropped_and_reported():
    lim = state()["limits"]
    app = f"Flooder {MARK}"
    time.sleep(lim["window"] + 0.5)   # start from a quiet window
    for i in range(lim["perApp"] + 12):
        subprocess.run(["notify-send", "-a", app, "--", title(f"Flood {i}"), "spam"], check=True, timeout=5)
    time.sleep(0.5)
    kept = [l for l in ags("notify-history").splitlines() if app in l]
    check(len(kept) == lim["perApp"], f"{len(kept)} of the flood were kept, the limit is {lim['perApp']}")
    check(len(state()["cards"]) <= 5, "the flood filled the screen")
    clear()
    time.sleep(lim["window"] + 1.5)
    notice = [l for l in ags("notify-history").splitlines() if "Notifications held back" in l and app in l]
    check(notice and "12 were not shown" in notice[0], f"no notice of the 12 dropped: {notice}")
    ags("notify-close-all")
    ags("notify-forget", "Notifications held back")

@test("live")
def cards_follow_the_theme_when_settings_say_so():
    current = read(os.path.join(HOME, ".config/themes/.current")).strip()
    want = json.loads(read(os.path.join(HOME, f".config/themes/{current}.json"))).get("look", {}).get("notifications", "stained")
    was = state()["look"]   # Settings may have picked one look whatever the theme
    try:
        ags("notify-look", "theme")
        c = card(send("Look", "-a", "Test"))
        check(c, "no card appeared")
        check(c["look"] == want, f"theme {current} asks for {want}, the card is {c['look']}")
    finally:
        ags("notify-look", was)
    clear()

@test("live")
def settings_can_pick_a_look_whatever_the_theme():
    was = state()["look"]
    try:
        for look in ("stained", "kitt"):
            check(ags("notify-look", look) == f"notification look: {look}", f"could not set {look}")
            c = card(send(f"Look {look}", "-a", "Test"))
            check(c and c["look"] == look, f"asked for {look}, the card is {c and c['look']}")
            clear()
        ags("notify-look", "stained")
        t = send("Look switch", "-a", "Test")
        check(card(t)["look"] == "stained", "the card did not start as stained")
        ags("notify-look", "kitt")
        check(card(t)["look"] == "kitt", "a card already up was not redrawn in the new look")
        clear()
    finally:
        ags("notify-look", was)

@test("live")
def cards_stay_one_size_whatever_they_say():
    long = "This body goes on and on, far past what one card can hold. " * 6
    stay = ("-t", "60000")   # pacing under the flood limit can take longer than a card's usual stay
    titles = [send("Size short", "-a", "Test", *stay, body="one line"), send("Size long", "-a", "Test", *stay, body=long)]
    t, p = waiting("Size buttons", "-a", "Test", *stay, "-A", "a=Open", "-A", "b=Later", body=long)
    titles.append(t)
    time.sleep(0.8)
    heights = {c["summary"]: c["height"] for c in state()["cards"] if c["summary"] in titles}
    clear()
    p.wait(timeout=5)
    check(len(heights) == 3, f"expected three cards up, saw {sorted(heights)}")
    check(len(set(heights.values())) == 1, f"cards differ in height: {heights}")

@test("live")
def sounds_follow_the_level_and_the_switch():
    was = state()["sounds"]
    stock = {"normal": "message.oga", "reminder": "complete.oga", "deadline": "dialog-warning.oga"}
    chant = {k: (stock[k] if v == "system" else v) for k, v in state()["chant"].items()}   # as picked in Settings
    try:
        ags("notify-sounds", "on")
        for level, args in (("normal", []), ("reminder", ["-c", "reminder"]), ("deadline", ["-c", "deadline"])):
            time.sleep(1.3)   # sounds never pile up: one at most every 1.2 s
            c = card(send(f"Sound {level}", "-a", "Test", *args))
            want = (chant if c and c["look"] == "stained" else stock)[level]   # stained glass sings, K.I.T.T. beeps
            check(c and c["sound"].endswith(want), f"{level} played {c and c['sound']!r}, expected {want}")
            clear()
        c = card(send("Sound low", "-a", "Test", "-u", "low"))
        check(c and c["sound"] == "", f"a low card played {c and c['sound']!r}")
        c = card(send("Sound suppressed", "-a", "Test", "-h", "boolean:suppress-sound:true"))
        check(c and c["sound"] == "", "a sender that asked for silence was played a sound")
        clear()
        ags("notify-sounds", "off")
        c = card(send("Sound off", "-a", "Test", "-c", "deadline"))
        check(c and c["sound"] == "", f"sounds are off but {c and c['sound']!r} played")
        clear()
    finally:
        ags("notify-sounds", "on" if was else "off")

@test("live")
def clerestory_opens_and_closes():
    check(ags("toggle-clerestory") == "clerestory toggled", "the command is missing")
    time.sleep(1.0 if SLOW else 0.3)
    ags("toggle-clerestory")


# ── run ──────────────────────────────────────────────────────────────────────
def main():
    only = sys.argv[sys.argv.index("-k") + 1] if "-k" in sys.argv else ""
    name = daemon()
    live = name == "notifd"
    was_paused = False
    if live:
        was_paused = state()["paused"]
        ags("notify-pause", "off")
        ags("notify-close-all")
        time.sleep(state()["limits"]["window"] + 0.5)   # a run just before this one must not count against it
    else:
        print(f"Notifications are answered by {name or 'nothing'}, not by AGS: the live tests are skipped.\n")
    try:
        for label, kind, fn in TESTS:
            if only and only.lower() not in label.lower():
                continue
            if kind == "live" and not live:
                results.append((label, "skip", "AGS is not the notification daemon"))
                continue
            try:
                note = fn()
                results.append((label, "skip", note[6:]) if isinstance(note, str) and note.startswith("skip: ") else (label, "pass", ""))
            except Fail as e:
                results.append((label, "fail", str(e)))
            except Exception as e:   # a broken test or a dead daemon is a failure, never a pass
                results.append((label, "fail", f"{type(e).__name__}: {e}"))
    finally:
        if live:
            ags("notify-close-all")
            time.sleep(0.2)
            ags("notify-forget", MARK)   # the test cards do not stay in the history
            ags("notify-pause", "on" if was_paused else "off")
    for label, verdict, detail in results:
        print(f"{verdict.upper():5} {label}" + (f"\n      {detail}" if detail and verdict != "pass" else ""))
    count = lambda v: sum(1 for r in results if r[1] == v)
    print(f"\n{count('pass')} passed, {count('fail')} failed, {count('skip')} skipped")
    return 1 if count("fail") else 0


if __name__ == "__main__":
    sys.exit(main())
