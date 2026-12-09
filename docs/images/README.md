# Screenshots

Images here come from a real DSH session, never from mockups: the plugin's value
is that it reports what the harness actually composes, so a re-drawn screenshot
would misrepresent it.

Wanted for the README:

| File | What to capture |
| --- | --- |
| `preflight.png` | Settings → Plugins → **兼容性**, after 预检 with a target version: summary line, the button at the top right of the result card, rows with 冲突 / 未知 / 兼容 verdicts, and the footer note. |

The two source frames (`artifacts/screenshots/preflight1.png`,
`artifacts/screenshots/preflight2.png`) and the joiner
(`artifacts/stitch-preflight.py`) live outside this folder on purpose: they are
kept for provenance but stay out of the published tarball, which only carries
the joined figure.

`preflight.png` is the two frames joined at the first repeated row (`dsh-base`),
not a montage of separate states. The joiner aligns by pixel match (it reported
a mean diff of 0.0 at the overlap) and compensates the 6 px horizontal offset
between the frames.

How:

1. Open the guard's tab, type the target version (for example the next nightly),
   press 预检.
2. Screenshot only the result card (not the whole window), 2× scale if your
   display allows. If the card is taller than the window, take two frames that
   overlap by at least one row and join them at that row.
3. Save as PNG in this folder, then reference it from `README.md`.
4. Check that no profile path, token, or internal host name is visible in the
   image.
