# Theme System

Unified theme management for consistent colors across all applications.

## Usage

Switch themes from the AGS theme picker (CORE page, SUPER+W carousel) or:
```bash
ags request theme mech
ags request theme halo
ags request theme halloween
```

AGS (`ags/theme.ts`) does most of the switch: shell CSS, foot colours
(`~/.config/foot/colors.ini`), GTK gsettings, `hypr/custom/theme.lua`, the
Firefox chrome, and `.current`. It then runs `apply-theme.sh <name>`, which
handles what is left: dunst's look (`dunst-apply.py` writes the glass card colours,
corner radius and icon set to `~/.config/dunst/dunstrc.d/90-theme.conf`), recolouring open foot terminals (OSC
escapes), repainting TUIs and keyboard lighting. Run `apply-theme.sh` by hand
only to re-trigger those hooks — it does not switch the theme.

Neovim watches `.current` and reloads its colorscheme live.

## Theme Files

Each theme is defined in a JSON file with:

```json
{
  "name": "theme-name",
  "displayName": "Theme Display Name",
  "colors": {
    "bg": "#background",
    "fg": "#foreground",
    // ... full color palette
  },
  "gtk": {
    "theme": "GTK-Theme-Name",
    "iconTheme": "Icon-Theme-Name",
    "cursorTheme": "Cursor-Theme-Name",
    "colorScheme": "prefer-dark|prefer-light"
  },
  "hyprland": {
    "borderRadius": 0,
    "gapsIn": 0,
    "gapsOut": 0,
    "borderSize": 1
  }
}
```

## Available Themes

- **Mech** — warm dark theme (gruvbox-inspired); general use, coding
- **Halo** — Halo / Xbox green; hand-made Neovim scheme; keyboard: translucent
  olive, visor lock animation
- **K.I.T** — monochrome (from 43PR); keyboard: Dr Pepper red, Knight Rider
  scanner lock animation
- **Indy** — Indiana Jones palette
- **Halloween** — orange / slime green / purple; keyboard: bruise violet with
  sickly green highlights, blood-on-black lock animation

Keyboard keys live under `look`: keyboardStyle (theme|drpepper|translucent),
keyboardColor, keyboardHighlight, keyboardBrightness, keyboardSleep,
keyboardSleepHighlight, keyboardSleepAnimation (kitt|blood|visor) — see
keyboard-lights.py and keyboard-kitt.py.

## Glass UI (AGS popups)

Every AGS popup and Settings card is drawn from one set of tokens, so one value
in a theme's `look` restyles all of them (theme.ts `glassColors()` / `applyShape()`):

```json
"look": {
  "highlight": "#6b0716",          // selected item, active toggles, badges, focus ring (palette key or hex; default accent)
  "highlightFg": "fg_bright",      // text on a solid highlight (default bg_dark)
  "glass": {
    "tint": "fg_bright",           // colour of the frost (palette key or hex)
    "frost": 0.14,                 // how much tint goes into the frost
    "alpha": 0,                    // parent panel behind the cards (0 = floating cards)
    "border": 0,                   // parent panel 2px outline (0 = none)
    "card": 0.52,                  // card (frosted window) opacity; keep >= 0.2 so Hyprland blurs it
    "line": 0.12,                  // card 1px outline
    "focus": 0.9,                  // focused card's 1px white border
    "dim": 0.14,                   // screen dim behind popups; < 0.2 keeps the desktop sharp
    "divider": 0.07,               // row dividers inside cards
    "radius": { "panel": 20, "card": 16, "control": 10 }
  }
}
```

Every key is optional; the values above (except highlight) are the defaults.
CSS uses `@highlight`, `@highlight_fg`, `@glass_panel`, `@glass_card`,
`@glass_dim`, `@glass_divider`, and radii tagged `16px /*@panel-radius*/`.

## Creating New Themes

1. Copy an existing theme JSON file
2. Modify colors and settings
3. Neovim needs nothing: `colors/system.lua` builds a scheme from the JSON
   palette. Only for a hand-made scheme, add it to `~/.config/nvim/colors/`
   and to the map in `~/.config/nvim/lua/plugins/themesetup.lua`

## Neovim Integration

Neovim reads `.current` at startup and watches it, so a theme switch recolours
running instances automatically. `:ReloadSystemTheme` forces a reload (e.g.
after editing a theme's JSON palette without switching).
