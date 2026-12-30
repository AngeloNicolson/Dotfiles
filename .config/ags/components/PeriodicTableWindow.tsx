import app from "ags/gtk3/app"
import { Astal } from "ags/gtk3"
import { periodicTableVisible, setPeriodicTableVisible } from "../state"
import PeriodicTable from "./PeriodicTable"
import PeriodicCathedral from "./PeriodicCathedral"
import PeriodicLeviathan from "./PeriodicLeviathan"
import { glassGothic, glassSigil } from "../glassTone"
import Gdk from "gi://Gdk?version=3.0"
import Gtk from "gi://Gtk?version=3.0"

// gdkMonitor may be a literal index or a reactive accessor so the window can
// follow the focused monitor. The surface covers the screen, as Settings does:
// Hyprland frosts everything behind it (rules.lua, namespace "periodic"), the
// backdrop dims it, and a click outside the table closes it.
export default function PeriodicTableWindow(gdkMonitor: number | any) {
  // Three tables: the plain grid, for a theme with Gothic tracery (Templar)
  // the cathedral (PeriodicCathedral.ts), and for a theme cut with the sigil
  // (Leviathan) the treasury wall (PeriodicLeviathan.ts). Which one shows is
  // settled each time the window opens, so a theme change is followed. The
  // cathedral and the wall are only built when first wanted.
  const stack = new Gtk.Stack({ transition_type: Gtk.StackTransitionType.NONE })
  stack.set_hhomogeneous(false); stack.set_vhomogeneous(false)
  const plainNav: { key?: (key: string) => boolean } = {}
  const plain = (
    <box name="pt-window" vertical>
      <box name="pt-header">
        <label name="pt-title" label="//PERIODIC TABLE" />
        <label name="pt-subtitle" label="118 ELEMENTS · IUPAC STANDARD ATOMIC WEIGHTS" hexpand xalign={0} />
        <button name="pt-close" valign={Gtk.Align.CENTER} onClicked={() => setPeriodicTableVisible(false)}>
          <label label={"\u{f0156}"} />
        </button>
      </box>
      <PeriodicTable nav={plainNav} />
    </box>
  ) as Gtk.Widget
  stack.add_named(plain, "plain")
  let cathedral: ReturnType<typeof PeriodicCathedral> | null = null
  let leviathan: ReturnType<typeof PeriodicLeviathan> | null = null
  const choose = () => {
    if (glassGothic()) {
      if (!cathedral) { cathedral = PeriodicCathedral(() => setPeriodicTableVisible(false)); stack.add_named(cathedral.widget, "cathedral") }
      stack.show_all()
      stack.set_visible_child_name("cathedral")
    } else if (glassSigil()) {
      if (!leviathan) { leviathan = PeriodicLeviathan(() => setPeriodicTableVisible(false)); stack.add_named(leviathan.widget, "leviathan") }
      stack.show_all()
      stack.set_visible_child_name("leviathan")
    } else {
      stack.show_all()
      stack.set_visible_child_name("plain")
    }
  }
  choose()
  return (
    <window
      name="periodic"
      namespace="periodic"
      visible={periodicTableVisible}
      monitor={gdkMonitor}
      anchor={Astal.WindowAnchor.TOP | Astal.WindowAnchor.LEFT | Astal.WindowAnchor.BOTTOM | Astal.WindowAnchor.RIGHT}
      exclusivity={Astal.Exclusivity.IGNORE}
      keymode={Astal.Keymode.ON_DEMAND}
      application={app}
      layer={Astal.Layer.TOP}
      $={(self: Gtk.Window) => self.connect("notify::visible", () => { if (self.visible) choose() })}
      onKeyPressEvent={(_, event) => {
        const keyval = event.get_keyval()[1]
        // vim motions (hjkl, w b, 0 $, gg G, counts); q closes as Escape does
        const name = Gdk.keyval_name(keyval) ?? ""
        const mods = event.get_state()[1] & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.MOD1_MASK | Gdk.ModifierType.SUPER_MASK)
        if (!mods && name !== "q") {
          const nav = glassGothic() ? cathedral?.key : glassSigil() ? leviathan?.key : plainNav.key
          if (nav?.(name)) return true
        }
        if (keyval === Gdk.KEY_Escape || (!mods && name === "q")) {
          setPeriodicTableVisible(false)
          return true
        }
        return false
      }}
    >
      <eventbox name="pt-overlay" expand hexpand vexpand
        onButtonPressEvent={(self, event) => {
          const [, ex, ey] = event.get_coords()
          const a = (self.get_child() as Gtk.Bin).get_child()!.get_allocation()
          if (ex < a.x || ey < a.y || ex > a.x + a.width || ey > a.y + a.height) { setPeriodicTableVisible(false); return true }
          return false
        }}>
      <box halign={Gtk.Align.CENTER} valign={Gtk.Align.CENTER}>
      {stack}
      </box>
      </eventbox>
    </window>
  )
}
