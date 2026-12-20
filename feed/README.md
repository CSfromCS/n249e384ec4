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

## plan.json (written by a Claude routine a few times a day)

```json
{
  "updated": "2026-12-20T07:41:00+11:00",
  "values": { "thing": "Buy gifts at the mall", "gym": "Pull, lighter", "note": "5 days to Christmas" },
  "events": [
    { "start": "2026-12-20T17:30:00+11:00", "end": "2026-12-20T18:30:00+11:00", "label": "Call with Mum" }
  ]
}
```

Events: today and tomorrow, ISO times with offsets, short labels. All-day events: set `"allDay": true`
(skipped for the countdown). `values` overrides anything in screen.json's values.

## Run on the VPS

`deploy.sh` (run as the normal user, needs sudo for Caddy) clones the repos into `~/g2-feed`,
installs a systemd user service `g2-feed` on 127.0.0.1:8790, and adds one route to the existing
Caddy site: `GET /g2/<token>.json` -> 127.0.0.1:8790. Everything else on that host stays as it was.
