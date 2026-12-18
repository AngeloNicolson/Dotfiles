// Small synchronous file helpers shared by the shell: directory listings,
// whole-file reads (sysfs/procfs included) and PATH lookups. All failures come
// back empty rather than throwing — callers treat "missing" and "unreadable"
// the same.

import GLib from "gi://GLib"

const decoder = new TextDecoder()
const HOME = GLib.get_home_dir()

// Entry names in a directory, sorted; [] if it can't be opened.
export function listDir(dir: string): string[] {
  let d: GLib.Dir | null = null
  try {
    d = GLib.Dir.open(dir, 0)
    const out: string[] = []
    let name: string | null
    while ((name = d.read_name()) !== null) out.push(name)
    return out.sort()
  } catch {
    return []
  } finally {
    d?.close()
  }
}

// A file's contents as text (untrimmed); "" if missing or unreadable.
export function readText(path: string): string {
  try {
    const [ok, bytes] = GLib.file_get_contents(path)
    return ok ? decoder.decode(bytes) : ""
  } catch {
    return ""
  }
}

// hwmon numbers change between boots, so sensors are found by driver name.
// Full /sys/class/hwmon/hwmonN paths, sorted.
export function hwmonByName(name: string): string[] {
  return listDir("/sys/class/hwmon")
    .map((n) => `/sys/class/hwmon/${n}`)
    .filter((d) => readText(`${d}/name`).trim() === name)
}

// Is a program available? A bare name is looked up on PATH; an absolute or
// ~/ path must be an executable file.
export function hasCmd(name: string): boolean {
  if (name.startsWith("~/")) name = HOME + name.slice(1)
  if (name.startsWith("/")) return GLib.file_test(name, GLib.FileTest.IS_EXECUTABLE)
  return GLib.find_program_in_path(name) !== null
}
