# g2-feed

Keeps the One Thing glasses widget current. Every minute it:

1. takes the layout from the public repo's `screen.json` (pulled every 5 min),
2. fills the values from the private day plan (`plan.json`) plus live data:
   - `next`: next event with a countdown ("Standup Mon 9am, in 14h"), or "Now: X, till 6:30pm"
     while an event runs; rolls over by itself as time passes,
   - `note`: the plan's note plus weather from Open-Meteo ("21° · rain by 7pm"),
   - `time` and `weather` are also available as `{{time}}`, `{{weather}}` in screen.json,
3. runs the repo's own `compose.mjs`, and serves the result at
   `https://<host>/g2/<token>.json` (serve mode) or commits it to the public repo (push mode).

If anything fails it keeps serving the last good screen.

## plan.json: the whole screen in one file

Written by Claude (a routine, later an MCP tool). Everything is optional.

```json
{
  "values": { "thing": "Buy gifts at the mall", "gym": "Pull, lighter", "note": "5 days to Christmas" },
  "events": [
    { "start": "2026-12-20T17:30:00+11:00", "end": "2026-12-20T18:30:00+11:00", "label": "Call with Mum" }
  ],
  "boxes": [
    { "label": "Today", "text": "{{thing}}" },
    { "label": "Next", "text": "{{next}}" }
  ]
}
```

- `boxes`: 1 to 4 boxes, drawn to fill the screen. 1 = full screen, 2 = stacked, 3 = one wide on
  top and two below, 4 = quarters. Each box has optional `label` (shown in capitals) and `text`.
  `text` can use `{{name}}` for any value. A box whose text comes out empty is skipped, so the
  layout shrinks by itself. Without `boxes`, the default is Today / Next / Gym / Note.
- `values`: words for `{{name}}`. Built-in live values: `{{next}}` (next event with countdown),
  `{{weather}}` ("21° · rain by 7pm"), `{{time}}`. `{{note}}` gets the weather added on a new line.
- `events`: today and tomorrow, ISO times with offsets, short labels. `"allDay": true` events are
  skipped. No `events` key: the Next box is skipped. An empty list: "Day is free".
- `screen`: for full control, a whole screen.json (see SCHEMA.md in the layout repo); replaces `boxes`.

Text sizes: the glasses font is size 20; a quarter fits about 3 lines of 16 characters, a full screen
about 9 lines of 30. Longer text ends in "...".

## Run on the VPS

`deploy.sh` (run as the normal user, needs sudo for Caddy) clones the repos into `~/g2-feed`,
installs a systemd user service `g2-feed` on 127.0.0.1:8790, and adds one route to the existing
Caddy site: `GET /g2/<token>.json` -> 127.0.0.1:8790. Everything else on that host stays as it was.
