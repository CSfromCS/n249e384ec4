# Dashboard file format

The glasses app is a fixed canvas. Everything it shows comes from `990e9111618d.json`,
which `compose.mjs` builds from `screen.json`. Change `screen.json`, run
`node compose.mjs` (or just push: the `compose` workflow runs it), and the glasses pick it up
within about 5 minutes while the phone app is running. The app itself never needs to change.

## Workflow

1. Edit `screen.json`: `values` for the words, `card.items` (and optionally `expanded.items`) for the layout.
2. `node compose.mjs --preview` prints a rough preview and refuses to write if anything doesn't fit.
3. Commit `screen.json` and `990e9111618d.json`.

If composing fails, the old data file stays as it was. If the fetch fails, the glasses keep the last
good screen. Keep the whole file public-safe: it's readable by anyone.

## The canvas

Two views: **card** 352 x 288 (the Dashboard tile) and **expanded** 576 x 288.
Text is the glasses font, size 20, on 10 rows (row 0 to 9), 28 px apart, starting 4 px from the top.
A space is 5 px, so horizontal placement is accurate to about 3 px.

Behind the scenes each view has 5 full-width text bands of 2 rows each, and nothing else.
Boxes never overlap and there are no picture slots: overlapping boxes and pictures drew black
blocks over the text on the glasses. Everything, including lines and bars, is text.

## screen.json

```json
{
  "schema": 1,
  "values": { "thing": "Pick 3 gifts", "status": "free from 6" },
  "card": {
    "margin": 8,
    "items": [
      { "area": "tl", "label": "TODAY", "text": "{{thing}}", "align": "center", "valign": "middle" }
    ]
  },
  "expanded": { "items": [] },
  "legacy": ["thing"]
}
```

- `values`: words used as `{{name}}` in any `text`, `label` or bar `value`. Don't name a value
  like an output key (`cb1`, `ei2`, ...).
- `card.items`: what to draw. `expanded` is optional; without it the card items are reused,
  stretched to the wider view.
- `legacy`: values also written at the top level for older app builds
  (default `thing`, `next`, `gym`, `note` when present).

### Placing an item

Either `area` or explicit numbers, or both (numbers override the area):

| field | meaning |
|---|---|
| `area` | `full`, `top`, `bottom`, `left`, `right`, `tl`, `tr`, `bl`, `br` (quarters), inset by `margin` |
| `x`, `w` | left edge and width in px (card px; scaled for expanded when reused) |
| `row`, `rows` | first row (0-9) and number of rows |
| `margin` | px inset for areas (default 8 card, 12 expanded) |

### Item types

| type | fields |
|---|---|
| `text` (default) | `text` or `lines` (array), optional `label` (first line), `align` left/center/right, `labelAlign`, `valign` top/middle/bottom, `border` none/light/heavy/round. Words wrap to the width; extra lines end in `...` |
| `hline` | a line across `w` on `row`; `style` light/heavy |
| `vline` | a line down `rows` at `x`; `style` light/heavy |
| `bar` | progress bar on `row` across `w`; `value` 0-1 (or `{{name}}`); `style` line/block |
| `free` | same as a `text` item on the `full` area |

Pictures are not supported; an `image` item is an error.

Usable symbols include `─ ━ │ ┃ ┌ ┐ └ ┘ ╭ ╮ ╰ ╯ ├ ┤ ┬ ┴ ┼ █ ▁-▇ ● ○ ■ □ ▲ ▶ ◆ ★ ♥ • … →`.
The composer warns about any character the glasses font lacks.

## Output keys

`c` = card, `e` = expanded: `b1`-`b5` bands. `r1`, `r2`, `f` and `i1`-`i4` are always empty
(they blank boxes that app 1.0.0 had). Plus the legacy values and `_schema`.
