# Novalume — focus rooms that respect every timezone

Live demo: https://aryan787913.github.io/novalume/
Repository: https://github.com/Aryan787913/novalume

Your study group spans Mumbai, London and New York. Somebody always gets the 3 AM invite.
Novalume scans the next 24 hours, ranks hourly start times by how humane they are for the
whole cohort, and then runs the session with a distraction ledger so the group stays honest.

## Why this wedge

Pomodoro timers are crowded. The unsolved part for global study/work groups is *when* to meet
and *whether anyone actually focused*. Novalume is built around those two things:

- **Cross-timezone cohort accountability** — every slot shows each member's local time and
  day offset (+1 day / −1 day), so nobody has to do timezone maths in a group chat.
- **A distraction ledger, not a streak guilt-trip** — one tap logs phone / social / chat /
  noise / hunger / other with an elapsed timestamp. The pattern is the product.

## What it does

1. **Planner** — your timezone (auto-detected), goal, session length (25/50/90 min),
   preferred local window, and cohort cities. It ranks all 24 hourly starts in the next
   24 hours and shows the top 6, best first.
2. **Calendar + invite** — download a real `.ics` file for any slot, or copy an invite text
   that lists the start in every cohort city's local time.
3. **Live focus room** — join a slot or start now. Timer with progress ring, pause/resume,
   one-tap distraction logging, counts-by-type chart, live focus score, and an end-of-session
   summary with copyable share text.
4. **History + streak** — finished sessions save to `localStorage` on your device, with a
   day streak and total minutes. Nothing leaves the browser.

## How we calculate

Every number in the app comes from `core.js`, which is pure and unit-tested.

**Humane-hours score (0–100).** Each cohort zone earns points from its *local* start hour:

| Local start | Points |
|---|---|
| 08:00–20:59 | 1.0 |
| 07:00–07:59 or 21:00–22:59 | 0.7 |
| 06:00–06:59 or 23:00–23:59 | 0.3 |
| 00:00–05:59 | 0 |

`humaneScore = round(100 × mean(points across zones))`, equal weight per zone,
duplicates de-duplicated. Worked example (30 Dec 2026): a 03:30 UTC start is 09:00 in
Mumbai (1.0), 03:30 in London (0) and 22:30 the previous day in New York (0.7), so the
score is `round(100 × 1.7 / 3) = 57`.

**Ranking score (0–100).** `round(0.85 × humaneScore + 15 × preferredFit)`, where
`preferredFit` is 1 when the start falls inside your preferred local window, else 0.
Ties break toward the earlier slot.

**Focus score (0–100).**
`distractionScore = clamp(100 − Σ weights, 0, 100)` with weights phone 8, social 8,
chat 5, noise 4, hunger 3, other 4.
`completionScore = 100 × min(elapsed / planned, 1)`.
`focusScore = round(0.7 × distractionScore + 0.3 × completionScore)`.
While a session runs, the live score assumes you finish the planned length; the final
score uses your real completion. Example: a full session with one phone distraction
scores `round(0.7 × 92 + 0.3 × 100) = 94`.

## Honest limits

- **Sample rooms are samples.** The sample-rooms board shows illustrative rooms with real
  upcoming times computed for each city mix. They are labelled "Sample room" and are not
  live users.
- **No backend or live multiplayer yet.** There are no accounts and no real-time presence;
  cohort members coordinate through the copied invite / `.ics` file, and each person runs
  their own ledger. History is stored only in your browser's `localStorage`.
- Joining a future slot starts the demo timer immediately (the slot time is shown in the
  room header) so judges can try the full flow without waiting.
- Timezone conversion uses the browser's built-in IANA data via `Intl`, including DST.

## Run it

No build step. Open `index.html` in a browser, or serve the folder:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

It also works as-is on GitHub Pages (relative paths only).

## Tests

```bash
node --test test/core.test.js
```

16 tests cover slot generation, known timezone conversions
(e.g. `2026-12-30T03:30Z` = 09:00 Asia/Kolkata and 22:30 previous day in New York),
humane-hours and focus-score formulas including edge cases, ranking, `.ics` generation,
and invite text.

## Tech

Vanilla HTML/CSS/JS, no dependencies, no build step. `core.js` is shared between the
browser (`window.NovalumeCore`) and Node tests (`require`). Fonts: Inter, Space Grotesk,
JetBrains Mono via Google Fonts.

## Built for hack-mas

Built by Aaryan Singh on 30 Dec 2026, during the hack-mas window (30 Dec 09:00 IST –
31 Dec 21:00 IST, as verified on the live Devfolio page that morning).
AI-assisted: code and copy were produced with AI assistance and reviewed/tested before
submission.
