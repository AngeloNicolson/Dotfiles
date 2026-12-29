// Settings → Tutorials: the guides in ags/tutorials/*.md, read inside the
// Settings window. A pill for each guide across the top; under it the guide
// laid out in the window's own cards: a card for each "## part", key tables
// as rows of key caps with what they do beside them, examples in a ruled
// block. The guides are plain Markdown (so they read in nvim too); only what
// they use is understood here: # title, a one-line summary on line 2,
// ## parts, paragraphs, - and 1. lists, | tables |, indented or fenced
// examples, and `code` **bold** *italic* ==marked== inside a line.
// A new .md file in the folder is a new pill.
import GLib from "gi://GLib"
import Gtk from "gi://Gtk?version=3.0"
import Pango from "gi://Pango"
import { createRoot } from "gnim"
import { rgbaOf } from "../colors"
import { setSettingsVisible } from "../state"

const DIR = `${GLib.get_home_dir()}/.config/ags/tutorials`

interface Guide { path: string, title: string, about: string, lines: string[] }

function guides(): Guide[] {
  const names: string[] = []
  try {
    const dir = GLib.Dir.open(DIR, 0)
    for (let n = dir.read_name(); n !== null; n = dir.read_name()) if (n.endsWith(".md")) names.push(n)
    dir.close()
  } catch {}
  return names.sort().map((name) => {
    const path = `${DIR}/${name}`
    let lines: string[] = []
    try { lines = new TextDecoder().decode(GLib.file_get_contents(path)[1]).split("\n") } catch {}
    const titled = lines[0]?.startsWith("# ")
    return {
      path,
      title: titled ? lines[0].slice(2).trim() : name.replace(/^\d+-/, "").replace(/\.md$/, ""),
      about: titled ? (lines[1] ?? "").trim() : "",
      lines: titled ? lines.slice(about_skip(lines)) : lines,
    }
  })
}
// the body starts after the title and its summary line
function about_skip(lines: string[]) { return (lines[1] ?? "").trim() ? 2 : 1 }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
const hex = (c: number[]) => "#" + c.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")

// A line of the guide as Pango markup.
function inline(s: string, ink: { code: string, mark: string, markFg: string }): string {
  // `code` pieces are set aside first, so marks around them (**No `Index` notes**) still pair up
  const codes: string[] = []
  const held = s.replace(/`([^`]+)`/g, (_m, c) => { codes.push(c); return `\u0001${codes.length - 1}\u0002` })
  return esc(held)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/==([^=]+)==/g, `<span background="${ink.mark}" foreground="${ink.markFg}"> $1 </span>`)
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>")
    .replace(/\u0001(\d+)\u0002/g, (_m, n) => `<span font_family="monospace" foreground="${ink.code}">${esc(codes[Number(n)])}</span>`)
}

function text(markup: string, name = "st-tut-text"): Gtk.Label {
  const l = new Gtk.Label({ use_markup: true, label: markup, xalign: 0, wrap: true, hexpand: true, max_width_chars: 60 })
  l.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR)
  Gtk.Widget.prototype.set_name.call(l, name)
  return l
}

// The keys of a table row: each `code` piece a key cap, the words between left plain.
function caps(cell: string): Gtk.Widget {
  const row = new Gtk.Box({ valign: Gtk.Align.START })
  for (const p of cell.split(/(`[^`]+`)/)) {
    const cap = p.length > 1 && p.startsWith("`") && p.endsWith("`")
    const s = cap ? p.slice(1, -1) : p.trim()
    if (!s) continue
    const l = new Gtk.Label({ label: s })
    Gtk.Widget.prototype.set_name.call(l, cap ? "st-tut-cap" : "st-tut-plain")
    row.add(l)
  }
  return row
}

const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim())

function render(g: Guide, into: Gtk.Box) {
  const ink = { code: hex(rgbaOf(into, "fg_bright")), mark: hex(rgbaOf(into, "highlight")), markFg: hex(rgbaOf(into, "highlight_fg")) }
  let card: Gtk.Box | null = null
  const open = (title: string) => {
    card = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL })
    Gtk.Widget.prototype.set_name.call(card, "st-card")
    if (title) { const t = new Gtk.Label({ label: title.toUpperCase(), xalign: 0 }); Gtk.Widget.prototype.set_name.call(t, "st-card-title"); card.add(t) }
    into.add(card)
  }
  const put = (w: Gtk.Widget) => { if (!card) open(""); card!.add(w) }
  const L = g.lines
  const code = (i: number) => /^( {4}|\t)/.test(L[i] ?? "")
  const item = (s: string) => /^(\s*)([-*]|\d+\.)\s+/.exec(s)

  for (let i = 0; i < L.length;) {
    const line = L[i]
    if (!line.trim()) { i++; continue }
    if (line.startsWith("## ")) { open(line.slice(3).trim()); i++; continue }
    if (line.startsWith("# ")) { i++; continue }

    if (line.trim().startsWith("|")) {                  // a table: keys on the left, what they do on the right
      const rows: string[][] = []
      for (; i < L.length && L[i].trim().startsWith("|"); i++) if (!/^[\s|:-]+$/.test(L[i])) rows.push(cells(L[i]))
      const group = new Gtk.SizeGroup({ mode: Gtk.SizeGroupMode.HORIZONTAL })
      const table = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL })
      Gtk.Widget.prototype.set_name.call(table, "st-tut-table")
      for (const r of rows.slice(1)) {                  // the first row only names the columns
        const row = new Gtk.Box()
        Gtk.Widget.prototype.set_name.call(row, "st-tut-row")
        const keys = caps(r[0] ?? "")
        group.add_widget(keys)
        row.add(keys)
        const mid = r.length > 2 ? r.slice(1, -1).filter(Boolean).join(", ") : ""
        row.add(text(inline(r[r.length - 1] ?? "", ink) + (mid ? `  <span alpha="55%">(${esc(mid)})</span>` : ""), "st-tut-desc"))
        table.add(row)
      }
      put(table)
      continue
    }

    if (line.trim().startsWith("```") || code(i)) {     // an example, kept as written
      const out: string[] = []
      if (line.trim().startsWith("```")) {
        for (i++; i < L.length && !L[i].trim().startsWith("```"); i++) out.push(L[i])
        i++
      } else {
        for (; i < L.length && (code(i) || (!L[i].trim() && code(i + 1))); i++) out.push(L[i].replace(/^( {4}|\t)/, ""))
      }
      const l = new Gtk.Label({ use_markup: true, label: `<span font_family="monospace">${esc(out.join("\n"))}</span>`, xalign: 0, hexpand: true })
      Gtk.Widget.prototype.set_name.call(l, "st-tut-code")
      put(l)
      continue
    }

    const it = item(line)
    if (it) {                                           // a list item, with the lines that carry on under it
      let body = line.slice(it[0].length)
      for (i++; i < L.length && L[i].trim() && /^\s{2,}/.test(L[i]) && !item(L[i]); i++) body += " " + L[i].trim()
      const row = new Gtk.Box()
      Gtk.Widget.prototype.set_name.call(row, "st-tut-item")
      const mark = new Gtk.Label({ label: /\d/.test(it[2]) ? it[2] : "–", xalign: 1, valign: Gtk.Align.START })
      Gtk.Widget.prototype.set_name.call(mark, "st-tut-bullet")
      row.add(mark)
      row.add(text(inline(body, ink)))
      put(row)
      continue
    }

    let para = line.trim()                              // a paragraph
    for (i++; i < L.length && L[i].trim() && !/^(#|\||```| {4}|\t)/.test(L[i]) && !item(L[i]); i++) para += " " + L[i].trim()
    put(text(inline(para, ink)))
  }
}

export function TutorialsPage() {
  const bar = new Gtk.Box(); Gtk.Widget.prototype.set_name.call(bar, "st-subtabs")
  const lead = new Gtk.Label({ label: "", xalign: 0, wrap: true }); Gtk.Widget.prototype.set_name.call(lead, "st-tut-lead")
  const body = new Gtk.Box({ orientation: Gtk.Orientation.VERTICAL })
  let cur = "", dispose: (() => void) | null = null

  function show(all: Guide[], path: string) {
    const g = all.find((x) => x.path === path) ?? all[0]
    cur = g?.path ?? ""
    dispose?.()
    for (const c of [...bar.get_children(), ...body.get_children()]) c.destroy()
    createRoot((d) => {
      dispose = d
      for (const x of all) {
        bar.add(<button name="st-pill" class={x.path === cur ? "active" : ""} onClicked={() => show(all, x.path)}>
          <label label={x.title} />
        </button> as Gtk.Widget)
      }
      if (g) {
        const edit = (<button name="st-pill" halign={Gtk.Align.END} hexpand tooltipText="Open this guide in Neovim (read-only)"
          onClicked={() => { GLib.spawn_async(null, ["foot", "-e", "nvim", "-R", g.path], null, GLib.SpawnFlags.SEARCH_PATH, null); setSettingsVisible(false) }}>
          <label label="Open in Neovim" />
        </button>) as Gtk.Widget
        bar.add(edit)
      }
    })
    lead.set_label(g ? g.about : "No guides found in ~/.config/ags/tutorials")
    if (g) render(g, body)
    bar.show_all(); body.show_all()
  }

  const widget = (<box vertical name="st-page" class="st-tutorials">{bar}{lead}{body}</box>) as Gtk.Widget
  return { widget, start: () => show(guides(), cur), stop: () => {} }
}
