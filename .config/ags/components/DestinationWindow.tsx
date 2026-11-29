import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import { destinationVisible, setDestinationVisible } from "../state"
import DestinationMenu from "./DestinationMenu"
import AstalHyprland from "gi://AstalHyprland"

// gdkMonitor may be a literal index or a reactive accessor so the overlay can
// follow the focused monitor.
export default function DestinationWindow(gdkMonitor: number | any) {
  const { TOP, LEFT, BOTTOM, RIGHT } = Astal.WindowAnchor
  const hyprland = AstalHyprland.get_default()
  const menu = DestinationMenu()

  // Close on workspace change
  hyprland.connect("notify::focused-workspace", () => {
    if (destinationVisible.get()) {
      setDestinationVisible(false)
    }
  })

  return (
    <window
      visible={destinationVisible}
      monitor={gdkMonitor}
      anchor={TOP | LEFT | BOTTOM | RIGHT}
      exclusivity={Astal.Exclusivity.IGNORE}
      keymode={Astal.Keymode.EXCLUSIVE}
      application={app}
      layer={Astal.Layer.OVERLAY}
      // Arrows/Tab move, Enter selects, Escape/Backspace go one step back
      // (Escape on the main page closes) — see DestinationMenu.onKey.
      onKeyPressEvent={(_, event) => menu.onKey(event.get_keyval()[1])}
      onKeyReleaseEvent={(_, event) => menu.onKeyRelease(event.get_keyval()[1])}
    >
      <box name="destination-menu-window" expand hexpand vexpand>
        {menu.widget}
      </box>
    </window>
  )
}
