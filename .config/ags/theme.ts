import { readFile, writeFile } from "ags/file"
import { execAsync } from "ags/process"
import app from "ags/gtk3/app"
import GLib from "gi://GLib"
import { scaleCss, scopedCss, extraFactors } from "./scale"
import { hyprEval, hyprSetCursor } from "./compositor"

const THEME_DIR = GLib.get_home_dir() + "/.config/themes"

export interface ThemeColors {
  bg: string
  bg_dark: string
  bg_light: string
  bg_lighter: string
  fg: string
  fg_dim: string
  fg_bright: string
  accent: string
  red: string
  red_bright: string
  green: string
  green_bright: string
  yellow: string
  yellow_bright: string
  blue: string
  blue_bright: string
  magenta: string
  magenta_bright: string
  cyan: string
  cyan_bright: string
  gray: string
}

export interface Theme {
  name: string
  displayName: string
  colors: ThemeColors
  gtk: {
    theme: string
    iconTheme: string
    cursorTheme: string
    colorScheme: string
  }
  hyprland: {
    borderRadius: number
    gapsIn: number
    gapsOut: number
    borderSize: number
  }
  // Optional compositor "feel" (kit theme uses it). Themes without it get
  // DEFAULT_LOOK, which matches hypr/theme.lua + foot.ini's stock values.
  look?: ThemeLook
}

export interface ThemeLook {
  opacity?: number          // every window (fullscreen stays 1.0); foot uses terminalAlpha instead
  terminalAlpha?: number    // foot alpha (foot must be <1 itself for Hyprland ≥0.56 blur)
  dimInactive?: number      // 0 = off
  blur?: { size: number, passes: number, vibrancy: number }
  shadow?: { range: number, renderPower: number }
  panelAlpha?: number       // FRAME bar alpha; defaults to terminalAlpha*opacity
  // Selection/active colour for the glass popups (selected nav item, active
  // toggles, command-bar badge, focus ring). A palette key ("red") or a hex.
  highlight?: string
  highlightFg?: string      // text on a solid highlight; palette key or hex (default bg_dark)
  notifications?: "stained" | "kitt" | "sigil"   // how notification cards are drawn (notifyArt.ts; default stained)
  bar?: "glass" | "lancet" | "dash" | "sigil" | "compass"   // how the FRAME rail is drawn (railArt.ts; default glass)
  tracery?: "gothic" | "sigil"   // gothic: the glass cut as a Gothic window, quatrefoils, blackletter; sigil: gold foil and fine rings (glassTone.ts, leviArt.ts)
  stain?: "grey"            // stained glass (lancet rail, notification cards) without colour, red kept (glassTone.ts)
  glass?: GlassLook
}

// Frosted-glass popups. The panel is `tint` mixed into bg_dark by `frost`, at
// `alpha` opacity; it must stay >= 0.2 (Hyprland's ignore_alpha) to be blurred,
// and `dim` (the screen behind) must stay < 0.2 so only the panel frosts.
export interface GlassLook {
  tint?: string             // palette key or hex mixed in for the frost (default fg_bright)
  frost?: number            // 0..1 how much tint (default 0.16)
  alpha?: number            // panel opacity (default 0.5)
  card?: number             // inner card alpha of the tint (default 0.07)
  dim?: number              // screen dim behind popups (default 0.45; >= 0.2 blurs the whole screen, < 0.2 keeps it sharp)
  // alpha / border default to 0: no panel behind the cards (floating look)
  divider?: number          // row divider alpha of the tint (default 0.08)
  border?: number           // panel outline alpha of fg_bright, 2px (default 0.75; 0 = none)
  line?: number             // card outline alpha of fg_bright, 1px (default 0.18; 0 = none)
  focus?: number            // focused card's 1px border, alpha of fg_bright (default 0.9)
  radius?: { panel?: number, card?: number, control?: number }   // px corners (16 / 10 / 8)
}

// Defaults = the approved mockup (dark glass, whole screen frosted behind,
// 2px panel outline, faint 1px card outlines).
// "Zen garden" frosted windows: no parent panel (alpha/border 0); each card is
// its own light frosted pane (card alpha >= 0.2, so Hyprland blurs just the
// card) over a sharp, gently dimmed desktop (dim < 0.2 is not blurred).
// `focus` = the focused card's thin white border.
const DEFAULT_GLASS = { tint: "fg_bright", frost: 0.14, alpha: 0, card: 0.52, dim: 0.14, divider: 0.07, border: 0, line: 0.12, focus: 0.9 }
const DEFAULT_RADIUS = { panel: 20, card: 16, control: 10 }   // zen: soft corners

// Shape tokens. STATIC_CSS writes a default followed by a tag, e.g.
// `border-radius: 16px /*@panel-radius*/;` - the theme's value replaces the
// default, and an untouched default still parses if a token is unknown.
function applyShape(css: string, look?: ThemeLook): string {
  const r = { ...DEFAULT_RADIUS, ...(look?.glass?.radius ?? {}) }
  const map: Record<string, number> = { "panel-radius": r.panel, "card-radius": r.card, "control-radius": r.control }
  return css.replace(/(\d+(?:\.\d+)?)px \/\*@([a-z-]+)\*\//g, (m, _n, tok) => tok in map ? `${map[tok]}px` : m)
}

const DEFAULT_LOOK: Required<ThemeLook> = {
  opacity: 1,
  terminalAlpha: 0.75,
  dimInactive: 0.15,
  blur: { size: 6, passes: 3, vibrancy: 0.15 },
  shadow: { range: 4, renderPower: 3 },
  panelAlpha: 1,
}

// Hyprland Lua for a theme's layout + look. Applied live via `hyprctl eval`
// and also written to hypr/custom/theme.lua (loaded at startup) so the theme
// survives a login. The opacity rules are kept in _G so switching themes can
// switch them off again.
function themeHyprLua(t: Theme): string {
  const L = { ...DEFAULT_LOOK, ...(t.look ?? {}) }
  const h = t.hyprland
  const border = stripHash(t.colors.bg_dark)
  const lines = [
    "-- Generated by the AGS theme switcher (theme.ts) - overwritten on every theme change.",
    `-- Theme: ${t.name}`,
    "if _G.__theme_opacity then _G.__theme_opacity:set_enabled(false); _G.__theme_opacity = nil end",
    "if _G.__theme_opacity_keep then _G.__theme_opacity_keep:set_enabled(false); _G.__theme_opacity_keep = nil end",
    "if _G.__theme_opacity_fs then _G.__theme_opacity_fs:set_enabled(false); _G.__theme_opacity_fs = nil end",
    "hl.config({",
    `  general = { gaps_in = ${h.gapsIn}, gaps_out = ${h.gapsOut}, border_size = ${h.borderSize},`,
    `    col = { active_border = "rgb(${border})", inactive_border = "rgb(${border})" } },`,
    `  decoration = { rounding = ${h.borderRadius},`,
    `    dim_inactive = ${L.dimInactive > 0}, dim_strength = ${L.dimInactive || 0.15},`,
    `    blur = { enabled = true, size = ${L.blur.size}, passes = ${L.blur.passes}, vibrancy = ${L.blur.vibrancy} },`,
    `    shadow = { enabled = true, range = ${L.shadow.range}, render_power = ${L.shadow.renderPower} } },`,
    "})",
  ]
  if (L.opacity < 1) {
    lines.push(
      `_G.__theme_opacity = hl.window_rule({ name = "theme-opacity", match = { class = ".*" }, opacity = "${L.opacity} override" })`,
      `_G.__theme_opacity_fs = hl.window_rule({ name = "theme-opacity-fullscreen", match = { class = ".*", fullscreen_state_internal = 2 }, opacity = "1.0 override" })`,
    )
  }
  return lines.join("\n") + "\n"
}

// Helper to strip # from hex colors
function stripHash(color: string): string {
  return color.replace("#", "")
}

export function loadTheme(themeName: string): Theme | null {
  try {
    const content = readFile(`${THEME_DIR}/${themeName}.json`)
    if (!content) return null
    return JSON.parse(content) as Theme
  } catch (e) {
    print(`Error loading theme ${themeName}: ${e}`)
    return null
  }
}

// Periodic table category colours (PeriodicTable.tsx) - one palette colour per
// category, so the table follows the theme.
const PT_CATEGORIES: Record<string, string> = {
  alkali: "red", alkaline: "yellow", transition: "blue", post: "cyan",
  metalloid: "green_bright", nonmetal: "fg_bright", halogen: "yellow_bright",
  noble: "magenta", lanthanide: "cyan_bright", actinide: "red_bright", unknown: "gray",
}
const PT_CATEGORY_CSS = Object.entries(PT_CATEGORIES).map(([k, c]) => `
    #pt-cell.${k}, #pt-tile.${k}, #pt-fslot.${k} { background: alpha(@${c}, 0.12); border-color: alpha(@${c}, 0.55); }
    #pt-cell.${k} #pt-sym, #pt-tile.${k} #pt-tile-sym, #pt-fslot.${k} label, #pt-detail-cat.${k} { color: @${c}; }
    #pt-cell.${k}:hover, #pt-cell.${k}.active { background: @${c}; border-color: @${c}; }
    #pt-swatch.${k} { background: @${c}; }`).join("")

// The structural stylesheet is static - every color is a GTK named color
// (@bg, @accent, ...) resolved by the @define-color header that generateCSS()
// prepends from the active theme. Swapping themes only swaps that header.
const STATIC_CSS = `
    /* === STAR WARS TERMINAL THEME === */

    /* Glass - one look for every popup (settings, command bar, flyouts, break
       popup, periodic table). Tune here; Hyprland blurs behind these layers
       (rules.lua). Mockup: the glass/app.html prototype, 2026-12-14. */
    /* @glass_* and @highlight(_fg) are defined per theme by glassColors()
       (theme JSON look.glass / look.highlight). Frosted and borderless. */

    * {
      font-family: "JetBrainsMono Nerd Font", "CaskaydiaCove Nerd Font", monospace;
      text-shadow: none;
      -gtk-icon-shadow: none;
    }

    window {
      background: transparent;
    }

    /* Reset default button styles */
    button {
      background: transparent;
      border: none;
      box-shadow: none;
      outline: none;
    }

    /* Reset scrollable styles */
    scrolledwindow,
    scrollable {
      background: transparent;
      border: none;
      box-shadow: none;
      outline: none;
    }
    scrolledwindow frame,
    scrolledwindow viewport,
    scrollable frame,
    scrollable viewport {
      background: transparent;
      border: none;
      box-shadow: none;
    }
    scrollbar {
      opacity: 0;
      min-width: 0;
      min-height: 0;
    }

    /* Typography - terminal style */
    #title {
      color: @cyan;
      font-size: 16px;
      font-weight: 700;
      letter-spacing: 2px;
    }
    #subtitle {
      color: @gray;
      font-size: 11px;
      font-weight: 400;
      letter-spacing: 1px;
    }
    /* ============ PLANNER (PlannerWindow popup) - glass, like Settings ============ */
    #planner-page { padding: 16px; background: transparent; }
    #planner-header { margin-bottom: 12px; }
    /* Calendar / Pomodoro pills */
    #planner-inner-tabs > * { margin-right: 8px; }
    #planner-inner-tabs > *:last-child { margin-right: 0; }
    #planner-inner-tab {
      background: alpha(@fg_bright, 0.03);
      border: 1px solid @glass_line;
      border-radius: 10px /*@control-radius*/;
      padding: 7px 0;
    }
    #planner-inner-tab:hover { border-color: alpha(@fg_bright, 0.6); }
    #planner-inner-tab.active { background: @highlight; border-color: @highlight; }
    #planner-inner-tab label { font-size: 13px; color: @fg; }
    #planner-inner-tab.active label { color: @highlight_fg; }
    /* date row: a small glass card with ‹ › */
    #planner-date-nav {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 16px /*@card-radius*/;
      padding: 8px 10px;
      margin-bottom: 12px;
    }
    #planner-nav-btn, #planner-sync-btn, #planner-info-btn, #planner-reload-btn {
      background: alpha(@fg_bright, 0.03);
      border: 1px solid @glass_line;
      border-radius: 10px /*@control-radius*/;
      padding: 3px 10px;
      min-height: 0;
    }
    #planner-nav-btn:hover, #planner-sync-btn:hover, #planner-info-btn:hover, #planner-reload-btn:hover { border-color: alpha(@fg_bright, 0.6); }
    #planner-nav-btn label { font-size: 15px; color: @fg; }
    #planner-sync-btn label, #planner-info-btn label, #planner-reload-btn label { font-size: 11px; color: @fg; }
    #planner-sync-btn, #planner-info-btn { margin-right: 6px; }
    #planner-date { color: @fg_bright; font-size: 13px; font-weight: 700; letter-spacing: 2px; }
    /* the timeline sits in one glass card */
    #planner-card {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 16px /*@card-radius*/;
      padding: 8px 8px 8px 4px;
    }
    #planner-card.bare, #planner-card.bare.focused { background: transparent; border-color: transparent; box-shadow: none; padding: 0; }
    #planner-card.bare #pomo-page { padding: 0; }
    #planner-info-panel {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 10px /*@control-radius*/;
      padding: 10px 12px;
      margin-bottom: 12px;
    }
    #planner-info-text { color: @fg_dim; font-size: 10px; }

    /* ── PlanSync dialog (Planner sync button) ── */
    #sync-modal-card { background: @bg_dark; }
    #sync-modal-title, #sync-modal-heading, #sync-peer-id { color: @fg_bright; }
    #sync-modal-status, #sync-modal-info, #sync-peer-dim { color: @fg_dim; }
    #sync-modal-status.connected, #sync-peer-on { color: @green; }
    #sync-uri-label { color: @accent; }

    /* ── Day timeline ── */
    #plan-grid { padding: 0; }
    #plan-gridline { background: alpha(@fg_bright, 0.08); min-height: 1px; }
    #plan-halfline { background: alpha(@fg_bright, 0.03); min-height: 1px; }
    #plan-divider { background: transparent; min-width: 1px; }
    #plan-row { padding: 0; margin: 0; }
    #plan-hour-label { color: @fg_dim; font-size: 11px; padding: 2px 6px 0 6px; min-width: 32px; }
    #plan-cell { padding: 2px 4px; }
    /* events: rounded glass tiles (a coloured event tints its own, Planner.tsx) */
    #plan-event {
      background: alpha(@fg_bright, 0.06);
      border: 1px solid @glass_line;
      border-radius: 10px /*@control-radius*/;
      padding: 2px 10px;
    }
    #plan-event-time { color: @fg_dim; font-size: 10px; }
    #plan-event-text { color: @fg_bright; font-size: 11px; font-weight: 600; }
    /* from schedule.plan (the recurring template): dashed and dimmer */
    #plan-event.schedule { background: transparent; border: 1px dashed alpha(@fg_bright, 0.14); }
    #plan-event.schedule #plan-event-time { color: alpha(@fg_dim, 0.7); }
    #plan-event.schedule #plan-event-text { color: @fg_dim; font-weight: 400; }
    #plan-now-line { background: @fg_bright; }
    #plan-entry {
      background: alpha(@fg_bright, 0.06);
      color: @fg_bright;
      border: 1px solid @glass_focus;
      border-radius: 10px /*@control-radius*/;
      padding: 2px 8px;
      font-size: 11px;
      caret-color: @fg_bright;
    }
    #plan-drag-guide { background: transparent; border-top: 1px dotted @fg_dim; min-height: 1px; }

    /* 3-dot menu button on calendar events + its popover */
    #planner-dots-btn { background: transparent; border: none; padding: 0 4px; min-width: 16px; min-height: 14px; }
    #planner-dots-btn:hover { background: alpha(@fg_bright, 0.1); border-radius: 6px; }
    #planner-dots-btn label { color: @fg_dim; font-size: 10px; font-weight: 700; letter-spacing: 1px; }
    #planner-dots-btn:hover label { color: @fg_bright; }
    popover.background { background-color: @bg_dark; border: 1px solid @glass_line; border-radius: 10px; }
    popover contents { background-color: transparent; padding: 4px 0; }
    #planner-popover-item, #planner-popover-item-danger { background: transparent; border: none; border-radius: 0; padding: 6px 16px; }
    #planner-popover-item:hover { background: alpha(@fg_bright, 0.08); }
    #planner-popover-item-danger:hover { background: alpha(@red, 0.15); }
    #planner-popover-item label { color: @fg_bright; font-size: 11px; font-weight: 600; }
    #planner-popover-item-danger label { color: @red; font-size: 11px; font-weight: 600; }

    /* Empty state (no ~/.config/plans) */
    #planner-panel {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 16px /*@card-radius*/;
      padding: 10px 12px;
      margin-bottom: 8px;
    }
    #planner-empty { padding: 30px 20px; }
    #planner-empty-title { color: @fg_bright; font-size: 13px; font-weight: 700; letter-spacing: 2px; margin-bottom: 14px; }
    #planner-empty-path { color: @fg; font-size: 11px; margin-bottom: 10px; }
    #planner-empty-hint { color: @fg_dim; font-size: 10px; margin-bottom: 2px; }
    #planner-create-btn { background: @highlight; border: 1px solid @highlight; border-radius: 10px /*@control-radius*/; padding: 10px 20px; margin-top: 16px; }
    #planner-create-btn label { color: @highlight_fg; font-size: 12px; letter-spacing: 1px; }

    #planner-footer-bar { padding: 10px 4px 0 4px; }
    #planner-footer { color: @fg_dim; font-size: 11px; padding: 0 4px; }

    /* Section Header */
    #section-header {
      color: @cyan;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-bottom: 10px;
    }

    /* Galaxy overlay: draws its own full-screen backdrop, so no padding. */
    #destination-overlay {
      background: transparent;
      padding: 0;
    }
    /* ============ POMODORO (PlannerWindow popup) - glass cards, like Settings ============ */
    #pomo-page { padding: 16px; background: transparent; }
    #pomo-card {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 16px /*@card-radius*/;
      padding: 14px 16px 16px 16px;
      margin-bottom: 14px;
    }
    #pomo-card-title { font-size: 11px; letter-spacing: 3px; color: @fg_dim; margin-bottom: 10px; }
    #pomo-timer-panel { background: transparent; border: none; }
    #pomo-time-display { color: @fg_bright; }
    #pomo-phase-label { color: @fg; }
    /* pills: mode, presets */
    #pomo-mode-row, #pomo-presets-row { margin-bottom: 10px; }
    #pomo-presets-row { margin-bottom: 0; }
    #pomo-mode-row > *, #pomo-presets-row > * { margin-right: 8px; }
    #pomo-mode-row > *:last-child, #pomo-presets-row > *:last-child { margin-right: 0; }
    #pomo-pill, #pomo-start-btn, #pomo-stop-btn, #pomo-tb, #pomo-arrow, #pomo-adj-btn {
      background: alpha(@fg_bright, 0.03);
      border: 1px solid @glass_line;
      border-radius: 10px /*@control-radius*/;
      padding: 7px 0;
      min-height: 0;
    }
    #pomo-pill label, #pomo-tb label, #pomo-arrow label, #pomo-adj-btn label { font-size: 13px; color: @fg; }
    #pomo-presets-row #pomo-pill label { font-size: 12px; }
    #pomo-pill:hover, #pomo-tb:hover, #pomo-arrow:hover, #pomo-adj-btn:hover, #pomo-stop-btn:hover { border-color: alpha(@fg_bright, 0.6); }
    #pomo-pill.active { background: @highlight; border-color: @highlight; }
    #pomo-pill.active label { color: @highlight_fg; }
    /* custom work / break steppers */
    #pomo-adjusters { margin-top: 10px; }
    #pomo-adjuster-row { margin-bottom: 6px; }
    #pomo-adj-label { font-size: 12px; color: @fg; }
    #pomo-adj-btn { min-width: 32px; padding: 3px 0; }
    #pomo-adj-value { font-size: 12px; color: @fg_bright; min-width: 44px; }
    /* block dots */
    #pomo-blocks-row { margin-bottom: 10px; }
    #pomo-block-dot-btn { background: transparent; border: none; padding: 2px; min-width: 0; min-height: 0; }
    #pomo-block-dot { min-width: 10px; min-height: 10px; border-radius: 9999px; background: alpha(@fg_bright, 0.1); }
    #pomo-block-dot-btn:hover #pomo-block-dot { background: alpha(@fg_bright, 0.35); }
    #pomo-block-dot-btn.selected #pomo-block-dot { background: @fg_bright; }
    #pomo-block-dot-btn.completed #pomo-block-dot { background: @highlight; }
    /* start / stop */
    #pomo-controls-row { margin-bottom: 14px; }
    #pomo-controls-row > * { margin-right: 10px; }
    #pomo-controls-row > *:last-child { margin-right: 0; }
    #pomo-start-btn, #pomo-stop-btn { padding: 11px 0; }
    #pomo-start-btn { background: @highlight; border-color: @highlight; }
    #pomo-start-btn label { color: @highlight_fg; font-size: 14px; letter-spacing: 1px; }
    #pomo-start-btn.running { background: alpha(@highlight, 0.35); }
    #pomo-stop-btn label { color: @fg; font-size: 14px; letter-spacing: 1px; }
    /* music */
    #pomo-theme-row { margin-bottom: 12px; }
    #pomo-arrow { min-width: 32px; padding: 4px 0; }
    #pomo-theme-name { font-size: 13px; font-weight: 700; letter-spacing: 2px; color: @fg_bright; }
    #pomo-audio-row { margin-bottom: 14px; }
    #pomo-audio-row > * { margin-right: 8px; }
    #pomo-audio-row > *:last-child { margin-right: 0; }
    #pomo-tb { padding: 8px 0; }
    /* volume header + segmented bar */
    #control-header { margin-bottom: 8px; }
    #control-icon-btn { background: transparent; border: none; padding: 0 6px 0 0; min-height: 0; }
    #control-icon { font-size: 13px; color: @fg; }
    #control-icon-btn:hover #control-icon { color: @fg_bright; }
    #control-label { font-size: 11px; letter-spacing: 2px; color: @fg_dim; }
    #control-value { font-size: 11px; letter-spacing: 1px; color: @fg_bright; }
    #eq-hbar { min-height: 12px; }
    #eq-hseg { min-width: 0; min-height: 12px; border-radius: 2px; margin-right: 3px; }
    #eq-hseg:last-child { margin-right: 0; }
    #eq-hseg.unlit { background: alpha(@fg_bright, 0.1); }
    #eq-hseg.lit { background: @fg_bright; }
    /* ============ NOTIFICATIONS (components/Notifications.tsx) ============ */
    /* The cards are drawn by notifyArt.ts; this is only their text and buttons. */
    window#notifications { background: transparent; }
    /* the notification centre: the desktop dimmed behind the row of cards */
    window#notification-center { background: transparent; }
    #notification-center-overlay { background: alpha(@bg_dark, 0.55); }
    #notif-stage { background: transparent; }
    #notif-text { font-family: "JetBrainsMono Nerd Font"; font-size: 14px; }
    /* a dark edge so the words read across the pieces of glass */
    #notif-text.stained { font-size: 16px; text-shadow: 0 0 2px #000000, 0 0 2px #000000, 0 0 3px #000000, 0 0 5px #000000, 0 1px 4px #000000; }
    #notif-action {
      background: alpha(#000000, 0.6);
      border: 1px solid alpha(#ffffff, 0.55);
      border-radius: 6px;
      padding: 0 12px;
      min-height: 22px;
      box-shadow: none;
    }
    #notif-action label { color: #ffffff; font-size: 12px; }
    #notif-action:hover { background: alpha(#ffffff, 0.22); }
    /* Leviathan (notifyArt.ts sigil): square gold buttons, the first one solid */
    #notif-text.sigil { font-family: "Jost", "Adwaita Sans", sans-serif; }
    #notif-action.sigil, #notif-action.sigil-first { background: #050506; border: 1px solid #d8b25a; border-radius: 0; }
    #notif-action.sigil label, #notif-action.sigil-first label { font-family: "Jost", "Adwaita Sans", sans-serif; font-weight: 600; letter-spacing: 2px; color: #f0d898; }
    #notif-action.sigil-first { background: #d8b25a; }
    #notif-action.sigil-first label { color: #050506; }
    #notif-action.sigil:hover { background: #2a2110; }
    #notif-action.sigil-first:hover { background: #f0d898; }

    /* ============ BREAK POPUP OVERLAY ============ */
    /* ============ DISPLAY ARRANGER (DisplayLayout.tsx) ============ */
    #displays-overlay {
      background: @glass_dim;
    }
    #displays-panel {
      background: @glass_panel;
      border: 2px solid @glass_border;
      border-radius: 16px /*@panel-radius*/;
      padding: 20px 24px;
      box-shadow: none;
    }
    #flyout-clip, #flyout-clip viewport {
      background: transparent;
      border: none;
    }
    /* Display arranger: glass cards (layout in DisplayLayout.tsx) */
    #displays-canvas-frame { background: transparent; }
    #st-card.displays-side { min-width: 380px; }
    #st-card.displays-side #st-pill { margin: 0 8px 10px 0; }
    #displays-desc { font-size: 13px; color: @fg_dim; margin: 4px 0 8px 0; }
    #displays-stepper { margin: 0; }
    #displays-setting-value {
      font-size: 15px;
      color: @fg_bright;
      min-width: 150px;
    }
    #displays-step-btn {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 10px /*@control-radius*/;
      box-shadow: none;
      min-width: 32px;
      min-height: 32px;
      padding: 0;
    }
    #displays-step-btn:hover { border-color: alpha(@fg_bright, 0.35); }
    #displays-step-btn label { font-size: 18px; color: @fg; }
    #displays-ws-row { margin: 2px 0 0 0; }
    #displays-ws-chip {
      background: transparent;
      border: 1px solid alpha(@fg_bright, 0.18);
      border-radius: 10px /*@control-radius*/;
      box-shadow: none;
      min-width: 44px;
      min-height: 40px;
      margin-right: 8px;
      padding: 0;
    }
    #displays-ws-chip:hover { border-color: alpha(@fg_bright, 0.5); }
    #displays-ws-chip label { font-size: 15px; color: @fg_dim; }
    #displays-ws-chip.other { border-color: alpha(@fg_bright, 0.55); }
    #displays-ws-chip.other label { color: @fg; }
    #displays-ws-chip.mine { background: @highlight; border-color: @highlight; }
    #displays-ws-chip.mine label { color: @highlight_fg; }
    #displays-ws-chip.absent { border-style: dashed; }
    #displays-hint { font-size: 13px; color: @fg_dim; }
    #displays-actions #st-pill { margin-left: 8px; }
    #displays-status, #displays-confirm { font-size: 14px; letter-spacing: 1px; color: @fg_dim; }
    #displays-confirm { color: @yellow; }
    #st-subtabs { margin-bottom: 14px; }
    #deq-value { font-size: 15px; color: alpha(@fg_bright, 0.75); min-width: 80px; margin-left: 14px; }
    #st-subtabs #st-pill { margin-right: 8px; background: @glass_card; }
    #st-subtabs #st-pill.active { background: @highlight; }
    /* Settings → Tutorials (Tutorials.tsx): a guide laid out in the window's cards */
    #st-tut-lead { font-size: 15px; color: alpha(@fg, 0.7); margin: 0 2px 16px 2px; }
    #st-tut-text { font-size: 15px; color: @fg; margin: 5px 0; }
    #st-tut-table { margin: 4px 0 8px 0; }
    #st-tut-row { padding: 8px 0; border-bottom: 1px solid @glass_divider; }
    #st-tut-row:last-child { border-bottom: none; }
    #st-tut-cap { font-family: monospace; font-size: 14px; color: @fg_bright; background: alpha(@fg_bright, 0.07); border: 1px solid alpha(@fg_bright, 0.45); padding: 1px 8px; margin-right: 6px; }
    #st-tut-plain { font-size: 14px; color: alpha(@fg, 0.65); margin-right: 6px; }
    #st-tut-desc { font-size: 15px; color: @fg; margin-left: 20px; }
    #st-tut-code { font-family: monospace; font-size: 14px; color: @fg_bright; background: alpha(@fg_bright, 0.05); border-left: 2px solid @st_accent; padding: 10px 14px; margin: 6px 0 10px 0; }
    #st-tut-bullet { font-size: 15px; color: @st_accent; min-width: 22px; margin: 5px 10px 0 0; }
    .st-tutorials #st-card { margin-bottom: 14px; }
    /* status + Reset/Apply: its own slim glass bar, readable over the desktop */
    #st-sub-actions {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 16px /*@card-radius*/;
      padding: 10px 14px 10px 20px;
    }

    /* ============ BLUETOOTH MANAGER (BluetoothWindow.tsx) ============ */
    #displays-panel.btw-panel {
      min-width: 760px;
      padding: 30px 30px 22px 30px;
    }
    #btw-head { margin-bottom: 22px; }
    #btw-title {
      font-size: 24px;
      letter-spacing: 9px;
      color: @fg_bright;
    }
    #btw-adapter {
      font-size: 12px;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    /* ── GLASS CONTROLS (components/glass.tsx) - shared by every popup/page ── */
    /* focus context (trackFocusCards): the card holding keyboard focus */
    #st-card.focused, #st-nav.focused, #sw-card.focused, #btw-device.focused, #st-theme-tile.focused,
    #pomo-card.focused, #planner-card.focused, #planner-date-nav.focused {
      border-color: @glass_focus;
    }
    /* a card that is itself the focused button: white border, not the red ring */
    #st-frame button#sw-card:focus, #st-frame button#st-theme-tile:focus,
    #displays-panel button#sw-card:focus { outline: none; }
    #sw-row { margin-bottom: 22px; }
    #sw-card {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 10px /*@card-radius*/;
      padding: 18px 20px;
      margin-right: 16px;
    }
    #sw-card:last-child { margin-right: 0; }
    button#sw-card:hover { border-color: alpha(@fg_bright, 0.4); }
    button#sw-card.static:hover { border-color: @glass_line; }
    #sw-label {
      font-size: 13px;
      letter-spacing: 3px;
      color: @fg_dim;
      margin-bottom: 12px;
    }
    #sw-value { font-size: 15px; color: @fg_bright; min-height: 28px; }
    #sw {
      min-width: 46px;
      min-height: 24px;
      padding: 0 3px;
      border-radius: 12px;
      border: 2px solid alpha(@fg_bright, 0.75);
    }
    #sw.on { background: @highlight; border-color: @highlight; }
    #sw-knob {
      min-width: 14px;
      min-height: 14px;
      border-radius: 7px;
      background: alpha(@fg_bright, 0.75);
    }
    #sw.on #sw-knob { background: @highlight_fg; }
    #btw-list { padding-right: 4px; }
    #btw-empty {
      font-size: 13px;
      letter-spacing: 1px;
      color: @fg_dim;
      padding: 30px 0;
    }
    #btw-device {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 10px /*@card-radius*/;
      padding: 18px 22px;
      margin-bottom: 16px;
    }
    #btw-icon {
      font-size: 26px;
      color: @fg_bright;
      min-width: 40px;
      margin-right: 14px;
    }
    #btw-name {
      font-size: 17px;
      color: @fg_bright;
    }
    #btw-meta {
      font-size: 13px;
      letter-spacing: 3px;
      color: @fg_dim;
      margin-top: 4px;
    }
    #btw-meta.ok { color: @green; }
    #btw-actions { margin-left: 12px; }
    #btw-action {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 8px /*@control-radius*/;
      padding: 6px 10px;
      margin-left: 4px;
      min-height: 40px;
      min-width: 40px;
    }
    #btw-action label {
      font-size: 15px;
      letter-spacing: 2px;
      color: @fg;
    }
    #btw-action:hover { background: alpha(@fg_bright, 0.08); }
    /* the one main action per device: outline (disconnect) or solid (connect) */
    #btw-action.main {
      border: 1px solid alpha(@fg_bright, 0.5);
      padding: 6px 20px;
      margin-left: 10px;
    }
    #btw-action.main.primary { background: @highlight; border-color: @highlight; }
    #btw-action.main.primary label { color: @highlight_fg; }
    #btw-action.icon label { font-size: 17px; color: @fg_dim; }
    #btw-action.icon:hover label { color: @fg_bright; }
    #btw-action.icon.on label { color: @fg_bright; }
    #btw-action.forget:hover label { color: @red; }
    #btw-action.forget.armed { background: alpha(@red, 0.18); border-color: @red; }
    #btw-action.forget.armed label { color: @red; }
    #btw-action.on:not(.icon) { background: @highlight; }
    #btw-action.on:not(.icon) label { color: @highlight_fg; }
    #btw-profiles {
      margin-top: 12px;
      margin-left: 54px;
    }
    #btw-profile-label {
      font-size: 12px;
      letter-spacing: 3px;
      color: @fg_dim;
      margin-right: 8px;
    }
    #btw-notice {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @yellow;
    }

    /* ============ WALLPAPER CAROUSEL (WallpaperCarousel.tsx) ============ */
    /* The carousel itself is transparent; the dim + blur lives on its own
       layer (wallpapers-backdrop) which Hyprland fades in slowly. */
    #wc-overlay {
      background-color: transparent;
    }
    #wc-backdrop {
      background-color: alpha(@bg_dark, 0.35);
    }
    #wc-title {
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 3px;
      color: @fg_bright;
      margin-top: 4px;
      margin-bottom: 18px;
    }
    #wc-chip {
      background: alpha(@bg, 0.75);
      border: 1px solid alpha(@fg_dim, 0.35);
      border-radius: 9999px;
      padding: 6px 14px;
      margin: 0 4px;
    }
    #wc-chip:hover {
      border-color: @fg_dim;
    }
    #wc-chip.active {
      border-color: @fg_bright;
      background: alpha(@bg_light, 0.9);
    }
    #wc-chip label {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @fg;
    }
    #wc-chip #wc-chip-count {
      font-weight: 400;
      letter-spacing: 0;
      color: @fg_dim;
    }
    /* STILL / LIVE: two halves of one pill, set apart from the category chips */
    #wc-mode {
      margin-right: 18px;
    }
    #wc-mode #wc-chip {
      margin: 0;
      border-radius: 0;
    }
    #wc-mode #wc-chip:first-child {
      border-radius: 9999px 0 0 9999px;
      border-right-width: 0;
    }
    #wc-mode #wc-chip:last-child {
      border-radius: 0 9999px 9999px 0;
    }
    #wc-mode #wc-chip.active {
      background: @fg_bright;
    }
    #wc-mode #wc-chip.active label {
      color: @bg;
    }
    #wc-subfilters {
      margin-top: 8px;
    }
    #wc-subfilters #wc-chip {
      padding: 4px 10px;
    }
    #wc-subfilters #wc-chip label {
      font-size: 9px;
      letter-spacing: 1px;
    }
    #wc-hint {
      font-size: 9px;
      color: alpha(@fg_dim, 0.8);
      margin-top: 14px;
    }

    /* ============ COMMAND BAR (CommandBar.tsx) - lock-screen layout ============ */
    #cb-backdrop { background: alpha(@bg_dark, 0.45); }   /* lock-screen look: whole screen frosted */
    #cb-column { min-width: 760px; }
    #cb-top, #cb-bottom { min-height: 420px; }
    #cb-clock {
      font-family: "Adwaita Sans", sans-serif;
      font-size: 128px;
      color: alpha(@fg_bright, 0.92);
    }
    #cb-date {
      font-family: "Adwaita Sans", sans-serif;
      font-size: 26px;
      color: alpha(@fg_bright, 0.85);
      margin-bottom: 110px;
    }
    #cb-field {
      min-height: 80px;
      padding: 0 22px;
      border-radius: 16px /*@panel-radius*/;
      border: 1px solid @glass_focus;   /* the field always has focus */
      background: @glass_card;
    }
    #cb-mode-box {
      padding: 3px 12px;
      margin-right: 14px;
      border-radius: 6px /*@control-radius*/;
      background: @fg_dim;
    }
    #cb-mode-box.insert { background: @highlight; }
    #cb-mode-box.insert label { color: @highlight_fg; }
    #cb-mode-box.normal { background: @cyan; }
    #cb-mode-box.confirm { background: @yellow; }
    #cb-mode-box.running { background: @gray; }
    #cb-mode-box label, #cb-mode {
      font-family: monospace;
      font-size: 14px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-left: 2px;
      color: @bg_dark;
    }
    #cb-prompt {
      font-family: monospace;
      font-size: 26px;
      color: @highlight;
      margin-right: 4px;
    }
    #cb-field entry, #cb-field entry:focus, #cb-field entry:backdrop {
      font-family: monospace;
      font-size: 26px;
      color: @fg_bright;
      background: transparent;
      background-image: none;
      border: none;
      border-image: none;
      border-radius: 0;
      box-shadow: none;
      outline: none;
      caret-color: @highlight;
      padding: 0;
      min-height: 40px;
    }
    #cb-status {
      font-family: "Adwaita Sans", sans-serif;
      font-size: 18px;
      color: alpha(@fg_bright, 0.8);
      margin: 18px 0 10px 0;
      min-height: 24px;
    }
    #cb-status.ok { color: @green; }
    #cb-status.err { color: @red; }
    #cb-status.ask { color: @yellow; }
    #cb-suggestions { margin: 0 10px; }
    #cb-suggestions button {
      font-family: monospace;
      font-size: 18px;
      color: alpha(@fg_bright, 0.85);
      background: transparent;
      box-shadow: none;
      border: 1px solid transparent;
      border-radius: 10px /*@card-radius*/;
      padding: 6px 18px;
      min-height: 40px;
      margin: 2px 0;
    }
    #cb-suggestions button label { font-family: monospace; font-size: 18px; color: alpha(@fg_bright, 0.85); }
    #cb-suggestions button:hover { border-color: alpha(@fg_bright, 0.5); }
    #cb-suggestions button.selected { background: @highlight; border-color: @highlight; }
    #cb-suggestions button.selected label { color: @highlight_fg; }
    #cb-suggestions label#cb-sug-more, #cb-suggestions > label {
      font-family: "Adwaita Sans", sans-serif;
      font-size: 15px;
      color: alpha(@fg_bright, 0.6);
    }
    #cb-sug-more {
      font-family: "Adwaita Sans", sans-serif;
      font-size: 15px;
      color: alpha(@fg_bright, 0.6);
      margin: 8px 18px 0 18px;
    }

    /* ============ SETTINGS WINDOW (SettingsWindow.tsx) ============ */
    #st-overlay {
      background: @glass_dim;
    }
    #st-frame {
      background: @glass_panel;
      border: 2px solid @glass_border;
      border-radius: 16px /*@panel-radius*/;
      padding: 30px 34px 26px 34px;
      min-width: 1500px;  /* wide enough for the Display layout tab, so pages don't resize the frame */
      min-height: 760px;
    }
    #st-corner-tl, #st-corner-br {
      min-width: 56px;
      min-height: 56px;
      margin: 18px;
    }
    #st-corner-tl, #st-corner-br {
      border: none;   /* corner brackets retired by the glass look */
    }
    #st-header {
      margin: 10px 8px 26px 20px;
    }
    #st-title, #st-page-title {
      font-size: 24px;
      font-weight: 400;
      letter-spacing: 9px;
      color: @fg_bright;
    }
    #st-title {
      min-width: 280px;
    }
    #st-clock {
      font-size: 22px;
      letter-spacing: 3px;
      color: @fg_bright;
    }
    #st-nav {
      min-width: 240px;
      margin-right: 32px;
      padding: 12px;
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 10px /*@card-radius*/;
    }
    #st-nav-btn {
      background: transparent;
      border: none;
      border-radius: 8px /*@control-radius*/;
      padding: 10px 16px;
      margin: 1px 0;
      min-height: 40px;
    }
    #st-nav-btn:hover #st-nav-label, #st-nav-btn:hover #st-nav-icon {
      color: @fg_bright;
    }
    #st-nav-btn.active {
      background: @highlight;
    }
    #st-nav-icon {
      font-size: 18px;
      color: @fg_dim;
      min-width: 28px;
      margin-right: 10px;
    }
    #st-nav-label {
      font-size: 16px;
      letter-spacing: 2px;
      color: @fg_dim;
    }
    #st-nav-btn.active #st-nav-icon, #st-nav-btn.active #st-nav-label {
      color: @highlight_fg;
    }
    /* Keyboard focus (hjkl navigation): solid accent outline, shown only once a key is used */
    /* focus = white ring, selection = highlight fill: two separate signals,
       so a focused *selected* button (red fill) still shows where you are */
    #st-frame button:focus, #st-frame scale:focus, #st-frame switch:focus, #st-frame combobox:focus,
    #displays-panel button:focus {
      outline: 2px solid @glass_focus;
      outline-offset: -4px;
      -gtk-outline-radius: 6px;
    }
    /* Glass cards (Settings pages are titled cards of rows, like the mockup) */
    #st-card {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 10px /*@card-radius*/;
      padding: 20px 24px 18px 24px;
      margin: 0 0 22px 0;
    }
    #st-card-title {
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 3px;
      color: @fg_dim;
      margin: 0 0 10px 0;
    }
    #st-kv {
      min-height: 40px;
      border-bottom: 1px solid @glass_divider;
    }
    #st-kv:last-child { border-bottom: none; }
    #st-kv-key { font-size: 16px; color: @fg; }
    #st-kv #st-info-value { font-size: 16px; color: alpha(@fg_bright, 0.75); margin-left: 24px; }
    #st-card #st-hero { margin: 0; }
    #st-card #st-hero-info { margin-left: 28px; }
    #st-card #st-stat-row { margin-top: 8px; }
    #st-kv-key { font-size: 16px; }
    #st-kv-group { border-bottom: 1px solid @glass_divider; }
    #st-kv-group:last-child { border-bottom: none; }
    #st-kv-group #st-kv { border-bottom: none; }
    #st-card-row > * { margin-right: 22px; }
    #st-card-row > *:last-child { margin-right: 0; }
    #st-pills > * { margin-left: 8px; }
    #st-pill {
      background: transparent;
      border: 1px solid alpha(@fg_bright, 0.35);
      border-radius: 8px /*@control-radius*/;
      padding: 6px 16px;
      min-height: 36px;
    }
    #st-pill label { font-size: 15px; letter-spacing: 1px; color: @fg; }
    #st-pill:hover { border-color: alpha(@fg_bright, 0.7); }
    #st-pill.active { background: @highlight; border-color: @highlight; }
    #st-pill.active label { color: @highlight_fg; }
    /* Choice rows (Settings → Performance): name and note left, a segmented track right */
    #st-choice { padding: 14px 0; border-bottom: 1px solid @glass_divider; }
    #st-choice:last-child { border-bottom: none; }
    #st-choice-note { font-size: 13px; letter-spacing: 0.5px; color: @fg_dim; margin-top: 4px; }
    #st-choice-note.fault { color: @red; }
    #st-seg {
      border: 1px solid alpha(@fg_bright, 0.35);
      border-radius: 8px /*@control-radius*/;
      padding: 3px;
      margin-left: 32px;
    }
    #st-seg-cell {
      background: transparent;
      border: none;
      box-shadow: none;
      border-radius: 6px;
      padding: 0 12px;
      min-width: 116px;
      min-height: 34px;
    }
    #st-seg-cell label { font-size: 14px; letter-spacing: 1px; color: alpha(@fg, 0.8); }
    #st-seg-cell:hover { background: alpha(@fg_bright, 0.08); }
    #st-seg-cell:hover label { color: @fg_bright; }
    #st-seg-cell.active, #st-seg-cell.active:hover { background: @highlight; }
    #st-seg-cell.active label { color: @highlight_fg; font-weight: 700; }
    #st-seg-cell:disabled label { color: alpha(@fg, 0.4); }
    #st-seg-cell.active:disabled label { color: @highlight_fg; }
    #st-power-total, #st-power-split { font-size: 15px; color: alpha(@fg_bright, 0.75); }
    #btw-profiles #btw-action label { font-size: 13px; }
    #st-theme-row > * { margin-right: 14px; }
    #st-theme-row > *:last-child { margin-right: 0; }
    #st-theme-row { margin-bottom: 14px; }
    #st-theme-row:last-child { margin-bottom: 0; }
    #st-theme-tile {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 10px /*@card-radius*/;
      padding: 12px;
    }
    #st-theme-tile:hover { border-color: alpha(@fg_bright, 0.5); }
    /* States never change a border's width (that resized the tile while
       moving through Settings): the 1px border changes colour and an inset
       shadow, which takes no space, thickens it.
       focused = white ring (button rule); focused + selected = white outside,
       red inside. */
    #st-theme-tile.active { border-color: @highlight; box-shadow: inset 0 0 0 1px @highlight; }
    #st-theme-tile.focused, #sw-card.focused { border-color: @glass_focus; box-shadow: inset 0 0 0 1px @glass_focus; }
    #st-theme-tile.active.focused { box-shadow: inset 0 0 0 1px @glass_focus, inset 0 0 0 3px @highlight; }
    #st-theme-name { font-size: 15px; letter-spacing: 1px; color: @fg; margin-top: 10px; }
    /* choice rows inside cards → pills that light up in the theme highlight */
    #st-card #st-row-btn, #st-card #st-net-row {
      background: transparent;
      border: none;
      border-radius: 8px /*@control-radius*/;
    }
    #st-card #st-row-btn:hover, #st-card #st-net-row:hover { background: alpha(@fg_bright, 0.06); }
    #st-card #st-row-btn.active, #st-card #st-net-row.active { background: @highlight; }
    #st-card #st-row-btn.active label, #st-card #st-net-row.active label { color: @highlight_fg; }
    #st-mini-btn.active label, #st-mini-btn.primary label { color: @highlight_fg; }

    #st-content scrolledwindow, #st-content viewport {
      background: transparent;
      border: none;
    }
    #st-page {
      padding-right: 12px;
    }
    #st-hero {
      margin: 6px 0 22px 30px;
    }
    #st-hero-info {
      margin-left: 70px;
    }
    #st-info-value {
      font-size: 14px;
      letter-spacing: 1px;
      color: @fg_bright;
      margin-top: 2px;
    }
    #st-stat-row {
      margin-top: 16px;
      margin-bottom: 8px;
    }
    #st-stat-key {
      font-size: 14px;
      letter-spacing: 3px;
      color: @fg_dim;
      min-width: 60px;
    }
    #st-stat {
      font-size: 14px;
      letter-spacing: 1px;
      color: @fg_bright;
    }
    #st-row-btn, #st-net-row {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 10px /*@card-radius*/;
      padding: 8px 12px;
      margin-bottom: 4px;
    }
    #st-row-btn:hover {
      border-color: alpha(@fg_dim, 0.5);
    }
    #st-row-btn.active, #st-net-row.active {
      border-color: @fg_bright;
      background: alpha(@fg, 0.07);
    }
    #st-row-btn label, #st-net-row label {
      font-size: 14px;
      color: @fg;
    }
    #st-row-icon {
      min-width: 26px;
      color: @fg_dim;
    }
    #st-net-meta {
      font-size: 13px;
      letter-spacing: 1px;
      color: @fg_dim;
      margin: 0 8px;
    }
    #st-slider-row {
      margin: 6px 0;
    }
    #st-slider-label {
      font-size: 16px;
      letter-spacing: 1px;
      color: @fg;
      min-width: 180px;
    }
    scale#st-slider trough {
      min-height: 4px;
      background-image: none;
      background-color: alpha(@fg, 0.12);
      border: none;
      border-radius: 2px;
    }
    scale#st-slider trough highlight {
      background-image: none;
      background-color: @fg_bright;
      border: none;
      border-radius: 2px;
    }
    scale#st-slider trough slider {
      min-width: 12px;
      min-height: 12px;
      background-image: none;
      background-color: @fg_bright;
      border: none;
      box-shadow: none;
      border-radius: 9999px;
      margin: -5px 0;
    }
    #st-mini-btn {
      background: @glass_card;
      border: 1px solid transparent;
      border-radius: 8px /*@control-radius*/;
      padding: 4px 12px;
      margin-left: 6px;
    }
    #st-mini-btn label {
      font-size: 13px;
      letter-spacing: 2px;
      color: @fg;
    }
    #st-mini-btn:hover {
      background: alpha(@fg_bright, 0.10);
    }
    #st-mini-btn.active, #st-mini-btn.primary {
      border-color: transparent;
      background: @highlight;
    }
    #st-mini-btn.danger:hover {
      border-color: transparent;
    }
    #st-mini-btn.danger:hover label {
      color: @red;
    }
    #st-empty, #st-notice {
      font-size: 14px;
      letter-spacing: 2px;
      color: @fg_dim;
      margin: 6px 0;
    }
    #st-pw-row {
      margin: 0 0 8px 26px;
    }
    #st-entry {
      background: alpha(@fg, 0.05);
      border: 1px solid @fg_dim;
      color: @fg_bright;
      padding: 6px 10px;
    }
    #st-disk {
      margin-bottom: 14px;
    }
    #st-disk-btn {
      background: none;
      border: 1px solid transparent;
      box-shadow: none;
      padding: 8px 10px;
      margin: 0 -10px 4px -10px;
    }
    #st-disk-btn:hover, #st-disk-btn:focus { border-color: alpha(@fg, 0.25); }
    #st-disk-btn #st-disk { margin-bottom: 0; }
    #st-free { font-size: 13px; color: @yellow; }
    #st-list { font-size: 12px; color: @fg_dim; margin: 2px 0 8px 0; }
    #st-status { font-size: 13px; color: @fg_dim; margin: 0 0 10px 0; }
    #st-kv #st-pills #st-net-meta { margin-left: 12px; }
    #st-disk-name {
      font-size: 13px;
      color: @fg_bright;
    }
    levelbar#st-level trough {
      min-height: 6px;
      background-image: none;
      background-color: alpha(@fg, 0.1);
      border: none;
      box-shadow: none;
      margin: 5px 0;
      padding: 0;
    }
    levelbar#st-level trough block.filled {
      background-image: none;
      background-color: @fg_bright;
      border: none;
      box-shadow: none;
    }
    levelbar#st-level.full trough block.filled {
      background-color: @red;
    }
    levelbar#st-level trough block.empty {
      background-image: none;
      background-color: transparent;
      border: none;
    }
    /* Settings → Display: sub-tabs, and the arranger restyled to match */
    #st-sub-actions { margin-top: 0; }
    /* Settings → Display → TILING: layout cards */
    #st-layout-row {
      margin-bottom: 14px;
    }
    /* choice tiles (Bar Studio styles, Tiling layouts): like theme tiles:
       glass, thin outline; the chosen one gets a highlight outline, no fill */
    #st-layout-card {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 16px /*@card-radius*/;
      padding: 16px;
      margin-right: 14px;
    }
    #st-layout-card:hover { border-color: alpha(@fg_bright, 0.5); }
    #st-layout-card.active { border-color: @highlight; box-shadow: inset 0 0 0 1px @highlight; }
    #st-layout-card.active #st-layout-name { color: @fg_bright; }
    #st-layout-name {
      font-size: 14px;
      letter-spacing: 4px;
      color: @fg_bright;
      margin-top: 12px;
    }
    #st-layout-desc, #st-layout-hint {
      font-size: 13px;
      letter-spacing: 1px;
      color: @fg_dim;
      margin-top: 4px;
    }
    /* Settings → Power */
    #st-power-hero {
      margin-top: 4px;
    }
    #st-power-pct {
      font-size: 34px;
      letter-spacing: 2px;
      color: @fg_bright;
      margin-left: 20px;
      min-width: 110px;
    }
    #st-power-state {
      font-size: 14px;
      letter-spacing: 3px;
      color: @fg_dim;
      margin: 8px 0 16px 0;
    }
    #st-power-total {
      font-size: 28px;
      letter-spacing: 1px;
      color: @fg_bright;
      min-width: 120px;
    }
    #st-power-split {
      font-size: 14px;
      letter-spacing: 2px;
      color: @fg_dim;
      margin-left: 16px;
    }
    #displays-panel.embedded {
      background: transparent;
      border: none;
      box-shadow: none;
      padding: 0;
    }

    #break-popup-overlay {
      background: @glass_dim;
    }
    #break-popup-panel {
      background: @glass_panel;
      border: 2px solid @glass_border;
      border-radius: 16px /*@panel-radius*/;
      padding: 40px 50px;
      box-shadow: none;
    }
    #break-popup-title {
      color: @fg_bright;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: 4px;
      margin-bottom: 16px;
    }
    #break-popup-timer {
      color: @cyan_bright;
      font-size: 56px;
      font-weight: 700;
      letter-spacing: 4px;
      margin-bottom: 12px;
    }
    #break-popup-block-label {
      color: @cyan;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 2px;
      margin-bottom: 20px;
    }
    #break-popup-hint {
      color: @fg_dim;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 2px;
    }

    /* ============ WORKSPACE OSD ============ */
    #ws-osd {
      background: alpha(@bg, 0.92);
      border: 1px solid @accent;
      border-top: none;
      border-radius: 0 0 8px 8px;
      padding: 8px 22px;
      box-shadow: none;
    }
    #ws-osd-label {
      color: @fg_bright;
      font-size: 14px;
      font-weight: 700;
      letter-spacing: 4px;
      margin: 0 12px;
    }
    #ws-osd-brackets {
      color: @fg_dim;
      font-size: 12px;
    }

    /* === BAR STYLES: shared bar widgets (BarWidgets.tsx) === */
    #bw-ws {
      background: none;
      border: none;
      box-shadow: none;
      padding: 4px;
      min-width: 0;
      min-height: 0;
    }
    #bw-ws-pip {
      min-width: 6px;
      min-height: 6px;
      border-radius: 1px;
      background: alpha(@fg_dim, 0.35);
    }
    #bw-ws.occupied #bw-ws-pip {
      background: alpha(@fg, 0.7);
    }
    #bw-ws.active #bw-ws-pip {
      background: @accent;
      min-width: 14px;
    }
    #frame-rail #bw-ws.active #bw-ws-pip {
      min-width: 6px;
      min-height: 14px;
    }
    #bw-glyph {
      background: none;
      border: none;
      box-shadow: none;
      padding: 4px 6px;
      min-width: 0;
      min-height: 0;
      color: @fg;
      font-size: 14px;
    }
    #bw-glyph:hover {
      color: @fg_bright;
      background: alpha(@fg, 0.08);
    }
    #bw-glyph.dim {
      color: alpha(@fg_dim, 0.6);
    }
    #bw-glyph.active {
      color: @accent;
    }
    #bw-battery {
      color: @fg;
      font-size: 10px;
      margin: 4px 6px;
    }
    #bw-battery.low {
      color: @red;
    }
    #bw-battery-icon {
      font-size: 14px;
    }
    #bw-clock-h, #bw-clock-m {
      color: @fg_bright;
      font-size: 13px;
      font-weight: 700;
    }
    #bw-clock-date {
      color: @fg_dim;
      font-size: 10px;
      letter-spacing: 2px;
      margin-left: 8px;
    }

    /* === FRAME style (FrameBar.tsx) === */
    #frame-rail-box {
      padding: 10px 0;
    }
    #frame-rail-box.art {
      padding: 0;
    }
    #frame-rail-logo {
      color: @accent;
      font-size: 18px;
      margin-bottom: 10px;
    }
    #frame-rail #bw-workspaces, #frame-rail #bw-status {
      margin: 6px 0;
    }
    #frame-rail #bw-clock {
      margin-top: 8px;
    }

    /* === SHIELD style (ShieldBar.tsx) === */
    #shield-bar-box {
      padding: 0;
    }
    #halo-pill {
      background: alpha(@bg_dark, 0.45);
      border: 1px solid alpha(@fg, 0.06);
      border-radius: 999px;
      padding: 0 10px;
      margin-top: 5px;
      min-height: 22px;
    }
    #halo-pill.left {
      margin-left: 10px;
      padding-left: 8px;
    }
    #halo-pill.right {
      margin-right: 10px;
    }
    #halo-pill.center {
      padding: 0 14px;
    }
    #halo-pill #bw-glyph {
      font-size: 11px;
      padding: 0 4px;
    }
    #halo-pill #bw-battery, #halo-pill #bw-battery-icon {
      font-size: 10px;
    }
    #halo-pill #bw-battery {
      margin: 0 5px;
    }
    #halo-emblem {
      background: none;
      border: none;
      box-shadow: none;
      padding: 0 6px 0 0;
      min-height: 0;
      color: @fg_bright;
      font-size: 13px;
    }
    #halo-emblem:hover {
      color: @accent;
    }
    #halo-clock #bw-clock-h, #halo-clock #bw-clock-m {
      font-size: 11px;
      font-weight: 600;
    }
    #halo-clock #bw-clock-date {
      font-size: 10px;
    }
    #halo-slash {
      color: alpha(@fg_dim, 0.6);
      font-size: 11px;
      margin-left: 5px;
    }
    #shield-bar-box.reach #bw-clock-h,
    #shield-bar-box.reach #bw-clock-m,
    #shield-bar-box.reach #bw-glyph,
    #shield-bar-box.reach #bw-battery,
    #shield-bar-box.reach #halo-emblem,
    #shield-bar-box.reach #halo-slash {
      color: alpha(#a8e6ff, 0.85);
    }
    #shield-bar-box.reach #bw-clock-date {
      color: alpha(#a8e6ff, 0.6);
    }
    #shield-bar-box.reach #bw-glyph:hover,
    #shield-bar-box.reach #halo-emblem:hover {
      color: #ffffff;
      background: alpha(#5cc7ff, 0.15);
    }
    #shield-panel-box {
      background: @glass_panel;
      border: 2px solid @glass_border;
      border-top: none;
      border-radius: 0 0 16px /*@panel-radius*/ 16px /*@panel-radius*/;
      padding: 10px 14px 14px 14px;
    }
    #shield-tabs {
      margin-bottom: 10px;
    }
    #shield-tab {
      background: none;
      border: none;
      border-bottom: 2px solid transparent;
      box-shadow: none;
      color: @fg_dim;
      font-size: 10px;
      letter-spacing: 3px;
      padding: 4px;
    }
    #shield-tab.active {
      color: @fg_bright;
      border-bottom-color: @accent;
    }
    #shield-media-title {
      color: @fg_bright;
      font-size: 13px;
      font-weight: 700;
    }
    #shield-media-artist, #shield-empty {
      color: @fg_dim;
      font-size: 10px;
      letter-spacing: 2px;
      margin: 2px 0 8px 0;
    }
    #shield-btn {
      background: alpha(@fg, 0.04);
      border: 1px solid alpha(@fg_dim, 0.25);
      border-radius: 2px;
      box-shadow: none;
      color: @fg;
      font-size: 16px;
      padding: 4px 14px;
      margin: 0 4px;
    }
    #shield-btn:hover {
      border-color: @fg_bright;
      color: @fg_bright;
    }
    #shield-row {
      margin: 4px 0;
    }
    #shield-row-label {
      color: @fg_dim;
      font-size: 10px;
      letter-spacing: 3px;
    }
    #shield-calendar {
      color: @fg;
      background: transparent;
      font-size: 11px;
    }
    #shield-calendar:selected {
      background: @accent;
      color: @bg;
    }

    /* === Planner + pomodoro popup (PlannerWindow.tsx) === */
    #pl-overlay { background: @glass_dim; }
    #pl-row > * { margin-right: 24px; }
    #pl-row > *:last-child { margin-right: 0; }
    /* no panel fill: the glass cards float, like Settings */
    #pl-panel { background: transparent; }
    /* vim focus inside the popup: white ring on the control (as in Settings) */
    #pl-row button:focus { outline: 2px solid @glass_focus; outline-offset: -4px; -gtk-outline-radius: 8px; }
    #pl-row #pomo-vol:focus #eq-hbar { box-shadow: 0 0 0 1px @glass_focus; border-radius: 4px; }

    /* === Settings → Bar Studio (BarStudio.tsx) === */
    #bs-row {
      background: transparent;
      border: none;
      border-bottom: 1px solid @glass_divider;
      padding: 10px 0;
    }
    #bs-row-title {
      color: @fg_bright;
      font-size: 16px;
    }
    #bs-row-desc {
      color: @fg_dim;
      font-size: 13px;
      margin-top: 2px;
    }
    #bs-value {
      color: alpha(@fg_bright, 0.75);
      font-size: 15px;
      margin-right: 10px;
    }
    #bs-step-btn, #bs-chip, #bs-reset {
      background: transparent;
      border: 1px solid alpha(@fg_bright, 0.35);
      border-radius: 8px /*@control-radius*/;
      box-shadow: none;
      color: @fg;
      font-size: 15px;
      letter-spacing: 1px;
      padding: 6px 14px;
      margin-left: 8px;
      min-height: 36px;
    }
    #bs-step-btn:hover, #bs-chip:hover, #bs-reset:hover {
      border-color: alpha(@fg_bright, 0.7);
    }
    #bs-chip.active {
      background: @highlight;
      color: @highlight_fg;
      border-color: @highlight;
    }
    #bs-reset {
      margin: 8px 0 0 0;
    }

    /* ============ PERIODIC TABLE (PeriodicTable.tsx) ============ */
    /* the table is small type on thin lines: it sits on a solid panel over a
       well-dimmed screen, so it reads whatever the wallpaper is */
    #pt-overlay { background: alpha(@bg_dark, 0.6); }
    #pt-window {
      background: mix(@bg_dark, @fg_bright, 0.045);
      border: 1px solid alpha(@fg_bright, 0.3);
      border-radius: 16px /*@panel-radius*/;
      padding: 16px 20px 18px 14px;
    }
    #pt-header {
      margin: 0 0 10px 6px;
    }
    #pt-title {
      color: @accent;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-right: 14px;
    }
    #pt-subtitle {
      color: @fg_dim;
      font-size: 9px;
      letter-spacing: 1px;
    }
    #pt-close {
      border: 1px solid alpha(@fg_dim, 0.4);
      border-radius: 2px;
      min-width: 40px;
      min-height: 40px;
      padding: 0;
    }
    #pt-close label {
      color: @fg;
      font-size: 14px;
    }
    #pt-close:hover {
      background: @accent;
      border-color: @accent;
    }
    #pt-close:hover label {
      color: @bg_dark;
    }
    #pt-axis {
      color: @fg_dim;
      font-size: 9px;
      font-weight: 700;
      min-width: 16px;
      min-height: 16px;
    }
    #pt-cell, #pt-fslot {
      background-color: mix(@bg_dark, @fg_bright, 0.09);
      border: 1px solid alpha(@fg_dim, 0.3);
      border-radius: 2px;
      min-width: 56px;
      min-height: 56px;
      padding: 0;
      margin: 2px;
    }
    #pt-num {
      color: @fg_dim;
      font-size: 9px;
      margin: 3px 0 0 5px;
    }
    #pt-sym {
      font-size: 18px;
      font-weight: 700;
      margin-top: -2px;
    }
    #pt-mass {
      color: @fg_dim;
      font-size: 8px;
      margin-bottom: 3px;
    }${PT_CATEGORY_CSS}
    #pt-cell:hover label, #pt-cell.active label,
    #pt-cell:hover #pt-sym, #pt-cell.active #pt-sym {
      color: @bg_dark;
    }
    #pt-cell.dim {
      opacity: 0.2;
    }
    #pt-fslot {
      border-style: dashed;
    }
    #pt-fslot-range {
      font-size: 10px;
      font-weight: 700;
    }
    #pt-fslot-mark {
      font-size: 8px;
    }
    #pt-gap {
      min-height: 12px;
    }
    #pt-series {
      color: @fg_dim;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      margin-right: 8px;
    }
    #pt-tile {
      border: 2px solid @fg_dim;
      border-radius: 2px;
      min-width: 120px;
      min-height: 120px;
      margin-right: 22px;
    }
    #pt-tile-num {
      color: @fg;
      font-size: 13px;
      margin: 6px 0 0 9px;
    }
    #pt-tile-sym {
      font-size: 46px;
      font-weight: 700;
      margin-top: -6px;
    }
    #pt-tile-mass {
      color: @fg;
      font-size: 12px;
      margin-bottom: 8px;
    }
    #pt-detail-name {
      color: @fg_bright;
      font-size: 22px;
      font-weight: 700;
      letter-spacing: 2px;
    }
    #pt-detail-cat {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-bottom: 12px;
    }
    #pt-detail-row {
      margin-bottom: 4px;
    }
    #pt-detail-key {
      color: @fg_dim;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      min-width: 78px;
    }
    #pt-detail-value {
      color: @fg;
      font-size: 12px;
    }
    #pt-legend {
      margin-top: 14px;
    }
    #pt-legend-item {
      margin: 0 9px;
      min-height: 24px;
    }
    #pt-swatch {
      min-width: 10px;
      min-height: 10px;
      margin-right: 6px;
    }
    #pt-legend-label {
      color: @fg_dim;
      font-size: 9px;
      letter-spacing: 1px;
    }
    /* ============ SETTINGS, framed sheet (overrides the glass look above) ============ */
    /* above the layer rule's ignore_alpha (0.2), so the compositor blurs the
       whole screen behind Settings, not only behind the frame */
    #st-overlay { background: alpha(@bg_dark, 0.32); }
    #st-tabs { margin-right: 26px; }
    #st-tab { background: none; background-image: none; border: none; box-shadow: none; outline: none; padding: 0 34px 0 14px; margin: 5px 0; }
    #st-tab label { font-family: "Adwaita Sans", sans-serif; font-size: 14px; letter-spacing: 3px; color: @fg_dim; }
    #st-tab:hover label { color: @fg_bright; }
    #st-tab.active label { color: @st_accent_fg; font-weight: 700; }
    #st-frame { background: none; border: none; border-radius: 0; padding: 44px 46px 42px 46px; min-width: 1180px; min-height: 742px; }
    #st-frame * { font-family: "Adwaita Sans", "JetBrainsMono Nerd Font", sans-serif; border-radius: 0; -gtk-outline-radius: 0; }
    #st-frame #st-header { margin: 0 2px 18px 2px; }
    #st-frame #st-page-title { font-size: 15px; font-weight: 700; letter-spacing: 6px; color: @st_accent; }
    #st-frame #st-page-title.gothic { font-family: "UnifrakturMaguntia"; font-size: 34px; font-weight: 400; letter-spacing: 0; color: @fg_bright; }
    #st-frame #st-page-title.sigil { font-family: "Jost", "Adwaita Sans", sans-serif; font-size: 26px; font-weight: 400; letter-spacing: 14px; color: #d8b25a; }
    #st-frame #st-title { min-width: 0; font-size: 12px; letter-spacing: 4px; color: @fg_dim; margin: 0 18px 6px 0; }
    #st-frame #st-clock { font-size: 12px; letter-spacing: 3px; color: @fg_dim; margin-bottom: 6px; }
    #st-frame #st-card { background: @st_panel; border: 1px solid alpha(@fg_bright, 0.22); }
    #st-frame #st-card.focused { border-color: @glass_focus; }
    #st-frame #st-card-title { font-size: 12px; font-weight: 700; letter-spacing: 4px; color: @st_accent; padding-bottom: 10px; margin-bottom: 8px; border-bottom: 1px solid alpha(@fg_bright, 0.2); }
    #st-frame #st-pill { border-color: alpha(@fg_bright, 0.42); }
    #st-frame #st-pill.active { background: @fg_bright; border-color: @fg_bright; }
    #st-frame #st-pill.active label { color: @bg_dark; font-weight: 700; }
    #st-frame #st-seg { border-color: alpha(@fg_bright, 0.42); }
    #st-frame #st-seg-cell.active, #st-frame #st-seg-cell.active:hover { background: @fg_bright; }
    #st-frame #st-seg-cell.active label, #st-frame #st-seg-cell.active:disabled label { color: @bg_dark; }
    #st-frame #st-card #st-row-btn.active, #st-frame #st-card #st-net-row.active { background: @st_accent; }
    #st-frame #st-card #st-row-btn.active label, #st-frame #st-card #st-net-row.active label { color: @st_accent_fg; }
    #st-frame #st-theme-tile { background: @st_panel; }
    #st-frame #sw.on { background: @st_accent; border-color: @st_accent; }
    #st-frame #sw.on #sw-knob { background: @st_accent_fg; }
    /* System sheet */
    .st-sheet > * { margin-right: 16px; }
    .st-sheet > *:last-child { margin-right: 0; }
    #st-sys-col.left { min-width: 200px; }
    #st-sys-col.right { min-width: 300px; }
    #st-sys-col > #st-card:last-child { margin-bottom: 0; }
    #st-sys-name { font-size: 22px; color: @fg_bright; margin-top: 14px; }
    #st-sys-name.gothic, #st-sys-host.gothic { font-family: "UnifrakturMaguntia"; font-size: 32px; }
    #st-sys-name.sigil, #st-sys-host.sigil { font-family: "Jost", "Adwaita Sans", sans-serif; font-size: 24px; font-weight: 400; letter-spacing: 6px; color: #f0d898; }
    #st-sys-host { font-size: 26px; color: @fg_bright; margin-bottom: 8px; }
    #st-sys-up { font-size: 12px; letter-spacing: 3px; color: @fg_dim; }
    #st-sys-row { min-height: 28px; margin-top: 3px; }
    #st-sys-key { font-size: 12px; letter-spacing: 3px; color: @fg_dim; }
    #st-sys-val { font-size: 15px; color: @fg_bright; }
    #st-sys-sub { font-size: 12px; font-weight: 700; letter-spacing: 4px; color: @st_accent; margin: 12px 0 2px 0; }
    #st-sys-status { font-size: 38px; font-weight: 800; color: @fg_bright; }
    #st-sys-rule { min-width: 100px; min-height: 3px; background: @st_accent; margin: 10px 0 16px 0; }
    #st-sys-why { font-size: 14px; color: @fg_dim; }
    #st-tag { font-size: 12px; font-weight: 700; letter-spacing: 2px; color: @fg_bright; background: alpha(@st_accent, 0.3); border: 1px solid @st_accent; padding: 5px 14px; min-width: 64px; }
  `

function defineColors(c: ThemeColors): string {
  return (Object.keys(c) as (keyof ThemeColors)[])
    .map((k) => `@define-color ${k} ${c[k]};`)
    .join("\n")
}

// Base stylesheet (scaled for the smallest monitor) + per-monitor-size copies
// scoped to window classes - see scale.ts.
function buildCss(t: Theme): string {
  return [scaleCss(generateCSS(t.colors, t.look)), ...extraFactors().map((u) => scopedCss(applyShape(STATIC_CSS, t.look), u))].join("\n")
}

// Alpha for the FRAME band. The theme may set panelAlpha outright; otherwise
// match what the terminal *looks* like on screen, which is foot's own alpha
// multiplied by the Hyprland window-opacity rule (layer surfaces get no such
// rule, so the product has to be baked in).
function lookPanelAlpha(look: Theme["look"] | undefined): number {
  if (look?.panelAlpha !== undefined) return look.panelAlpha
  const term = look?.terminalAlpha ?? DEFAULT_LOOK.terminalAlpha
  const win = look?.opacity ?? DEFAULT_LOOK.opacity
  return term * win
}

// Current theme's panel alpha, for cairo-drawn parts of the FRAME bar (read
// on every draw, hence the cache).
export function panelAlpha(): number {
  return lookPanelAlpha(currentTheme()?.look)
}

// Palette key ("red") → "@red"; anything else (a hex) is used as-is.
function colorRef(c: ThemeColors, v: string): string {
  return v in c ? `@${v}` : v
}

function glassColors(c: ThemeColors, look?: ThemeLook): string {
  const g = { ...DEFAULT_GLASS, ...(look?.glass ?? {}) }
  const tint = colorRef(c, g.tint)
  return [
    `@define-color highlight ${colorRef(c, look?.highlight ?? "accent")};`,
    `@define-color highlight_fg ${colorRef(c, look?.highlightFg ?? "bg_dark")};`,
    // grey glass (Templar): the red of the rail's crusader cross (railArt.ts: hsv 356, 0.92, lit 0.9),
    // not the palette's pinker @red, so Settings and the rail are the one red
    `@define-color st_accent ${look?.stain === "grey" ? "#e61220" : "@highlight"};`,
    `@define-color st_accent_fg ${look?.stain === "grey" ? "@fg_bright" : "@highlight_fg"};`,
    `@define-color st_frame mix(@bg_dark, @fg_bright, 0.04);`,
    `@define-color st_panel mix(@bg_dark, @fg_bright, 0.075);`,
    `@define-color glass_panel alpha(mix(@bg_dark, ${tint}, ${g.frost}), ${g.alpha});`,
    `@define-color glass_card alpha(mix(@bg_dark, ${tint}, ${g.frost}), ${g.card});`,
    `@define-color glass_border alpha(@fg_bright, ${g.border});`,
    `@define-color glass_line alpha(@fg_bright, ${g.line});`,
    `@define-color glass_focus alpha(@fg_bright, ${g.focus});`,
    `@define-color glass_dim alpha(@bg_dark, ${g.dim});`,
    `@define-color glass_divider alpha(${tint}, ${g.divider});`,
  ].join("\n")
}

function generateCSS(c: ThemeColors, look?: ThemeLook): string {
  return defineColors(c) + "\n" + glassColors(c, look) + "\n" + applyShape(STATIC_CSS, look)
}

// Get current theme name from file; Templar on a machine that has not chosen one
const DEFAULT_THEME = "templar"
function getCurrentThemeName(): string {
  try {
    const current = readFile(`${THEME_DIR}/.current`)
    return current?.trim() || DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

// The parsed current theme. Only applyTheme() changes .current, and it
// replaces this, so it's read from disk once per switch rather than per frame.
let cached: { theme: Theme | null } | null = null
function currentTheme(): Theme | null {
  if (!cached) cached = { theme: loadTheme(getCurrentThemeName()) }
  return cached.theme
}

// Initialize theme on startup
export function initTheme() {
  const themeName = getCurrentThemeName()
  const theme = currentTheme()
  if (theme) {
    app.apply_css(buildCss(theme), true)
    print(`Loaded theme: ${themeName}`)
  }
}

// Cairo-drawn widgets (frame band, shield HUD, edge fillets, overlays) read
// theme colours inside their draw callbacks; a CSS swap alone does not make GTK
// redraw them, so ask every window to repaint after the stylesheet changes.
function redrawAll() {
  for (const w of app.get_windows()) w.queue_draw()
}

// Re-apply the current theme's CSS without changing the theme. Used when the
// display scale (U) changes so the regenerated, rescaled stylesheet takes effect.
export function reapplyCss() {
  const theme = currentTheme()
  if (theme) { app.apply_css(buildCss(theme), true); redrawAll() }
}

// Firefox: write chrome/theme.css (imported by userChrome.css/userContent.css)
// into every profile that uses a userChrome, so the browser's toolbar, URL bar,
// sidebar, menus and new-tab page use the same colours as the terminal. The
// see-through part comes from Hyprland (theme look opacity), like other windows.
function firefoxThemeCss(t: Theme): string {
  const c = t.colors
  return `/* Generated by the AGS theme switcher (ags/theme.ts) - theme: ${t.name}. Don't edit. */
:root {
  --uc-bg: ${c.bg} !important;
  --uc-content-bg: ${c.bg} !important;
  --uc-bar-bg: ${c.bg} !important;
  --uc-field-bg: ${c.bg_light} !important;
  --uc-field-focus-bg: ${c.bg_dark} !important;

  --lwt-accent-color: ${c.bg} !important;
  --lwt-text-color: ${c.fg} !important;
  --toolbar-bgcolor: ${c.bg} !important;
  --toolbar-color: ${c.fg} !important;
  --toolbar-field-background-color: ${c.bg_light} !important;
  --toolbar-field-color: ${c.fg} !important;
  --toolbar-field-focus-background-color: ${c.bg_dark} !important;
  --toolbar-field-focus-color: ${c.fg_bright} !important;
  --toolbar-field-border-color: ${c.bg_lighter} !important;
  --tab-selected-bgcolor: ${c.bg_light} !important;
  --tab-selected-textcolor: ${c.fg_bright} !important;
  --arrowpanel-background: ${c.bg} !important;
  --arrowpanel-color: ${c.fg} !important;
  --arrowpanel-border-color: ${c.bg_lighter} !important;
  --sidebar-background-color: ${c.bg} !important;
  --sidebar-text-color: ${c.fg} !important;
  --lwt-sidebar-background-color: ${c.bg} !important;
  --lwt-sidebar-text-color: ${c.fg} !important;
  --urlbarView-highlight-background: ${c.bg_lighter} !important;
  --newtab-background-color: ${c.bg} !important;
  --newtab-background-color-secondary: ${c.bg_light} !important;
  --newtab-text-primary-color: ${c.fg} !important;
  --in-content-page-background: ${c.bg} !important;
}
`
}

function writeFirefoxTheme(t: Theme) {
  const css = firefoxThemeCss(t)
  const written = new Set<string>()
  for (const base of [GLib.get_home_dir() + "/.mozilla/firefox", GLib.get_home_dir() + "/.config/mozilla/firefox"]) {
    let dir: GLib.Dir | null = null
    try { dir = GLib.Dir.open(base, 0) } catch { continue }
    let name: string | null
    while ((name = dir.read_name()) !== null) {
      const chrome = `${base}/${name}/chrome`
      if (!GLib.file_test(`${chrome}/userChrome.css`, GLib.FileTest.EXISTS)) continue
      // Profiles may share one symlinked chrome dir (the dotfiles copy): follow it.
      let real = chrome
      try { if (GLib.file_test(chrome, GLib.FileTest.IS_SYMLINK)) real = GLib.canonicalize_filename(GLib.file_read_link(chrome), `${base}/${name}`) } catch {}
      if (written.has(real)) continue
      written.add(real)
      try { writeFile(`${real}/theme.css`, css) } catch (e) { print(`  Error writing Firefox theme: ${e}`) }
    }
    dir.close()
  }
  if (written.size) print(`  Updated Firefox (${written.size} chrome dir(s); restart Firefox to see it)`)
}

export async function applyTheme(themeName: string) {
  const theme = loadTheme(themeName)
  if (!theme) {
    print(`Theme not found: ${themeName}`)
    return
  }

  print(`Applying theme: ${themeName}`)
  const c = theme.colors

  // Record the new theme first: the cairo widgets (frame band)
  // read panelAlpha() from the *current* theme inside their draw callbacks,
  // so writing .current after redrawAll() left them painted with the old alpha.
  writeFile(`${THEME_DIR}/.current`, themeName)
  cached = { theme }

  // Update AGS CSS (this will smoothly transition)
  app.apply_css(buildCss(theme), true)
  redrawAll()

  // Foot colours: the whole of foot/colors.ini (gitignored, included by the
  // tracked foot.ini) is regenerated, so the tracked file is never rewritten.
  const footColors = GLib.get_home_dir() + "/.config/foot/colors.ini"
  try {
    const h = stripHash
    const alpha = theme.look?.terminalAlpha ?? DEFAULT_LOOK.terminalAlpha
    writeFile(footColors, [
      "[colors-dark]",
      `alpha=${alpha}`,
      "blur=yes",
      `background=${h(c.bg)}`,
      `foreground=${h(c.fg)}`,
      ...[c.bg_light, c.red, c.green, c.yellow, c.blue, c.magenta, c.cyan, c.fg_dim].map((v, i) => `regular${i}=${h(v)}`),
      ...[c.gray, c.red_bright, c.green_bright, c.yellow_bright, c.blue_bright, c.magenta_bright, c.cyan_bright, c.fg_bright].map((v, i) => `bright${i}=${h(v)}`),
    ].join("\n") + "\n")
    print("  Updated foot")
  } catch (e) {
    print(`  Error updating foot: ${e}`)
  }

  // Zathura as the terminal is: the theme's background at the terminal's alpha with the page itself
  // clear, so only the background is translucent and the text stays whole, and the theme's
  // foreground for the text. zathura/theme-colors is gitignored and included by the tracked
  // zathurarc; an open zathura takes it up with `:source`.
  try {
    const alpha = theme.look?.terminalAlpha ?? DEFAULT_LOOK.terminalAlpha
    const rgb = (hex: string) => [0, 2, 4].map(i => parseInt(stripHash(hex).slice(i, i + 2), 16)).join(",")
    writeFile(GLib.get_home_dir() + "/.config/zathura/theme-colors", [
      `set default-bg "rgba(${rgb(c.bg)},${alpha})"`,
      `set default-fg "${c.fg}"`,
      `set recolor-lightcolor "rgba(${rgb(c.bg)},0)"`,
      `set recolor-darkcolor "${c.fg}"`,
      `set statusbar-bg "rgba(${rgb(c.bg)},0)"`,
      `set statusbar-fg "${c.fg_dim}"`,
      `set inputbar-bg "${c.bg_light}"`,
      `set inputbar-fg "${c.fg}"`,
      // What a search finds: a wash of the theme's yellow the words show through. An opaque colour hides
      // them (zathura takes the colour's own alpha: highlight-transparency is gone).
      `set highlight-color "rgba(${rgb(c.yellow)},0.3)"`,
      `set highlight-active-color "rgba(${rgb(c.yellow_bright)},0.45)"`,
    ].join("\n") + "\n")
    print("  Updated zathura")
  } catch (e) {
    print(`  Error updating zathura: ${e}`)
  }

  // Apply GTK settings
  const gtk = theme.gtk
  const gset = (key: string, value: string) =>
    execAsync(["gsettings", "set", "org.gnome.desktop.interface", key, value]).catch(() => {})
  await gset("gtk-theme", gtk.theme)
  await gset("icon-theme", gtk.iconTheme)
  await gset("cursor-theme", gtk.cursorTheme)
  await gset("color-scheme", gtk.colorScheme)

  // Force GTK apps to reload theme by toggling it
  await gset("gtk-theme", "")
  await gset("gtk-theme", gtk.theme)

  print("  Updated GTK")

  // Apply Hyprland settings (layout + look), live and persisted for next login
  const lua = themeHyprLua(theme)
  try {
    writeFile(GLib.get_home_dir() + "/.config/hypr/custom/theme.lua", lua)
  } catch (e) {
    print(`  Error writing hypr/custom/theme.lua: ${e}`)
  }
  await hyprEval(lua).catch((e) => print(`  Hyprland eval failed: ${e}`))
  await hyprSetCursor(gtk.cursorTheme, 20).catch(() => {})
  print("  Updated Hyprland")

  writeFirefoxTheme(theme)

  print(`Theme applied: ${themeName}`)
}
