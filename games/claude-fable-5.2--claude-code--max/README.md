# Escape-V

A 2D space roguelike with real orbital mechanics, played in the browser. Fly one
small rocket outward through an endless, generated chain of star systems: take
jobs, land on moving worlds, refuel, upgrade, and jump from star to star until
the ship is lost.

The design is described in [DESIGN.md](DESIGN.md).

## Play

Open `index.html` in a browser. That one file is the whole game: script, styles
and fonts are inside it, there is no backend and it makes no network requests.

- Keyboard: arrow keys to turn and to point along or against the direction of
  travel, `Space` for the engine. `Esc` shows every control.
- Phone: play in portrait; the controls are on the screen.
- `index.html?seed=123` starts every run of that page in the same galaxy.
- The best score and the settings are kept in the browser's local storage.

## Deploy

Copy `index.html` to any folder of any web server (or open it from disk).
Nothing else is needed.

## Build

The game is written in TypeScript and bundled by esbuild into `index.html`.

```
npm install          # esbuild, typescript, tsx and playwright-core (or have them on the PATH)
npm run build        # writes index.html (minified)
npm run watch        # rebuilds on every change, with source maps
npm run check        # type check (tsc, strict)
npm test             # the whole test suite, about 80 s
npm run test:quick   # without the long flights, about 20 s
npm run test:browser # the built game in Chrome, desktop and phone, about 1 min
npm run serve        # http://localhost:8080
```

`tools/build.mjs` inlines `src/styles.css`, the fonts in `assets/fonts` and the
bundled script into `src/page.html`. Do not edit `index.html` by hand.

## Source layout

```
src/
  main.ts          the Game: frame loop, input to controls, screens, sound signals
  page.html        the page: HUD panels, touch controls, placeholders for style and script
  styles.css       all styling, including the phone layouts

  core/            math helpers, seeded random numbers
  sim/             the physics; knows nothing about the game or the screen
    system.ts        bodies, Kepler orbits, the ephemeris
    field.ts         gravity and drag at a point: the one force function
    integrate.ts     RK4 for the simulation, Dormand-Prince for the predictor
    ship.ts          the ship, its specification, flight control (RCS, engine, stabilizer)
    world.ts         one star system with the ship in it: stepping, landing, damage, telemetry
    predictor.ts     the predicted path and everything read off it
    hazards.ts       heat, shadows, radiation, debris
    lambert.ts       Lambert's problem, for the fold lanes
  gen/             the universe
    galaxy.ts        the endless tree of systems
    systemgen.ts     the home system and the procedural ones
    builder.ts       placing bodies so that spheres of influence never overlap
    names.ts         names of stars, worlds, ports and people
  game/            the rules
    run.ts           one run: money, missions, ports, jumps, the end
    balance.ts       gameplay tuning in one place
    guidance.ts      what the pilot is told: orbit, impact, brake point, landing verdict
    alerts.ts        the alert line
    coach.ts         the ship computer's hints
    autopilot.ts     autoland and the orbit computer
    arrival.ts       where a jump sets the ship down: fold lanes
    windows.ts       launch and transfer windows
    lift.ts          what it costs to leave a world
    missions.ts      contracts, risk and reward
    story.ts         the main objectives and their dialogue
    upgrades.ts      the shipyard catalogue and the loadout
    targets.ts, places.ts, messages.ts, save.ts
  render/          drawing on the canvas
    renderer.ts      one frame; camera.ts the view; view.ts world-to-screen
    paths.ts         primary and secondary guidance
    overlay.ts       target marker, labels of bodies, gates, the nav ring
    labels.ts        label layout
    bodies.ts, shipart.ts, effects.ts, backdrop.ts, maps.ts, style.ts
  ui/              DOM: hud.ts, input.ts, the menus (screens.ts, station.ts, targets.ts, title.ts)
  audio/sound.ts   synthesized sound and music
tests/             headless tests (run.ts lists the files); browser.mjs drives the built game in Chrome
tools/build.mjs    the build
assets/fonts/      B612 Mono (SIL Open Font License, see OFL-B612.txt)
```

## Tests

`tests/` runs the simulation and the game rules without a browser:

- `physics.test.ts`: free fall, orbits that stay closed and do not decay,
  escape, gravity assists, the fold limit, a tank worth the same at any frame
  rate, time warp, the same flight from 30 to 240 frames per second, take-off
  from every side of every moving body, the touchdown rules.
- `controls.test.ts`: turning, the stabilizer, the holds, engine power, and that
  nothing but gravity, engine and thrusters ever moves the ship.
- `guidance.test.ts`: a coasting ship follows its predicted path and arrives
  where and when it shows (through air, past moons, around the star); the
  launch and transfer windows, the brake mark, the landing verdict, the landing
  lock, and that an impact is only an alert when it is near.
- `generator.test.ts`: the same seed builds the same galaxy; generated systems
  keep the placement rules and get harsher with depth; gates lead back; every
  arrival through a gate is safe.
- `game.test.ts`: the start of a run, missions and rewards, ports, upgrades,
  heavy worlds, towing, jumps and lanes, dialogue, scoring and saving.
- `flights.test.ts`: scripted pilots (`pilot.ts`, `flights.ts`) fly the flight
  school, a moon landing, an interplanetary transfer, a jump and a lane, the
  autopilots and a scoop pass, using only what a player sees and the same
  controls.

`tsx tests/run.ts <word>` runs only the tests whose name contains the word.

`tests/browser.mjs` checks what those cannot see. It opens the built
`index.html` in Chrome at 1920 × 1080 with the keyboard and at 390 × 844 with
touch, and goes through the baseline as a player would: every key and touch
button, the flight control, the menus, zoom by key, wheel and pinch, the system
view, and that every readout the pilot must always see is on the screen and
fits its box with the longest names the generator makes. It needs Playwright
(`npm install` brings `playwright-core`) and Chrome or Chromium on the PATH, or
`CHROME=/path/to/chrome`. `node tests/browser.mjs wide` checks a phone held
sideways; `--shots <dir>` keeps screenshots.

## Debugging

In the browser console `escapeV` is the running game (`escapeV.run` is the
current run, `escapeV.run.world` the simulation).
