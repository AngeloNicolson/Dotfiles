# How to take notes
One idea per note, linked by title, filed by what the note is for.

The aim is a set of notes that still works in ten years: anything can be
found in a few seconds, nothing has to be reorganised, and a note written
today makes the next one easier to write.


## The five rules

1. **One idea, one note.** A note answers one question: *what is a dot
   product*, not *chapter 3*. If it grows a second idea, cut that part out
   into its own note (`Space ne` on the selection) and link to it.
2. **The title is the idea.** `Dot Product`, `Why Quaternions Avoid Gimbal
   Lock`. Every title is used once in the whole vault, so a link never has
   to say where the note lives.
3. **Write it in your own words.** Close the book, then write. A copied
   sentence is a sentence you have not understood yet. Keep the source's
   exact words for definitions and quotations only, and say where they are
   from.
4. **Link when you mention.** Each time a note names another idea, put it
   in `[[brackets]]`, whether or not that note exists yet. The links are how
   you find things later; folders are only where the files sit.
5. **Finish the note the day you start it.** Three true sentences and one
   example beat a page of headings waiting to be filled in.


## Where a note goes

The vault is sorted by what a note is *for*, not by topic inside topic.

| Folder      | Holds                                                    |
| ----------- | -------------------------------------------------------- |
| `daily/`    | one note a day: what you did, read, got stuck on         |
| `concepts/` | the ideas themselves, one each: `concepts/Field/Area/Note.md` |
| `hubs/`     | contents pages: lists of links, no ideas of their own    |
| `courses/`  | a folder per course: lecture notes, assignments, dates   |
| `sources/`  | notes *about* a book, paper, talk or video               |
| `assets/`   | pictures and drawings                                    |
| `templates/`| the blank shapes `Space nm` inserts                      |

`concepts/` goes exactly two folders deep and never further:

    concepts/Mathematics/Linear Algebra/Dot Product.md
    concepts/Physics/Mechanics/Torque.md

When an area gets crowded, do not add a folder. Make a **hub**: a note in
`hubs/` that lists the area's notes in an order worth reading.

    # Linear Algebra

    Start here: [[Vector]], [[Dot Product]], [[Cross Product]]
    Then: [[Matrix]], [[Matrix Multiplication]], [[Determinant]]

`hubs/Home.md` links to every hub. It is the front door.

Deciding where a new note goes:

- Is it about today? → `daily/`
- Is it what a lecture or an assignment said? → `courses/`
- Is it what one book or video says? → `sources/`
- Is it an idea you would explain to someone? → `concepts/`, and add one
  line for it in its hub
- Is it only a list of links? → `hubs/`


## A day of notes

1. **Start in the daily note** (`Space nd`). Write what you are about to
   study and what you already think the answer is.
2. **While reading or in a lecture**, write rough lines in the course or
   source note. Fast and ugly is right here. Mark anything you do not
   follow with `==highlight==` or a `- [ ]` box.
3. **Afterwards, the same day**, go through the rough lines. For each idea
   worth keeping, make or open its concept note and write it properly in
   your own words. Link it from the rough note.
4. **Add a line to the hub** for every new concept note.
5. **End in the daily note**: one line on what is still unclear. That line
   is tomorrow's first question.

Step 3 is the one that makes the notes worth having. Rough lines that are
never turned into concept notes are not read again.


## What a concept note looks like

    # Dot Product

    Multiply two vectors and get one number: how much they point the
    same way.

    a · b = |a| |b| cos θ

    - 0 when they are at right angles
    - positive when they point the same way, negative when opposed

    ## Example
    (1, 2, 3) · (4, 5, 6) = 4 + 10 + 18 = 32

    ## Used for
    [[Vector Projection]], [[Lighting (Lambert)]], testing which side of
    a plane a point is on

    ## Source
    [[Source - Linear Algebra Done Right]] ch. 6

Say the idea in a sentence, give the form, work one example, link to where
it is used, name the source. A sketch often does more than a paragraph:
`Space nx` puts a drawing under the cursor.


## Keeping it clean

- **Same title twice?** Add what tells them apart in brackets:
  `Area (Triangle)`, `Area (Circle)`.
- **No `Overview` or `Index` notes.** That is what a hub is, and a hub has
  a real name.
- **Do not move or rename by hand** in a file manager: links break. Rename
  inside Neovim with `:Obsidian rename`, which fixes them.
- **Tags are for states, not topics**: `#todo`, `#unclear`, `#exam`. Topics
  are links.
- **Once a week**, open `Space nt` → `#unclear` and clear what you can.
