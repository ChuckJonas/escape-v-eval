# Escape-V — Design Document

## Overview

Escape-V is a 2D space roguelike that runs entirely in the browser as a single self-contained HTML file. The player pilots a small rocket through an endless, procedurally generated chain of star systems with realistic (but arcade-paced) gravity. Every run ends when the ship is lost. The goal is to go as far as possible, earn credits, and beat your best score.

## Core Design Principles

1. **Single HTML file, no backend.** The entire game is one `index.html` (~154 KB) built from modular `src/` files by `build.js`. No server, no dependencies, no network requests.

2. **Baseline controls are sacred.** Players move between versions, so the control scheme never changes:
   - `←`/`→` turn (hold)
   - `↑`/`↓` prograde/retrograde (hold)
   - `Space` main engine (hold)
   - `S` stabilizer on/off
   - `W` time warp (hold)
   - `-`/`=` or wheel zoom
   - `Tab` next mission target
   - `T` targets menu / map
   - `V` show star system (hold)
   - `Enter` open station when landed
   - `Esc` pause / settings / help
   - Touch: left thumb turn buttons, right thumb big thrust button + others

3. **Difficulty scales with place, not ship.** Deeper systems are harder (more bodies, tighter orbits, black holes), but the player's ship never gets harder to fly as they upgrade. Upgrades make the ship better, not the game harder.

4. **Gravity is fun and convincing.** Orbits are stable, slingshots work, and the predicted path is trustworthy. The ship is the only free particle; all bodies follow scripted Keplerian orbits.

5. **Calm retro-technical look.** Monospace font, muted cyan/amber palette, thin lines, no gradients. Every thruster is visible in the right place and proportion.

## Architecture

### Source Modules (load order = numeric prefix)

| File | Purpose |
|------|---------|
| `00-core.js` | `CONFIG` constants, math helpers, seeded RNG (`mulberry32`), formatters, `PALETTE` |
| `10-world.js` | Body kinds, Keplerian orbits, `generateSystem(depth, cx, cy, rng)`, universe chain management, `gravityAt(x,y,t)` |
| `20-ship.js` | Ship state, `integrateStep`, `updateShipControls`, docking, collisions, hazards, death |
| `30-predict.js` | Ghost integration for predicted path, `orbitElements`, `dominantBody` |
| `40-camera.js` | Camera position/zoom, smooth follow, auto-close on landing |
| `50-render.js` | Canvas 2D rendering: bodies, orbits, ship, particles, close-view inset |
| `60-hud.js` | DOM HUD: flight info, objective, ship condition, messages, secondary guidance plot |
| `70-input.js` | Keyboard, mouse wheel, touch controls, pinch zoom |
| `80-audio.js` | Web Audio synthesis: engine hum, RCS clicks, dock chime, impact, collect |
| `90-ui.js` | Overlays: title, pause/settings/help, map, station services, run-end, story dialogs |
| `99-main.js` | Game state, economy, missions, story, autopilot, `startRun`/`endRun`, fixed-timestep loop |

### Build

`node build.js` concatenates all `src/*.js` in numeric order, minifies whitespace lightly, and inlines `style.css` into a single `index.html`. No external dependencies.

## Physics

### Gravity

- **Softened point gravity:** `mu / (r² + 0.25·r²)` with a cutoff at `GRAV_CUTOFF = 90000` units. Keeps the near field finite and bounded cost.
- **Bodies are scripted:** Every body (star, planet, moon, station, rock, debris, anomaly, black hole) follows a fixed Keplerian orbit. They are never integrated — perfectly stable, cheap, and bodies stay on rails forever.
- **The ship is the only free particle:** Integrated with a fixed timestep `DT = 1/60` s using velocity Verlet.

### Orbital Mechanics

- **Keplerian orbits:** Each body has `orbit = { a, e, w, mu, t0 }` (semi-major axis, eccentricity, argument of periapsis, gravitational parameter, epoch). Position at time `t` is computed via `orbitPos(orbit, t)`.
- **Hill-sphere floor:** Planet generation enforces `r_Hill ≥ 4 × radius` so every planet can hold a stable orbit. Without this, close-in planets had no orbitable volume.
- **Bounded geometric progression:** Orbital distances use a spread of 6–13× from innermost to outermost, preventing absurd (76-day) outer orbits.

### Prediction

- **Ghost integration:** The predicted path uses the *identical* `integrateStep` and `gravityAt(x,y,t)` pure function as the real ship. The ghost is trustworthy by construction.
- **Time marks:** The ghost path shows position at regular intervals, plus impact prediction (point, TTI, impact speed, safe/risky/fatal).
- **Orbit elements:** `orbitElements(rx, ry, vx, vy, mu)` computes semi-major axis, eccentricity, period, apoapsis, periapsis for the secondary guidance plot.

### Time Warp

- **Ramps to ×24:** Holding `W` ramps the simulation speed up to `WARP_MAX = 24`.
- **Controls unchanged:** Attitude is integrated on the fixed sim clock, so warp changes simulated time, never control authority. Verified: warp invariance is exact (`d = 0`).

## World Generation

### System Structure

Each system has:
- 1–2 stars (binary stars appear at depth ≥ 1 with 14% chance)
- 3–6 planets on bounded geometric orbits
- 0–3 moons per planet
- 1–3 stations (docking platforms, `mu: 0`)
- 0–2 asteroid belts (8–18 rocks each)
- 0–1 debris fields (6–14 collectible fragments, for salvage missions)
- 0–1 anomalies (story, depth ≥ 1)
- 0–1 black holes (depth ≥ 4, 18% chance)

### Depth Scaling

- **System radius:** `3200 × (1 + 0.55 × depth) × rng.range(0.85, 1.2)`
- **Planet count:** Fixed at 4, but orbital distances scale with system radius.
- **Danger:** `0.15 + depth × 0.14 + (binary ? 0.1 : 0)`, clamped to [0, 1].
- **Binary stars:** `depth >= 1 && rng.chance(0.14)`
- **Anomalies:** `depth >= 1 && rng.chance(0.35 + depth × 0.05)`
- **Black holes:** `depth >= 4 && rng.chance(0.18)`

### Universe Chain

The universe is an endless chain of systems that follows the player outward. `ensureSystemsAhead` generates new systems when the ship has moved `≥ cur.radius × 0.6` since the last generation, and the new system is at least `cur.radius × 0.5` away. `cullSystems` removes systems the ship has left behind.

## Ship

### State

- `x, y, vx, vy` — position and velocity
- `ang, angVel` — attitude and angular velocity
- `throttle` — engine power (0–1), spools up over `THRUST_SPOOL = 0.35` s
- `fuel` — 0–100 (upgradable)
- `hull` — 0–100 (upgradable)
- `docked` — reference to docked body, or null
- `autopilot` — boolean, set by upgrade

### Controls

- **Turn:** `←`/`→` apply angular acceleration `TURN_ACCEL = 5.0` rad/s², capped at `TURN_MAX = 2.6` rad/s. Keeps turning until stopped.
- **Stabilizer:** ON at start. Fires RCS to stop rotation after release, chooses no direction. `STAB_DELAY = 0.12` s, `STAB_BRAKE = 9.0` rad/s².
- **Prograde/Retrograde:** Holds attitude while key held, pointing along (or against) velocity.
- **Main engine:** Builds power while held (`THRUST_BASE = 9.0` × level multiplier). Alone lifts off without colliding with a moving body (tested every side).
- **Time warp:** `W` ramps to ×24. Does not strengthen controls.

### Upgrades

- Engine, tank, hull, RCS, heat shield, radiation shield, sensors, tractor, autopilot.
- Upgrades are sellable (50% refund).
- Difficulty scales with *place* (system depth), never with the player's ship.

## Missions

Four types:
- **Deliver:** Dock at target body and hand over the manifest.
- **Survey:** Stay near target body for `need` seconds (18 + depth × 1.5).
- **Race:** Reach target body before a deadline.
- **Salvage:** Collect `need` debris fragments (6 + depth × 1.5).

Missions are generated by `generateMission()`, which picks a system and type, then selects a target appropriate to the job (deliver/race need dockable bodies; salvage needs debris/rocks; survey is happy with anything).

Rewards scale with distance, depth, hazard, and type. Score = all money ever earned. Best score is persisted in `localStorage`.

## Rendering

- **Canvas 2D,** device-pixel-ratio aware (sharp at any DPI).
- **View never rotates.** The ship stays in view; the camera follows smoothly.
- **Auto-close on landing/impact:** Camera zooms in when the ship is near a body or during impact.
- **`V` whole-system view:** Holds the view out to show the entire star system.
- **Close-view inset:** When too far out, a small inset shows the immediate vicinity.
- **Predicted path:** Drawn as a dotted line with time marks.
- **Orbits:** Thin ellipses for body orbits.
- **Particles:** Thrust exhaust, impact debris, collect bursts.

## HUD Layout

- **Top-left:** Flight info (speed, altitude, nearest body, warp, zoom, stabilizer, autopilot).
- **Top-center:** Objective (current mission title, description, progress bar).
- **Bottom-left:** Ship condition (hull, fuel, power, credits, score, best).
- **Bottom-center:** Messages (low, transient).
- **Middle:** Clear for gameplay.
- **Touch controls:** Bottom edge on phones (left thumb turn, right thumb thrust + others).

## Audio

Web Audio synthesis, no samples:
- Engine hum (sawtooth, pitch follows throttle)
- RCS clicks (short noise bursts)
- Dock chime (sine sweep)
- Impact (noise + low sine)
- Collect (bright ping)
- Warning (pulsing square wave)

Sound toggle in pause menu. Persisted in `localStorage`.

## Story

Skippable story dialogs appear at system transitions and anomaly encounters. Each run has a unique seed, so the story is different every time. The story is told through short logs ("Survey log 001: The chain of systems goes further than the charts said…"). Players can skip any dialog with `Esc` or click.

## Performance

- **Fixed timestep:** `DT = 1/60` s. The game runs at the same speed from 30–240 fps (accumulator-based loop).
- **Bounded body count:** Only nearby systems are simulated. Distant systems are culled.
- **Prediction budget:** `PREDICT_BUDGET_MS = 2.2` ms per frame for ghost integration.
- **No garbage collection pressure:** Object pools for particles, reused vectors.

## Testing

`test/physics.js` is a headless Playwright harness with 10 checks:
1. Prediction exactness (ghost matches coast path to < 1e-6)
2. Orbit bound/circular (e < 0.05 over 10 min)
3. Orbit readout coherence
4. Take-off never collides with host (tested every side)
5. Take-off never destroyed by host
6. Warp invariance (×1 vs ×24 gives identical trajectory)
7. Gravity assist changes energy
8. Deliver mission completes on docking
9. Deeper systems have more bodies
10. Binary stars appear

Run: `NODE_PATH=/usr/local/lib/node_modules node test/physics.js` (expects PASS 10 FAIL 0).

## Key Numbers

| Constant | Value | Purpose |
|----------|-------|---------|
| `DT` | 1/60 | Fixed timestep |
| `GRAV_CUTOFF` | 90000 | Gravity cutoff distance |
| `WARP_MAX` | 24 | Maximum time warp |
| `THRUST_BASE` | 9.0 | Base engine acceleration |
| `THRUST_SPOOL` | 0.35 | Engine spool-up time |
| `THRUST_CUT` | 0.10 | Engine cut-off time |
| `FUEL_BURN` | 1.9 | Fuel per second at full throttle |
| `HULL_BASE` | 100 | Starting hull |
| `TURN_ACCEL` | 5.0 | RCS angular acceleration |
| `TURN_MAX` | 2.6 | Maximum angular velocity |
| `STAB_DELAY` | 0.12 | Stabilizer delay |
| `STAB_BRAKE` | 9.0 | Stabilizer braking acceleration |
| `SHIP_RADIUS` | 5 | Ship collision radius |
| `LAND_SAFE` | 14 | Safe landing speed |
| `LAND_ROUGH` | 38 | Rough landing speed |
| `PREDICT_HORIZON` | 300 | Prediction horizon (seconds) |
| `PREDICT_BUDGET_MS` | 2.2 | Prediction time budget per frame |
| `HILL_PLANETS` | 4 | Number of planets per system |
| `MISSION_BASE` | 100 | Base mission reward |
| `SALVAGE_VALUE` | 25 | Base debris value |

## Future Ideas (Not Implemented)

- Multiplayer (requires backend, out of scope)
- Procedural music (Web Audio synthesis is enough for now)
- More body types (comets, gas giants with rings, etc.)
- Faction system (pirates, traders, scientists)
- Base building (out of scope for a roguelike)

## Credits

Design, code, and art direction: built for the Pi coding agent harness.
Physics: Keplerian orbits, softened point gravity, velocity Verlet integration.