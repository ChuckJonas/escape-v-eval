# Escape–V

A complete, dependency-free Canvas 2D spaceflight roguelike. Fly a small rocket through a procedurally generated moving universe, land safely, complete contracts, improve the ship, and travel farther. One lost ship ends the run; mission-earned best score persists.

## Play

Serve this folder with any static HTTP server. No build, backend, package installation, account, or runtime dependency is required.

```sh
python3 -m http.server 8000
# Open http://localhost:8000/
```

Or from this directory: `npm run serve`. `index.html` is the only game entry point, and its relative URLs work under a nested web-server path. An ES-module-capable browser is required. WebAudio starts after the first interaction; the game is quiet when sound is unavailable.

### Flight

| Input                         | Action                                                              |
| ----------------------------- | ------------------------------------------------------------------- |
| **Left / Right arrows**       | RCS torque; angular momentum persists                               |
| **Up / Down arrows**          | Face prograde / retrograde relative to the strongest gravity source |
| **Space, hold**               | Main engine; about 0.85 s to full power, immediate coast on release |
| **S**                         | Stabilizer on/off. It damps rotation but never steers               |
| **W, hold**                   | 8× time warp; ship authority per simulated second is unchanged      |
| **Mouse wheel, pinch, − / =** | Zoom                                                                |
| **Tab**                       | Next mission target                                                 |
| **T**                         | Targets and live orbital map                                        |
| **V, hold**                   | Whole-system view                                                   |
| **Enter**                     | Open port services while landed                                     |
| **Escape**                    | Pause, sound, controls, emergency recovery                          |
| **R, hold**                   | Optional target-facing RCS aid                                      |

Choose **Launch a new run** or **New run** to start. There is no launch shortcut. Atmospheric messages are dismissed with the mouse or touch close button. In map, station, and pause menus, arrow keys select and Space confirms. T and Enter close their respective panels.

Open port services with the on-screen utility buttons while landed. Cyan is a safe state or primary guidance, amber marks a course or warning, and red indicates danger. Read [DESIGN.md](DESIGN.md) for the physics equations, content generation, economy, tuning decisions, and validation details.

## Development and checks

The shipped game is only `index.html`, `styles.css`, and `js/`; it works without the development packages. A browser exposes `window.__escapeV` as `{ game, ui, renderer, keys, touchPointers }` for reproducible playtesting and inspection.

```sh
npm install
npm test
npm run test:browser
```

- The Node tests share an explicit seed and exercise actual integration, forecast equality, takeoffs from all pad sides, stable low orbits, physical landing completion, missions, services, fuel, upgrades, rescue, scoring, frame-rate consistency, and warp.
- The Chrome/Playwright test exercises desktop and **390×844**, DPR 3 mobile layouts, actual pointer holds, multi-touch, cancellation, pinch zoom, menus, port services, and a rendered first-contract flight. Its screenshots and report are in `artifacts/`.
- Install Chrome at `/usr/local/bin/google-chrome`, or set `CHROME_PATH` to the browser executable. Start the static server first. `GAME_URL` can point to a nested-path deployment.

The deterministic test pilot is development-only, not a player-facing autopilot. Normal runs use fresh cryptographic or clock-based entropy.
