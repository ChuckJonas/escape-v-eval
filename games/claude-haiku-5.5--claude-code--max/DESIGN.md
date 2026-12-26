# Escape-V: game design document

Escape-V is a 2D space roguelike that runs in the browser. A small rocket flies through an endless, procedurally generated universe. Planets, moons, and stars move on their own orbits and pull on the ship. A run ends when the hull is destroyed. The score is all the money earned from missions, and the best score is kept between runs.

This document describes the game as it is built. Numbers come from `js/core/config.js` unless another file is named. Where a number is derived from others, the derivation is given. If this document and the code disagree, the code is right and this document needs fixing.

## 1. Running the game

- The game is static files. `index.html` is the single entry point. It loads `css/style.css` and `js/main.js` with relative paths, so the folder works from any location on a web server. There is no build step and no backend.
- Locally, run `npm start` (serves the folder on port 8080) and open `http://localhost:8080/`.
- `?seed=N` sets the seed of the first run. `?debug=1` exposes `window.escapeV` (game, input, camera) for testing.
- `npm test` runs the test suite in `tests/` with Node's built-in runner. No browser is needed.
- Units throughout: distance in km, time in seconds, acceleration in km/s², mass in ship units (a dry ship is 1).

## 2. Controls

The baseline controls are fixed. Players must be able to move between versions of the game without learning to fly again.

| Action | Keyboard | Touch |
|---|---|---|
| Turn left / right | ← / → (hold) | Two buttons, left thumb (hold) |
| Prograde / retrograde | ↑ / ↓ (hold) | Two buttons (hold) |
| Main engine | Space (hold) | Large round button, right thumb (hold) |
| Stabilizer on / off | S | S button |
| Time warp | W (hold) | W button (hold) |
| Zoom out / in | − / = (hold), or mouse wheel | Pinch on the view; − and + buttons (hold) |
| Next mission target | Tab | Tab button |
| Map and target list | T | T button |
| Whole star system | V (hold) | V button (hold) |
| Open the depot (when landed) | Enter | Enter button |
| Pause, settings, controls help | Esc | Esc button |
| Skip the dialogue on screen | Q | Tap the dialogue line |

Extras, which do not replace any baseline key:

- Q skips the dialogue on screen. The pause menu's Dialogue setting stops all future lines, so the game can be played without reading any story.
- On phones, the + and − buttons zoom in addition to the pinch gesture.
- Esc opens the pause menu from anywhere in flight. Esc in the help screen goes back to the menu it came from.
- The pause menu holds the sound toggle, the Dialogue setting, Controls, and Leave the run.

## 3. The flight model

### 3.1 Gravity: patched conics

Each body has a sphere of influence (SOI). The rules are:

- Inside a body's SOI, the ship feels that body's pull, plus the frame acceleration that the body's own motion around its parent causes. This is the usual patched-conic approximation, and it means a ship orbiting a planet sees a clean Kepler orbit around that planet, whatever the planet itself is doing around the star.
- Outside every SOI, the ship feels only the star's pull.
- If SOIs overlap, the smallest one containing the ship wins.

SOI sizes (km or body radii):

| Body | SOI | Why |
|---|---|---|
| Star | effectively unlimited (1e12 km) | It is the root of the system. |
| Planet or gas giant (orbiting the star) | 2.1 × its radius | Large enough for a ship to orbit it at 1.2–1.5 radii, small enough that neighbouring planets' spheres never overlap (planets are spaced past the sum of both spheres). |
| Moon | its Hill radius, which equals 2.4 × its radius for generated moons | A moon's orbit sits 1.6–1.85 planet radii out, inside the planet's sphere. The moon's sphere must hold its own surface and low orbits. |
| Station | 60 km | Covers docking approaches. A station is only ever a few tens of kilometres across. |
| Derelict | none (no gravity, radius 0.05 km) | Retrieval targets have no pull of their own. |

Moon mass comes from the Hill rule. A moon's gravitational parameter is set so that its Hill radius is 2.4 moon radii, `mu = 3 · M_planet · (2.4 R / a)³`. This gives generated moons a surface gravity of roughly 2 to 6 km/s², far gentler than a planet's, and it keeps the moon's pull exact across its own sphere.

Why this model. A full N-body simulation of every body would make prediction and frame-rate depend on the number of bodies, and a predicted path would drift as the bodies move. Patched conics keep each body's effect exact inside its own sphere, so orbits close and paths can be predicted exactly for a coasting ship. The cost is that bodies do not pull on each other across spheres. The game does not need that effect for its gameplay.

### 3.2 Integration and determinism

- The physics runs at a fixed major step of 1/30 s. Frame time is accumulated and turned into whole steps (at most 64 per frame, and frame time is clamped to 0.1 s). A 30, 60, or 240 fps display therefore runs the same number of steps per second of game time. A test checks this: 10 s of play at 30, 60, and 240 fps gives the same step count and the same ship position to within 1e-6 km.
- Each major step is integrated with RK4. Each step is split into substeps so that no substep is longer than 1/40 of the shortest local orbital period, with at most 16 substeps. Large planets have short local periods near them, so they get more substeps; the count is capped so that a gas giant does not slow the game down.
- A coasting ship's predicted path is computed by the same integrator functions, from the same state, with the same step. The prediction is therefore exact, not approximate: a test compares every step of a coast of at least 300 steps (10 s) with the stored path. The worst deviation is 0 km.
- The prediction runs on its own integrator object, so its steps never overwrite the flight's state.

### 3.3 Scale of the solar system

The world is a fast, small solar system, as the brief asks. The numbers are stylised to get there:

- The first sector's innermost planet orbits at about 6,500 km. Its period is 150–190 s, so a full orbit takes a few minutes, not hours.
- Rocky planets have radii of 560–780 km and surface gravity of 7–9.5 km/s². Gas giants have radii of 1,800–2,300 km and surface gravity of 4.5–5.5 km/s². Earth's surface gravity is about 0.0098 km/s², so these values are roughly 460 to 970 times Earth's. This is an exaggeration, and the brief allows it. The reason is playability: the engine must be able to lift the ship off a planet with a clear margin (section 5), and orbits must be short enough to watch.
- Example: Cinder (planet 0 of sector 0) has radius 731 km, `mu` 4.25e6 km³/s², and sphere of influence 1,536 km. A low orbit at 1.2 radii is about 80 s. An orbit around it with periapsis 270 km and apoapsis 2,040 km has a period of about 250 s.

The mass shown for each body is its gravitational parameter divided by Earth's (398,600 km³/s²). Cinder is 10.7 × Earth, a moon of Cinder is about 0.01 × Earth, and Outpost Halo is about 0.001 × Earth.

## 4. The ship

### 4.1 Thrust, mass and fuel

- Engine acceleration is `thrust · power / mass`, in km/s². The base engine thrust is 17 km/s² at full power. Acceleration is zero when the tank is empty.
- Mass is `1 + upgrade mass + 0.004 × fuel`. A ship with a full 60-unit tank and no upgrades has mass 1.24, so it accelerates at about 13.7 km/s² at full power.
- Fuel burns at 1 unit per second at full power (the burn scales with power).
- Engine power builds to full over 0.8 s while the key is held, and falls to zero over 0.1 s after release. The flame on screen is scaled by the power actually applied.

### 4.2 Attitude control

- **Turning.** The RCS thrusters give a constant angular acceleration of 2.5 rad/s² (Mk I) while a turn key is held, up to a rate limit of 2.2 rad/s. Left turns are counter-clockwise on the screen. When the key is released, the ship keeps turning at its current rate, as the brief asks, until something stops it.
- **Stabilizer.** It is on at the start of a run and toggled with S. When no turn or tracking key has been held for 0.25 s, it applies a torque of `−6 · ω`, clamped to the RCS limit. It only ever opposes rotation. Its braking is smooth, so a spin stops without reversing (a test checks that the spin never reverses). Below 0.001 rad/s, it stops the ship's rotation outright. With the stabilizer off, the ship keeps turning until stopped by hand.
- **Prograde and retrograde.** While ↑ or ↓ is held, a proportional-derivative controller points the nose along the ship's velocity relative to its reference body (or against it). The gains are 9 (proportional) and 5 (derivative), and the output is clamped to the RCS acceleration. The nose settles on the velocity and holds it. When the key is released, the stabilizer takes over.
- Every torque acts through the RCS. Nothing sets heading or velocity directly. The same rule covers any flight aid the game adds.

### 4.3 Time warp

- W held: the simulation runs up to 8 × game speed. The multiplier eases toward its target with a 0.25 s time constant.
- The controls keep their strength per game second. Turning and the engine behave exactly as at normal speed, only the clock is faster.
- At 8× on a 30 fps display, a frame runs 8 steps. The cap is 64 steps per frame, so warp never stalls a frame.

### 4.4 Start of a run

A run starts landed on Outpost Halo, a station that orbits Cinder in sector 0. The ship can wait there without losing anything. The first objective is "Scan Tess": lift off and fly past the moon at 1.2 to 3.2 of its radii. Sector 0 has no gas giants, black holes, or debris belts. Its only hazard is the star's heat, which reaches 2,160 km from Brisa, and a careful route never comes near it.

## 5. Landing, takeoff and contact

### 5.1 Touchdown verdicts

A touchdown is judged by the speed of the ship relative to the surface, and by its tilt from upright (the angle between the nose and the surface normal).

| Verdict | Speed (km/s) | Tilt (°) | Result |
|---|---|---|---|
| Safe | ≤ 7 | ≤ 25 | Landed, no damage. |
| Rough | ≤ 14 | ≤ 60 | Landed, hull damage = 6 + 2.5 × (speed − 7) + 0.12 × (tilt − 25), each extra term counting only above its limit. |
| Fatal | above either limit | | The ship is destroyed. |

- Landing legs (the upgrade) multiply all four limits: safe speed 9.8 km/s and tilt 40°, rough speed 19.6 km/s and tilt 96°. The damage terms are measured from the raised safe limits.
- Example: 9 km/s at 5° is rough, with damage 6 + 2.5 × 2 = 11 hull points.
- Stars, gas giants, and black holes are not landable. Any contact with them is fatal.
- The numbers are set so that a careful, upright approach under the engine is safe, and a fall from orbit is not. A fall from 1 km above Cinder reaches about 4 km/s and is safe. A fall from 5 km reaches about 9 km/s and is rough. A fall at 30 km/s is fatal at any angle.

The verdict is shown before the touchdown. The impact marker on the predicted path says SAFE, RISKY (rough), or FATAL, with the speed and the time until impact (section 6.2).

### 5.2 Contacts

- Each step's path is checked against every body's radius with a segment-against-sphere test, using the bodies' positions at the start and end of the step. A fast ship cannot pass through a body between two steps.
- A hit on a derelict is not a contact (derelicts are not solid).

### 5.3 Landed state and takeoff

- A landed ship is attached to the surface at an angle and moves with its body. It does not slide off.
- Lift-off is decided by the net outward acceleration: the engine's outward component must exceed the body's surface gravity. On lift-off the ship is placed 0.02 km above the surface, with an outward speed of 0.02 km/s relative to the body.
- The rule was checked from every side. For each of 24 surface angles on Cinder, on Tess, and on the first moon of a generated sector, a test sits the ship for 10 s, burns for 2 s, and coasts for 1 s. No case lifts off while sitting, none touches the body on takeoff, and all clear the surface.

## 6. Guidance and the screen

### 6.1 Two systems of guidance

- **Primary guidance** is always relative to the centre of the star system. It draws the predicted path, with its time marks, and where the path meets the target. Nothing in the primary view changes frame when the reference body changes.
- **Secondary guidance** is relative to the reference body: the body whose sphere of influence the ship is in. It draws the path around that body (violet), its prograde and retrograde markers, and the closest approach to its surface. When the reference changes, the sphere ring (6.4) shows where.

### 6.2 Predicted path and impact marks

- The predicted path shows the ship's coast under the same physics as the flight. Its horizon is 150 s. It becomes 420 s with the Deep sensors upgrade. While the engine is firing, it shows "if you cut the engine now" over 90 s.
- Marks: a tick every 10 s, labelled every 30 s (+30 s, +60 s, and so on).
- The path stops where the ship would hit something. An impact marker sits on the body, with its label: the body's name, the time until impact, the speed at impact, and the verdict (SAFE, RISKY, or FATAL).
- A warning appears in the message area only when an impact is within 30 s and is not safe. No alarm sounds for a body on the far side of the system.
- The path is prepared in steps of 1/3 s and refreshed every 0.2 s. Prediction work is limited to 2.5 ms per frame, so it never stalls a frame. A 420 s prediction is about 12,600 steps, and a single full prediction takes 9–18 ms in one go. Spread over frames it costs at most 2.5 ms per frame.

### 6.3 Target

- The player always has a target: a mission, a body (any planet, moon, or station in the sector), or a gate.
- Tab steps through the active missions. T opens the map: a chart of the sector as it is now (orbit rings, bodies, gates, open jobs in gold, the target in white, and the ship), then the missions, the open jobs in the sector (reward, distance, and origin), and every place in the sector (mass, distance, and for depots the fuel and repair prices and whether there are upgrades). Each job and place has a Target button. The chart shows where things are, and the lists give the numbers.
- When the target mission is completed, the next one becomes the target.
- On screen the target is a bracket with its label: name, distance, and how fast the ship closes on it, or "opening" when it is moving away. When the target is off the screen, an arrow on the edge of the clear area points toward it, with the same label.

### 6.4 Invented guidance

Beyond the baseline, these aids are part of the design. Each one works from the same state the flight uses, and none changes the ship.

- **Closest approach.** A ring on the predicted path marks the closest point to the target, with the label "closest X km above surface at +t s".
- **Orbit readout.** When the ship is bound to the reference body, the flight panel shows periapsis, apoapsis, and period ("pe 284 km · ap 1,666 km · 215 s"). When it is not bound, the panel says "escape".
- **Sphere of influence ring.** A dashed ring at the reference body's sphere of influence, with its name. Crossing the ring changes the reference body, so the ring tells the player where that happens. It is not drawn while landed.
- **Prograde and retrograde markers.** A circle for the prograde direction and an × for the retrograde direction, relative to the reference body.
- **Close-up inset.** Shown when the ship is too small to show its heading at the current zoom (under 22 px long), and not while landed. The inset shows the ship at a magnification (the label gives it, for example "close-up ×29.6"), its velocity relative to the reference body as an arrow, the main engine flame and the RCS puffs, and the reference body's surface when the surface is within the inset.
- **Time marks** on the predicted path (6.2), which let the player plan a burn by counting seconds.

### 6.5 Display

The flight panel (top left) lists, in order: REF (the reference body and its mass), SPEED (relative to the reference body), ALT (height above its surface), NEAREST (the body whose surface is closest, and how far off it is), ORBIT, TARGET (closing or opening speed, and the target's name), SHIP (ship mass and fuel), and PULL (gravity at the ship; surface gravity while landed).

The status bar (bottom) shows FUEL, HULL (and SHIELD when fitted), ENGINE power, STAB on or off, warp (W: warp, or WARP ×n while it is held), ZOOM, CR (money), SCORE, and BEST (BEST is hidden on phones to keep the bar clear).

Body masses are shown as multiples of Earth's, from the gravitational parameter. A tiny moon reads "0.011 × Earth" and the star reads in the hundreds of Earths.

## 7. The view, the layout and the touch bar

### 7.1 Automatic framing

- In flight, the view frames the ship and its target. The framed box includes the ship, the target, the closest approach, the impact point, and the reference body (±1.2 radii). The box is at least 600 km across, and the scale fills 42% of the shorter screen side.
- Landed: the view centres on the ship and fits the ship at 12% of the shorter screen side, to a maximum of 3 px per km.
- About to hit: when an impact is within 15 s, the view closes on the impact point, so the landing or the hit fills the screen.
- All changes glide. The position follows with a 0.25 s time constant (0.02 s when landed or close, so the view stays locked to the ship on the ground). Zoom eases over 0.35 s on a log scale. A new run, a new system, or a new ship snaps the view.
- The view never rotates.

### 7.2 Zoom

- Holding − or = zooms out or in at 1.2 doublings per second. A mouse wheel notch is a factor of 1.25. A pinch on a phone zooms by the ratio of the finger spacing, in the same units, so the zoom follows the fingers.
- The zoom multiplier ranges from 1/64 to 64.
- Holding V shows the whole star system. The scale is 0.46 × the shorter screen side ÷ max(outer radius × 1.15, 1,000 km), so every body and gate is in view.

### 7.3 Desktop layout (1920 × 1080)

- Flight panel top left (340 px wide). Objective top centre. Close-up inset top right (176 px). Messages in the lower middle, above the status bar. The middle of the screen is kept clear of HUD panels.
- Status bar along the bottom, 44 px tall.
- The keyboard is the primary input.

### 7.4 Phone layout (390 × 844, high-DPI)

- Portrait. The objective is a full-width bar at the top. The flight panel sits below it on the left (62% of the width, at most 240 px), and it wraps values rather than truncating them. The inset is on the right below the objective, 120 px square.
- Messages sit above the status bar.
- The status bar is 62 px tall and wraps its cells. BEST is hidden here.
- The touch bar fills the bottom edge (178 px tall). Left, a 2 × 2 grid of turn keys (pro, left, right, retro), 118 px wide. Centre, the large round ENGINE button, 104 px. Right, a 3 × 3 grid: S, W, Tab, T, V, Enter, +, −, Esc.
- Layout was checked by measurement: the turn keys end at x = 126, the engine starts at x = 134, the small grid starts at x = 246, and nothing runs off the 390 px width. Nothing overlaps the objective, the flight panel, or the messages.
- Touch-action is disabled on the view, so pinch zooms the game and not the page.

### 7.5 Text and style

- Monospace type, thin rules, and a muted palette with one accent colour. Every label on the map has a dark outline and is clamped inside the view, so it stays readable over bodies.
- Thrusters: the main flame is scaled by the power actually applied. RCS puffs come from the nose on the side that fires, and grow with how hard the RCS is firing (with a floor, so a small turn still shows). The ship is drawn at least 14 px long so it never vanishes.
- The map (T) has a chart of the sector in a fixed 360-unit box, so its labels stay readable on a phone. A label that would overlap another is left off; the lists below the chart give the names.

## 8. Universe generation

Every sector is generated from the run seed and its number (`js/sim/universe.js`), so a run is reproducible and every run is different. A sector is built when the ship first enters it. A sector that is dropped from memory is rebuilt identically if the player returns.

### 8.1 Danger and scale

- **Danger** = min(1, sector ÷ 12). It is 0 in sector 0, 0.5 in sector 6, and 1 from sector 12 on. Danger sets the odds of the hazards (section 9), the risk part of the rewards (section 10), and how crowded a sector is.
- **Scale** = min(2.6, 1 + 0.1 × sector). The innermost planet orbits at 6,500 km × scale × a random 0.96–1.04. Outer sectors are up to 2.6 times as wide.
- **Pace.** The innermost planet's period is 150–190 s in every sector. The star's mass follows from the orbit (μ = 4π²a³/T², Kepler's third law), so a wider sector needs a heavier star. Travel stays measured in minutes, not hours.

Reason: the brief asks for larger, more spread-out systems farther out, but not slower play. Keeping the period fixed makes outer sectors wider without making the player wait.

### 8.2 Stars

| Star | Weight | Radius | Heat zone (2.4 × radius) | Notes |
|---|---|---|---|---|
| Yellow | 5 | 900 km | 2,160 km | Sector 0 is always yellow (Brisa). |
| Red | 2 | 560 km | 1,344 km | |
| Blue | 2 | 1,450 km | 3,480 km | The largest heat zone. Planet orbits (6,240 km and out) sit beyond it. |
| Black hole | from sector 3, chance 0.05 + 0.12 × danger | 420 km (horizon) | Tidal zone 1,092 km | Replaces the star roll. Not landable. |

The weights apply to sectors 1 and up. The black-hole chance is 8% at sector 3 and 17% from sector 12 on.

### 8.3 Planets

- **Count.** 2 or 3 planets in sectors 1–2, 2 to 4 in sectors 3–8, 2 to 5 from sector 9 on.
- **Rocky planets.** Radius 560–780 km, surface gravity 7–9.5 km/s², landable.
- **Gas giants** (sector 1 and up; the innermost planet is always rocky). Chance 0.12 + 0.2 × danger, so 12% to 32%. Radius 1,800–2,300 km, surface gravity 4.5–5.5 km/s². Not landable, so their orbits are the way to use them.
- **Orbits.** Eccentricity 0–0.08. Each planet orbits at least 1.24–1.42 times as far as the one inside it, and at least 2.1 × (inner radius + outer radius) + 500 km farther out. No two planets' spheres of influence overlap.

Sector 0 has three rocky planets: Cinder, Marrow, and Vesper.

### 8.4 Moons, stations and depots

- **Moons.** A rocky planet gets 0 or 1 moon (chance 1/2 each). A gas giant always gets one. Cinder always has Tess in sector 0. A moon has radius 28–44 km, orbits 1.6–1.85 planet radii out, has eccentricity 0–0.03, and orbits backwards 15% of the time. Its mass comes from the Hill rule (section 3.1), so its sphere of influence is 2.4 × its radius.
- **Orbital stations.** Each rocky planet has a 40% chance of a station 1.4–1.9 planet radii out. The station is 40 km across and has a 60 km sphere of influence.
- **Depots.** Every landable body with a depot sells fuel and repairs: rocky planets, moons, stations, and the waystation. Gas giants have none. Prices differ by up to ±35% per depot. Fuel is 6 credits per unit (3.9 to 8.1). Repair is 12 credits per hull point (8 to 16).
- **Shipyards (upgrades).** 55% of rocky planets and of orbital stations have one. Moons and the waystation never do. Outpost Halo always does, so the first shop shows what upgrades are for.
- **Waystation.** 50% chance per sector: a 40 km station on a wide orbit, 1.08–1.18 times the outermost orbit. Fuel and repairs only.

Reason: depots are common enough that a fuel shortage is never far away, but shipyards are rarer, so a player who reaches one has a real choice to make.

### 8.5 Derelicts, gates and debris

- **Derelicts.** 0 to 2 per sector from sector 1 on. Each orbits between 0.9 times the innermost planet and 1.02 times the outermost. A derelict has no gravity and is not solid. Retrieval jobs target them.
- **Gates.** One outbound gate in every sector, and an inbound gate from sector 1 on. Both sit on a ring at 1.25 × the outermost orbit + 5,000 km, at a random angle. The ship crosses a gate when it passes the ring within ±0.32 rad (about 18°) of the gate's angle.
- **Debris belts.** In each gap between consecutive planets whose orbits are at least 1.3 times apart, from sector 1 on. The chance is 0.3 + 0.4 × danger. The belt runs from 1.08 times the inner orbit to 0.92 times the outer orbit. Its hit rate is 0.6 + 0.6 × danger (section 9).

### 8.6 Sector 0: the training sector

Sector 0 has a fixed layout, so the tutorial names make sense: the star Brisa (yellow); Cinder (rocky, with Tess); Marrow and Vesper (rocky, with 0 or 1 moon each, chosen at random); and Outpost Halo, a station 1.6 Cinder radii out. Its only gate leads outward. Sector 0 has no gas giants, derelicts, waystation, debris belts, or extra stations.

Reason: the first sector should teach flying, not hazards.

## 9. Hazards

Hazards belong to the sector, so they are tied to where the player goes. Damage is in hull points (HP) per second of game time. The ship starts with 100 HP.

| Hazard | Where | Effect | Notes |
|---|---|---|---|
| Heat (corona) | Inside 2.4 × the star's radius | 2.0 × (1/k²) HP/s, where k = max(distance, star radius) ÷ zone. 2.0 HP/s at the zone edge, 8 HP/s at 1.2 star radii, 11.5 HP/s at the surface. | Heat shield × 0.35. A warning appears above 0.5 HP/s. |
| Tidal (black hole) | Inside 1,092 km (2.6 × the 420 km horizon) | 4.0 HP/s, flat | A contact at 420 km is fatal. |
| Radiation belt | 1.5–3.0 × a gas giant's radius | 1.2 HP/s | Radiation shield × 0.35. |
| Debris belt | Between planets (section 8.5) | 0.22 × rate hits per second (0.13 to 0.26 hits/s), 2–6 HP each. About 0.5 to 1.1 HP/s on average. | Hits are seeded per run and sector. |

Reason: each hazard is strongest close to its source and easy to see, so the player learns the rule by flying near it. Heat and tidal zones make the star and black holes dangerous to skim, which is where close orbits are most rewarding.

### 9.1 Fuel scoop

With the fuel scoop fitted, the ship refuels when it passes 1.15–1.5 gas-giant radii out, with a speed relative to the planet under 90 km/s and a tank that is not full. It gains 6 units per second. A circular orbit in that band moves at about 75 to 105 km/s, depending on the giant. For a typical giant, the 90 km/s limit is met from about 1.25 radii outward, so a close orbit skims without any special manoeuvre. The band lies inside the radiation belt, so skimming costs no radiation damage.

### 9.2 Shield generator

The shield pool (30 HP) takes damage before the hull, from any source: heat, radiation, tidal, and debris. It recharges at 2.5 HP/s, but only after 4 s with no damage. Reason: it turns a stray hit into nothing, and it rewards getting out of a belt.

### 9.3 Death by hazard

When a hazard takes the hull to 0, the run ends with the reason "destroyed by a hazard". A debris hit can do this on its own, with no other hazard active. A test covers this case.

### 9.4 What the prediction does not show

The predicted path shows gravity and contacts (section 6.2). It does not show damage. A coasting ship's path is exact, but the hazards along it are not drawn, so the player must watch the warnings, the hull on the status bar, and the belts in the system view (V).

## 10. Missions

Missions are the reason to fly. They never time out and never fail, so the clock never punishes the player.

### 10.1 Kinds

| Kind | Complete when | Target pool | Pay factor |
|---|---|---|---|
| Deliver | The ship lands on the target | Landable bodies (planets, moons, stations) | 1.0 |
| Survey | The ship passes the target within 1.2–3.2 radii, not landed (completes on the first step inside that band) | Planets and gas giants (not in sector 0) | 0.9 |
| Orbit | A bound orbit 0.2–0.9 radii above the surface, held for 20 s, around the target | Planets and gas giants | 1.3 |
| Slingshot | The ship enters another planet's sphere of influence, then lands on the target | Landable bodies, with a different planet as the assist (sector 1 and up) | 1.6 |
| Retrieve | Within 25 km of the derelict, and within 6 km/s of its speed, for 1.5 s. Needs a grapple. | Derelicts | 1.4 |
| Gate (main chain only) | The ship crosses the outbound gate | | 1.0, but unpaid (section 10.4) |

Reason for the factors: a survey is passive, an orbit needs a precise hold, a slingshot needs planning and a good pilot, and a retrieval needs a grapple. Each pays more for more skill or more equipment.

### 10.2 Offers

Each depot posts jobs for its sector.

- Sector 0: 2 jobs per depot. Surveys are not offered there, so the tutorial comes first.
- Other sectors: 3 or 4 jobs per depot.
- Kinds are drawn by weight: deliver 4, survey 3, orbit 2, slingshot 2 (sectors with two or more planets), retrieve 2 (with a grapple and a derelict in the sector).
- Jobs are seeded by run, sector and depot, so they stay the same until they are taken.
- A job's distance is from the depot that posts it to the job's target.
- Accepting a job makes it active. There is no limit on how many jobs can be held.

### 10.3 Rewards

Reward = 180 × (1 + 0.35 × sector) × distance factor × (1 + 0.5 × danger) × kind factor, rounded to the nearest 10 credits.

- **Distance factor** = clamp(0.6 + distance ÷ 40,000 km, 0.6, 2.2). It is 0.6 at 0 km, 1.0 at 16,000 km, and 2.2 from 64,000 km on.
- **Sector factor**: +35% per sector.
- **Risk factor**: up to +50% in the most dangerous sectors.

Examples: a 10,000 km delivery in sector 0 pays 150 credits. The same delivery in sector 6 pays 590. Reasons: the rewards rise with the sector and the distance, so a longer trip or a more dangerous sector always pays more, and the player decides how far to go.

### 10.4 The main chain

- **Tutorial** (unpaid): Scan Tess (a survey), Deliver to Marrow (a landing), and Dock at Outpost Halo (a landing at the station, where the shop is). These teach the survey, the landing, and the depot.
- **Main chain.** After the tutorial, the main objectives alternate. A gate objective (take the outbound gate) is followed by a delivery in the new sector, then another gate, and so on. Gates are unpaid, since each one opens a new sector, and the sector is the reward. A delivery pays the usual fare, measured from the ship's position when the objective is posted.
- **Arrival.** After a jump the ship arrives just inside the inbound gate's ring, at 93% of its radius, on a circular orbit around the star. Reason: a ship that arrives in a stable orbit, not in the path of anything.

Reason for paying deliveries: the spec says missions give rewards, and a courier run is a mission. Leaving the main chain unpaid would make the player fly for nothing when the tutorial is over.

### 10.5 Target and money

- Tab steps through the missions, with the main objective first. When the target completes, the next mission becomes the target. With no missions left, the target is the outbound gate.
- Money goes up by each payout, and the run's total of payouts (the score) goes up by the same amount.

## 11. Economy and upgrades

### 11.1 Money and depots

- **Start.** 1,200 credits, a full tank (60 units), and 100 HP.
- **Fuel.** Only the missing units can be bought. A purchase costs the depot's fuel price for each unit.
- **Repairs.** Paid per hull point, so a partial repair is still a repair.
- **Selling.** An upgrade's top level sells back for half its price. This raises cash in a pinch. Selling clamps fuel and hull to the new maximums.

Reason: fuel and repair are the everyday costs. Selling at half price means an upgrade is never a free change of mind, and it can still save a run.

### 11.2 Upgrades

Each family has levels, and level 0 is the base ship. A shipyard offers the next level of three or four families, drawn from those available in the current sector (the draw is seeded by run, yard and sector). Mass adds up across the levels a ship has. Every upgrade adds mass, so more power costs manoeuvrability.

| Family | From sector | Levels: effect · price · mass added |
|---|---|---|
| Main engine | 0 | Mk I: 17 km/s² thrust. Mk II: 21 (+24%) · 900 cr · +0.03. Mk III: 26 (+53%) · 2,400 cr · +0.08 more (+0.11 total). |
| Propellant tank | 0 | 60 units. 90 (+50%) · 600 cr · +0.03. 130 (+117%) · 1,500 cr · +0.06 more (+0.09 total). |
| Hull plating | 0 | 100 HP. 150 (+50%) · 700 cr · +0.02. 220 (+120%) · 1,900 cr · +0.05 more (+0.07 total). |
| Gyro RCS | 0 | Mk I: turn 2.5 rad/s², rate 2.2 rad/s. Mk II: 4 and 3.4 · 500 cr · +0.01. Mk III: 6 and 4.6 · 1,400 cr · +0.02 more. |
| Long-range sensors | 0 | Prediction 150 s. Deep: 420 s · 800 cr · +0.01. |
| Landing legs | 0 | Fitted: 700 cr · +0.01. Safe limits ×1.4 in speed and ×1.6 in tilt. |
| Grapple arm | 0 | Fitted: 900 cr · +0.02. Unlocks retrieval jobs. |
| Heat shield | 1 | Heat damage ×0.35 · 1,100 cr · +0.04. |
| Radiation shield | 2 | Belt damage ×0.35 · 1,100 cr · +0.04. |
| Fuel scoop | 2 | Refuel by skimming gas giants · 1,500 cr · +0.03. |
| Shield generator | 2 | 30 HP shield pool · 1,500 cr · +0.03. |

Reasons for the choices. Thrust and the tank trade mass against power and range. Turning upgrades speed up flight without changing its rules. Sensors give the player more of the future to plan with. Legs widen the safe landing. Shields, heat protection, and the scoop open the outer sectors, so the sector number, not the ship, sets the challenge.

### 11.3 The tanker

When the tank runs dry, the run goes on. A message warns the player, and a tanker is on its way.

- After 90 s of game time, the tanker tops the ship up with 20% of the tank (12 units for the base tank). It charges 3 times the base fuel price, which is 18 credits per unit and 216 credits for the base tank.
- If the player has less money than that, the tanker takes all of it and still fills the tank.
- A depot visit that adds fuel before the timer runs out cancels the tanker.

Reason: the spec says running out of fuel has consequences but must not end the run. The tanker is a fallback that costs three times a depot's price, so buying fuel in time stays the better choice.

### 11.4 Shipyard stock

The shipyard lists the next level of each offered family, with its price and what it changes. A level can only be bought after the one below it. Buying never lowers fuel or hull, since a new level only raises the maximums.

## 12. Run structure, score and difficulty

- **Start.** Landed on Outpost Halo in sector 0, with the first objective "Scan Tess" (section 4.4). The start cannot be lost while the ship sits on the station.
- **Tutorial and main chain.** Three tutorial objectives, then the main chain (section 10.4).
- **Difficulty.** Difficulty comes from the sector number and nothing else. Hazards, belts, and gas giants grow more common and stronger, and rewards grow with them. Upgrades do not change how dangerous a sector is. They change what the player can survive and reach, so a familiar sector gets easier as the ship improves, and a new one is a real challenge again.
- **End.** A run ends when the hull reaches 0: a crash into a body, a fatal landing, or a hazard. The run-over screen shows the reason, the score, the best score, and a New run button. There is no key for it.
- **Score.** The total of all mission payouts in the run, counted when they are paid. Money that is later spent does not reduce it.
- **Best score.** Kept in the browser's localStorage under `escape-v.best-score`. It is updated when a run ends, if the score beats it. It is not saved in the middle of a run. If storage is unavailable, the best score lasts only for the session.

## 13. Story, dialogue and sound

### 13.1 Story

The story is short and dry. Lines with a speaker (Dispatch, Tuck, and Relay) are attached to events:

- the intro, each tutorial step, the first gate, and each gate arrival;
- the heat, radiation, and debris warnings;
- running out of fuel, a rough landing, and a retrieval job without a grapple;
- each mission completed, and the end of a run.

One-line notes with no speaker go to the message area. They cover lift-off, safe and rough touchdowns, the fuel scoop, debris hits, mission payouts, purchases and sales, objectives, the tanker, and target changes.

### 13.2 Skipping

- **Q** skips all the dialogue waiting on screen, the current line and any queued after it. On a phone, tapping a line does the same. The hint on screen says so.
- **Dialogue** in the pause menu switches between "shown" and "skipped". Skipped means no speaker lines are queued from then on. One-line notes still show, since they carry the mission and money information.
- Nothing in the story is needed to play. The objective, the target, and the flight panel always say what to do next.

Reason: the spec asks that the game can be played without reading any dialogue, so every rule the player needs also appears in a form that is not dialogue.

### 13.3 Sound

- The sound is synthesised with the Web Audio API. The game has no sound files.
- The engine hum is a sawtooth at 48 Hz + 46 Hz × engine power, through a low-pass filter at 400 Hz, at a gain of 0.09 × power. It rises with the throttle, so the player can hear the burn.
- Short cues mark messages, clicks, warnings, gates, mission completion, landings, rough landings, and crashes. The master level is 0.5.
- Browsers allow sound only after a gesture, so the first press or touch unlocks it.
- The pause menu turns sound on and off. The setting is saved in localStorage under `escape-v.sound`.

## 14. Verification

### 14.1 Automated tests

`npm test` runs 36 tests in 8 files with Node's built-in runner. No browser is needed.

| File | Tests | What they check |
|---|---|---|
| `physics.test.js` | 4 | Kepler derivative; energy drift under 1e-9 over 3,000 steps with only the star; circular orbits around planets and moons at 1.2 and 1.5 radii (spread under 1e-5); touchdown verdicts with the landable flag. |
| `universe.test.js` | 5 | Same seed and sector give the same system; sector 0 names (Brisa, Tess, Cinder, Marrow, Halo); Halo inside its planet's sphere, clear of the surface; moon spheres hold the moon's surface and low orbits; planet spheres are 2.1 radii. |
| `predictor.test.js` | 2 | The run starts landed at Outpost Halo; a coasting ship follows the stored prediction exactly (worst deviation 0 km over at least 300 steps). |
| `flight.test.js` | 4 | Takeoff from 24 points around Cinder, around Tess (a moon with its own motion), and around a generated moon: no crash, no landing, lift-off happens. A debris hit that destroys the ship is reported. |
| `landing.test.js` | 5 | A 1 km fall is safe; a 5 km fall is rough, with damage; 30 km/s is a crash; a 70° tilt is a crash; a gas giant is a crash. |
| `attitude.test.js` | 5 | Turn rate is capped; turning continues with the stabilizer off (the summed heading change matches); the stabilizer stops a spin without reversing it; no rotation from rest; prograde hold settles at 90°. |
| `game.test.js` | 8 | Takeoff from Halo is not re-landed for 60 s; the same game time at 30, 60, and 240 fps gives the same step count and position (within 1e-6 km); closing speed has the right sign; a gate objective hands over to the next sector; the best score is kept; money spent does not reduce the score; rewards grow with sector, distance, and risk; a main delivery pays its fare. |
| `economy.test.js` | 3 | The tanker tops up 12 units for 216 credits after 90 s; a depot refuel cancels the tanker; mass display (1 × Earth, 10.7, 1,054, 0.011). |

### 14.2 Play-tests

The game was played in headless Chrome (`google-chrome`, driven through the DevTools protocol) at 1920 × 1080 and at 390 × 844 with a 3× display, with touch emulation on the phone.

- **Flight (desktop).** The flight panel shows REF with its mass, SPEED, ALT, NEAREST, ORBIT, TARGET, SHIP, and PULL. The target label reads the name, the distance, and the closing or opening speed. The sphere-of-influence ring is drawn around the reference body.
- **Zoom.** A pinch spreading the fingers three times as far zoomed from 1 to 3. A wheel notch zoomed from 1 to 1.25.
- **Map (T).** The chart and both lists are shown. On the phone the chart's labels sit inside the chart and none overlap. Open jobs show reward, origin, and distance.
- **Depot.** Enter at Halo opens the depot. The Mk II engine cost 900 credits, and selling it back returned 450. Ten fuel units cost 63 credits. Accepting a job made it active.
- **Pause.** The sound toggle stored "off". The Dialogue setting switches between shown and skipped. The help text includes the pinch.
- **Run end.** "Run over" shows the score and the best score. New run starts a run with a new seed.
- **Phone layout.** The flight panel, the objective, the messages, and the touch bar do not overlap. The turn keys end at x = 126, the engine button starts at x = 134, and the small grid starts at x = 246 (all in CSS pixels). A tap on a dialogue line skips it.
- **Thrusters.** In a close-up of a right turn (the inset at about ×1,450), the RCS puffs appear at the nozzle on the side that fires, scaled to the ship.
- **Frame timing.** In a 3-second flight sample, frames took a median of 16.7 ms and a 95th percentile of 16.8 ms, with no long tasks.
- **Console.** No errors were logged in any of the runs.

Limit: the phone tests used emulated touch in headless Chrome. They were not run on a physical phone.

### 14.3 Baseline checklist

| Baseline rule (the spec) | How the game meets it | Checked by |
|---|---|---|
| Controls as in section 2 | Keys in `js/ui/input.js`; touch buttons in `index.html` | Play-tests |
| Turning continues until something stops it | RCS angular acceleration with no damping unless the stabilizer is on | Attitude tests |
| The stabilizer never picks a direction | Torque opposes rotation only (−6 ω, clamped) | Attitude test: stops without reversing |
| Prograde and retrograde point and hold | Proportional-derivative controller on the velocity relative to the reference body | Attitude test: settles at 90° |
| Engine power builds and stops | 0.8 s rise, 0.1 s fall | Section 4.1 |
| Takeoff never collides with its own body, from every side | Lift-off check; ship placed 0.02 km clear of the surface | Flight tests (24 points on 3 bodies) |
| Time warp only while held; controls keep their strength | Warp scales the clock only; thrust and turn rates are unchanged | Game test (30, 60, 240 fps) |
| Primary guidance relative to the system centre | Predicted path in the system frame | Section 6.1 |
| Secondary guidance relative to the strongest sphere | Reference body is the smallest sphere containing the ship | Section 3.1; predictor test |
| A coasting ship follows its predicted path exactly | Same integrator and step for prediction and flight | Predictor test (0 km) |
| Impact marks show time, speed, and SAFE / RISKY / FATAL; a warning only when imminent | Mark on the body; warning only within 30 s and only when not safe | Section 6.2; play-test |
| The mass of each body is shown | REF row in the flight panel; mass in the map's place list | Play-test |
| The target is always set; Tab steps through missions; a map lists the places | Targets are missions, bodies, or gates; T opens the chart and lists | Play-test |
| Screen layout | Section 7 | Play-tests, desktop and phone |
| View: automatic framing, close-in on landing or impact, smooth zoom, V for the system, player zoom, close-up inset, no rotation | Section 7 | Play-tests |
| Endless universe; more dangerous further out | Section 8 | Universe tests |
| Missions with rewards that grow with distance and risk | Section 10 | Game test (rewards) |
| Refuel, repair, and upgrades at depots, not on every planet | Sections 8.4 and 11 | Economy and game code; play-test (depot) |
| Upgrades can be sold for fuel or repairs | Section 11.1 | Play-test (sold for 450) |
| Fuel and hull are limited; running out does not end the run | Section 11.3 | Economy test (tanker) |
| Score is money earned from missions; the best score is saved | Section 12 | Game tests (score, best) |
| A safe start with a first objective | Section 4.4 | Predictor test (starts landed at Halo) |
| Landing is safe, rough, or fatal, with the verdict shown before touchdown | Section 5 | Landing tests; section 6.2 |
| Retro style; each thruster in the right place and to scale | Sections 4 and 7.5 | Screenshots |
| Dialogue can be skipped; the pause menu turns sound on and off | Section 13 | Play-test |
| Desktop and phone; same speed at 30 to 240 fps | Sections 3.2 and 7.3 to 7.4 | Game test; play-tests |
| One HTML entry point, no backend, works from any folder | Section 1 (relative paths) | Code review |

### 14.4 Gaps

- The RCS puffs were checked in a close-up of a right turn: they sit on the nozzle side that turns the nose down, and they scale with the ship. A left-turn close-up was not captured. The code is symmetric, but the other side has not been seen in a screenshot.
- The phone was emulated. No physical phone was used.

## 15. Known limits and decisions

These are the readings of the brief that the game follows. Each one is a choice, and each can be changed in `js/core/config.js`.

- **Exaggerated gravity.** Planets pull 460 to 970 times as hard as Earth at the surface, and the whole system is small (section 3.3). The brief allows exaggeration for play. Orbits take minutes rather than hours.
- **Patched conics.** Each body's pull is exact inside its own sphere, and the star's pull applies outside every sphere. Bodies do not pull on one another across spheres. There are no double stars and no body-to-body interaction.
- **Hazards are not predicted.** The predicted path shows gravity and contacts. Damage along a predicted path, including the debris, is not drawn (section 9.4).
- **Prediction horizon.** The path reaches 150 s ahead, or 420 s with the Deep sensors. Events beyond the horizon are not drawn until they come within it.
- **The map is a chart and lists,** not a route planner. It shows where things are and what they offer.
- **No nav computer.** An early version offered one with no effect. It was removed rather than shipped half-built.
- **BEST is hidden on phones** so the status bar stays on one line. The best score is still saved, and the run-over screen shows it.
- **Persistence.** Only the best score is kept between sessions. Runs are not saved.
- **Pay.** Tutorial objectives and gates are unpaid. Main-chain deliveries are paid from the ship's position when they are posted. Side jobs are paid from the posting depot's distance to the target.
- **Outpost Halo always has a shipyard.** Other shipyards are drawn at random (55%). Halo is the first shop, so the first visit shows what upgrades do.
- **Shipyard draws** are seeded by run, yard, and sector, so the stock does not change while a player is in the sector.
- **Tanker.** It is a fallback. It charges three times the depot's fuel price and takes whatever money the player has.
- **Sound** needs a first press or touch, because browsers require a gesture.
- **Controls.** Esc only opens the pause menu. Q (or a tap on the phone) skips dialogue.
- **Difficulty** depends on the sector number and nothing about the ship. Upgrades widen what the player can do, not how safe the sectors are.
- **Debris** hits come from a seeded random number generator for each run and sector. A replay of the same inputs gives the same hits.

If this document and the code disagree, the code is right and this document needs fixing.
