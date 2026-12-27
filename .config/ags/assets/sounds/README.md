# Notification sounds

The stained glass look sings one phrase per level instead of the system's
sounds. Which clip goes with which level is picked in Settings → Herald
("Stained glass sounds": step through the clips, Play to hear one), or with
`ags request notify-chant <level> <file>`. Any `.oga` put in this folder shows
up there (lower-case letters, digits and hyphens in the name).

| File | Words | Set as |
|---|---|---|
| `dux-vitae-mortuus.oga` | the prince of life, who died, | normal |
| `regnat-vivus.oga` | reigns alive | reminder |
| `victimae-paschali-laudes.oga` | praises to the Paschal victim (the opening) | deadline |
| `agnus-redemit-oves.oga` | the Lamb has redeemed the sheep | |
| `mors-et-vita-duello.oga` | death and life, in a duel | |
| `breves-dies-1.oga`, `-2`, `-3` | from "Breves dies hominis" (the days of man are short) | |

The first five are cut from "Victimae Paschali Laudes" (the 11th-century Easter
sequence) on Wikimedia Commons, marked public domain there:
https://commons.wikimedia.org/wiki/File:Victimae_Paschali_Laudes.ogg
Their words are placed by the singer's pauses, not checked by ear.

The last three are cut from "Breves dies hominis" on Wikimedia Commons, which
OpenGameArt lists as CC0, released by the performer:
https://commons.wikimedia.org/wiki/File:Breves_dies_hominis.ogg

Each clip is one phrase, cut at a pause, with a short fade and the loudness
evened out.

## K.I.T.T.

The K.I.T.T. look has its own row per level in the same Settings page; it
plays the system's sounds until a clip is picked. `kitt-scanner-1.oga`, `-2`
and `-3` (one, two and three sweeps of the scanner) are not in the repo: the
sound is from the television series and is not ours to publish. They are cut
from https://www.youtube.com/watch?v=iCw82CPxUO4 and kept on this machine only
(`.gitignore`). Without them the look falls back to the system's sounds.
