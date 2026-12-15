import { readFile, writeFile } from "ags/file"
import { execAsync } from "ags/process"
import app from "ags/gtk3/app"
import GLib from "gi://GLib"
import { scaleCss, scopedCss, extraFactors } from "./scale"
import { hyprSetOption, hyprConfigIsLua } from "./compositor"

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
  panelAlpha?: number       // edge sidebar panel + handle + FRAME bar alpha; defaults to terminalAlpha*opacity
  // Selection/active colour for the glass popups (selected nav item, active
  // toggles, command-bar badge, focus ring). A palette key ("red") or a hex.
  highlight?: string
  highlightFg?: string      // text on a solid highlight; palette key or hex (default bg_dark)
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
// `border-radius: 16px /*@panel-radius*/;` — the theme's value replaces the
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
    "-- Generated by the AGS theme switcher (theme.ts) — overwritten on every theme change.",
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

// Periodic table category colours (PeriodicTable.tsx) — one palette colour per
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

// The structural stylesheet is static — every color is a GTK named color
// (@bg, @accent, ...) resolved by the @define-color header that generateCSS()
// prepends from the active theme. Swapping themes only swaps that header.
const STATIC_CSS = `
    /* === STAR WARS TERMINAL THEME === */

    /* Glass — one look for every popup (settings, command bar, flyouts, break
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

    /* Sidebar container - Holographic */
    #sidebar-bg {
      background: @bg_dark;
      border-radius: 0;
      padding: 0;
      border: 1px solid @bg_light;
      border-left: 2px solid @bg_lighter;
    }

    #edge-strip {
      background: transparent;
      min-width: 0;
      margin: 0;
    }

    #page-box {
      padding: 16px 14px;
      min-width: 260px;
      background: @bg_dark;
    }

    /* Tab Bar - Holographic navigation */
    #tab-bar {
      background: @bg_dark;
      border-bottom: 1px solid @bg_light;
      padding: 6px 6px;
    }
    #tab-btn {
      background: transparent;
      border: none;
      border-bottom: 2px solid transparent;
      border-radius: 4px 4px 0 0;
      padding: 7px 6px 5px 6px;
      margin: 0 1px;
      min-width: 42px;
      transition: all 150ms ease;
    }
    #tab-btn:hover {
      background: alpha(@accent, 0.07);
    }
    #tab-btn.active {
      background: linear-gradient(to top, alpha(@accent, 0.16), alpha(@accent, 0.02));
      border-bottom: 2px solid @accent;
      box-shadow: 0 6px 14px -6px alpha(@accent, 0.45);
    }
    #tab-icon {
      font-size: 19px;
      color: @fg_dim;
      margin-bottom: 3px;
    }
    #tab-btn:hover #tab-icon {
      color: @fg;
    }
    #tab-btn.active #tab-icon {
      color: @fg_bright;
    }
    #tab-label {
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 1px;
      margin-left: 1px;
      color: @fg_dim;
    }
    #tab-btn:hover #tab-label {
      color: @fg;
    }
    #tab-btn.active #tab-label {
      color: @fg_bright;
    }
    #tab-focus-btn {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 8px;
      padding: 1px 4px;
      margin: 3px 2px 0 2px;
      min-height: 14px;
      transition: all 150ms ease;
    }
    #tab-focus-btn:hover {
      border-color: @bg_lighter;
      background: alpha(@accent, 0.05);
    }
    #tab-focus-btn.focused {
      background: alpha(@accent, 0.12);
      border-color: alpha(@accent, 0.6);
      box-shadow: 0 0 10px alpha(@accent, 0.25);
    }
    #tab-focus-btn label {
      font-size: 8px;
      font-weight: 600;
      letter-spacing: 2px;
      margin-left: 2px;
      color: @fg_dim;
    }
    #tab-focus-btn:hover label {
      color: @fg;
    }
    #tab-focus-btn.focused label {
      color: @fg_bright;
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
    #title-blue {
      color: @cyan;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 3px;
      margin-bottom: 12px;
    }

    /* ============ PLANNER PAGE ============ */
    #planner-page {
      padding: 12px;
      background: @bg_dark;
    }
    #planner-header {
      margin-bottom: 8px;
    }
    #planner-info-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 4px 8px;
      margin-right: 4px;
    }
    #planner-info-btn:hover {
      background: @bg_light;
      border-color: @accent;
    }
    #planner-info-btn label {
      color: @fg_dim;
      font-size: 10px;
      font-weight: 700;
      font-style: italic;
    }
    #planner-info-btn:hover label {
      color: @fg_bright;
    }
    #planner-info-panel {
      background: alpha(@bg, 0.8);
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 10px 12px;
      margin: 4px 8px 8px 8px;
    }
    #planner-info-text {
      color: @fg_dim;
      font-size: 10px;
    }
    #planner-reload-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 4px 8px;
    }
    #planner-reload-btn:hover {
      background: @bg_light;
      border-color: @accent;
    }
    #planner-reload-btn label {
      color: @fg_dim;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
    }
    #planner-reload-btn:hover label {
      color: @fg_bright;
    }
    #planner-date-nav {
      margin-bottom: 6px;
      padding: 4px 0;
    }
    #planner-nav-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 4px 10px;
      margin: 0 4px;
    }
    #planner-nav-btn:hover {
      background: @bg_light;
      border-color: @accent;
    }
    #planner-nav-btn label {
      color: @fg_dim;
      font-size: 12px;
    }
    #planner-nav-btn:hover label {
      color: @fg_bright;
    }
    #planner-date {
      color: @cyan_bright;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 2px;
      margin: 0 8px;
      min-width: 200px;
    }

    /* ── Day calendar grid ── */
    #plan-grid {
      padding: 0;
    }

    /* Horizontal grid line between each hour */
    #plan-gridline {
      background: @gray;
      min-height: 1px;
    }

    /* Half-hour line (faint) */
    #plan-halfline {
      background: @bg_lighter;
      min-height: 1px;
    }

    /* Vertical divider between hour label and cell */
    #plan-divider {
      background: @gray;
      min-width: 1px;
    }

    #plan-row {
      padding: 0;
      margin: 0;
    }

    /* Hour label on the left */
    #plan-hour-label {
      color: @blue;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 1px;
      padding: 2px 6px 0 4px;
      min-width: 32px;
    }

    /* Cell area right of divider */
    #plan-cell {
      padding: 2px 4px;
    }

    /* Event block */
    #plan-event {
      background: mix(@bg_light, @accent, 0.2);
      border-left: 3px solid @accent;
      border-radius: 3px;
      padding: 1px 8px;
    }
    #plan-event-time {
      color: @fg_dim;
      font-size: 10px;
      font-weight: 700;
    }
    #plan-event-text {
      color: @fg_bright;
      font-size: 11px;
      font-weight: 600;
    }

    /* Schedule event (from schedule.plan — read-only, muted template) */
    #plan-event.schedule {
      background: @bg;
      border-left: 2px solid @bg_lighter;
    }
    #plan-event.schedule #plan-event-time { color: alpha(@gray, 0.7); }
    #plan-event.schedule #plan-event-text { color: @gray; }

    /* 3-dot menu button (cal events + kanban cards) */
    #planner-dots-btn {
      background: transparent;
      border: none;
      padding: 0 4px;
      min-width: 16px;
      min-height: 14px;
    }
    #planner-dots-btn:hover {
      background: alpha(@accent, 0.15);
      border-radius: 3px;
    }
    #planner-dots-btn label {
      color: @fg_dim;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 1px;
    }
    #planner-dots-btn:hover label {
      color: @fg_bright;
    }

    /* Popover menu */
    popover.background {
      background-color: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
    }
    popover contents {
      background-color: transparent;
      padding: 4px 0;
    }
    #planner-popover-item {
      background: transparent;
      border: none;
      border-radius: 0;
      padding: 6px 16px;
    }
    #planner-popover-item:hover {
      background: alpha(@accent, 0.15);
    }
    #planner-popover-item label {
      color: @fg_bright;
      font-size: 11px;
      font-weight: 600;
    }
    #planner-popover-item:hover label {
      color: @fg_bright;
    }
    #planner-popover-item-danger {
      background: transparent;
      border: none;
      border-radius: 0;
      padding: 6px 16px;
    }
    #planner-popover-item-danger:hover {
      background: alpha(@red, 0.15);
    }
    #planner-popover-item-danger label {
      color: @red;
      font-size: 11px;
      font-weight: 600;
    }
    #planner-popover-item-danger:hover label {
      color: @red_bright;
    }

    /* Inline entry for adding/editing events */
    #plan-entry {
      background: mix(@bg_light, @accent, 0.2);
      color: @fg_bright;
      border: 1px solid @accent;
      border-radius: 3px;
      padding: 2px 8px;
      font-size: 10px;
      caret-color: @accent;
    }

    /* Drag guide line — grey dotted, full pane width */
    #plan-drag-guide {
      background: transparent;
      border-top: 1px dotted @fg_dim;
      min-height: 1px;
    }

    /* Burgundy now-line */
    #plan-now-line {
      background: @red;
    }

    /* Empty state */
    #planner-empty {
      padding: 30px 20px;
    }
    #planner-empty-title {
      color: @cyan;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-bottom: 14px;
    }
    #planner-empty-path {
      color: @cyan_bright;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 1px;
      margin-bottom: 10px;
    }
    #planner-empty-hint {
      color: @fg_dim;
      font-size: 9px;
      font-weight: 500;
      letter-spacing: 1px;
      margin-bottom: 2px;
    }
    #planner-panel {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 10px 12px;
      margin-bottom: 8px;
    }
    #planner-create-btn {
      background: @bg;
      border: 1px solid alpha(@green, 0.4);
      border-radius: 4px;
      padding: 10px 20px;
      margin-top: 16px;
    }
    #planner-create-btn:hover {
      background: mix(@bg_light, @green, 0.15);
      border-color: @green_bright;
      box-shadow: inset 0 0 12px alpha(@green_bright, 0.3);
    }
    #planner-create-btn label {
      color: @green_bright;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 2px;
    }
    #planner-create-btn:hover label {
      color: @green_bright;
    }
    #planner-footer-bar {
      padding: 4px 4px;
    }
    #planner-footer {
      color: @fg_dim;
      font-size: 8px;
      font-weight: 600;
      letter-spacing: 2px;
      padding: 0 4px;
    }

    /* ── Inner tabs (CAL / BOARD) ── */
    #planner-inner-tabs {
      padding: 0;
    }
    #planner-inner-tab {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 5px 12px;
      margin: 0 3px;
      min-width: 40px;
    }
    #planner-inner-tab:hover {
      background: @bg_light;
      border-color: @gray;
    }
    #planner-inner-tab.active {
      background: @bg_light;
      border: 1px solid @accent;
    }
    #planner-inner-tab label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @fg_dim;
    }
    #planner-inner-tab:hover label {
      color: @fg_bright;
    }
    #planner-inner-tab.active label {
      color: @accent;
    }

    /* ── Kanban subpane tabs (TODO / DOING / DONE) ── */
    #kanban-subpane-tabs {
      padding: 2px 0 6px 0;
    }
    #kanban-subpane-tab {
      background: alpha(@bg_light, 0.4);
      border: 1px solid @bg_lighter;
      border-radius: 3px;
      padding: 4px 8px;
      margin: 0 2px;
    }
    #kanban-subpane-tab:hover {
      background: alpha(@bg_lighter, 0.6);
      border-color: @gray;
    }
    #kanban-subpane-tab.active {
      background: alpha(@bg_light, 0.7);
      border: 1px solid @accent;
    }
    #kanban-subpane-tab label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    #kanban-subpane-tab:hover label {
      color: @fg_bright;
    }
    #kanban-subpane-tab.active label {
      color: @accent;
    }

    /* ── Board selector header ── */
    #kanban-board-header {
      padding: 2px 4px 2px 4px;
      min-height: 28px;
    }
    button#kanban-board-selector {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 2px 10px;
      margin: 0 3px;
      min-width: 40px;
    }
    button#kanban-board-selector:hover {
      background: @bg_light;
      border-color: @accent;
    }
    button#kanban-board-selector label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @fg_dim;
    }
    button#kanban-board-selector:hover label {
      color: @fg_bright;
    }
    #board-modal-backdrop {
      background: alpha(@bg_dark, 0.6);
    }
    #board-modal {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 8px;
      padding: 20px 28px;
      min-width: 280px;
    }
    #board-modal-title {
      color: @cyan_bright;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 3px;
      margin-bottom: 16px;
    }
    #board-modal-content {
      padding: 0;
    }
    #board-modal-msg {
      color: @fg_dim;
      font-size: 10px;
      letter-spacing: 1px;
    }

    /* ── Kanban card ── */
    #kanban-card {
      background: mix(@bg_light, @accent, 0.2);
      border-left: 3px solid @accent;
      border-radius: 3px;
      padding: 6px 8px;
      margin: 3px 4px;
    }
    #kanban-card.done {
      background: @bg;
      border-left: 2px solid @bg_lighter;
    }
    #kanban-card-title {
      color: @fg_bright;
      font-size: 11px;
      font-weight: 600;
    }
    #kanban-card.done #kanban-card-title {
      color: @gray;
    }
    #kanban-card-desc {
      color: @fg_dim;
      font-size: 9px;
      margin-top: 2px;
    }
    #kanban-card.done #kanban-card-desc {
      color: alpha(@gray, 0.7);
    }
    #kanban-card-badge {
      color: @accent;
      background: alpha(@accent, 0.12);
      font-size: 8px;
      font-weight: 700;
      letter-spacing: 1px;
      padding: 1px 6px;
      border-radius: 2px;
      margin-top: 4px;
    }
    #kanban-card.done #kanban-card-badge {
      color: @gray;
      background: alpha(@gray, 0.12);
    }

    /* Move / delete buttons on cards */
    #kanban-move-btn {
      background: alpha(@bg_light, 0.4);
      border: 1px solid @bg_lighter;
      border-radius: 3px;
      padding: 2px 6px;
      margin: 0 1px;
    }
    #kanban-move-btn:hover {
      background: @bg_light;
      border-color: @accent;
    }
    #kanban-move-btn label {
      font-size: 10px;
      font-weight: 700;
      color: @fg_dim;
    }
    #kanban-move-btn:hover label {
      color: @fg_bright;
    }
    #kanban-delete-btn {
      background: alpha(mix(@bg_light, @red, 0.15), 0.4);
      border: 1px solid alpha(@red, 0.35);
      border-radius: 3px;
      padding: 2px 6px;
      margin: 0 1px;
    }
    #kanban-delete-btn:hover {
      background: mix(@bg_light, @red, 0.15);
      border-color: @red;
    }
    #kanban-delete-btn label {
      font-size: 10px;
      font-weight: 700;
      color: @red;
    }
    #kanban-delete-btn:hover label {
      color: @red_bright;
    }

    /* ── Add item button + entry ── */
    #kanban-add-btn {
      background: transparent;
      border: 1px dashed @bg_lighter;
      border-radius: 3px;
      padding: 6px 8px;
      margin: 6px 4px;
    }
    #kanban-add-btn:hover {
      background: alpha(@bg_lighter, 0.4);
      border-color: @accent;
    }
    #kanban-add-btn label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    #kanban-add-btn:hover label {
      color: @accent;
    }
    #kanban-add-entry {
      background: mix(@bg_light, @accent, 0.2);
      color: @fg_bright;
      border: 1px solid @accent;
      border-radius: 3px;
      padding: 4px 8px;
      margin: 4px 4px;
      font-size: 10px;
      caret-color: @accent;
    }
    /* ── Checklist items on card ── */
    #kanban-card-checklist-box {
      margin-top: 4px;
    }
    #kanban-card-check-row {
      padding: 1px 0;
    }
    #kanban-card-check-icon {
      color: @accent;
      font-size: 8px;
      font-weight: 700;
      margin-right: 4px;
      min-width: 18px;
    }
    #kanban-card-check-label {
      color: @fg;
      font-size: 9px;
      font-weight: 500;
    }
    #kanban-card-check-label.checked {
      color: @gray;
    }
    #kanban-card.done #kanban-card-check-icon {
      color: @gray;
    }
    #kanban-card.done #kanban-card-check-label {
      color: alpha(@gray, 0.7);
    }

    /* ══════════════════════════════════════════════
       Card detail modal — GitHub Issue exact clone
       bg: @bg_dark  surface: @bg  border: @bg_lighter
       text: @fg_bright  muted: @fg_dim  link: @blue_bright
       ══════════════════════════════════════════════ */
    #cd-backdrop {
      background: alpha(@bg_dark, 0.7);
    }
    #cd-panel {
      background: @bg_dark;
      border: 1px solid @bg_lighter;
      border-radius: 12px;
      padding: 32px 40px;
      min-width: 900px;
      min-height: 600px;
    }
    #cd-body {
      background: transparent;
    }

    /* Title row */
    #cd-title-row {
      margin-bottom: 8px;
    }
    #cd-title {
      color: @fg_bright;
      font-size: 26px;
      font-weight: 600;
    }
    #cd-title-entry {
      background: @bg_dark;
      color: @fg_bright;
      border: 1px solid @blue_bright;
      border-radius: 6px;
      padding: 8px 14px;
      font-size: 24px;
      font-weight: 600;
      caret-color: @blue_bright;
    }

    /* Close X button */
    #cd-close-btn {
      background: transparent;
      border: none;
      padding: 6px 10px;
      border-radius: 6px;
    }
    #cd-close-btn:hover {
      background: alpha(@fg_dim, 0.12);
    }
    #cd-close-btn label {
      color: @fg_dim;
      font-size: 18px;
    }
    #cd-close-btn:hover label {
      color: @fg_bright;
    }

    /* Badge row (status + board path) */
    #cd-badge-row {
      margin-bottom: 12px;
    }
    #cd-status-badge {
      font-size: 12px;
      font-weight: 600;
      padding: 4px 12px;
      border-radius: 24px;
    }
    #cd-status-badge.todo {
      background: @bg_lighter;
      color: @fg_bright;
    }
    #cd-status-badge.doing {
      background: alpha(@yellow, 0.2);
      color: @yellow;
    }
    #cd-status-badge.done {
      background: @green;
      color: @fg_bright;
    }
    #cd-path-label {
      color: @fg_dim;
      font-size: 12px;
      font-weight: 400;
    }

    /* Separator line */
    #cd-separator {
      background: @bg_lighter;
      min-height: 1px;
      margin-bottom: 16px;
    }

    /* Two-column layout */
    #cd-columns {
      background: transparent;
    }

    /* Left column */
    #cd-left {
      padding-right: 32px;
    }

    /* Description box (GitHub comment style) */
    #cd-desc-box {
      border: 1px solid @bg_lighter;
      border-radius: 6px;
      margin-bottom: 24px;
    }
    #cd-desc-header {
      background: @bg;
      border-bottom: 1px solid @bg_lighter;
      border-radius: 6px 6px 0 0;
      padding: 10px 16px;
    }
    #cd-desc-header label {
      font-size: 13px;
      font-weight: 600;
      color: @fg_dim;
    }
    #cd-desc-scroll {
      background: @bg_dark;
      border: none;
      border-radius: 0 0 6px 6px;
      padding: 0;
    }
    textview#cd-desc-view {
      background: @bg_dark;
      color: @fg_bright;
    }
    textview#cd-desc-view text {
      background: @bg_dark;
      color: @fg_bright;
      caret-color: @blue_bright;
      font-size: 14px;
    }

    /* Checklist section */
    #cd-check-section {
      background: transparent;
      margin-top: 8px;
    }
    #cd-check-header-row {
      margin-bottom: 8px;
    }
    #cd-section-label {
      font-size: 16px;
      font-weight: 600;
      color: @fg_bright;
    }

    /* Progress bar */
    #cd-progress-bar {
      border-radius: 4px;
      margin-bottom: 8px;
    }
    #cd-progress-fill {
      background: @green;
      border-radius: 4px 0 0 4px;
      min-height: 8px;
    }
    #cd-progress-empty {
      background: @bg_lighter;
      border-radius: 0 4px 4px 0;
      min-height: 8px;
    }

    /* Checklist rows */
    #cd-check-row {
      padding: 6px 8px;
      border-radius: 6px;
    }
    #cd-check-row:hover {
      background: alpha(@bg, 0.8);
    }
    #cd-checkbox {
      background: transparent;
      border: none;
      padding: 2px;
      min-width: 24px;
      min-height: 24px;
      border-radius: 4px;
    }
    #cd-checkbox:hover {
      background: alpha(@bg_lighter, 0.5);
    }
    #cd-checkbox label {
      font-size: 16px;
    }
    .checked {
      color: @gray;
    }

    /* Remove item button */
    #cd-remove-btn {
      background: transparent;
      border: none;
      padding: 4px 8px;
      border-radius: 6px;
      opacity: 0.3;
    }
    #cd-remove-btn:hover {
      background: alpha(@red, 0.1);
      opacity: 1;
    }
    #cd-remove-btn label {
      font-size: 12px;
    }

    /* Add entry */
    #cd-add-entry {
      background: @bg_dark;
      color: @fg_dim;
      border: 1px solid @bg_lighter;
      border-radius: 6px;
      padding: 10px 14px;
      font-size: 13px;
      caret-color: @blue_bright;
    }
    #cd-add-entry:focus {
      background: @bg_dark;
      color: @fg_bright;
      border-color: @blue_bright;
      box-shadow: 0 0 0 3px alpha(@blue_bright, 0.3);
    }

    /* ── Right sidebar (GitHub style) ── */
    #cd-sidebar {
      min-width: 260px;
      padding: 0 0 0 32px;
      border-left: 1px solid @bg_lighter;
    }
    #cd-sidebar-section {
      padding: 16px 0;
      border-bottom: 1px solid @bg_lighter;
    }
    #cd-sidebar-header {
      font-size: 12px;
      font-weight: 600;
      color: @fg_bright;
      margin-bottom: 6px;
    }
    #cd-sidebar-value {
      color: @fg_dim;
      font-size: 13px;
      font-weight: 400;
      margin-top: 2px;
    }

    /* Move buttons in sidebar */
    #cd-move-btn {
      background: @bg_light;
      border: 1px solid @bg_lighter;
      border-radius: 6px;
      padding: 6px 16px;
      margin-top: 8px;
    }
    #cd-move-btn:hover {
      background: @bg_lighter;
      border-color: @fg_dim;
    }
    #cd-move-btn label {
      font-size: 12px;
      font-weight: 500;
      color: @fg;
    }
    #cd-move-btn:hover label {
      color: @fg_bright;
    }

    /* Sidebar 3-dot menu button */
    #cd-dots-btn {
      background: transparent;
      border: none;
      padding: 2px 6px;
      border-radius: 4px;
    }
    #cd-dots-btn:hover {
      background: alpha(@fg_dim, 0.12);
    }
    #cd-dots-btn label {
      color: @fg_dim;
      font-size: 14px;
      font-weight: 700;
    }
    #cd-dots-btn:hover label {
      color: @fg_bright;
    }

    /* Delete button (red, bottom of sidebar) */
    #cd-delete-btn {
      background: transparent;
      border: none;
      border-radius: 6px;
      padding: 8px 12px;
    }
    #cd-delete-btn:hover {
      background: alpha(@red, 0.1);
    }
    #cd-delete-btn label {
      color: @red;
      font-size: 12px;
      font-weight: 500;
    }
    #cd-delete-btn:hover label {
      color: @red_bright;
    }

    #kanban-edit-entry {
      background: mix(@bg_light, @accent, 0.2);
      color: @fg_bright;
      border: 1px solid @accent;
      border-radius: 3px;
      padding: 1px 6px;
      font-size: 10px;
      caret-color: @accent;
      min-width: 60px;
    }

    /* ============ HOME PAGE - Holographic Star Citizen Style ============ */
    #home-page-scroll {
      background: @bg_dark;
    }
    #home-page-scroll scrollbar {
      opacity: 0;
      min-width: 0;
    }
    #home-page {
      padding: 12px;
      background: @bg_dark;
    }

    /* Section Header */
    #section-header {
      color: @cyan;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-bottom: 10px;
    }

    /* System Toggles Row — single compact row of round controls */
    #sys-toggles-row {
      margin-bottom: 8px;
    }
    #sys-toggles-row flowboxchild {
      padding: 0;
      margin: 0;
    }
    #sys-toggle {
      background: linear-gradient(180deg, @bg_light, @bg);
      border: 1px solid @bg_lighter;
      border-radius: 9999px;
      padding: 0;
      margin: 0 1px;
      min-width: 48px;
      min-height: 48px;
    }
    #sys-toggle:hover {
      background: @bg_light;
      border-color: @gray;
    }
    #sys-toggle:active {
      background: @bg_dark;
    }
    #sys-toggle.active {
      background: alpha(@accent, 0.12);
      border: 1px solid @accent;
      box-shadow: inset 0 0 10px alpha(@accent, 0.3);
    }
    #sys-toggle-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      margin-left: 1px;
      color: @fg_dim;
    }
    #sys-toggle:hover #sys-toggle-label {
      color: @fg;
    }
    #sys-toggle.active #sys-toggle-label {
      color: @accent;
    }

    /* Clock Panel */
    #clock-panel {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 14px;
      margin-bottom: 10px;
    }
    #clock-time {
      color: @cyan_bright;
      font-size: 38px;
      font-weight: 700;
      letter-spacing: 4px;
    }
    #clock-date {
      color: @fg_dim;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 2px;
      margin-bottom: 8px;
    }
    #clock-secondary {
      background: alpha(@bg_dark, 0.5);
      border-top: 1px solid @bg_lighter;
      padding: 8px 0 0 0;
      margin-top: 6px;
    }
    #clock-alt-label {
      color: @fg_dim;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
    }
    #clock-alt-time {
      color: @fg_dim;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: 2px;
    }

    /* Control Panels (Brightness/Volume) */
    #control-panel {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 10px 12px;
      margin-bottom: 8px;
    }
    #control-header {
      margin-bottom: 8px;
    }
    #control-icon {
      font-size: 14px;
      color: @fg_dim;
      margin-right: 4px;
    }
    #control-icon-btn {
      background: transparent;
      border: none;
      padding: 2px 4px;
      margin-right: 4px;
    }
    #control-icon-btn:hover #control-icon {
      color: @fg_bright;
    }
    #control-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @fg_dim;
    }
    #control-value {
      font-size: 11px;
      font-weight: 700;
      color: @cyan_bright;
      letter-spacing: 1px;
    }
    #control-bar-container {
      min-height: 140px;
      padding: 4px 0;
    }
    #control-segment {
      min-height: 5px;
      border-radius: 1px;
      border: none;
      padding: 0;
      margin: 1px 0;
    }
    #control-segment.unlit {
      background: alpha(@bg_lighter, 0.5);
    }
    #control-segment.lit {
      background: @accent;
    }
    #control-segment:hover {
      background: @gray;
    }
    #control-segment.lit:hover {
      background: @fg_bright;
    }

    /* Status Panel (Battery) */
    #status-panel {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 10px 12px;
    }
    #status-icon {
      font-size: 14px;
      color: @cyan;
      margin-right: 8px;
    }
    #status-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @fg_dim;
    }
    #status-value {
      font-size: 12px;
      font-weight: 700;
      color: @cyan_bright;
      letter-spacing: 1px;
      margin-right: 8px;
    }
    #status-indicator {
      font-size: 8px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @cyan_bright;
      background: alpha(@bg_lighter, 0.6);
      padding: 2px 6px;
      border-radius: 2px;
    }

    /* Tools Row */
    #tools-row {
      margin-bottom: 12px;
    }
    #tool-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 10px 12px;
      margin: 0 4px;
      min-width: 64px;
      transition: all 150ms linear;
    }
    #tool-btn:hover {
      background: @bg_light;
      border-color: @accent;
      box-shadow: inset 0 0 12px alpha(@accent, 0.3);
    }
    #tool-btn-icon {
      font-size: 20px;
      color: @fg_dim;
      margin-bottom: 4px;
    }
    #tool-btn:hover #tool-btn-icon {
      color: @fg_bright;
    }
    #tool-btn-label {
      font-size: 8px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    #tool-btn:hover #tool-btn-label {
      color: @fg_bright;
    }

    /* Wallpaper selector styles */
    #core-header {
      padding: 0 8px;
      margin-bottom: 4px;
    }
    #core-reload-btn {
      background: transparent;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 4px 8px;
      transition: all 150ms linear;
    }
    #core-reload-btn:hover {
      background: @bg_light;
      border-color: @accent;
    }
    #core-reload-btn label {
      font-size: 14px;
      color: @fg_dim;
    }
    #core-reload-btn:hover label {
      color: @fg_bright;
    }
    #wallpaper-tab-bar {
      background: @bg_dark;
      border-bottom: 1px solid @bg_light;
      padding: 6px;
      margin-bottom: 4px;
    }
    #wallpaper-sub-tab-bar {
      background: alpha(@bg_dark, 0.6);
      padding: 4px 6px;
      margin-bottom: 4px;
    }
    #wallpaper-sub-tab-btn {
      background: alpha(@bg_light, 0.4);
      border: 1px solid @bg_light;
      border-radius: 3px;
      padding: 4px 8px;
      margin: 0 2px;
      transition: all 150ms linear;
    }
    #wallpaper-sub-tab-btn:hover {
      background: alpha(@bg_lighter, 0.5);
      border-color: @gray;
    }
    #wallpaper-sub-tab-btn.active {
      background: alpha(@bg_lighter, 0.6);
      border: 1px solid @accent;
    }
    #wallpaper-sub-tab-btn #tab-icon {
      font-size: 12px;
      color: @fg_dim;
      margin-bottom: 1px;
    }
    #wallpaper-sub-tab-btn:hover #tab-icon {
      color: @fg;
    }
    #wallpaper-sub-tab-btn.active #tab-icon {
      color: @fg_bright;
    }
    #wallpaper-sub-tab-btn #tab-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    #wallpaper-sub-tab-btn:hover #tab-label {
      color: @fg;
    }
    #wallpaper-sub-tab-btn.active #tab-label {
      color: @fg_bright;
    }
    #wallpaper-tab-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 8px 12px;
      margin: 0 3px;
      transition: all 150ms linear;
    }
    #wallpaper-tab-btn:hover {
      background: @bg_light;
      border-color: @gray;
    }
    #wallpaper-tab-btn.active {
      background: @bg_light;
      border: 1px solid @accent;
      box-shadow: inset 0 0 12px alpha(@accent, 0.3);
    }
    #wallpaper-tab-btn #tab-icon {
      font-size: 16px;
      color: @fg_dim;
      margin-bottom: 2px;
    }
    #wallpaper-tab-btn:hover #tab-icon {
      color: @fg;
    }
    #wallpaper-tab-btn.active #tab-icon {
      color: @fg_bright;
    }
    #wallpaper-tab-btn #tab-label {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 1.5px;
      color: @fg_dim;
    }
    #wallpaper-tab-btn:hover #tab-label {
      color: @fg;
    }
    #wallpaper-tab-btn.active #tab-label {
      color: @fg_bright;
    }
    #wallpaper-thumb {
      background: alpha(@bg_light, 0.4);
      border: 1px solid @bg_lighter;
      border-radius: 6px;
      padding: 4px;
      margin: 4px 0;
      transition: all 150ms linear;
    }
    #wallpaper-thumb:hover {
      background: alpha(@bg_lighter, 0.6);
      border-color: @accent;
      box-shadow: 0 0 8px alpha(@accent, 0.2);
    }
    #video-badge {
      background: alpha(#000000, 0.7);
      border-radius: 4px;
      padding: 4px 8px;
      margin: 6px;
    }
    #video-badge label {
      font-size: 12px;
      color: @fg_bright;
    }
    #video-name {
      font-size: 9px;
      font-weight: 600;
      color: @fg_dim;
      margin-top: 4px;
      letter-spacing: 0.5px;
    }
    #wallpaper-empty {
      padding: 40px 20px;
    }
    #wallpaper-empty #status-icon {
      font-size: 32px;
      color: @fg_dim;
      margin-bottom: 12px;
    }
    #wallpaper-empty #status-label {
      font-size: 10px;
      color: @fg_dim;
    }
    #wallpaper-empty #status-sublabel {
      font-size: 8px;
      color: @fg_dim;
      margin-top: 4px;
    }
    #movie-folder {
      margin: 2px 0;
    }
    #movie-folder-header {
      background: alpha(@bg_light, 0.5);
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 10px 12px;
      transition: all 150ms linear;
    }
    #movie-folder-header:hover {
      background: @bg_light;
      border-color: @gray;
    }
    #folder-arrow {
      font-size: 10px;
      color: @accent;
      margin-right: 8px;
    }
    #folder-name {
      font-size: 11px;
      font-weight: 700;
      color: @cyan;
      letter-spacing: 0.5px;
    }
    #folder-count {
      font-size: 9px;
      color: @fg_dim;
      margin-right: 4px;
    }
    #movie-folder-content {
      padding: 4px 0 4px 8px;
    }

    /* Destination Overlay - Solar System UI */
    #destination-window {
      background: radial-gradient(ellipse at center, alpha(@bg_dark, 0.95) 0%, alpha(@bg_dark, 0.98) 100%);
    }
    /* Galaxy overlay: draws its own full-screen backdrop, so no padding. */
    #destination-overlay {
      background: transparent;
      padding: 0;
    }
    #destination-center {
      background: radial-gradient(circle at 30% 30%, @accent, @bg_lighter);
      border: 2px solid @fg_bright;
      border-radius: 50%;
      box-shadow: 0 0 30px alpha(@accent, 0.5),
                  0 0 60px alpha(@accent, 0.2),
                  inset 0 0 20px alpha(@fg_bright, 0.1);
      transition: all 200ms ease;
    }
    #destination-center:hover {
      border-color: @fg_bright;
      box-shadow: 0 0 40px alpha(@accent, 0.7),
                  0 0 80px alpha(@accent, 0.3),
                  inset 0 0 20px alpha(@fg_bright, 0.2);
    }
    #destination-center.selected {
      border-color: @fg_bright;
      box-shadow: 0 0 50px alpha(@fg_bright, 0.8),
                  0 0 100px alpha(@accent, 0.4);
    }
    #destination-center #destination-icon {
      font-size: 32px;
      color: @fg_bright;
    }
    #destination-node {
      background: radial-gradient(circle at 30% 30%, @gray, @bg_lighter);
      border: 2px solid @cyan;
      border-radius: 50%;
      box-shadow: 0 0 15px alpha(@gray, 0.4),
                  0 0 30px alpha(@gray, 0.1),
                  inset 0 0 10px alpha(@fg_bright, 0.05);
      transition: all 200ms ease;
    }
    #destination-node:hover {
      border-color: @fg_bright;
      box-shadow: 0 0 25px alpha(@accent, 0.6),
                  0 0 50px alpha(@accent, 0.2),
                  inset 0 0 15px alpha(@fg_bright, 0.1);
    }
    #destination-node.selected {
      background: radial-gradient(circle at 30% 30%, @accent, @bg_lighter);
      border-color: @fg_bright;
      box-shadow: 0 0 30px alpha(@fg_bright, 0.7),
                  0 0 60px alpha(@accent, 0.3);
    }
    #destination-node #destination-icon {
      font-size: 20px;
      color: @cyan_bright;
    }
    #destination-node:hover #destination-icon {
      color: @fg_bright;
    }

    /* Legacy styles kept for compatibility */
    #quick-toggles-row {
      padding: 6px 0;
    }
    #toggle-container {
      margin: 4px 6px;
    }
    #quick-toggle {
      background: @bg_dark;
      border-radius: 4px;
      padding: 0;
      margin: 0 0 4px 0;
      min-width: 44px;
      min-height: 44px;
      border: 1px solid alpha(@red, 0.3);
    }
    #quick-toggle:hover {
      background: @bg_light;
      border-color: alpha(@red, 0.55);
    }
    #quick-toggle.active {
      background: @bg_light;
      border: 1px solid @red;
    }
    #quick-toggle.active:hover {
      background: @bg_light;
    }
    #toggle-icon {
      font-size: 18px;
      color: alpha(@red, 0.45);
    }
    #quick-toggle:hover #toggle-icon {
      color: alpha(@red, 0.65);
    }
    #quick-toggle.active #toggle-icon {
      color: @red;
    }
    #toggle-label-btn {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      border-radius: 0;
    }
    #toggle-label-btn:hover {
      background: alpha(@red, 0.1);
    }
    #toggle-label {
      font-size: 8px;
      color: alpha(@red, 0.45);
      font-weight: 700;
      letter-spacing: 1px;
    }
    #toggle-label-btn #toggle-label {
      padding: 2px 4px;
    }

    /* LED Segment Bar - Red terminal style */
    #led-bar {
      margin-top: 6px;
    }
    #led-segment {
      min-width: 8px;
      min-height: 18px;
      border-radius: 2px;
      border: none;
      padding: 0;
      margin: 0 1px;
    }
    #led-segment.unlit {
      background: @bg_light;
    }
    #led-segment.lit,
    #led-segment.lit.green,
    #led-segment.lit.yellow,
    #led-segment.lit.red {
      background: @red;
    }
    #led-segment:hover {
      background: @bg_lighter;
    }
    #led-segment.lit:hover,
    #led-segment.lit.green:hover,
    #led-segment.lit.yellow:hover,
    #led-segment.lit.red:hover {
      background: @red_bright;
    }

    /* Brightness Card - Red terminal panel */
    #brightness-card {
      background: transparent;
      border-radius: 0;
      border: 1px solid alpha(@red, 0.3);
      border-left: 2px solid @red;
      padding: 10px 12px;
      margin-top: 10px;
    }
    #brightness-header {
      margin-bottom: 8px;
    }
    #brightness-icon {
      font-size: 14px;
      color: @red;
      margin-right: 8px;
    }
    #brightness-title {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 3px;
      color: alpha(@red, 0.55);
    }
    #brightness-percent {
      font-size: 11px;
      font-weight: 700;
      color: @red;
      letter-spacing: 1px;
    }

    /* Volume Card - Red terminal panel */
    #volume-card {
      background: transparent;
      border-radius: 0;
      border: 1px solid alpha(@red, 0.3);
      border-left: 2px solid @red;
      padding: 10px 12px;
      margin-top: 8px;
    }
    #volume-header {
      margin-bottom: 8px;
    }
    #volume-icon-btn {
      background: transparent;
      border: none;
      padding: 0;
      margin: 0;
      margin-right: 8px;
    }
    #volume-icon-btn:hover #volume-icon {
      color: @red_bright;
    }
    #volume-icon {
      font-size: 14px;
      color: @red;
    }
    #volume-title {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 3px;
      color: alpha(@red, 0.55);
    }
    #volume-percent {
      font-size: 11px;
      font-weight: 700;
      color: @red;
      letter-spacing: 1px;
    }

    /* Battery Card - Compact style */
    #battery-card {
      background: transparent;
      border-radius: 0;
      border: 1px solid alpha(@red, 0.3);
      border-left: 2px solid @red;
      padding: 10px 12px;
      margin-top: 10px;
      margin-bottom: 6px;
    }
    #battery-header {
      margin-bottom: 8px;
    }
    #battery-icon {
      font-size: 14px;
      color: @red;
      margin-right: 8px;
    }
    #battery-title {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 3px;
      color: alpha(@red, 0.55);
    }
    #battery-percent {
      font-size: 11px;
      font-weight: 700;
      color: @red;
      letter-spacing: 1px;
    }
    #battery-status-icon {
      font-size: 10px;
      color: @red;
    }
    #battery-level-bar {
      min-height: 8px;
    }
    #battery-level-bar trough {
      background: @bg_dark;
      border: 1px solid alpha(@red, 0.3);
      border-radius: 0;
      min-height: 8px;
    }
    #battery-level-bar block.filled {
      background: @red;
      border-radius: 0;
      min-height: 8px;
    }
    #battery-level-bar block.empty {
      background: transparent;
    }

    /* ============ POMODORO PAGE - Holographic Style ============ */
    #pomo-page {
      padding: 12px;
      background: @bg_dark;
    }

    /* Timer display panel */
    #pomo-timer-panel {
      background: transparent;
      border: none;
      margin-bottom: 10px;
    }
    #pomo-time-display {
      color: @fg_bright;
      font-size: 56px;
      font-weight: 700;
      letter-spacing: 4px;
    }
    #pomo-phase-label {
      color: @cyan;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-top: 2px;
    }

    /* Mode toggle row */
    #pomo-mode-row {
      margin-bottom: 8px;
    }
    #pomo-mode-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    #pomo-mode-row #sys-toggle.active #pomo-mode-label {
      color: @fg_bright;
    }
    #pomo-mode-row #sys-toggle:hover #pomo-mode-label {
      color: @fg;
    }

    /* Ratio presets row */
    #pomo-presets-row {
      margin-bottom: 8px;
    }
    #pomo-preset-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 6px 8px;
      margin: 0 3px;
      min-width: 44px;
    }
    #pomo-preset-btn:hover {
      background: @bg_light;
      border-color: @gray;
    }
    #pomo-preset-btn.active {
      background: @bg_light;
      border: 1px solid @accent;
      box-shadow: inset 0 0 12px alpha(@accent, 0.3);
    }
    #pomo-preset-btn label {
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    #pomo-preset-btn:hover label {
      color: @fg;
    }
    #pomo-preset-btn.active label {
      color: @fg_bright;
    }

    /* Time adjusters */
    #pomo-adjusters {
      margin-bottom: 8px;
    }
    #pomo-adjuster-row {
      padding: 4px 0;
    }
    #pomo-adj-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @cyan;
      min-width: 50px;
    }
    #pomo-adj-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 4px 10px;
      margin: 0 2px;
      min-width: 28px;
    }
    #pomo-adj-btn:hover {
      background: @bg_light;
      border-color: @gray;
    }
    #pomo-adj-btn label {
      font-size: 12px;
      font-weight: 700;
      color: @fg_dim;
    }
    #pomo-adj-btn:hover label {
      color: @fg_bright;
    }
    #pomo-adj-value {
      font-size: 14px;
      font-weight: 700;
      color: @cyan_bright;
      letter-spacing: 1px;
      min-width: 40px;
    }

    /* Study block dots */
    #pomo-blocks-row {
      margin-bottom: 8px;
      padding: 6px 0;
    }
    #pomo-block-dot-btn {
      padding: 2px;
      margin: 0 1px;
      background: transparent;
      border: none;
      min-width: 0;
      min-height: 0;
    }
    #pomo-block-dot-btn:hover #pomo-block-dot {
      border-color: @red;
    }
    #pomo-block-dot {
      min-width: 10px;
      min-height: 10px;
      border-radius: 5px;
      background: alpha(@bg_lighter, 0.3);
      border: 1px solid @bg_lighter;
    }
    #pomo-block-dot-btn.selected #pomo-block-dot {
      background: shade(@red, 0.6);
      border: 1px solid @red;
      box-shadow: 0 0 6px alpha(@red, 0.5);
    }
    #pomo-block-dot-btn.completed #pomo-block-dot {
      background: alpha(@bg_light, 0.2);
      border: 1px solid alpha(@bg_lighter, 0.2);
      box-shadow: none;
    }

    /* Control buttons */
    #pomo-controls-row {
      margin-bottom: 10px;
    }
    #pomo-start-btn {
      background: @bg;
      border: 1px solid alpha(@green, 0.4);
      border-radius: 4px;
      padding: 10px 14px;
      margin: 0 4px;
    }
    #pomo-start-btn:hover {
      background: mix(@bg_light, @green, 0.15);
      border-color: @green_bright;
      box-shadow: inset 0 0 12px alpha(@green_bright, 0.3);
    }
    #pomo-start-btn label {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @green_bright;
    }
    #pomo-start-btn:hover label {
      color: @green_bright;
    }
    #pomo-start-btn.running label {
      color: @yellow;
    }
    #pomo-stop-btn {
      background: @bg;
      border: 1px solid alpha(@red, 0.35);
      border-radius: 4px;
      padding: 10px 14px;
      margin: 0 4px;
    }
    #pomo-stop-btn:hover {
      background: mix(@bg_light, @red, 0.15);
      border-color: @red;
      box-shadow: inset 0 0 12px alpha(@red, 0.3);
    }
    #pomo-stop-btn label {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @red;
    }
    #pomo-stop-btn:hover label {
      color: @red_bright;
    }

    /* Maintain focus row */
    #pomo-focus-row {
      margin-bottom: 10px;
    }

    /* Audio section */
    #pomo-audio-row {
      margin-bottom: 8px;
    }
    #pomo-theme-name {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @cyan_bright;
      margin: 0 8px;
      min-width: 80px;
    }
    #pomo-volume-panel {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      padding: 10px 12px;
      margin-bottom: 8px;
    }

    /* Vim focus highlight */
    .focused {
      border-color: @fg_bright;
    }

    /* Audio/Voice tab switcher */
    #eq-tab-bar {
      margin-bottom: 0;
    }
    #eq-tab-btn {
      background: @bg_dark;
      border: 1px solid @bg_lighter;
      border-bottom: none;
      border-radius: 4px 4px 0 0;
      padding: 4px 8px;
      margin: 0 1px;
    }
    #eq-tab-btn:hover {
      background: @bg_light;
    }
    #eq-tab-btn.active {
      background: @bg;
      border-color: @bg_lighter;
      border-bottom: 1px solid @bg;
    }
    #eq-tab-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @fg_dim;
    }
    #eq-tab-btn:hover #eq-tab-label {
      color: @fg_dim;
    }
    #eq-tab-btn.active #eq-tab-label {
      color: @cyan_bright;
    }

    /* ============ BLUETOOTH PANEL ============ */
    #bt-scan-btn {
      background: transparent;
      border: 1px solid @bg_lighter;
      border-radius: 3px;
      padding: 2px 8px;
    }
    #bt-scan-btn:hover {
      border-color: @accent;
    }
    #bt-scan-btn.scanning {
      border-color: @cyan_bright;
      background: alpha(@cyan_bright, 0.08);
    }
    #bt-scan-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-left: 2px;
      color: @fg_dim;
    }
    #bt-scan-btn.scanning #bt-scan-label {
      color: @cyan_bright;
    }
    #bt-list {
      margin-top: 4px;
    }
    #bt-device {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 3px;
      padding: 4px 8px;
    }
    #bt-device:hover {
      background: alpha(@accent, 0.08);
      border-color: @bg_lighter;
    }
    #bt-device.connected {
      border-color: alpha(@green, 0.5);
      background: alpha(@green, 0.06);
    }
    #bt-device.connecting {
      border-color: alpha(@yellow, 0.5);
    }
    #bt-device-name {
      font-size: 10px;
      color: @fg;
    }
    #bt-device.connected #bt-device-name {
      color: @fg_bright;
    }
    #bt-device-status {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      margin-left: 1px;
      color: @fg_dim;
    }
    #bt-device.connected #bt-device-status {
      color: @green_bright;
    }
    #bt-device.connecting #bt-device-status {
      color: @yellow_bright;
    }
    #bt-row {
      margin: 1px 0;
    }
    #bt-device-action {
      background: transparent;
      border: 1px solid transparent;
      border-radius: 3px;
      padding: 2px 6px;
      margin-left: 2px;
      color: @fg_dim;
      font-size: 11px;
    }
    #bt-device-action:hover {
      border-color: @bg_lighter;
    }
    #bt-device-action.repair:hover {
      color: @cyan_bright;
      background: alpha(@cyan_bright, 0.08);
    }
    #bt-device-action.forget:hover {
      color: @red_bright;
      background: alpha(@red_bright, 0.08);
    }
    #bt-notice {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @cyan_bright;
      padding: 4px 8px 0 8px;
    }
    #bt-empty {
      font-size: 9px;
      letter-spacing: 1px;
      margin-left: 1px;
      color: @fg_dim;
      padding: 6px 0;
    }

    /* ============ EQ PANELS (Audio & Display) ============ */
    #eq-panel {
      background: @glass_card;
      border: 1px solid @glass_line;
      border-radius: 10px /*@card-radius*/;
      padding: 10px 12px;
      margin-bottom: 8px;
    }
    #eq-panel #control-header {
      margin-bottom: 6px;
    }
    #eq-columns {
      margin-top: 4px;
    }
    #eq-col {
      min-width: 0;
      padding: 0;
      margin: 0 3px;
    }
    #eq-col.disabled {
      opacity: 0.3;
    }
    /* Segment row — single styled bar per segment */
    #eq-seg {
      min-height: 7px;
      min-width: 0;
      padding: 0;
      margin: 0;
      border-radius: 1px;
      border: 1px solid alpha(@bg_dark, 0.85);
    }
    /* Unlit */
    #eq-seg.unlit {
      background: alpha(@bg_lighter, 0.3);
    }
    /* Default lit (cyan) — fallback */
    #eq-seg.lit {
      background: @accent;
      box-shadow: inset 0 0 2px alpha(@fg_bright, 0.3);
    }
    /* Visualizer tiers — famicom red, fades up */
    #eq-seg.lit-hi {
      background: @red;
      box-shadow: inset 0 0 2px alpha(@red_bright, 0.3);
    }
    #eq-seg.lit-mid {
      background: alpha(@red, 0.7);
    }
    #eq-seg.lit-lo {
      background: alpha(@red, 0.45);
    }
    #eq-seg.lit-dim {
      background: alpha(@red, 0.3);
    }
    /* Peak head — bright red */
    #eq-seg.peak {
      background: @red_bright;
      box-shadow: inset 0 0 3px alpha(@red_bright, 0.5), 0 0 4px alpha(@red_bright, 0.5);
    }
    /* Gain setting — faded white marker */
    #eq-seg.gain-mark {
      background: alpha(@fg, 0.5);
    }
    /* Warm (temperature) */
    #eq-seg.lit.eq-warm {
      background: @yellow;
      box-shadow: inset 0 0 2px alpha(@yellow_bright, 0.3);
    }
    #eq-seg.peak.eq-warm {
      background: @yellow_bright;
      box-shadow: inset 0 0 3px alpha(@fg_bright, 0.4), 0 0 4px alpha(@yellow, 0.4);
    }
    /* Gamma (purple) */
    #eq-seg.lit.eq-gamma {
      background: @magenta;
      box-shadow: inset 0 0 2px alpha(@magenta_bright, 0.3);
    }
    #eq-seg.peak.eq-gamma {
      background: @magenta_bright;
      box-shadow: inset 0 0 3px alpha(@fg_bright, 0.4), 0 0 4px alpha(@magenta, 0.4);
    }
    /* Red */
    #eq-seg.lit.eq-red {
      background: @red;
      box-shadow: inset 0 0 2px alpha(@red_bright, 0.3);
    }
    #eq-seg.peak.eq-red {
      background: @red_bright;
      box-shadow: inset 0 0 3px alpha(@fg_bright, 0.4), 0 0 4px alpha(@red, 0.4);
    }
    /* Green */
    #eq-seg.lit.eq-green {
      background: @green;
      box-shadow: inset 0 0 2px alpha(@green_bright, 0.3);
    }
    #eq-seg.peak.eq-green {
      background: @green_bright;
      box-shadow: inset 0 0 3px alpha(@fg_bright, 0.4), 0 0 4px alpha(@green, 0.4);
    }
    /* Blue */
    #eq-seg.lit.eq-blue {
      background: @blue;
      box-shadow: inset 0 0 2px alpha(@blue_bright, 0.3);
    }
    #eq-seg.peak.eq-blue {
      background: @blue_bright;
      box-shadow: inset 0 0 3px alpha(@fg_bright, 0.4), 0 0 4px alpha(@blue, 0.4);
    }
    /* White cap */
    #eq-seg.lit.eq-cap {
      background: @gray;
      box-shadow: inset 0 0 2px alpha(@fg_dim, 0.3);
    }
    #eq-seg.peak.eq-cap {
      background: @fg_dim;
      box-shadow: inset 0 0 3px alpha(@fg_bright, 0.4), 0 0 4px alpha(@gray, 0.4);
    }
    #eq-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @fg_dim;
      margin-top: 4px;
    }
    /* Horizontal volume/brightness bar */
    #eq-hbar {
      margin-top: 8px;
      min-height: 14px;
    }
    /* Inline bar inside header row */
    #eq-hbar-inline {
      margin: 0 8px;
      min-height: 10px;
    }
    #eq-hbar-inline #eq-hseg {
      min-height: 10px;
    }
    #eq-hseg {
      min-width: 0;
      min-height: 14px;
      border-radius: 1px;
      border: 1px solid alpha(@bg_dark, 0.85);
      padding: 0;
      margin: 0;
    }
    #eq-hseg.unlit {
      background: alpha(@bg_lighter, 0.3);
    }
    #eq-hseg.lit {
      background: @accent;
      box-shadow: inset 0 0 2px alpha(@fg_bright, 0.3);
    }
    /* Preset buttons */
    #eq-presets {
      margin-top: 8px;
    }
    #eq-preset-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 3px;
      padding: 4px 6px;
      margin: 0 2px;
    }
    #eq-preset-btn:hover {
      background: @bg_light;
      border-color: @gray;
    }
    #eq-preset-btn.active {
      background: @bg_light;
      border: 1px solid @accent;
      box-shadow: inset 0 0 8px alpha(@accent, 0.3);
    }
    #eq-preset-label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    #eq-preset-btn:hover #eq-preset-label {
      color: @fg;
    }
    #eq-preset-btn.active #eq-preset-label {
      color: @fg_bright;
    }

    /* Muted state — dims header, red icon */
    #eq-panel #control-header.muted {
      opacity: 0.7;
    }
    #eq-panel #control-header.muted #control-icon {
      color: @red;
    }
    #eq-panel #control-header.muted #control-label {
      color: alpha(@red, 0.5);
    }
    #eq-panel #control-header.muted #control-value {
      opacity: 0;
    }
    #control-muted-label {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 2px;
      color: @red;
    }

    /* Noise cancellation toggle */
    #voice-nc-toggle {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 3px;
      padding: 2px 8px;
      margin-right: 8px;
    }
    #voice-nc-toggle:hover {
      border-color: @gray;
    }
    #voice-nc-toggle.active {
      background: alpha(@green, 0.15);
      border-color: @green;
    }
    #voice-nc-toggle #control-label {
      color: @fg_dim;
    }
    #voice-nc-toggle.active #control-label {
      color: @green;
    }
    #eq-hbar-inline.disabled {
      opacity: 0.3;
    }

    /* Output device selector button */
    #eq-output-selector {
      background: alpha(@bg_light, 0.4);
      border: 1px solid @bg_lighter;
      border-radius: 3px;
      padding: 6px 10px;
      margin-bottom: 4px;
    }
    #eq-output-selector:hover {
      background: alpha(@bg_lighter, 0.6);
      border-color: @gray;
    }
    #eq-output-icon {
      font-size: 12px;
      color: @fg_dim;
      margin-right: 8px;
    }
    #eq-output-name {
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 1px;
      color: @fg_dim;
    }
    #eq-output-selector:hover #eq-output-name {
      color: @fg_bright;
    }
    #eq-output-arrow {
      font-size: 10px;
      color: @fg_dim;
      margin-left: 6px;
    }

    /* Output device overlay dropdown */
    #eq-output-scroll {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 4px;
      min-width: 216px;
      min-height: 200px;
    }
    #eq-output-list {
      background: transparent;
      padding: 3px;
    }
    #eq-output-btn {
      background: @bg_light;
      border: 1px solid @bg_lighter;
      border-radius: 3px;
      padding: 8px 12px;
      margin: 1px 0;
      box-shadow: none;
      transition: none;
    }
    #eq-output-btn:hover {
      background: @bg_lighter;
      border-color: @gray;
    }
    #eq-output-btn.active {
      background: @bg_lighter;
      border-color: @accent;
    }
    #eq-output-btn label {
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 1px;
      color: @cyan;
      transition: none;
    }
    #eq-output-btn:hover label {
      color: @fg_bright;
    }
    #eq-output-btn.active label {
      color: @fg_bright;
    }
    #eq-output-list,
    #eq-output-list * {
      transition: none;
    }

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
    /* Flyout mode (opened from a sidebar widget): no backdrop, panel grows
       out of the sidebar edge */
    #displays-overlay.flyout {
      background: transparent;
    }
    /* Grown out of a sidebar widget: same card look as #eq-panel, lit up */
    #displays-panel.flyout {
      background: @bg;
      border: 1px solid @accent;
      border-radius: 4px;
      padding: 12px 14px;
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
    /* ── GLASS CONTROLS (components/glass.tsx) — shared by every popup/page ── */
    /* focus context (trackFocusCards): the card holding keyboard focus */
    #st-card.focused, #st-nav.focused, #sw-card.focused, #btw-device.focused, #st-theme-tile.focused {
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

    /* ============ SETTINGS: DISPLAYS PANEL (DisplayLayout.tsx) ============ */
    #dsp-map {
      background: @bg_dark;
      border: 1px solid @bg_lighter;
      border-radius: 3px;
      margin-bottom: 6px;
    }
    #dsp-row {
      padding: 3px 6px;
      margin-bottom: 2px;
      border-left: 2px solid @gray;
    }
    #dsp-row.mon-0 { border-left-color: @accent; }
    #dsp-row.mon-1 { border-left-color: @cyan; }
    #dsp-row.mon-2 { border-left-color: @magenta; }
    #dsp-row.mon-3 { border-left-color: @yellow; }
    #dsp-row.mon-4 { border-left-color: @green; }
    #dsp-name {
      font-size: 13px;
      font-weight: 700;
      color: @fg_bright;
      min-width: 76px;
    }
    #dsp-mode, #dsp-ws {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 1px;
      color: @fg_dim;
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

    /* ============ COMMAND BAR (CommandBar.tsx) — lock-screen layout ============ */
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
    #st-info {
      margin-bottom: 12px;
    }
    #st-info-key {
      font-size: 13px;
      letter-spacing: 3px;
      color: @fg_dim;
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
    #st-section {
      font-size: 14px;
      letter-spacing: 4px;
      color: @fg_dim;
      margin: 18px 0 8px 0;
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
    /* choice tiles (Bar Studio styles, Tiling layouts): like theme tiles —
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
    #st-power-use {
      margin-bottom: 8px;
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
    #st-power-card-name {
      font-size: 14px;
      letter-spacing: 4px;
      color: @fg_bright;
      margin-left: 12px;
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

    /* ============ THEME SELECTOR ============ */
    #theme-selector {
      padding: 4px 12px 10px 12px;
    }
    #theme-header {
      color: @cyan;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-bottom: 6px;
    }
    #theme-selector flowboxchild {
      background: transparent;
      padding: 0;
      border: none;
    }
    #theme-btn {
      background: @bg;
      border: 1px solid @bg_lighter;
      border-radius: 6px;
      padding: 4px 10px;
      transition: all 150ms ease;
    }
    #theme-btn:hover {
      border-color: @gray;
      background: @bg_light;
    }
    #theme-btn.active {
      border-color: @accent;
      background: @bg_light;
      box-shadow: 0 0 10px alpha(@accent, 0.25);
    }
    #theme-swatch {
      font-size: 11px;
    }
    #theme-name {
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 1px;
      margin-left: 1px;
      color: @fg_dim;
    }
    #theme-btn.active #theme-name {
      color: @fg_bright;
    }

    /* ============ WORKSPACE OSD ============ */
    #ws-osd {
      background: alpha(@bg, 0.92);
      border: 1px solid @accent;
      border-top: none;
      border-radius: 0 0 8px 8px;
      padding: 8px 22px;
      box-shadow: 0 0 24px alpha(@accent, 0.25),
                  0 0 48px alpha(@accent, 0.08);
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

    /* ============ TASK POPUP OVERLAY ============ */
    #task-popup-overlay {
      background: alpha(@bg_dark, 0.75);
    }
    #task-popup-panel {
      background: alpha(@bg, 0.95);
      border: 2px solid @yellow;
      border-radius: 8px;
      padding: 32px 44px;
      box-shadow: 0 0 40px alpha(@yellow, 0.25),
                  0 0 80px alpha(@yellow, 0.08);
    }
    #task-popup-label {
      color: @yellow;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 4px;
      margin-bottom: 12px;
    }
    #task-popup-title {
      color: @fg_bright;
      font-size: 28px;
      font-weight: 700;
      letter-spacing: 2px;
      margin-bottom: 16px;
    }
    #task-popup-hint {
      color: @fg_dim;
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 2px;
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
    /* ── NANOSUIT bar (NanosuitBar.tsx): shapes are cairo; this is the text ── */
    #ns-band { background: rgba(8, 16, 18, 0.62); }
    #ns-bar.theme #ns-band { background: alpha(@bg_dark, 0.62); }
    #ns-left { margin-left: 16px; }
    #ns-right { margin-right: 16px; }
    #ns-tile { background: transparent; border: none; box-shadow: none; padding: 0; margin-right: 8px; min-height: 0; }
    #ns-tile-icon { font-size: 16px; color: #cfe8ed; }
    #ns-tile-label { font-size: 9px; letter-spacing: 2px; color: #6f8a90; }
    #ns-tile-icon.on, #ns-tile-label.on { color: #081012; font-weight: 700; }
    #ns-bar.theme #ns-tile-icon { color: @fg_bright; }
    #ns-bar.theme #ns-tile-label { color: @fg_dim; }
    #ns-bar.theme #ns-tile-icon.on, #ns-bar.theme #ns-tile-label.on { color: @highlight_fg; }
    #ns-panel { padding: 6px 14px 6px 18px; min-height: 40px; }
    #ns-clock { font-size: 22px; font-weight: 700; letter-spacing: 2px; color: #cfe8ed; margin-right: 12px; }
    #ns-day { font-size: 9px; letter-spacing: 2px; color: #6f8a90; }
    #ns-date { font-size: 11px; letter-spacing: 2px; color: #cfe8ed; }
    #ns-bar.theme #ns-clock, #ns-bar.theme #ns-date { color: @fg_bright; }
    #ns-bar.theme #ns-day { color: @fg_dim; }
    #ns-sep { min-width: 1px; background: alpha(#cfe8ed, 0.3); margin: 4px 14px; }
    #ns-panel #bw-glyph { background: transparent; border: none; box-shadow: none; padding: 0 8px; }
    #ns-panel #bw-glyph label { font-size: 16px; color: #cfe8ed; }
    #ns-bar.theme #ns-panel #bw-glyph label { color: @fg_bright; }
    #ns-panel #bw-glyph.dim label { color: #6f8a90; }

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

    /* === Edge tab (EdgeTab.tsx) === */
    #edge-handle {
      background: @bg_dark;
      border-radius: 12px 0 0 12px;
      padding: 8px 4px;
    }
    #edge-btn {
      background: none;
      border: none;
      box-shadow: none;
      border-radius: 8px;
      min-width: 0;
      min-height: 0;
      padding: 7px 8px;
      margin: 2px 0;
      color: @fg_dim;
      font-size: 15px;
    }
    #edge-btn:hover {
      color: @fg_bright;
      background: alpha(@fg, 0.08);
    }
    #edge-btn.active {
      color: @bg;
      background: @accent;
    }
    #sidebar-bg.edge-panel {
      /* no border: the handle and its fillets join the panel seamlessly */
      border: none;
    }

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
    #pt-window {
      background: @glass_panel;
      border: 2px solid @glass_border;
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
  `

function defineColors(c: ThemeColors): string {
  return (Object.keys(c) as (keyof ThemeColors)[])
    .map((k) => `@define-color ${k} ${c[k]};`)
    .join("\n")
}

// Base stylesheet (scaled for the smallest monitor) + per-monitor-size copies
// scoped to window classes — see scale.ts.
function buildCss(t: Theme): string {
  return [scaleCss(generateCSS(t.colors, t.look) + lookCss(t)), ...extraFactors().map((u) => scopedCss(applyShape(STATIC_CSS, t.look), u))].join("\n")
}

// Alpha for the shell's panels (edge sidebar, handle, FRAME band). The theme may
// set panelAlpha outright; otherwise match what the terminal *looks* like on
// screen, which is foot's own alpha multiplied by the Hyprland window-opacity
// rule (layer surfaces get no such rule, so the product has to be baked in).
function lookPanelAlpha(look: Theme["look"] | undefined): number {
  if (look?.panelAlpha !== undefined) return look.panelAlpha
  const term = look?.terminalAlpha ?? DEFAULT_LOOK.terminalAlpha
  const win = look?.opacity ?? DEFAULT_LOOK.opacity
  return term * win
}

// Per-theme look overrides on top of STATIC_CSS (what a palette alone can't say).
function lookCss(t: Theme): string {
  const a = lookPanelAlpha(t.look)
  if (a >= 1) return ""
  return `\n#sidebar-bg.edge-panel, #sidebar-bg.edge-panel #page-box, #sidebar-bg.edge-panel #tab-bar, #edge-handle { background: alpha(@bg_dark, ${a}); }\n`
}

// Current theme's panel alpha, for cairo-drawn parts of the edge panel (EdgeTab fillets).
export function panelAlpha(): number {
  return lookPanelAlpha(loadTheme(getCurrentThemeName())?.look)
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

// Get current theme name from file, default to mech
function getCurrentThemeName(): string {
  try {
    const current = readFile(`${THEME_DIR}/.current`)
    return current?.trim() || "mech"
  } catch {
    return "mech"
  }
}

// Initialize theme on startup
export function initTheme() {
  const themeName = getCurrentThemeName()
  const theme = loadTheme(themeName)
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
  const theme = loadTheme(getCurrentThemeName())
  if (theme) { app.apply_css(buildCss(theme), true); redrawAll() }
}

// Firefox: write chrome/theme.css (imported by userChrome.css/userContent.css)
// into every profile that uses a userChrome, so the browser's toolbar, URL bar,
// sidebar, menus and new-tab page use the same colours as the terminal. The
// see-through part comes from Hyprland (theme look opacity), like other windows.
function firefoxThemeCss(t: Theme): string {
  const c = t.colors
  return `/* Generated by the AGS theme switcher (ags/theme.ts) — theme: ${t.name}. Don't edit. */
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

  // Record the new theme first: the cairo widgets (frame band, edge panel)
  // read panelAlpha() from the *current* theme inside their draw callbacks,
  // so writing .current after redrawAll() left them painted with the old alpha.
  writeFile(`${THEME_DIR}/.current`, themeName)

  // Update AGS CSS (this will smoothly transition)
  app.apply_css(buildCss(theme), true)
  redrawAll()

  // Apply to foot terminal
  const footConfig = GLib.get_home_dir() + "/.config/foot/foot.ini"
  try {
    let foot = readFile(footConfig) || ""
    foot = foot.replace(/^background=.*/m, `background=${stripHash(c.bg)}`)
    foot = foot.replace(/^foreground=.*/m, `foreground=${stripHash(c.fg)}`)
    foot = foot.replace(/^regular0=.*/m, `regular0=${stripHash(c.bg_light)}`)
    foot = foot.replace(/^regular1=.*/m, `regular1=${stripHash(c.red)}`)
    foot = foot.replace(/^regular2=.*/m, `regular2=${stripHash(c.green)}`)
    foot = foot.replace(/^regular3=.*/m, `regular3=${stripHash(c.yellow)}`)
    foot = foot.replace(/^regular4=.*/m, `regular4=${stripHash(c.blue)}`)
    foot = foot.replace(/^regular5=.*/m, `regular5=${stripHash(c.magenta)}`)
    foot = foot.replace(/^regular6=.*/m, `regular6=${stripHash(c.cyan)}`)
    foot = foot.replace(/^regular7=.*/m, `regular7=${stripHash(c.fg_dim)}`)
    foot = foot.replace(/^bright0=.*/m, `bright0=${stripHash(c.gray)}`)
    foot = foot.replace(/^bright1=.*/m, `bright1=${stripHash(c.red_bright)}`)
    foot = foot.replace(/^bright2=.*/m, `bright2=${stripHash(c.green_bright)}`)
    foot = foot.replace(/^bright3=.*/m, `bright3=${stripHash(c.yellow_bright)}`)
    foot = foot.replace(/^bright4=.*/m, `bright4=${stripHash(c.blue_bright)}`)
    foot = foot.replace(/^bright5=.*/m, `bright5=${stripHash(c.magenta_bright)}`)
    foot = foot.replace(/^bright6=.*/m, `bright6=${stripHash(c.cyan_bright)}`)
    foot = foot.replace(/^bright7=.*/m, `bright7=${stripHash(c.fg_bright)}`)
    const alpha = theme.look?.terminalAlpha ?? DEFAULT_LOOK.terminalAlpha
    foot = foot.replace(/^alpha=.*/m, `alpha=${alpha}`)
    writeFile(footConfig, foot)
    print("  Updated foot")
  } catch (e) {
    print(`  Error updating foot: ${e}`)
  }

  // Apply GTK settings
  const gtk = theme.gtk
  await execAsync(`gsettings set org.gnome.desktop.interface gtk-theme '${gtk.theme}'`).catch(() => {})
  await execAsync(`gsettings set org.gnome.desktop.interface icon-theme '${gtk.iconTheme}'`).catch(() => {})
  await execAsync(`gsettings set org.gnome.desktop.interface cursor-theme '${gtk.cursorTheme}'`).catch(() => {})
  await execAsync(`gsettings set org.gnome.desktop.interface color-scheme '${gtk.colorScheme}'`).catch(() => {})

  // Force GTK apps to reload theme by toggling it
  await execAsync(`gsettings set org.gnome.desktop.interface gtk-theme ''`).catch(() => {})
  await execAsync(`gsettings set org.gnome.desktop.interface gtk-theme '${gtk.theme}'`).catch(() => {})

  print("  Updated GTK")

  // Apply Hyprland settings (layout + look), live and persisted for next login
  const lua = themeHyprLua(theme)
  try {
    writeFile(GLib.get_home_dir() + "/.config/hypr/custom/theme.lua", lua)
  } catch (e) {
    print(`  Error writing hypr/custom/theme.lua: ${e}`)
  }
  if (await hyprConfigIsLua()) {
    // Leading "do end": a chunk starting with "--" would be parsed by hyprctl as a flag.
    await execAsync(["hyprctl", "eval", "do end\n" + lua]).catch((e) => print(`  Hyprland eval failed: ${e}`))
  } else {
    const hypr = theme.hyprland
    await hyprSetOption("general:gaps_in", hypr.gapsIn).catch(() => {})
    await hyprSetOption("general:gaps_out", hypr.gapsOut).catch(() => {})
    await hyprSetOption("general:border_size", hypr.borderSize).catch(() => {})
    await hyprSetOption("decoration:rounding", hypr.borderRadius).catch(() => {})
    await hyprSetOption("general:col.active_border", `rgb(${stripHash(c.bg_dark)})`).catch(() => {})
    await hyprSetOption("general:col.inactive_border", `rgb(${stripHash(c.bg_dark)})`).catch(() => {})
  }
  await execAsync(`hyprctl setcursor ${gtk.cursorTheme} 20`).catch(() => {})
  print("  Updated Hyprland")

  writeFirefoxTheme(theme)

  print(`Theme applied: ${themeName}`)
}
