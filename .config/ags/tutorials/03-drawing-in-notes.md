# Drawing in notes
Sketches, diagrams and plots beside the text, with ink.

`ink` is the drawing pane. It sits next to the notes terminal and shows
the picture nearest the cursor; drawings can be edited right there with a
pen tablet or the mouse.


## From a note

| Key        | Does                                                       |
| ---------- | ---------------------------------------------------------- |
| `Space np` | open / close the drawing pane                              |
| `Space nx` | new drawing, named by the time: links it under the cursor, opens it to draw |
| `:InkNew name` | the same, with a name you choose                       |
| `Space nX` | draw on the drawing under the cursor                       |
| `:InkOpen` | the drawing under the cursor in a window of its own        |

With the pane open, move the cursor through a note: the pane follows, and
shows each picture as you reach its link.

`Space nX` on a photo or screenshot draws on a **copy** of it. The
original is left alone and the link moves to the copy.

Drawings are kept in `assets/drawings/` in the vault as `.ink.svg` files.
They are ordinary SVG pictures: a browser, Obsidian or GitHub shows them
as they are.


## Tools

| Key             | Tool                                                  |
| --------------- | ----------------------------------------------------- |
| `p` `h` `e`     | pen, highlighter, eraser                              |
| `l` `a` `r` `c` | line, arrow, rectangle, circle: drag to draw          |
| `n` / `N`       | number line; `N` follows the grid's numbers           |
| `y`             | plot: drag a box, type a formula (`x^2/4 - 2`, `2sin(x)`), Enter |
| `v`             | select: drag to move, drag the handles to reshape, `x` deletes |

Shapes snap to the paper's grid. Hold `Shift` for straight angles, squares
and circles; hold `Alt` to stop the snapping.

The mouse draws too: left button draws, right button erases.


## Colour, thickness, paper

| Key                    | Does                                           |
| ---------------------- | ---------------------------------------------- |
| `1` – `9`              | colour (from the desktop theme)                |
| `[` `]` or `Alt`+wheel | thinner / thicker; each tool keeps its own     |
| `g`                    | paper: plain, grid, dots, ruled lines, x/y axes |
| `G`                    | grid spacing                                   |


## Moving around

| Key                         | Does                 |
| --------------------------- | -------------------- |
| `Space` + drag, middle drag | pan                  |
| `Ctrl` + wheel, `+` `-`     | zoom                 |
| `f` / `0`                   | fit the page / 100%  |
| `u` / `Ctrl + R`            | undo / redo          |
| `?`                         | every key, on screen |

There is nothing to save: each stroke is written to the file when the pen
lifts.


## Without a note

    ink                 a new drawing in ~/Pictures/ink, named by the time
    ink new sketch      ~/Pictures/ink/sketch.ink.svg
    ink file.ink.svg    open that drawing

Inside ink, `:` opens a command line as in Neovim: `:new name`, `:open`,
`:w`, `:q`.


## Pen pressure

With OpenTabletDriver in *Absolute Mode* the pen acts as a mouse and every
line has the same width. Switch its output mode to *Artist Mode* for lines
that thicken as you press.
