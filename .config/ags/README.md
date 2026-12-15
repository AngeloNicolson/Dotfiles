# AGS v3 Configuration

## Dependencies

```bash
# Required
sudo pacman -S bluez bluez-utils brightnessctl dunst gammastep

# Wallpaper system
sudo pacman -S awww mpvpaper ffmpeg socat

# Audio EQ (PipeWire filter-chain)
sudo pacman -S pipewire wireplumber

# Display controls (color temperature, gamma, RGB shaders)
yay -S wl-gammarelay-rs hyprshade

# Enable bluetooth
sudo systemctl enable --now bluetooth.service

# Create PipeWire filter-chain config directory
mkdir -p ~/.config/pipewire/filter-chain.conf.d
```

### Hyprland autostart (add to ~/.config/hypr/custom/execs.lua, inside the hyprland.start handler)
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
| `FrameBar`, `ShieldBar`, `NanosuitBar`, `BarWidgets` | The three bar styles and their shared widgets (Settings → Bar Studio picks one) |
| `EdgeTab`, `Planner`, `Pomodoro`, `SyncIndicator` | Planner / pomodoro edge panel (`Super+P`) |
| `SettingsWindow`, `glass`, `BarStudio`, `ThemeSelector` | Settings (`Super+,`) and its glass cards / switch cards |
| `DisplayLayout`, `DisplayEQ` | Display arranger + Settings → Display (Screens, Tiling, Colour) |
| `BluetoothWindow`, `BluetoothActions` | Bluetooth manager popup + Settings → Bluetooth |
| `AudioEQ` | EQ filter chain, hardware sink volume / mute / selection |
| `WallpaperCarousel`, `WallpaperLibrary` | Wallpaper carousel (`Super+W`): scan, favourites, apply |
| `CommandBar` | `Super+:` command bar |
| `DestinationMenu`, `GalaxyOverlay` (+ `*Window`) | Director launcher and galaxy overlay |
| `PeriodicTable` (+ `Window`), `BreakPopupWindow`, `WorkspaceOsd` | Periodic table, pomodoro break popup, workspace readout |

## Running
```bash
ags run ~/.config/ags/app.tsx
```

## Keybinds (in ~/.config/hypr/keybindings.lua)
- `Super+A` / `Super+Shift+A` - Destination menu / Galaxy overlay
- `Super+P` - Planner / pomodoro edge panel on the focused screen
- `Super+W` - Wallpaper carousel + themes
- `Super+,` - Settings window (keyboard: `j`/`k` move, `l`/`Enter` into a page, `h` back, `h`/`l` on a slider adjust, `gg`/`G`, `Ctrl+d`/`Ctrl+u`, `q`/`Esc` close)
- `Super+Shift+P` - Display arranger
- `Super+T` - Periodic table

Every one of these is an `ags request <command>` (`ags request help` lists them
all); `Super+/` shows the live list.

## Wallpaper System

The wallpaper carousel (`Super+W`) shows everything under
`~/.config/ags/wallpapers/`, grouped into category chips, with starred
favourites (layout notes at the top of `components/WallpaperLibrary.ts`).

- **Stills** (`.jpg`, `.jpeg`, `.png`, `.webp`): awww with a wipe transition
- **Live** (`.mp4`, `.webm`, `.mkv`, `.avi`, `.mov`): mpvpaper, fullscreen
  (`panscan=1.0`), looping, fade-in on a new selection (not on restart)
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

Interactive day planner with recurring event scheduling, in the edge panel (`Super+P`).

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
- `HH:MM-HH:MM  Description` — timed range event
- `HH:MM  Description` — single 15-minute slot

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
- `+HH:MM-HH:MM  Desc` — add an event for that date
- `-HH:MM  Desc` — cancel a recurring event for that date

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
- **Regular events** — bright blue cards
- **Recurring events** (from `schedule.plan`) — dimmer teal cards

## Kanban Board

A kanban task board accessible as a second tab (`[BOARD]`) within the Planner pane. Tasks flow through three columns: Todo, Doing, Done. Columns are shown one at a time as switchable subpanes (the panel is narrow).

### Data

- **File**: `~/.config/plans/kanban.json`
- Created automatically on first task add
- Tasks have: `id` (6-char hex), `title`, `description`, `status`, `assignment` (optional free-text), `order`, `createdAt`

### UI Structure

```
//PLANNER header (shared)
[CAL] [BOARD]              ← inner tab bar
  BOARD tab:
    [TODO (3)] [DOING (1)] [DONE (5)]  ← subpane tabs with counts
    scrollable card list               ← one column at a time
    [+ Add item]                       ← inline entry to create tasks
    N tasks                            ← footer
```

### Interaction

- **Add task**: Click `+ Add item` → type title → Enter to commit, Escape to cancel
- **Edit title**: Click card title → inline entry replaces it → Enter/Escape
- **Move forward**: `>` button on card (todo → doing → done)
- **Move back**: `<` button on card (done → doing → todo)
- **Delete**: `X` button on done cards, or right-click any card
- **Done cards**: Muted styling (like recurring schedule events)

### Integration with Calendar

The CAL and BOARD tabs are independent views. They share the header and reload mechanism but don't cross-reference data. The `assignment` field on tasks is free text with no programmatic link to calendar events.

### Key Code Locations

- **Data model + I/O**: `Planner.tsx` top-level (`KanbanTask` interface, `loadKanban()`, `saveKanban()`)
- **State + CRUD**: Inside `Planner()` function (`kanbanTasks`, `addTask()`, `moveTaskForward()`, etc.)
- **UI**: `buildCard()`, `buildCardList()`, `buildBoardPane()` functions
- **CSS**: `theme.ts` — `#kanban-card`, `#kanban-subpane-tab`, `#planner-inner-tab`, `#kanban-add-btn`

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
