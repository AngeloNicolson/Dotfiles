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
only to re-trigger those hooks - it does not switch the theme.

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

- **Mech** - warm dark theme (gruvbox-inspired); general use, coding
- **Halo** - Halo / Xbox green; hand-made Neovim scheme; keyboard: translucent
  olive, visor lock animation
- **K.I.T** - monochrome (from 43PR); keyboard: Dr Pepper red, Knight Rider
  scanner lock animation
- **Indy** - Indiana Jones palette
- **Leviathan** - black, gold foil and violet, for the Destiny wallpaper; the rail,
  notification cards, Settings, verse screen, key display, periodic table and
  galaxy map are drawn as the emperor's sigil and trim (`look.tracery: "sigil"`,
  ags/leviArt.ts); keyboard: violet with gold highlights
- **Halloween** - orange / slime green / purple; keyboard: bruise violet with
  sickly green highlights, blood-on-black lock animation

Keyboard keys live under `look`: keyboardStyle (theme|drpepper|translucent),
keyboardColor, keyboardHighlight, keyboardBrightness, keyboardSleep,
keyboardSleepHighlight, keyboardSleepAnimation (kitt|blood|visor) - see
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

## Bar rail (FRAME style)

`"look": { "bar": "dash" }` names how the FRAME bar's rail is drawn for the
theme: `glass` (Settings cards, the theme's colours; the default), `lancet`
(Herald's stained glass), `dash` (the K.I.T.T. panel) or `compass` (the plain
rail). Settings → Bar Studio → Rail look overrides it; so does
`ags request bar-look [theme|glass|lancet|dash|compass]`. Looks: ags/railArt.ts.

`"look": { "stain": "grey" }` draws the stained glass (the lancet rail and the
stained notification cards) without colour; only red is kept. The rail keeps
its red cross and rings the workspace you are on in red; a card has one thin
red ring round its medallion, two for a reminder, three for a deadline. The
Templar theme uses it.

`"look": { "tracery": "gothic" }` cuts that glass as a Gothic window. The rail's
head holds a quatrefoil over two small lancets and its workspaces are
quatrefoils with blackletter numerals. A notification card is pointed at its
left end, with a rose window round the medallion, a row of lancets behind
the words and a blackletter title. Cards also arrive differently: a low or
normal one drops like a block of stone and a bar of gold light crosses it; a
reminder or deadline comes down slowly with gold rays turning out of the rose. A
card you click breaks into shards (and its sound stops); one that times out
slides away as in any theme.

Performance: these effects cost nothing while cards are still. Measured on the
Omen at 4K (AGS process, share of one core): an arriving card about 20% for
two to four seconds, a breaking one about 25 to 35% for one second, a resting
card about 2%, no cards 0%. Before the card was painted once and kept, an
arrival took 70 to 80%; if these numbers climb back, look for something that
repaints the whole card every frame (components/Notifications.tsx). Needs the UnifrakturMaguntia and
UnifrakturCook fonts (open licence) in `~/.local/share/fonts`. The Templar
theme uses it too.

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
