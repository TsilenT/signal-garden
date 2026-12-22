# Signal Garden

A single-screen, dependency-free daily circuit-tile puzzle for the browser.
Rotate pipe tiles so power from the ⚡ source reaches every glowing bloom.

## Play

- Open `site/index.html` directly, or serve the `site/` folder with any static
  server (e.g. `python3 -m http.server` from inside `site/`). No build step,
  no network requests, no external assets.
- **Tap / click** a tile (or press **Space** / **R** / **Enter** while it is
  focused) to rotate it 90° clockwise. Shortcuts only act while a tile is
  focused; Space and arrow keys behave normally elsewhere.
- **Daily**: the same 5×5 or 6×6 puzzle for everyone on a given local date.
  A win is recorded against the date/seed that was loaded, even if you finish
  after midnight.
- **Practice**: type any seed and load it — the same seed always generates the
  same puzzle. **New seed** makes a random practice garden and updates the
  seed field.
- Keyboard on the grid: arrow keys / WASD move focus between tiles, H = hint
  (highlighted for a moment, then cleared automatically), U = reset.
- Progress (daily completions and move counts) is stored only in
  `localStorage` under `signal-garden:v1`, and only when the browser confirms
  the write. Replaying a puzzle keeps your best (fewest-move) result.
  Corrupt or unexpected stored data is discarded safely and the game falls
  back to a fresh progress state.

## Layout

- `site/index.html` — page markup
- `site/assets/styles.css` — botanical electronics styling, responsive,
  `prefers-reduced-motion` support
- `site/assets/app.js` — rendering and input (DOM only)
- `site/assets/game.js` — pure game logic: seeded generation, rotation,
  power propagation, win detection, and defensive storage helpers
- `tests/game.test.js` — Node built-in tests

## Test

```sh
node --test
```

No installs required. Tests cover deterministic generation, solvability via
recorded solution rotations, rotation wrapping, power flow, hint opening
equivalence (symmetric tiles), best-completion retention, and
malformed-storage handling.

## Notes

- Puzzle generation builds a random spanning tree from the source, turns far
  leaves into blooms, then deterministically scrambles rotations until the
  starting position is unsolved.
- The game is a single screen by design: no accounts, tracking, or servers.
