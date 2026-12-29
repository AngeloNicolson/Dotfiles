import app from "ags/gtk3/app"
import { createState } from "ags"
import { createRoot } from "gnim"
import {
  toggleBar,
  toggleDestination, toggleGalaxy, togglePeriodicTable, toggleDisplays, toggleBluetoothWindow, toggleWallpapers, toggleSettings,
  barStyle, setBarStyle, BAR_STYLES, frameConfig, setFrameConfig, BAR_LOOKS, type BarStyle, deskClock, setDeskClock,
  shieldPanel, setShieldPanel, togglePlanner, galaxyVisible,
  notifyConfig, setNotifyConfig, NOTIFY_LOOKS,
  CHANT_LEVELS, NOTIFY_SIZES,
  liveOffOnBattery, setLiveOffOnBattery, keyCast, setKeyCast, pointerMode, setPointerMode, POINTER_MODES, POINTER_OPTION, type PointerMode,
} from "./state"
import { initTheme, reapplyCss } from "./theme"
import GLib from "gi://GLib"
import { recomputeScale, uFor, withU, trackWindowScale, refreshWindowScales } from "./scale"
import * as compositor from "./compositor"
import FrameBar, { railLook } from "./components/FrameBar"
import { startDeskClock } from "./deskClock"
import { currentTheme } from "./components/ThemeSelector"
import { glassGrey, glassGothic } from "./glassTone"
import ShieldBar from "./components/ShieldBar"
import NanosuitBar from "./components/NanosuitBar"
import PlannerWindow from "./components/PlannerWindow"
import { startTaskNotifier } from "./components/Planner"
import DestinationWindow from "./components/DestinationWindow"
import GalaxyWindow from "./components/GalaxyWindow"
import { galaxyFocus } from "./components/GalaxyOverlay"
import { startPowerAuto } from "./powerAuto"
import { watchLiveWallpaperPower } from "./components/WallpaperLibrary"
import PeriodicTableWindow from "./components/PeriodicTableWindow"
import KeyCastWindow, { keyCastScript } from "./components/KeyCast"
import BreakPopupWindow from "./components/BreakPopupWindow"
import NotificationsWindow, {
  startNotifications, notifyPaused, setNotifyPaused, closeNewest, closeAll, notifyEntrance, historyText, historyPop, toggleCenter,
  listJson, invokeAction, forgetMatching, followNewest, chantChoices,
} from "./components/Notifications"
import NotificationCenterWindow from "./components/NotificationCenter"
import WorkspaceOsdWindow from "./components/WorkspaceOsd"
import DisplayLayoutWindow from "./components/DisplayLayout"
import BluetoothWindow from "./components/BluetoothWindow"
import WallpaperCarouselWindow from "./components/WallpaperCarousel"
import SettingsWindow, { openStorageDrive, openDisplayTab } from "./components/SettingsWindow"
import CommandBarWindow, { toggleCmdline, connectRegistry } from "./components/CommandBar"
import { toggleHwMute, stepHwVolume } from "./components/AudioEQ"
import { switchTheme } from "./components/ThemeSelector"
import { toggleVerse } from "./components/VerseScreen"

// `ags request <cmd> [args...]` handlers. Adding a command = adding an entry;
// `ags request help` lists them all.
const commands: Record<string, (args: string[]) => string> = {
  "toggle-bar": () => {
    toggleBar()
    return "toggled"
  },
  "toggle-destination": () => {
    toggleDestination()
    return "destination toggled"
  },
  "toggle-galaxy": () => {
    toggleGalaxy()
    return "galaxy toggled"
  },
  "toggle-periodic-table": () => {
    togglePeriodicTable()
    return "periodic table toggled"
  },
  "toggle-displays": () => {
    toggleDisplays()
    return "displays toggled"
  },
  "toggle-bluetooth": () => {
    toggleBluetoothWindow()
    return "bluetooth toggled"
  },
  "toggle-wallpapers": () => {
    toggleWallpapers()
    return "wallpapers toggled"
  },
  "toggle-settings": ([page, drive]) => {
    toggleSettings(page)
    if (page === "storage" && drive) openStorageDrive(drive)
    if (page === "display" && drive) openDisplayTab(drive)
    return page ? `settings: ${page}${drive ? " " + drive : ""}` : "settings toggled"
  },
  "bar-style": ([style]) => {
    if (!style) return `bar style: ${barStyle.get()} (options: ${BAR_STYLES.join(", ")})`
    if (!BAR_STYLES.includes(style as BarStyle)) return `unknown style: ${style} (options: ${BAR_STYLES.join(", ")})`
    setBarStyle(style as BarStyle)
    return `bar style set to ${style}`
  },
  "bar-look": ([look]) => {
    if (look && !BAR_LOOKS.includes(look as any)) return `usage: bar-look [${BAR_LOOKS.join("|")}]`
    if (look) setFrameConfig({ look: look as any })
    return `bar look: ${frameConfig.get().look}${frameConfig.get().look === "theme" ? ` (${railLook()})` : ""}`
  },
  "desk-clock": ([arg]) => {
    if (arg && !["on", "off"].includes(arg)) return "usage: desk-clock [on|off]"
    if (arg) setDeskClock(arg === "on")
    return `desk clock: ${deskClock.get() ? "on" : "off"}`
  },
  "shield-panel": ([panel]) => {
    const panels = ["media", "calendar", "controls"]
    if (panel && !panels.includes(panel)) return `usage: shield-panel [${panels.join("|")}]`
    const next = panel ?? "media"
    setShieldPanel(shieldPanel.get() === next ? null : next as any)
    return `shield panel: ${shieldPanel.get() ?? "closed"}`
  },
  "toggle-planner": () => {
    togglePlanner()
    return "planner toggled"
  },
  "galaxy-focus": ([planet, moon]) => {
    if (!planet) return "usage: galaxy-focus <planet> [moon]"
    if (!galaxyVisible.get()) toggleGalaxy()
    // Opening resets the overlay to the system view, so focus once it is up.
    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
      galaxyFocus(planet.toLowerCase(), moon?.toLowerCase())
      return GLib.SOURCE_REMOVE
    })
    return `galaxy focus: ${planet}${moon ? ` / ${moon}` : ""}`
  },
  "theme": ([themeName]) => {
    if (!themeName) return "usage: theme <name>"
    switchTheme(themeName)   // the same path as the Settings picker
    return `theme set to ${themeName}`
  },
  // Volume keys (hyprland.lua) come through here so they act on the selected
  // hardware sink, not on @DEFAULT_AUDIO_SINK@ (the EQ filter node while the
  // EQ is on - muting that silenced playback and WirePlumber persisted it).
  "audio-mute": () => { toggleHwMute(); return "audio: mute toggled" },
  "audio-up": () => { stepHwVolume(0.05); return "audio: +5%" },
  "audio-down": () => { stepHwVolume(-0.05); return "audio: -5%" },
  // Notifications (components/Notifications.tsx): what dunstctl did.
  "toggle-clerestory": () => { toggleCenter(); return "clerestory toggled" },   // the notification centre (SUPER+U)
  "notify-pause": ([arg]) => {
    if (arg && !["on", "off", "toggle"].includes(arg)) return "usage: notify-pause [on|off|toggle]"
    if (arg) setNotifyPaused(arg === "toggle" ? !notifyPaused.get() : arg === "on")
    return `notifications ${notifyPaused.get() ? "paused" : "showing"}`
  },
  "verse": () => toggleVerse(),   // verse of the day screen (SUPER+V); only if the installer was answered Y
  "notify-entrance": ([name]) => notifyEntrance(name),   // force how stained cards arrive, to try one (not kept over a restart)
  "notify-close": () => (closeNewest() ? "closed" : "nothing to close"),
  "notify-close-all": () => `closed ${closeAll()}`,
  "notify-look": ([look]) => {
    if (look && !NOTIFY_LOOKS.includes(look as any)) return `usage: notify-look [${NOTIFY_LOOKS.join("|")}]`
    if (look) setNotifyConfig({ look: look as any })
    return `notification look: ${notifyConfig.get().look}`
  },
  "notify-sounds": ([arg]) => {
    if (arg && !["on", "off"].includes(arg)) return "usage: notify-sounds [on|off]"
    if (arg) setNotifyConfig({ sounds: arg === "on" })
    return `notification sounds ${notifyConfig.get().sounds ? "on" : "off"}`
  },
  // How loud the sounds are, as a percentage: notify-volume 60
  "notify-volume": ([arg]) => {
    if (arg && !/^\d{1,3}$/.test(arg)) return "usage: notify-volume [0-100]"
    if (arg) setNotifyConfig({ volume: Math.min(100, Number(arg)) / 100 })
    return `notification volume ${Math.round(notifyConfig.get().volume * 100)}%`
  },
  // The clip a look plays for a level: notify-chant reminder regnat-vivus.oga (stained glass),
  // notify-kitt deadline kitt-scanner-3.oga (K.I.T.T.). "system" is the system's own sound.
  ...Object.fromEntries((["chant", "kitt"] as const).map((which) => [`notify-${which}`, ([level, name]: string[]) => {
    if (level && !CHANT_LEVELS.includes(level as any)) return `usage: notify-${which} [${CHANT_LEVELS.join("|")}] [${chantChoices().join("|")}]`
    if (level && name) {
      if (!chantChoices().includes(name)) return `no such clip: ${name} (${chantChoices().join(", ")})`
      setNotifyConfig({ [which]: { ...notifyConfig.get()[which], [level]: name } })
    }
    return JSON.stringify(notifyConfig.get()[which])
  }])),
  // How large the cards are, as a multiple of the screen's own size for them: notify-size 1.25
  "notify-size": ([s]) => {
    if (s) setNotifyConfig({ size: Number(s) })
    return `card size: ${notifyConfig.get().size} (${NOTIFY_SIZES.map(([n, label]) => `${n} ${label}`).join(", ")})`
  },
  "notify-list": () => listJson(),
  "notify-invoke": ([action]) => (!action ? "usage: notify-invoke <action>" : invokeAction(action) ? "invoked" : "no card has that action"),
  "notify-history": () => historyText(),
  "notify-follow": () => followNewest(),   // left-clicks the newest card
  "notify-forget": ([text]) => (text ? `forgot ${forgetMatching(text)}` : "usage: notify-forget <text in the title>"),
  "notify-history-pop": () => (historyPop() ? "shown again" : "no closed notifications"),
  // Opens the `:` command bar. It runs commands from this table; its `:!`
  // shell runner is keyboard-only and deliberately not exposed here.
  "cmdline": () => { toggleCmdline(); return "cmdline toggled" },
  // Live wallpapers off while on battery: live-on-battery [off|on] (off = the rule is on)
  "live-on-battery": ([arg]) => {
    if (arg === "off" || arg === "on") setLiveOffOnBattery(arg === "off")
    else if (arg) return "usage: live-on-battery [off|on]"
    return liveOffOnBattery.get() ? "live wallpapers stop on battery" : "live wallpapers keep running on battery"
  },
  // Key presses shown on screen: keycast [on|off|toggle|scripted]. Scripted =
  // the keyboard is not listened to; only keycast-key / keycast-type show.
  "keycast": ([arg]) => {
    if (arg === "on" || arg === "off") { keyCastScript.scripted(false); setKeyCast(arg === "on") }
    else if (arg === "toggle") { keyCastScript.scripted(false); setKeyCast(!keyCast.get()) }
    else if (arg === "scripted") { keyCastScript.scripted(true); setKeyCast(true) }
    else if (arg) return "usage: keycast [on|off|toggle|scripted]"
    return !keyCast.get() ? "key presses are not shown" : keyCastScript.isScripted() ? "scripted: only keycast-key / keycast-type are shown" : "key presses are shown on screen"
  },
  "keycast-key": ([chord]) => { if (!chord) return "usage: keycast-key SUPER+T"; keyCastScript.key(chord); return "ok" },
  "keycast-type": (args) => { keyCastScript.type(args.join(" ")); return "ok" },
  // Who draws the mouse pointer: pointer [auto|hardware|software]
  "pointer": ([arg]) => {
    if (arg && !POINTER_MODES.includes(arg as PointerMode)) return "usage: pointer [auto|hardware|software]"
    if (arg) setPointerMode(arg as PointerMode)
    return `pointer: ${pointerMode.get()}`
  },
  "help": () => `commands: ${Object.keys(commands).sort().join(", ")}`,
}
connectRegistry(
  ([cmd, ...args]) => (commands[cmd] ? commands[cmd](args) : `unknown command: ${cmd}`),
  () => Object.keys(commands).filter((c) => c !== "cmdline"),
)

app.start({
  requestHandler(request: string[], response: (res: string) => void) {
    const [cmd, ...args] = request
    if (!cmd) {
      response("no command provided")
      return
    }
    const handler = commands[cmd]
    response(handler ? handler(args) : `unknown command: ${cmd} (try: help)`)
  },
  main() {
    initTheme()
    startPowerAuto()   // unplugged → Power Saver + GPU ECO, plugged in → restore
    watchLiveWallpaperPower()   // live wallpapers stop on battery (Settings → Power)
    // The pointer choice lives here, not in the Hyprland config: put it back at login.
    if (pointerMode.get() !== "auto") compositor.hyprSetPointer(POINTER_OPTION[pointerMode.get()]).catch(() => {})
    pointerMode.subscribe(() => { compositor.hyprSetPointer(POINTER_OPTION[pointerMode.get()]).catch(() => {}) })
    startTaskNotifier()   // planner "Up next" notifications, UI or not

    // GDK index of the focused monitor - overlays bind to this so they always
    // appear on the screen the user is looking at, not a hardcoded monitor 0.
    const [overlayMonitor, setOverlayMonitor] = createState(0)
    const updateOverlayMonitor = () => {
      const focused = compositor.getFocusedMonitor()
      if (focused) setOverlayMonitor(compositor.gdkIndexFor(focused))
    }
    // After a screen is disabled/unplugged the overlays stay bound to the dead
    // output (the bars are rebuilt, overlays are not). If the focused screen
    // keeps the same GDK index the state doesn't change, so nothing re-binds
    // and every overlay silently fails to show. Nudge through -1 (= no
    // monitor) so each window re-binds to the live GdkMonitor.
    const rebindOverlays = () => {
      setOverlayMonitor(-1)
      updateOverlayMonitor()
      if (overlayMonitor.get() < 0) setOverlayMonitor(0)
    }

    // Recompute the display scale (U) from the focused monitor and re-apply the
    // rescaled stylesheet if it changed.
    // Monitors changed: the base factor and/or the set of per-monitor sizes
    // may have changed, so rebuild the stylesheet and re-tag windows.
    const updateScale = () => {
      recomputeScale()
      reapplyCss()
      refreshWindowScales()
    }

    // Per monitor (by stable name): the bar style's windows (frame band + rail,
    // or the shield bar), shown on every monitor.
    const bars: Map<string, any[]> = new Map()
    let disposeBars: (() => void) | null = null
    const railNow = () => `${railLook()} ${glassGrey()} ${glassGothic()}`
    let railShown = railNow()    // the rail look, and its glass, the bars were built with

    // Sync bars with current monitors and the chosen bar style
    const syncBars = () => {
      // Destroy all existing bars and recreate them
      // GDK monitor indices can shift when monitors are added/removed.
      // Release bindings first, while their widgets still exist.
      disposeBars?.()
      disposeBars = null
      bars.forEach((wins) => wins.forEach((w) => w.destroy()))
      bars.clear()

      const style = barStyle.get()
      railShown = railNow()
      // Create bars for all current monitors, in a fresh scope so their
      // bindings are released on the next rebuild.
      createRoot((dispose) => { disposeBars = dispose; compositor.getMonitors().forEach((mon) => {
        const gdkIndex = compositor.gdkIndexFor(mon)
        console.log(`Creating ${style} bar for monitor: ${mon.name} (gdk index: ${gdkIndex})`)
        // Built with this monitor's factor (JS px values) and tagged so the
        // stylesheet's per-size copy applies to it.
        const wins = withU(uFor(mon), () =>
          style === "frame" ? FrameBar(gdkIndex) : style === "nanosuit" ? NanosuitBar(gdkIndex) : ShieldBar(gdkIndex))
        wins.forEach((w) => trackWindowScale(w))
        bars.set(mon.name, wins)
      }) })

      console.log(`Active bars: ${Array.from(bars.keys()).join(", ")}`)
    }

    // FRAME's compass runs vertically, so workspaces slide up/down there;
    // SHIELD's runs sideways.
    const applySlide = () => compositor.setWorkspaceSlide(barStyle.get() === "frame")
    compositor.onConfigReloaded(applySlide)

    // Bar Studio changes land live.
    barStyle.subscribe(() => { syncBars(); applySlide() })
    startDeskClock()   // the day and time on the live wallpaper
    frameConfig.subscribe(() => {
      if (barStyle.get() === "frame") syncBars()
    })
    // The rail's look can come from the colour theme (look.bar).
    currentTheme.subscribe(() => {
      if (barStyle.get() !== "frame" || railNow() === railShown) return
      syncBars()
    })

    // Windows are matched to GDK monitors by origin, and GDK's geometry lags
    // the compositor event (and no event fires at all when a screen only
    // moves, e.g. leaving mirror mode). A second pass once things settle stops
    // windows keeping another screen's size class.
    let settleTimer = 0
    const monitorsChanged = () => {
      console.log("Monitor layout changed")
      syncBars()
      updateScale()
      rebindOverlays()
    }
    compositor.onMonitorsChanged(() => {
      monitorsChanged()
      if (settleTimer) GLib.source_remove(settleTimer)
      settleTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
        settleTimer = 0
        monitorsChanged()
        return GLib.SOURCE_REMOVE
      })
    })

    compositor.onFocusChanged(() => updateOverlayMonitor())

    // Initial setup
    // Recompute U from the now-ready focused monitor before anything is built.
    // initTheme() above ran at import-time U (which falls back to 1 if the
    // monitor dims weren't populated yet); without this, a single-monitor machine
    // that just boots never fires monitor-added/focus events, so U would stay 1 and
    // the whole UI would render at full baseline size (too large on smaller screens).
    updateScale()
    syncBars()
    applySlide()
    updateOverlayMonitor()

    // Overlay windows follow the focused monitor (reactive index) instead of
    // being pinned to monitor 0.
    // Every overlay follows a monitor; keep its size class in sync with it.
    trackWindowScale(DestinationWindow(overlayMonitor))
    trackWindowScale(GalaxyWindow(overlayMonitor))
    trackWindowScale(PeriodicTableWindow(overlayMonitor))
    KeyCastWindow(overlayMonitor)
    trackWindowScale(BreakPopupWindow(overlayMonitor))
    startNotifications()   // AGS is the notification daemon; dunst is the fallback when it is down
    trackWindowScale(NotificationsWindow(overlayMonitor))
    trackWindowScale(NotificationCenterWindow(overlayMonitor))
    trackWindowScale(WorkspaceOsdWindow(overlayMonitor))
    trackWindowScale(DisplayLayoutWindow(overlayMonitor))
    trackWindowScale(BluetoothWindow(overlayMonitor))
    trackWindowScale(WallpaperCarouselWindow(overlayMonitor))
    trackWindowScale(SettingsWindow(overlayMonitor))
    trackWindowScale(PlannerWindow(overlayMonitor))
    trackWindowScale(CommandBarWindow(overlayMonitor))
  },
})
