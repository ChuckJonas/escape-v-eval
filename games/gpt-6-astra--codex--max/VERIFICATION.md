# Release verification

Verified in Google Chrome at **1920 × 1080 desktop** and **390 × 844 portrait phone with a 3× display**.

## Executed checks

- **396 deterministic checks passed:** seeded generation and persistence, five-minute stable orbits around all five starting planets and moons, exact coast samples, forecasts across generated sectors, moving-surface swept collisions, landing categories, rotating-ship contact forecasts, and smooth gravity transitions.
- **240 takeoff cases passed:** all five starting solid bodies, 16 surface directions, and three orbital phases. Every departure cleared the moving surface without hull damage.
- **30, 60, 120, and 240 fps:** identical held input produced matching positions and fuel consumption.
- **Keyboard play:** completed the opening survey and Morrow delivery, earning 450 score; the rough landing left the ship alive at Morrow's station.
- **Flight controls:** verified counterclockwise left rotation, persistent spin with stabilizer off, stabilizer braking, prograde and retrograde tracking, engine cutoff, held warp, held system view, and held zoom.
- **Contact outcomes:** safe landing preserves hull; rough landing damages it; fatal contact ends the run.
- **Purchased flight computer:** reached and landed at Morrow, Ember, and Ossuary using the ordinary engine and RCS.
- **Economy and menus:** bought and sold tanks, refueled, repaired, selected arbitrary destinations and contracts, used both charts, paused simulation, muted sound, abandoned a run, and started another from the run-end button. Enter does not restart an ended run. Best score persists independently of current score.
- **Actual touch input:** simultaneous thrust and steering, release handling, pinch zoom, stabilizer, map, contract selection, and pause controls. No horizontal modal overflow at the requested phone size.
- **Visual inspection:** desktop flight, starting surface view, both maps, station outfitter, run-end screen, portrait flight, target labels, and the attitude scope. The final phone callouts avoid the station button and scope.
- **Runtime:** no browser JavaScript errors during the automated desktop and phone suites.
- **Deployment:** extracted the release archive into a nested web-server folder and verified loading, thrust, and the regional chart with no missing assets or external requests.

## Requirement review

| Area                | Final implementation                                                                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Baseline input      | All specified keys and corresponding touch controls; additional pilot shortcut is optional and has a menu equivalent                                     |
| Flight              | Inertial RCS rotation, stabilizer initially on, held velocity alignment, ramping main engine, thrust-only departure, fixed-force time warp               |
| Flight aids         | Purchased computer starts off, uses RCS and engine, displays its firings, and spends fuel                                                                |
| Targets             | Always selected; contract cycling, arbitrary map destinations, automatic successors, name/distance/closing-speed labels, edge pointers                   |
| Guidance            | Star-centered coast path, local moving-body path, time marks, future encounter marker, body masses, reference-change notices                             |
| Impact              | Predicted surface contact, ETA, relative speed, contact attitude, safety classification, imminent-only impact warning                                    |
| Instruments         | Speed, altitude, nearest body, fuel, hull, power, stabilizer, warp, zoom, credits, and score remain available in flight                                  |
| Layout and camera   | Requested instrument placement, low radio messages, bottom phone controls, smooth automatic/manual/system views, fixed orientation, close attitude scope |
| Universe            | Continuous outward generation, moving worlds, persistent known systems, increasing geographic hazards and high-gravity destinations                      |
| Contracts           | Survey, delivery, orbit, discovery; visible distances and map locations; continuing main objective and rewards                                           |
| Ship economy        | Limited fuel, finite emergency reserve, repairs, distinct upgrades, resale, and outfitters with different inventories                                    |
| Failure and scoring | Hull loss ends the run; gross mission earnings determine score; local best survives new runs                                                             |
| Pacing              | Seconds to the first survey, short local transfers, visible orbital motion, optional time warp and deep-space propulsion                                 |
| Style and audio     | Procedural retro instruments and planetary art, correctly placed proportional exhaust, optional cockpit effects, dismissible radio text                  |
| Delivery            | Static `index.html` entry with relative assets, no backend or required network access, readable modules, matching `DESIGN.md`                            |

The chosen flight model is documented explicitly: analytic moving bodies with smoothly blended local orbital frames, rather than full N-body ephemerides. Prediction and live flight share that same model.

Run `npm test` and, with the server running, `node tests/browser.mjs` to reproduce the automated checks. The browser suite writes its screenshots to `artifacts/`.
