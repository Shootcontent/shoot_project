# UI conventions — SHOOT.

Short, binding rules. If something here conflicts with a design, the rule wins
unless Elad says otherwise.

## Pop-up windows

**Every pop-up is the same size, every time it opens, on every step.**

A dialog that resizes between steps makes the whole app feel unfinished — the
box jumps, the close button moves, the page behind it reflows. One size per
surface, fixed, with the content scrolling inside it.

### Public site — booking modal (`index.html`, `.bm-sheet`)

| | |
|---|---|
| Width | `calc(100% - 48px)`, max `880px` |
| Height | `min(82vh, 760px)` — **fixed**, not `max-height` |
| Applies to | every step, 0 through 5, including the welcome screen |
| Phone (≤768px) | bottom sheet, full width, `height:auto`, `max-height:92vh` |

`82vh` is what step 1 already filled on a laptop, so the booking steps look
unchanged at common sizes. The `760px` cap stops it stretching on a tall
monitor. Steps shorter than the box centre their content; steps taller than it
scroll inside `.bm-main`.

### Staff app — sheets (`manage/index.html`, `.sheet-in`)

| | |
|---|---|
| Width | `460px` — fixed |
| Height | `min(78vh, 620px)` — **fixed** |
| Applies to | all 19 `sheet.open()` calls across every module |
| Phone (<900px) | bottom sheet, full width, `height:auto`, `max-height:88vh` |

All sheets share one container, so this is set once in `manage/index.html`. Do
not override width or height per sheet — if content does not fit, it scrolls:
`#sheetBody` is the scroll area.

### Phones are the exception, deliberately

On a phone both surfaces are bottom sheets that grow with their content. A
fixed height there forces a full-height panel over a small screen, which is
worse, not more consistent. Consistency means *within* a breakpoint.

### No pop-up over a pop-up

The SHOOT. Club offer and the member perks summary used to open as
full-screen overlays on top of the booking modal. They are now screens
*inside* the booking window, between Review and Payment, shown by
`showInterstitial(id)` and cleared by `goToStep()`. Anything else that
interrupts a flow goes in the same window the same way.

### Adding a new pop-up

Use the existing container. The booking modal and the staff sheet are each one
component reused everywhere — a new dialog should reuse one, not introduce a
third size. If a genuinely new surface is needed, give it a fixed size here
first.

## Known inconsistency — not yet fixed

`pages/index.html` is an old, unlinked copy of the public site whose booking
modal is `position:absolute; inset:0` — a true full-screen overlay, not a
dialog. Nothing links to it, but Vercel still serves `/pages/`. It should be
deleted rather than brought in line; two copies of the booking flow is the
actual problem. Flagged for Elad.
