# Escape-V — Design

Escape-V is a small, calm 2D orbital roguelike that runs entirely in the
browser. You fly the *R.V. Kestrel*, a single rocket with a talkative nav AI
("Vee"), outward through an endless chain of star systems: launch from worlds,
land and dock to refuel and repair, take jobs, buy and sell upgrades, and
jump one system farther out from a jump gate. Gravity, moving planets and
orbits are real; the HUD tells you exactly where your coasting path will go
before you commit to it.

It ships as one self-contained `index.html` (script, styles and fonts inlined),
built from readable ES modules in `src/`.

---

## 1. At a glance

| | |
|---|---|
| **Name** | Escape-V |
| **Genre** | 2D orbital space roguelike / trade-and-fly |
| **View** | Top-down, no camera rotation, fixed-axis "orbital chart" view |
| **Units** | Kilometres and seconds; world y points up, the renderer flips it |
| **Session** | Endless run. Hull reaches 0 → run ends → score/best → **NEW RUN** button |
| **Targets** | Desktop 1920×1080, phone 390×844 (DPR 3), any size in between |
| **Stack** | Plain JS (ES modules), canvas 2D, DOM HUD, WebAudio, CSS; bundled by esbuild |
| **Output** | `index.html` (~290 KB, works from `file://` or any folder) |

---

## 2. Controls

### Keyboard / mouse

| Input | Action |
|---|---|
| `←` `→` (hold) | Turn with the RCS. Rotation keeps going after release when the stabilizer is off. |
| `↑` `↓` (hold) | Prograde / retrograde hold — RCS turns the nose to the local-frame velocity direction and keeps it there. |
| `Space` (hold) | Main engine. Power ramps up while held and cuts instantly on release. |
| `S` | Stabilizer on / off. On by default; after an RCS turn is released it stops the rotation shortly after (0.22 s delay). |
| `W` (hold) | Time warp. Only while held and only in flight; it speeds up simulation time, never forces or fuel flow. ×3 base, ×6 with the Warp Coil. |
| `-` `=` / mouse wheel / pinch | Zoom out / in (logarithmic offset, reset by `C` or the ZOOM chip). |
| `C` | Reset manual zoom (auto-fit again). |
| `Tab` | Cycle active mission targets (main job ↔ accepted side job; returns to the main job from a place target). |
| `T` | Targets & Chart (map overlay): place list, chart, preview, **SET TARGET**, **MAIN JOB**. |
| `V` (hold) | View the whole star system. |
| `Enter` | Open the station / gate console when landed or docked (also starts from the title). |
| `Esc` | Pause / menu (resume, sound, dialogue, controls help, abandon & new run). Closes map/station too. |
| `X` / **SKIP** | Skip the current dialogue line. |
| `H` | Steady Gyro flight aid (only after buying the gyro). |
| `R` | Call the tug when out of fuel. |
| **NEW RUN** button | Starts a new run from the run-end screen. No key starts a run after death. |

On the title screen any click on **BEGIN FLIGHT** or `Enter` starts the run.

### Touch (phone, coarse pointer)

The touch pad sits along the bottom edge and is only shown on touch devices:

- **Left cluster:** `PRO ▲` / `RETRO ▼` (hold), `◀` / `▶` turn pads (hold).
- **Right cluster:** a tall `ENGINE` pad under the right thumb (hold), plus
  `WARP` (hold), `STAB` (tap), and a context `STATION` button (tap, lights up
  when landed).
- **Top-right utility:** `MAP`, `TARGET`, `SYSTEM` (hold), `MENU`.
- Pinch on the canvas zooms. All hold controls work with multiple fingers at
  once (each button tracks its own pointers); a keyboard and touch never
  fight because holds are merged per action.
- `#refPanel` is hidden on touch; the local-frame numbers that matter are
  still in the flight card and the guidance labels.

---

## 3. Screen layout

A calm retro-technical layout: information hugs the edges, the middle stays
clear for the flight view.

```
┌───────────────────────────────────────────────────────────────────────┐
│ flight card (speed, REF, alt, nearest,  [ objective card ]  [MAP TARGET│
│ orbit, mass, PWR bar, STAB/WARP/ZOOM/GYRO,                    SYSTEM   │
│ credits, score)                                               MENU]   │
│                                                                       │
│                    (open flight view + guidance)                      │
│                                                                       │
│                                              [ close-view inset ]     │
│                 [ toasts / tug box / Vee dialogue ]                   │
│              [ landed prompt: ENTER · OPEN STATION ]                  │
│              [ hull ── fuel ── heat/rad badges ]                      │
│              [ touch pads — touch devices only ]                      │
└───────────────────────────────────────────────────────────────────────┘
```

- **Flight card (top-left):** SPEED and current reference frame tag; ALT and
  NEAR nearest body; ORBIT (periapsis/apoapsis or LANDED / ESCAPE); MASS of
  the local reference (μ value + pips); engine PWR bar and percentage;
  STAB, WARP, ZOOM (click to reset), GYRO (once owned); credits and score.
- **Local frame panel** (desktop, under the flight card): REF tag, relative
  speed, altitude, vertical speed, and orbit shape relative to the strongest
  gravity body — the numbers used for landing and orbiting.
- **Objective card (top-centre):** MAIN/SIDE tag, title, reward, the mode
  chip (LAND / DOCK / MATCH VELOCITY / JUMP), target name, and progress
  (e.g. `1/1 · 83.9 km`).
- **Utility buttons (top-right):** MAP `T`, TARGET `Tab`, SYSTEM `V` (hold),
  MENU `Esc`.
- **Condition bar (bottom-centre):** hull and fuel bars with numbers; HEAT
  and RAD badges blink only while the ship is actually inside a hazard zone.
- **Messages (low centre):** toasts (target changes, mission rewards, REF
  changes, hazard damage, tug rescue), the out-of-fuel **CALL TUG** box, and
  Vee's dialogue card with a **SKIP** button.
- **Landed prompt:** a glowing **ENTER · OPEN STATION** button appears while
  landed; hidden on touch where the STATION pad takes over.
- **Canvas overlays:** guidance paths, body labels, target marker, impact
  marker, edge arrows, the imminent-impact banner, the scale bar, and the
  close-view inset.

---

## 4. Flight model

### Physics (`src/physics.js`)

- **Bodies** move on analytic Kepler orbits (eccentric anomaly solved by
  Newton iteration), sampled to state at any time `t`. Orbits can be
  hierarchical (moons around planets, planets around the star or a binary
  barycentre).
- **Ship gravity** is patched-conic: every moon, planet, star (and both stars
  of a binary) has a sphere of influence (SOI); the body with the strongest
  influence (smallest relative distance) owns the ship. Inside a body's SOI
  the ship inherits that body's own acceleration from the rest of the system,
  so locally it is an exact two-body problem — Kepler ellipses hold their
  shape for as long as you like.
- **Integration** is RK4 at a fixed step of 0.05 s for the live ship and for
  the coast prediction, using the same sampled field, force model and
  collision routine. A coasting ship therefore follows its predicted path
  exactly (position, impact time and impact point), and the prediction stops
  at the first impact.
- **Impact classification** (`classifyImpact`) is graded, not binary:
  relative speed and tilt angle against surface normal are compared with the
  ship's safe/fatal limits (modified by Landing Struts). Results are
  `safe`, `rough` (damage, but you land) or `fatal` (destroyed), and docking
  at a gate/station uses a speed limit instead of a tilt limit. A gentle
  re-touch of the pad during takeoff settles back instead of crashing.

### Ship (`src/ship.js`)

| Parameter | Base value |
|---|---|
| Hull / fuel | 100 / 100 |
| Main engine thrust | 1.5 km/s² at full power |
| Engine ramp | 0 → 100 % in 0.6 s; drops to 0 the instant the key is released |
| Fuel flow | 6.5 units/s at full (scales 25 %→100 % with power) |
| RCS authority | 2.4 rad/s², max angular velocity 2.6 rad/s |
| Stabilizer | On by default; fires 0.22 s after the last turn input is released |
| Safe landing | ≤ 1.15 km/s relative and ≤ 22° from radial, on landable bodies |
| Fatal impact | ≥ 3.0 km/s relative or ≥ 68° tilt (or hull reaches 0) |
| Docking | ≤ 2.0 km/s relative at gates/stations |
| Time warp | ×3 (×6 with Warp Coil), only while held in flight |

- **Rotation** is RCS torque only — no control path ever moves the ship
  directly. A turn input accelerates the angular velocity and lets it keep
  coasting on release; with the stabilizer on, a short delay later the RCS
  fires symmetrically to stop it. Prograde/retrograde are autopilots that
  command the same RCS torque toward the local-frame velocity direction and
  hand control back to the stabilizer on release. The optional Steady Gyro
  (`H`) holds the nose radial to the nearest world.
- **Engine** thrust is applied along the nose; power builds to the ramp while
  held and the ship's every thruster is drawn on the sprite (main bell + RCS
  quads at the nose and tail, lit only when actually firing, sized to
  `power` and `rcsCmd`).
- **Takeoff** happens the moment the engine is held while landed and there
  is fuel. The launch is physically driven (gravity pulls, power ramps), and
  a `liftoff` grace rule treats a gentle re-contact with the pad as a safe
  landing instead of a crash; the test suite launches from eight compass
  directions around every landable body in several systems.
- **Landing** is detected by contact with the surface; a safe touchdown
  pins the ship to the world (`landed`, following its motion), orients the
  nose outward, and opens the station prompt. Rough landings deduct hull.
- **Fuel** is consumed only by the engine (flow proportional to power). At 0
  fuel the engine dies but the RCS keeps working; after 3 real seconds a tug
  offer appears (`R` or the CALL TUG button) that takes 35 % of the credits
  held and drops the ship at the nearest refuel place with 20 fuel. Out of
  fuel is a setback, never a run end.
- **Hazards:** heat inside a star's heat radius (2.0/s at the core edge,
  scaled per system, 35 % with a Heat Shield) and radiation inside gas
  giant/pulsar/black-hole belts (14–26 per 10 s scaled, 25 % with a Rad
  Shield) damage hull continuously; anything that brings hull to 0 ends the
  run. Landed ships are safe.

### Time warp and frame-rate independence

The simulation advances in fixed 50 ms steps fed by an accumulator
(`Game.stepFlight`), clamped to 24 steps per frame so a slow frame can't
spiral. Warp multiplies the accumulator's intake and nothing else — thrust,
gravity, fuel flow and RCS authority keep their sim-time values, so a
warped flight lands on the same trajectory as a real-time one. A real-time
frame delta is clamped to 0.1 s (background tabs never teleport the ship).
At 30 fps or 240 fps the same wall-clock second delivers the same 20 sim
steps.

---

## 5. Guidance: always know where you're going

### Prediction (`predictCoast`)

The prediction is recomputed whenever the ship's state or target changes, and
at least every 0.03 s while a control is being held (0.06 s in the largest
systems). Each time the game integrates the ship's coasting path (no engine, no RCS) forward 120 s with the
same RK4 field the live ship uses, stopping at the first impact. The result
carries:

- **Primary path** (amber, system frame): the inertial path relative to the
  system centre, drawn as a polyline with tick marks at 10, 20, 40, 60, 90
  and 120 s, plus where the path meets the target — a closest-approach (CPA)
  "meet line" when no impact is expected, or the **impact marker** on the
  body.
- **Impact prediction**: when the coast hits a solid body, a pulsing
  reticle is drawn on that body with time-to-impact, relative speed and the
  verdict (`SAFE LANDING` / `TOUCHDOWN`, `ROUGH LANDING · −N HULL`,
  `FATAL IMPACT · detail`; gates show `DOCKING ALIGNED` / `HARD DOCKING`).
  It stops at the impact point, never runs through the body. A bigger
  warning banner appears at the bottom of the view only when impact is
  imminent (≤ 7 s), colour-coded and blinking for anything not safe.
- **Secondary path** (teal, local frame): the same coast expressed relative
  to the strongest-gravity body (`localReference`), anchored at that body,
  together with the ship's osculating orbit ellipse (periapsis / apoapsis
  ticks) whenever the orbit is bound. Prograde/retrograde markers (PRO /
  RETRO) show the autopilot direction in the same frame.
- **Landing info** for the reference body (relative speed, altitude, V/S,
  orbit Pe/Ap) sits in the local-frame panel, and the verdict for a landing
  is visible on the impact marker before touchdown.

The predicted path includes the bodies' motion because the field samples
every body at the predicted time — so the drawn path is where the ship will
actually be relative to where the target will actually be.

### Targets

There is always a target. It is either a mission target (main job, or an
accepted side job) or any place picked from the chart. On the main view the
target carries a marker: name, distance, and approach speed (closing speed,
positive when approaching). When the target is off-screen an edge arrow at
the screen edge points toward it with the same information. The main
mission gets its own marker when it differs from the current target.

Reaching a target (landing, docking, matching velocity on a probe, or
entering the jump gate) advances the mission; when a mission finishes the
next main job becomes the target automatically. `Tab` cycles the active
mission targets.

### Chart (T)

The Targets & Chart overlay shows a drawn system chart (bodies, orbits,
labels, hazard rings, ship, target, main/side job markers) beside a scrollable
place list. Each row shows kind icon, name, distance, offerings
(`Refuel · Repair · Shipyard · Jump · Survey`), and MAIN/SIDE/YARD chips.
Selecting a row previews the place (distance, kind, mass, gravity, radius,
description, offerings) and **SET TARGET** locks it as the target. **MAIN
JOB** returns to the main mission target. Opening the chart does not stop the
world rendering, but flight, fuel and hazards are frozen while an overlay is
up.

---

## 6. Camera

- **Auto-frame:** the camera centres between the ship and the target and
  picks a scale that fits both (with margins). When no target exists it
  centres the ship.
- **Close view:** when landed, or when the ship is descending near a
  landable body, or when an impact is predicted within 8 s, the camera zooms
  to `max(46, 2.2 R)` around the ship and the surface.
- **Manual zoom:** `-` `=` wheel/pinch move a logarithmic offset (clamped
  ±14); `C` or the ZOOM chip resets it. Manual zoom applies on top of the
  auto scale.
- **Whole system:** holding `V` (or the SYSTEM button) fits the entire
  system extent, also used as the title-screen backdrop.
- **Smoothness:** position eases with a 0.24 s time constant and scale eases
  in log space with 0.30 s, so there are no jumps. The ship is clamped to
  stay inside the safe view area whenever the camera is in play mode.
- **Close-view inset:** whenever the ship would appear shorter than 30 px in
  the main view, a square inset is drawn in a corner showing the ship in
  close-up: heading, velocity vector, engine and RCS thruster state, and the
  curvature of the nearest surface. Its size/position differ desktop (bottom
  right) and phone (top right, under the utility buttons).
- No camera rotation at any time.

---

## 7. Universe

`getSystem(runSeed, index)` is a pure, cached function of the run seed and
system index.

### System 0 — The Cradle (fixed, hand-tuned start)

- **Helios** — yellow star, heat zone. **Haven** (planet, home, shipyard,
  start pad), with moon **Mica** (planet, soft regolith). **Helios Relay** —
  a dockable jump gate orbiting ahead of Haven. **Vesper** — rust depot
  world. **Brume** — ringed gas giant with a radiation belt and two moons,
  **Orem** (shipyard) and **Vail**. No debris here; the first transfer is a
  clean, safe lesson.

### Generated systems (index ≥ 1)

- Outward scale `S = 1 + 0.09·min(n,12)`; bodies grow more gently (`√S`).
- Star types: single (~62 %), binary (~28 % from n ≥ 2, two orbiting stars
  with a barycentre), pulsar (~18 % from n ≥ 3, wide radiation belt), black
  hole (~16 % from n ≥ 4, strong radiation ring).
- 2–5 planets on geometric orbits (x1.34–1.5 spacing); rocky worlds are
  landable, gas giants are not; some moons orbit gas giants or rocky planets
  (1–3); some worlds are scorched by the star's heat zone or flagged high-G.
- 1–2 shipyards (at most one per system) — on a start planet or a moon;
  orbital stations (dockable, fuel/repair) orbit some moons/planets; a few
  worlds host drifting **survey drones** (probes) for rendezvous/survey jobs.
- A **jump gate** orbits a moonless host planet at 3.1 R; arrival in a new
  system is always docked at that gate. Asteroid **debris belts** appear from
  n ≥ 2 and are solid, moving, and dangerous.
- Radiation belts (gas giants, pulsars, black holes) and heat zones are
  declared per body and scaled with the system index; harder systems also
  raise heat rates and the number of risky places (risk is set by place, not
  by the ship).

### Places, mass, hazards

Every targetable thing is a **place**: star, planet, moon, gas giant,
black hole, pulsar, jump gate, orbital station, probe, debris belt. Mass is
always shown for the current reference body as the μ value plus a 1–5 pip
magnitude (`massInfo`). Hazard rings are drawn on the map and in flight
(labelled HEAT ZONE / RAD BELT), and the ship shows HEAT/RAD badges in the
condition bar while it is taking damage.

---

## 8. Game loop, missions and economy

### A run

1. Start landed on Haven in The Cradle with full hull and fuel.
2. The first main job is **Shakedown: Helios Relay** (dock at the relay).
   Each system has a main chain: one or more local jobs (land / dock /
   rendezvous / survey) followed by a **Departure** jump job at the gate.
3. Completing a stage pays credits and adds the same amount to the score
   (score counts all mission money earned, including money later spent).
   Completing the chain's last stage moves the target to the next job.
4. Landing or docking refuels and repairs at any world or station console.
5. Yards sell upgrades and offer **side contracts** (one active at a time).
6. Docking at the gate and choosing **JUMP** flies to system `n+1`: the
   ship arrives docked at the new arrival gate, the system refreshes, and a
   new main chain begins. Unfinished local and side work in the old system is
   abandoned. The jump job pays only if it was the active main stage.
7. Hull reaches 0 (impact, debris, heat/radiation) → **run end** screen with
   cause, score, best, and run stats; **NEW RUN** starts a fresh seed.

### Missions (`src/missions.js`)

- Mission templates are a pure function of `(runSeed, systemIndex)`; only
  the active state (stage index, finished flags) is mutable.
- Modes: `LAND`, `DOCK`, `MATCH VELOCITY` (rendezvous with a drone inside a
  reach radius and speed limit), `SURVEY` (land on a world), `JUMP` (dock the
  gate and jump).
- **Reward** per stage = `base × distFactor × systemFactor × riskFactor`,
  rounded to 5 credits.
  - `base`: dock 70, land 135–190, jump 170, side 130–190.
  - `distFactor = 1 + clamp(orbitRadius / 700, 0, 0.9)`
  - `systemFactor = 1 + 0.32 · systemIndex`
  - `riskFactor = 1 + Σ tag weight` for the place's tags (`heat .16`,
    `rad .18`, `highG .12`, `distant .14`, `debris .14`, `gravity .10`,
    `deep .12`)
- The Cradle plan is hand-written (Shakedown relay, Touchdown Mica,
  Departure relay + two Haven yard contracts: seals for Vesper, survey Vail).
  Generated plans choose 1–2 local jobs, a jump job, and 1–2 yard contracts.

### Upgrades and station services (`src/ship.js`, `src/game.js`)

| Service | Price |
|---|---|
| Fuel | 1 cr per unit (buttons: +10, +25, FULL) |
| Hull repair | 1.5 cr per hull point (buttons: +25, FULL) |
| Sell an upgrade | 60 % of that level's price, refunded to credits |
| Tug rescue | 35 % of credits on hand |

| Upgrade | Levels | Cost per level | Effect |
|---|---|---|---|
| Ion Chamber (`engine`) | 2 | 220 / 480 | Main thrust +25 % per level |
| Extended Tank (`tank`) | 2 | 140 / 300 | +40 fuel capacity per level |
| Feed Injector (`injector`) | 2 | 180 / 400 | Fuel flow −20 % per level |
| Hull Plating (`hull`) | 2 | 160 / 340 | +35 max hull per level (installs 35 hull) |
| RCS Cluster (`rcs`) | 2 | 100 / 230 | RCS torque +35 % per level |
| Landing Struts (`gear`) | 2 | 150 / 330 | +0.35 safe speed, +7° safe tilt, −25 % rough damage, +0.5 dock speed per level |
| Warp Coil (`warp`) | 1 | 520 | Time warp ×3 → ×6 |
| Heat Shield (`heat`) | 1 | 360 | Heat damage −65 % |
| Rad Shield (`rad`) | 1 | 380 | Radiation damage −75 % |
| Steady Gyro (`gyro`) | 1 | 240 | Unlocks `H`: RCS auto-upright relative to the nearest world |

Upgrades are only sold at shipyards (`yard: true` places); fuel and repair
are available everywhere you can land or dock. Selling refunds 60 % and
immediately re-clamps hull/fuel to the new maximums. The station console is
re-rendered after every transaction, showing ship status, services,
upgrades (with buy/sell buttons and level pips), contracts (accept side
jobs) and the JUMP button at gates.

### Score, best, and persistence

- `score` only rises with mission rewards; credits are a separate wallet.
- `best` is saved to `localStorage` under `escape-v:best`.
- Settings are saved under `escape-v:settings` (`{"sound":bool,"dialogue":bool}`).
  Storage failures (private mode, `file://` quirks) are ignored silently.

---

## 9. Overlays

- **Title:** logo, strapline, blurb, **BEGIN FLIGHT**, best score, key hints.
  The live star system is rendered dimmed behind the panel.
- **Pause / Menu:** resume, Sound on/off, Dialogue & story on/off, Controls
  help (toggleable full key table), Abandon & New Run. Pauses simulation and
  dialogue.
- **Targets & Chart:** described in §5.
- **Station / Gate console:** described in §8; title is DOCKED/LANDED and
  the place's name, with kicker describing the place kind.
- **Jump flash:** a brief "JUMP" screen transition between systems.
- **Run end:** SIGNAL LOST kicker, "Kestrel Lost", cause line, score, best
  (with NEW BEST tag), six stat tiles (systems, jumps, jobs done, touchdowns,
  credits held, flight time), and the **NEW RUN** button.

---

## 10. Art direction and UI style

- **Palette:** deep space ink `#070b12` / `#0c1422`, cream `#f2e8d5`, amber
  `#ffc66d` (objectives, main job, engine), teal `#6fe3cc` (local frame,
  shields, Vee), warm orange `#ff8a5c` (heat), violet `#b89cff` (radiation),
  red `#ff5d6c` (danger), green `#8fe388` (safe), muted `#8797ad`.
- **Type:** *Space Grotesk* for UI text and titles, *IBM Plex Mono* for
  telemetry and labels. Both are embedded as base64 woff2 in the single HTML
  file.
- **Panels:** translucent gradient cards (rgba(13,22,37,.9)→rgba(8,14,25,.86)),
  1 px cream hairline borders at 15 % opacity, 7 px radii, soft drop shadows,
  6 px backdrop blur. Chips are small uppercase mono badges; the primary
  action is an amber gradient (BEGIN FLIGHT, SET TARGET, NEW RUN, OPEN
  STATION).
- **World rendering (canvas 2D):**
  - layered starfield backdrop with parallax and a soft nebula wash;
  - planets with procedural sprite caching (radial discs, craters, gas
    bands, tilted rings); stars with additive glow; black holes with a
    glowing accretion ring; pulsars with rotating beams; gates as ringed
    structures; stations as spoked dots; probes with blinkers; asteroids as
    faceted chunks;
  - orbit lines, hazard rings with labels, SOI hints, scale bar;
  - the Kestrel as a small cream ship sprite with a nose, fin and cockpit
    window, drawn at a readable minimum size; **main engine plume** (length
    and brightness proportional to `power`) and **RCS puffs** on the correct
    corners (left/right, front/back) proportional to `rcsCmd`, flickering
    with time;
  - guidance paths, ticks, impact marker, target brackets, labels with
    connector lines and greedy overlap avoidance, edge arrows.
- **Motion:** restrained. Camera eases, toasts slide/fade, the landed
  button glows, hazard badges blink, and the impact banner pulses. Reduced
  motion preference disables the main animations.

---

## 11. Audio (`src/audio.js`)

Fully synthesised with WebAudio and started on the first user gesture:

- **Music:** four slow chord pads (Dm9-ish, B♭maj7, C6/9, Am7add4) on
  detuned triangle/sine oscillators through a low-pass, plus a sparse
  plucked arpeggio from a pentatonic scale with a feedback delay. The mood
  and density shift per scene (title / flight / end).
- **Engine:** filtered saw/triangle drone whose gain and filter cutoff track
  engine power.
- **RCS:** short noise bursts (band-pass) fired on a cooldown while turning.
- **Warp:** a rising filtered sweep while warp is held.
- **UI/feedback:** click, buy, sell, deny, chime, alarm, tug, jump, bad.
- **Sound** is toggled in the pause menu (and saved); it degrades silently if
  WebAudio is unavailable.

---

## 12. Performance and timing

- Fixed 50 ms simulation step independent of display refresh; rAF loop with
  real delta clamped to 0.1 s.
- One prediction per 0.03 s while controls are active (0.06 s in large
  systems; cached between refreshes) — 120 s horizon at 0.05 s step ≈ 2 400
  RK4 steps, measured ~2–6 ms per prediction on the test machine.
- Canvas rendered at device pixel ratio capped at 3; body sprites are cached
  per body at the current `devicePixelRatio`-scale size and rebuilt on
  resize/wheel.
- HUD text writes go through cached `textContent` setters so unchanged
  values cost nothing per frame; the map list and station console rebuild
  only when their overlay opens or a transaction happens.
- All loops over bodies in the hot path use typed arrays built once per
  system (`makeField`).

---

## 13. Code layout

```
src/
  math.js        small helpers: clamp, lerp, wrapAngle, formatting, PRNG
  physics.js     Kepler orbits, patched-conic field, RK4, impact classes,
                 coast prediction, orbit elements
  universe.js    Cradle + procedural star systems, places, hazards, mass info
  ship.js        ship state, upgrades, stats, RCS/engine model, takeoff,
                 landing, hazards, takeoff simulation helper
  missions.js    mission plans (pure), stages, rewards, satisfaction tests
  game.js        Game controller: run lifecycle, modes, targeting, mission
                 progression, stations, tug, camera, per-frame update
  render.js      canvas renderer: starfield, bodies, orbits, guidance, ship,
                 markers, labels, inset, map chart
  ui.js          DOM HUD, overlays (map, station, pause, end), toasts,
                 dialogue
  audio.js       Soundscape: generative music + SFX
  input.js       keyboard/pointer/touch bindings, hold merging, pinch
  main.js        boot, resize, rAF loop, diagnostics hook
  style.css      full UI stylesheet (desktop + touch responsive)
  index.template.html  page skeleton (HUD, touch pad, overlays)
build.mjs        esbuild bundle + CSS/font inlining → index.html
tests/core.mjs   12 physics/flight/mission/upgrade tests (plain Node)
tests/browser.mjs  Playwright smoke/QA (desktop + phone, optional)
tests/run.mjs    `npm test` entry point
```

`window.__escapev` exposes the live `game`, `renderer`, `ui`, `input` and
`isTouch` for the browser tests and console debugging; it has no cheat
functions beyond `game.debugLandAt(placeId, docked)` used by tests to pin the
ship to a place.

---

## 14. Testing

- **`node tests/core.mjs`** — pure Node, no browser:
  1. takeoff from 8 sides of every moving body in six systems (344 cases)
     never crashes and clears the surface;
  2. zero fuel: engine does nothing, ship stays landed;
  3. coast prediction matches a live coasting ship (impact time within
     0.12 s, impact position within the collision radius, CPA within
     0.4 km / 0.2 s);
  4. prediction stops at impact and marks safe/rough/fatal and target CPA;
  5. a circular orbit around Haven holds its radius over a full period;
  6. RCS turn keeps turning with stabilizer off, stabilizer stops it after
     the delay, prograde aligns and holds;
  7. engine power ramps over 0.6 s, fuel burns, release cuts power;
  8. the same flight at 30, 60, 144 and 240 fps lands in an identical
     state, and warp engaged mid-flight only advances sim time;
  9. landing verdicts classify safe, rough and fatal inputs;
  10. landing on Mica and taking off follows the moving moon;
  11. mission plans are valid for systems 0–14 (targets exist, stages
      resolve);
  12. upgrades modify stats exactly as documented.
- **`node tests/browser.mjs`** (Playwright + local Chrome, skipped cleanly
  when unavailable) — loads the built `index.html` from the repository at
  1920×1080 and 390×844 DPR 3 with touch emulation; 69 checks covering the
  title, first flight, dock, station, jump, shipyard buys/sells/repairs, side
  contract, Tab, chart, system view, pause menu (including sim freeze and
  toggles), tug rescue, warp hold, run-end screen and NEW RUN button, and
  the phone touch controls. Audio: counts WebAudio oscillators created over
  the hold and confirms the context is running. HUD rect audit: every
  visible panel is inside the viewport with no pairwise overlap, and the
  station/map panels fit both screen sizes. Asserts no console or page
  errors throughout. `--shots` saves screenshots for visual review.
- **`node tests/run.mjs`** (`npm test`) runs the Node suite and then the
  browser suite; `npm test -- --no-browser` runs only the Node tests.
- Visual QA: screenshots of title, flight, burn, system view, map, pause,
  shipyard, station, dialog, tug and run end at both target sizes.

---

## 15. Design notes and trade-offs

- **Calm over arcade:** there is no combat and no time pressure. Threat comes
  from gravity, speed, heat, radiation and debris, and the prediction always
  shows the consequence before it happens. Landing is forgiving: a slightly
  fast or tilted touchdown costs hull but still lands; only clearly fatal
  parameters destroy the ship.
- **Patched conic rather than n-body:** gives clean, stable local orbits and
  cheap gravity-assist flybys, and makes prediction and live flight identical
  without a giant integrator.
- **Determinism by seed:** systems and missions are pure functions of the run
  seed, so a run is reproducible and tests can assert on generated content.
- **Single HTML output:** build inlines CSS, fonts and a minified IIFE bundle,
  so `index.html` can be opened from any folder or copied to a phone.
- **Feedback first:** every rule that can kill you is visible in advance
  (impact marker and verdict, hazard rings and badges, fuel bar and dry-tank
  tug offer, orbit Pe/Ap, local frame readouts), and every mission shows its
  target, distance and approach speed.
