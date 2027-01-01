# Escape-V

A calm 2D orbital space roguelike that runs in one browser tab. You fly the
*R.V. Kestrel* outward through an endless chain of star systems: launch from
worlds, ride real gravity and moving orbits, land and dock to refuel and
repair, take jobs, buy and sell upgrades, and jump one system farther out
from a jump gate.

Everything ships as a **single self-contained `index.html`** — script,
styles and fonts are inlined — so it opens from any folder, double-clicked
or served from anywhere, with no network access needed.

## Play

Open `index.html` in a modern browser (Chrome, Edge, Firefox, Safari;
desktop or phone).

- The title screen's **BEGIN FLIGHT** (or `Enter`) starts a run on Haven.
- Fly with the keyboard (`←` `→` turn, `↑` `↓` prograde/retrograde,
  `Space` engine, `S` stabilizer, `W` time warp, `-` `=` zoom, `Tab` target,
  `T` chart, `V` system view, `Enter` station, `Esc` menu, `X` skip
  dialogue), or with the on-screen touch pad on phones and tablets.
- The predicted coast path, impact marker and landing verdict are always
  shown before you commit to a burn. Landing slow and upright is safe; a
  little fast or tilted costs hull; a hard or badly tilted impact destroys
  the ship.
- Fuel is limited, but running dry is never the end of a run — after a few
  seconds you can call a tug (it takes 35 % of your credits) to drop you at
  the nearest pad. Hull reaching 0 ends the run; the run-end screen's
  **NEW RUN** button starts a fresh seed.
- Score counts every credit earned from missions, including money later
  spent. Your best score is saved locally in the browser.

The full controls table, flight model, universe, economy and art direction
are in [DESIGN.md](DESIGN.md).

## Build and test

No runtime dependencies. The build needs Node.js (tested on 24) and esbuild
(vendored through the global/local install):

```sh
npm run build      # bundles src/ + CSS + fonts into index.html
npm test           # pure-Node tests, then optional browser QA
```

- `node tests/core.mjs` runs the physics/flight/mission/upgrade tests with
  plain Node — no browser needed.
- `node tests/browser.mjs` drives the built `index.html` in headless Chrome
  through Playwright at 1920×1080 and 390×844 (DPR 3, touch): the full
  mission loop, station, shipyard, chart, run end, tug rescue, warp, HUD
  layout audit, audio health and phone touch controls. It skips cleanly when
  Playwright or Chrome is not installed. Pass `--shots` to save screenshots
  into `.scratch/qa/`.
- `npm test -- --no-browser` runs only the pure-Node suite.

## Source layout

```
src/
  math.js       small helpers: clamp, lerp, wrapAngle, formatting, PRNG
  physics.js    Kepler orbits, patched-conic gravity, RK4, impact classes,
                coast prediction, orbit elements
  universe.js   The Cradle + procedural star systems, places, hazards, mass
  ship.js       ship state, upgrades, RCS/engine model, landing, hazards
  missions.js   mission plans (pure), stages, rewards, satisfaction tests
  game.js       run lifecycle, modes, targeting, missions, stations, tug,
                camera and per-frame update
  render.js     canvas renderer: starfield, bodies, orbits, guidance, ship,
                markers, labels, inset, chart
  ui.js         DOM HUD, overlays (chart, station, pause, run end), toasts,
                dialogue
  audio.js      WebAudio synthesis: generative music + engine/RCS/UI SFX
  input.js      keyboard / pointer / touch bindings, hold merging, pinch
  main.js       boot, resize, rAF loop, window.__escapev diagnostics hook
  style.css     desktop + touch responsive stylesheet
  index.template.html   page skeleton (HUD, touch pad, overlays)
build.mjs       esbuild bundle + CSS/font inlining -> index.html
tests/
  core.mjs      12 pure-Node physics/flight/mission/upgrade tests
  browser.mjs   Playwright smoke/QA (desktop + phone, optional)
  run.mjs       `npm test` entry point
```

## How it works, briefly

- **Bodies** move on analytic Kepler orbits; the ship integrates with RK4 in
  a patched-conic gravity field. The live ship and the coast prediction use
  the exact same sampler, forces, step (50 ms) and collision routine, so a
  coasting ship follows its drawn path to the impact point, time and speed.
- **Time warp** only multiplies how fast simulated time advances — forces,
  fuel flow and thrust stay identical in simulation time, and the loop's
  fixed-step accumulator keeps speed the same at 30 fps or 240 fps.
- **Universe and missions** are pure functions of the run seed and system
  index, so every run is reproducible and the tests can assert on generated
  content.
