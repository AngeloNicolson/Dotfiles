# Notes in Neovim
The keys for opening, writing, linking and finding notes.

Notes are plain Markdown files in one folder, the **vault**. Neovim edits
them; nothing else is needed to read them, and Obsidian can open the same
folder if you ever want it to.

`<leader>` is the **Space** bar. Every notes key starts with `Space n`.
Press `Space n` and wait: a list of what comes next appears.


## Opening your notes

| Key                 | Does                                             |
| ------------------- | ------------------------------------------------ |
| `Super + N`         | show / hide the notes terminal, from anywhere    |
| `Super + Shift + N` | send the focused window to the notes overlay     |

The first press starts Neovim inside the vault with the file picker (yazi)
open. Move with `j` `k`, step into a folder with `l`, back out with `h`,
open the note with `Enter`, leave the picker with `q`.

The notes terminal stays alive when hidden: press `Super + N` again and you
are back on the line you left.

The vault is `~/study/knowledge_vault/Study-Vault`. To keep it somewhere
else, set `NOTES_VAULT` in `~/.config/hypr/custom/env.lua` and change the
path at the top of `~/.config/nvim/lua/plugins/obsidian.lua` to match.


## Finding

| Key        | Does                                                        |
| ---------- | ----------------------------------------------------------- |
| `Space nf` | find a note by its title                                    |
| `Space ns` | search for words inside every note                          |
| `Space nt` | list the tags, then the notes that carry one                |
| `Space nb` | backlinks: every note that links to this one                |
| `Space nl` | every link in this note                                     |


## Writing

| Key        | Does                                                        |
| ---------- | ----------------------------------------------------------- |
| `Space nn` | new note: asks for a title, made in the current folder      |
| `Space nd` | today's daily note (`daily/2026-01-31.md`)                  |
| `Space ny` | yesterday's daily note                                      |
| `Space nm` | insert a template from `templates/`                         |
| `Space ni` | paste the picture on the clipboard into the note            |

A note is named by its title, with no numbers in front: the title *is* the
file name, so pick one you would search for.


## Linking

A link is the other note's title in double square brackets:

    The dot product is the length of one vector's shadow on the other.
    See [[Vector Projection]] and [[Cosine]].

Type `[[` and start the title: a list of matching notes opens, `Enter`
takes one.

| Key        | Mode   | Does                                                |
| ---------- | ------ | --------------------------------------------------- |
| `Space nk` | normal | follow the link under the cursor                    |
| `Ctrl + O` | normal | go back to where you were                           |
| `Space nL` | visual | turn the selected words into a link to a new note   |
| `Space ne` | visual | move the selected text out into a note of its own   |

A link to a note that does not exist yet is fine. Following it creates the
note. Writing the link first and the note later is the normal order.


## Marking text up

| Write this             | For                                            |
| ---------------------- | ---------------------------------------------- |
| `# Title`, `## Part`   | headings                                       |
| `**bold**`, `*italic*` | emphasis                                       |
| `==important==`        | a highlighter stroke over the words            |
| `- [ ] task`           | a checkbox; `[x]` done, `[>]` moved, `[~]` dropped |
| `#tag`                 | a tag (found again with `Space nt`)            |
| `` `code` ``           | code inside a line                             |
| `$x^2$`                | maths                                          |

Code in a fenced block is coloured by its language:

    ```cpp
    float dot(Vec3 a, Vec3 b) { return a.x*b.x + a.y*b.y + a.z*b.z; }
    ```


## The few Neovim keys you need

| Key            | Does                                  |
| -------------- | ------------------------------------- |
| `i`            | start typing                          |
| `Esc`          | stop typing                           |
| `:w`           | save                                  |
| `u` / `Ctrl + R` | undo / redo                         |
| `/word`        | search this note; `n` for the next    |
| `gg` / `G`     | top / bottom of the note              |
| `dd` / `yy` / `p` | cut a line / copy a line / paste   |
| `v`            | select, then `y` copy or `d` cut      |
| `:q`           | close                                 |

To learn the rest properly: `cadence vim` in a terminal is a course that
drills them one at a time.


## Next

- *How to take notes*: what goes where, and why it stays findable.
- *Drawing in notes*: sketches and diagrams beside the text.
