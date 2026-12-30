# AGS v3 Configuration

## Dependencies

The package lists in `packages/arch/` are the one place dependencies are kept
(`core.txt` is required; `media.txt` adds the live wallpapers, `display.txt`
the colour temperature / gamma / shader controls). `./install.sh packages`
installs them, and `./install.sh doctor` reports what this machine is missing.

The display controls need `wl-gammarelay-rs` running; start it from
`~/.config/hypr/custom/execs.lua`, inside the `hyprland.start` handler:
```lua
hl.exec_cmd("wl-gammarelay-rs")
```

### Optional: AI Video Upscaling
```bash
yay -S video2x-git    # Upscale video wallpapers to 4K using Real-ESRGAN
```

## Layout

Entry point `app.tsx` builds the windows and the `ags request` command table.
Shared modules at the top level, windows in `components/`.

| Module | Role |
|--------|------|
| `state.ts` | Shared UI state (visibility, bar style, persisted choices in `~/.local/state/ags/`) |
| `theme.ts` | Theme loading, the generated `@define-color` header and all CSS |
| `capabilities.ts` | What this machine has (battery, NVIDIA, Omen light bar, keyboard RGB, ...); features hide when absent |
| `compositor.ts` | All Hyprland IPC |
| `scale.ts` | Per-monitor size factor (`px()`) |
| `flyout.ts` | Centred overlay helpers (display arranger, Bluetooth manager) |
| `bluez.ts` | Async BlueZ D-Bus calls (never block the shell) |
| `powerAuto.ts` | Power-source switching (profile on plug / unplug) |

| Component | Window / part |
|-----------|---------------|
| `FrameBar`, `ShieldBar`, `BarWidgets` | The two bar styles and their shared widgets (Settings → Bar Studio picks one) |
| `Rail`, `railArt.ts` | The FRAME rail as one drawing, in the look the theme names (`look.bar`: glass, lancet, dash, sigil) or Bar Studio picks |
| `../leviArt.ts` | The Leviathan theme's shapes (`look.tracery: "sigil"`): the gold sigil, fine rings, glyph rows, bands of teeth. The rail, the cards, Settings, the verse screen, the key display, the periodic table and the galaxy map all draw their Leviathan look with these |
| `PlannerWindow`, `Planner`, `Pomodoro`, `SyncIndicator` | Planner + pomodoro popup (`Super+P`) |
| `SettingsWindow`, `glass`, `BarStudio`, `ThemeSelector` | Settings (`Super+,`) and its glass cards / switch cards |
| `DisplayLayout`, `DisplayEQ` | Display arranger + Settings → Display (Screens, Tiling, Colour) |
| `BluetoothWindow`, `BluetoothActions` | Bluetooth manager popup + Settings → Bluetooth |
| `AudioEQ` | EQ filter chain, hardware sink volume / mute / selection |
| `WallpaperCarousel`, `WallpaperLibrary` | Wallpaper carousel (`Super+W`): scan, favourites, apply |
| `Notifications`, `NotificationCenter`, `../notifyArt.ts` | Herald: AGS is the notification daemon and draws the cards (stained glass, K.I.T.T. or Leviathan's sigil, per theme or Settings → Herald; levels by `notify-send -c reminder` / `-c deadline` / urgency; pause). Cards are one fixed size, scaled with the screen and by the size picked in Settings; a new one slides down into the top place and the oldest slides off to the right. Each look has a sound per level, picked in Settings from `assets/sounds/` (sung phrases for stained glass), played at the volume set by the slider there (kept in `ui-state.json`). Clerestory (`Super+U`) is its centre. dunst answers only when AGS is down. Tests: `scripts/notify-test.py` |
| `CommandBar` | `Super+:` command bar |
| `DestinationMenu`, `GalaxyOverlay` (+ `*Window`) | Director launcher and galaxy overlay |
| `PeriodicTable` (+ `Window`), `BreakPopupWindow`, `WorkspaceOsd` | Periodic table, pomodoro break popup, workspace readout |

## Running
```bash
ags run ~/.config/ags/app.tsx
```

## Keybinds (in ~/.config/hypr/keybindings.lua)
- `Super+A` / `Super+Shift+A` - Destination menu / Galaxy overlay
- `Super+P` - Planner + pomodoro popup
- `Super+W` - Wallpaper carousel + themes
- `Super+U` - Clerestory, the notification centre (`←`/`→` move, `Enter` show again, `d` forget, `c` forget all, `p` pause, `Esc` close)
- `Super+,` - Settings window (keyboard: `j`/`k` move, `l`/`Enter` into a page, `h` back, `h`/`l` on a slider adjust, `gg`/`G`, `Ctrl+d`/`Ctrl+u`, `q`/`Esc` close)
- `Super+Shift+P` - Display arranger
- `Super+T` - Periodic table

Every one of these is an `ags request <command>` (`ags request help` lists them
all); `Super+/` shows the live list.

## Wallpaper System

The wallpaper carousel (`Super+W`) shows everything under
`~/.config/ags/wallpapers/`, grouped into category chips, with starred
favourites (layout notes at the top of `components/WallpaperLibrary.ts`).

`scripts/import-wallpapers.py SRC SET` imports a folder of images as a set:
sub-folders become the category chips, and images that are not 16:9 are fitted
onto a 3840x2160 canvas (`--dry-run` shows what it would do).

- **Stills** (`.jpg`, `.jpeg`, `.png`, `.webp`): awww with a wipe transition
- **Live** (`.mp4`, `.webm`, `.mkv`, `.avi`, `.mov`): mpvpaper, fullscreen
  (`panscan=1.0`), looping, fade-in on a new selection (not on restart)
- **Scenes** (folders in `~/.local/share/livewall/` that hold a `preview.jpg`):
  drawn by `livewall`, listed with the live ones, started again at login by
  `hypr/scripts/wallpaperdaemon.sh`

Live wallpapers (scenes and videos) stop while the machine runs on battery and
come back when it is plugged in; the last still shows meanwhile. The switch is
Settings → Performance → ON BATTERY (`ags request live-on-battery [off|on]`).
- **Still → live**: awww fades to black and stops, then mpvpaper starts
- **Live → still**: mpvpaper is killed, awww-daemon starts, the still is applied

### AI Upscaling (Optional)
Upscale video wallpapers to 4K using video2x:
```bash
video2x -i input.mp4 -o output_4k.mp4 -p realesrgan -s 3 -c libx264
```
- `-s 2` = 2x scale (1080p → 4K needs `-s 2` or 720p → 4K needs `-s 3`)
- Uses Real-ESRGAN model for quality upscaling

## Plan Tracker

Interactive day planner with recurring event scheduling, in the planner popup (`Super+P`).

### Location
- **Plans directory**: `~/.config/plans/`
- **Daily plans**: `~/.config/plans/YYYY-MM-DD.plan` (e.g. `2026-02-19.plan`)
- **Recurring schedule**: `~/.config/plans/schedule.plan`

### Daily Plan Format (`YYYY-MM-DD.plan`)
```
# Comments start with #
09:00-10:30  Morning focus block
12:00-13:00  Lunch
14:00  Quick standup (15-min default)
```
- `HH:MM-HH:MM  Description` - timed range event
- `HH:MM  Description` - single 15-minute slot

### Recurring Schedule Format (`schedule.plan`)
```
@daily
07:00-07:30  Morning routine
12:00-12:30  Lunch

@mon-fri
09:00-10:30  Deep work block

@mon,wed,fri
14:00  Standup

@tue,thu
15:00-16:00  Gym

# ── Date-specific variations ──

@2026-02-23
+10:00-11:00  Dentist appointment
-14:00  Standup
```

**Selectors:**
| Selector | Matches |
|----------|---------|
| `@daily` | Every day |
| `@mon-fri` | Day range (supports wrap e.g. `@fri-mon`) |
| `@mon,wed,fri` | Day list |
| `@tue` | Single day |
| `@YYYY-MM-DD` | Exact date (for variations) |

**Date variations** (in `@YYYY-MM-DD` sections):
- `+HH:MM-HH:MM  Desc` - add an event for that date
- `-HH:MM  Desc` - cancel a recurring event for that date

### Merge Order
```
schedule.plan recurring → schedule.plan date variations → YYYY-MM-DD.plan
```

### Interaction
- **Click** empty space → create event at that time
- **Drag** on empty space → create event spanning the drag range
- **Click** an event → edit inline
- **Drag** an event → move it
- **Drag edges** of an event → resize
- **Ctrl+Scroll** → zoom in/out (change row height)

### Styling
- **Regular events** - bright blue cards
- **Recurring events** (from `schedule.plan`) - dimmer teal cards

## Planner popup

Super+P (`ags request toggle-planner`) opens one centred glass panel with two
tabs: **Calendar** (the day's `.plan` timeline) and **Pomodoro** (timer,
session presets, music). Vim motions as in Settings (`components/vimNav.ts`):
hjkl between controls, Enter/Space to press, gg/G, q or Esc to close.

## Destination Menu (Director)

A Destiny 2-inspired fullscreen app launcher with a space/sci-fi aesthetic.

### Keybinds
- `Super+A` - Toggle Destination Menu
- `Super+Shift+A` - Toggle Galaxy Overlay
- `Escape` - Close either overlay

### Features

#### Parallax Effect
- **Background nebula** moves slowly (distant layer)
- **Stars** move at varying depths based on z-value
- **Destinations** move at different rates (left sidebar moves as a group)
- **Corner decorations** shift subtly
- Movement is **inverted** (mouse right = elements shift left) for depth illusion

#### Layout (Destiny 2 Director Style)
```
     [APPS]          [BROWSER]        [CODE]
        ●               ●                ●

 ☰ ←sidebar     [TOWER]        ○ GALAXY
 ☰              ● center
 ☰                            [SYSTEM]
 ☰                                ●

     [FILES]      [TERMINAL]      [GAMES]
        ●             ●              ●
```

#### Destinations
| Position | Name | Function |
|----------|------|----------|
| Top-left (large) | APPS | App launcher submenu |
| Top-center | BROWSER | Firefox/Chromium submenu |
| Top-right (large) | CODE | VS Code/Neovim submenu |
| Center | TOWER | Show / hide the bar |
| Right of center | GALAXY | Switch to Galaxy overlay |
| Right | SYSTEM | System settings submenu |
| Bottom-left (large) | FILES | File manager submenu |
| Bottom-center (large) | TERMINAL | Opens foot terminal |
| Bottom-right | GAMES | Steam/Lutris submenu |
| Left sidebar | Quick icons | Music, Config, Network, Power |

#### Sub-menus
Click a destination with ▼ indicator to open its sub-menu:
- Apps in an arc layout
- Back button on left side
- Same visual style as main menu

#### Cursor Behavior
- **Normal cursor**: Dark ring with hollow center
- **Hover cursor**: Bright blue filled circle with white center dot
- Planets/destinations do NOT change appearance on hover

#### Auto-close Behavior
Director closes automatically when:
- Launching any app
- Changing workspaces
- Clicking outside / focus loss
- Pressing Escape

### Configuration

#### Background Image
Edit `components/DestinationMenu.tsx` line 8:
```tsx
const BG_IMAGE_PATH = `${GLib.get_user_config_dir()}/ags/assets/director/nebula2.jpg`
```
Available backgrounds in `~/.config/ags/assets/director/`:
- `nebula1.jpg`
- `nebula2.jpg`

#### Customizing Destinations
Edit the `DESTINATIONS` array in `components/DestinationMenu.tsx`:
```tsx
{
  id: "apps",           // Unique identifier
  label: "APPS",        // Display name
  icon: "",            // Nerd font icon
  x: 0.18,              // X position (0-1)
  y: 0.22,              // Y position (0-1)
  size: 2.2,            // Size multiplier
  ringStyle: "planet",  // "planet" | "icon" | "central"
  command: "...",       // Direct command (optional)
  subItems: [...]       // Sub-menu items (optional)
}
```

#### Parallax Intensity
In `components/DestinationMenu.tsx`:
- Background: `parallaxX * 8` (line ~324)
- Stars: `parallaxX * 30 * star.z` (line ~340)
- Destinations: `parallaxX * 40 * depthFactor` (line ~348)

### Files
```
components/
├── DestinationMenu.tsx   # Main director UI
├── DestinationWindow.tsx # Window wrapper with keybinds
├── GalaxyOverlay.tsx     # Orbiting planets overlay
└── GalaxyWindow.tsx      # Galaxy window wrapper

assets/
└── director/
    ├── nebula1.jpg       # Background option 1
    └── nebula2.jpg       # Background option 2
```

## Galaxy Overlay

An alternative overlay with orbiting planets animation.

### Features
- Planets orbit around a central node
- 3 orbit rings at different distances
- Custom circular cursor
- Same auto-close behavior as Director

### Keybind
- `Super+Shift+A` - Toggle Galaxy Overlay
- Can also be accessed from Director via GALAXY destination
