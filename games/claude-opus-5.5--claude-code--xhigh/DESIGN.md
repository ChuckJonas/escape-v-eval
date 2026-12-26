# Escape-V — Game Design Document

A small rocket, a lot of gravity, and an endless galaxy that gets meaner the farther you fly.
Escape-V is a 2D space roguelike for the browser. You fly one fragile ship with real (if
slightly arcade-scaled) orbital mechanics, take jobs for money, buy upgrades, follow a
mysterious signal from star to star — and when the ship is lost, the run is over.

Everything in this document matches the code. Tuning constants live in `js/config.js`,
upgrades in `js/upgrades.js`, generation in `js/universe.js`, missions in `js/missions.js`.

---

## 1. Gameplay loop

1. **Start** landed on the home port (the safest place in the galaxy) with ₵120, a full
   tank and a first objective: *Shakedown — reach a stable orbit*.
2. **Fly** a mission: lift off, plan with the predicted paths, transfer, land or rendezvous.
3. **Get paid** on completion. Money buys fuel, repairs and upgrades at stations.
4. **Grow**: upgrades open worlds you could not reach before (heavy gravity, heat, radiation,
   longer interstellar jumps).
5. **Follow the main objective** outward: find the V-signal relay in each system, then escape
   the system toward the next star. Each new system is deeper, richer and more dangerous.
6. **The run ends** when the ship is lost (crash, burn-up, hull at zero, or lost in deep space).
   The score is all mission money earned in the run, including money already spent. The best
   score is saved in the browser.

The core tension: every tonne you add (upgrades, cargo) costs acceleration and delta-v; every
system you jump to is farther from cheap fuel; every contract pays more where it is harder.

---

## 2. Controls

### Baseline (fixed, the full game is playable with these alone)

| Action | Keyboard | Touch |
|---|---|---|
| Turn left (CCW) / right | ← / → hold | ⟲ ⟳ buttons, left thumb |
| Point prograde / retrograde | ↑ / ↓ hold | ▲ PRO / ▼ RETRO |
| Main engine | Space hold | big ENGINE button, right thumb |
| Stabilizer on/off | S | STAB |
| Time warp | W hold | WARP hold |
| Zoom out / in | - / = hold, mouse wheel | pinch |
| Next mission target | Tab | NEXT |
| Targets menu & map | T | MAP |
| Show star system | V hold | SYS hold |
| Open station when landed | Enter | DOCK |
| Pause / settings / help | Esc | ❚❚ |

A new run starts **only** from the button on the run-end screen; no key does it
(Enter/Space are ignored on that screen and the button is armed after 1.2 s, so a crash
while holding the engine can't skip the summary).

### Additions

| Action | Keyboard | Touch | Why |
|---|---|---|---|
| Autopilot (needs the Flight computer upgrade) | A | AUTO | a bought flight aid, off until purchased |
| Skip a dialogue line | X | tap the line | all story is skippable |
| Mute | M | pause menu | quick toggle |
| Menus | ↑/↓/Tab select, ←/→ tabs, Enter activate, Esc back | tap | |

Touch layout: on phones the controls sit in a strip at the bottom edge: a row of small
buttons (STAB, WARP, NEXT, MAP, SYS, DOCK, AUTO, pause), the 2×2 turn/pro/retro grid for the
left thumb and a 128 px ENGINE disc for the right thumb. Multi-touch works (engine + turn).
Buttons use pointer capture, so sliding a thumb off a held button doesn't leave it stuck.

---

## 3. Flight model

### Units and step
* Metres, seconds, tonnes, kilonewtons (kN / t = m/s²).
* Fixed physics step **H = 1/60 s** with an accumulator and render interpolation. Rendering
  at 30, 60, 144 or 240 fps gives bit-identical trajectories (tested: same input timeline at
  30 and 240 fps produces identical position, angle and fuel). Frames longer than 0.1 s are
  clamped (tab stalls).
* Integrator: kick-drift-kick leapfrog (symplectic, time-reversible). Energy errors don't
  accumulate, so orbits stay closed for hundreds of revolutions.

### Gravity — "real, but kind"
* Bodies move on analytic circular rails (stars around the barycentre, planets around the
  star, moons around planets). Their positions are cached per step in a ring buffer.
* **Open space:** full n-body sum of every body. Slingshots, escapes and three-body chaos work.
* **Inside a planet's sphere of influence (SOI):** the ship feels the planet plus the planet's
  own acceleration along its rail; the tidal pull of everything else is faded out — full
  shielding inside 75 % of the SOI, a smoothstep to none at the SOI edge.
  *Reason:* honest tides from a nearby star make low orbits precess and decay within minutes,
  which reads as a bug to a player. With the shielding a coasting orbit is a perfect ellipse
  (measured drift: 0 m over 120 orbits) while transfers and escapes still feel the real thing.
* **Moons** pull only inside their own SOI (same patched-conic treatment), so low planetary
  orbits below a moon are clean, and a moon flyby bends your path exactly where the guidance
  says it will.
* SOI sizes: planets max(5.6 R, everything their moons need ÷ 0.72), gas giants 5.2 R; moons
  max(3.4 R, 170 m).

### Ship
| Quantity | Value | Notes |
|---|---|---|
| Dry mass | 6.0 t | + upgrades + cargo |
| Fuel | 4.0 t | rocket equation, exhaust speed 600 m/s |
| Δv (full tank) | 306 m/s | ve · ln(10/6) |
| Thrust | 240 kN | TWR 2.4 on the home world (g = 10) |
| Engine power ramp | 0 → 100 % in 0.6 s | builds while held, stops at once on release |
| RCS | 5 rad/s² | keeps turning until stopped |
| Stabilizer | on at start | kills rotation 0.2 s after you let go of the turn keys |
| Hull | 100 | |

* **Turning is real RCS:** angular acceleration while a turn key is held; the visible jets fire
  at nose and tail on the correct sides, sized by the torque. Without the stabilizer the ship
  keeps spinning; with it, opposite jets fire to stop the spin (you see them).
* **Prograde/retrograde hold** steers with the same RCS toward the velocity relative to the
  body that pulls hardest (blended across SOI boundaries so the nose doesn't snap).
* **Autopilot** (bought) also only commands RCS and the engine — the flame and jets show
  everything it does. Modes, picked automatically: *auto-land* when a touchdown is predicted
  within 90 s (suicide-burn profile at half thrust with margin, nose never below the horizon,
  near-vertical in the last 12 m), *match target* near a drifting object, else *circularize*.
  Any manual input hands control back.
* **Time warp** only while W is held: ×2, ×4, ×8, ×16, one level per 0.3 s. It runs more
  fixed steps per frame, so controls are exactly as strong as at ×1 (per game second).
  Caps: ×2 with an impact < 20 s ahead, ×4 below 1.5 radii, ×8 inside an SOI, ×16 in open space.

### Takeoff and landing
* Landed ships ride their body exactly (position and velocity follow the rail). Lift-off
  happens only when the engine's push along the surface normal beats gravity in the body's
  frame, so the ship can never be scraped by the body it's leaving. Tested from every 10°
  around six bodies at three times of day, plus gentle and tilted throttles: 0 collisions.
* Touchdown verdict uses speed relative to the surface and tilt from the local vertical:
  * **Safe:** ≤ 6 m/s and ≤ 20° (shock struts: 9 m/s, 30°). No damage.
  * **Rough:** damage 7 hull per m/s above safe + 0.6 per degree above safe tilt.
  * **Fatal:** ≥ 16 m/s (struts: 20 m/s) or damage ≥ hull.
  * Early worlds are forgiving: home g = 10 with TWR 2.4, moons g 1.2–4.
* Stars and gas giants have no surface: touching them ends the run.

### Hazards and damage
| Source | Damage | Counter |
|---|---|---|
| Rough landing | see above | shock struts, armor |
| Asteroid belt rock | max(4, 3 × relative speed) | armor; the rock is destroyed |
| Stellar heat (inside heat radius) | 22 × (q − 1) /s, max 70/s, q = (heatR/d)² | heat shield (×0.25) |
| Pulsar beam (rotating) | 40 /s | radiation vault (×0.25) |
| Gas giant radiation belt (1.35–2.3 R) | 7 /s | radiation vault |
| Falling into a star / gas giant | run over | — |
| Drifting beyond 3.2 × system radius without a cruise | lost in space | — |

### Fuel
Fuel is limited; running dry doesn't end the run. The map offers an **emergency fuel drone**
when fuel < 15 %: 1.2 t delivered in 8 s for 90 × (1 + 0.3 · depth) × 1.5^(calls this run)
credits. It can push money negative (a debt you work off), so an empty tank is a costly lesson,
not a dead end. You can always sell upgrades for half price.

---

## 4. Guidance

### Primary (cyan): relative to the system centre
* The path the ship follows if you do nothing, 150 s ahead (360 s with the scanner), including
  every body's gravity and motion. It is produced by the *same step function* as the flight,
  so a coasting ship follows it exactly (validated every frame; measured error 0).
* Time marks at a "nice" interval (2/5/10/15/30/60 s … chosen to sit ~110 px apart), anchored
  to absolute time so they don't crawl along the line, with hysteresis so the spacing doesn't
  flicker. Labels give the time from now.
* Fades in four chunks toward the horizon; stops at the first collision.
* How it meets the target: a dotted line and ghost at the **closest approach** with distance
  and time ("closest 7.24 km in 1:18").

### Secondary (amber): relative to the body pulling hardest
* The same prediction re-drawn in the frame of the dominant body: orbits look like orbits.
  Periapsis/apoapsis markers (Pe/Ap) with altitudes, time marks.
* Encounters are chained: when the path will enter a moon's or planet's sphere, that part is
  drawn in pale gold around a **ghost of the body where it will be**, labelled "MOON in 34 s",
  with the encounter periapsis.
* Emphasis shifts smoothly: when the dominant body's SOI is large on screen, amber is strong
  and cyan fades to 15 %; zoomed out, cyan leads. Frame changes cross-fade over 0.9 s and the
  SOI ring flashes, so nothing jumps.
* Orbit readout in the HUD: `Pe 58 m · Ap 118 m · 0:49`, `SUBORBITAL · Ap 289 m`, or
  `ESCAPE · v∞ 40 m/s`.

### Landing and impact
* The predicted touchdown is marked **on the surface** with an ×: green SAFE, amber ROUGH,
  red FATAL — "TOUCHDOWN 0:12 · 4.1 m/s · SAFE", "(TILT)" when only the attitude is wrong,
  and "on target ✓" or "120 m from MARKER" for the mission site.
* The warning banner ("IMPACT IN 1.5 s · 48 m/s · FATAL") appears only when an unsafe impact
  is < 8 s away **and** you are descending — climbing away from a body never nags you.
* Landing cue by the ship when descending toward an unsafe touchdown: `BURN IN 3.2 s` /
  `BURN NOW` / `TOO HEAVY TO LAND HERE` (computed by walking back along the body-relative path
  with 92 % of max thrust minus gravity), plus ↓ vertical and → horizontal speed and altitude.
* The mission's landing zone is drawn as a magenta arc on the surface, exactly the ±45 m that
  counts as "at the site".

### Additions
* **Ship ring:** heading tick, ⊕ prograde / ⊗ retrograde markers, magenta target arrow.
* **Mass pips** under every body name (●●●○○, log scale) plus g and mass in kg on the map.
* **Hazard drawings:** dashed orange heat ring per star, violet radiation belts, the pulsar's
  sweeping beam, the black hole's accretion glow, asteroid rocks.
* **Escape cone:** for a star-system target, the ±32° wedge you must leave through, the
  required v∞, and your current asymptote (dotted, turns green when all conditions are met).
  The objective line reads `v∞ 106/82 m/s ✓ · aim 7° ✓ · clear of planets ✓`.
* **Gravity-assist detector:** an unpowered pass through a planet's sphere that raises your
  orbital energy by more than 6 m/s worth is announced ("Gravity assist +14 m/s").

### Target
* There is always a target. The newest main objective is targeted at start; when a mission
  stage is reached the next stage (or the next mission) becomes the target.
* Tab / NEXT steps through active missions. T / MAP lists missions, radio contracts, stations
  (with distance and services: fuel price, repair, shipyard, contracts), worlds (type, g, mass,
  hazards, station) and nearby star systems (type, danger, required v∞, in range or not) —
  any of them can be targeted.
* On screen: brackets, name, distance and approach speed (▼ closing / ▲ opening). Off screen:
  an arrow on the edge of the free view area pointing at it, with name, distance and speed.

---

## 5. Screen layout

* **Top-left:** flight data — speed (relative to the named reference body), vertical and
  horizontal speed, altitude, nearest body, orbit readout, warp, zoom.
* **Top-centre:** objective — main objective or contract, stage, reward, escape check, keys.
* **Top-right:** money, score, best.
* **Bottom:** ship condition — fuel (t and Δv), hull, engine power and thrust; chips for
  stabilizer, heat, radiation, cargo, autopilot.
* **Low-centre:** messages and dialogue (skippable).
* **Middle:** kept clear for the ship and paths. Warning banners sit just under the top panels.
* **Phone (portrait):** flight + money share the top row, objective full width below, messages
  above the ship bar, touch controls along the bottom edge. Menus become full-screen panels.
* **Close-view inset** (bottom-right circle) appears when the ship is drawn smaller than 14 px:
  ship at a fixed scale with its heading, travel direction, engine flame and RCS jets, and the
  nearby surface.

---

## 6. View

* North-up, never rotates.
* **Auto framing:** ship + current target; close on ship and ground when landed, about to touch
  down (< 14 s) or about to hit something; whole system while V/SYS is held.
* Smooth zoom (log-space easing, τ = 0.45 s). Smoothing acts on the camera's *offset from the
  ship*, so a 1500 m/s ship never lags out of frame; the ship is always clamped inside the view.
* Player zoom works at any time (hold -/=, wheel, pinch) as a bias on top of auto framing; it
  relaxes back to auto when the situation changes (new target, landing, takeoff).
* Rendering is DPR-aware (up to 3×) so lines and text are sharp on any screen.

---

## 7. Universe generation

* **Galaxy:** an infinite grid of 1-light-year cells, each seeded by hash(run seed, x, y).
  60 % of cells hold a star system, jittered ±0.32 ly. The home system sits at (0, 0).
  Depth = distance from home in ly.
* **Star types by depth:** yellow and red everywhere; white dwarfs beyond 0.8 ly, blue giants
  beyond 1.5, binaries beyond 1.8, pulsars beyond 2.8, black holes beyond 4.5.
  Danger rating (1–5) = round(1 + depth/1.6 + type danger).
* **System:** 3–5 planets (+1 beyond 3 ly). Inner third lava/rocky/desert, middle mixed with
  gas giants, outer ice worlds and gas/ice giants. Spacing scales by 1 + 0.14·depth, surface
  gravity by min(1 + 0.07·depth, 1.9) — **heavier worlds farther out** is what makes the bigger
  engines meaningful. Planets are spaced so spheres of influence never overlap.
* **Moons:** 0–2 for rocky worlds, 1–3 for giants; rocky, icy, volcanic (hot) or crystal.
  Retrograde moons appear beyond 2 ly.
* **Terrain:** sum of sines per body (roughness 2–9 % of R) with flattened pads at stations and
  mission sites, so the landing zones are fair.
* **Belts:** beyond 0.9 ly, 55 % of systems get a rigid rotating asteroid belt in their widest
  gap (80–140 rocks of 5–20 m).
* **Stations:** each landable body has a 50 % − 5 %·depth chance (min 22 %); the gateway world
  always has one. Fuel ₵14/t and repair ₵2/pt at home, +12 % / +10 % per ly with local
  variation; 80 % have repair crews, 45 % have shipyards with 4–7 random upgrades.
* **Home system** is hand-shaped: a lava world close in, the home ocean/rocky world (R≈200,
  g = 10) with one gentle moon (g 2.4), a cold world with a depot, and a gas giant whose moon
  sells radiation shielding, scanners and the cryo bay.

---

## 8. Missions and story

### Main objective (always one)
*Home chain* (a guided tutorial that is still a real game):
1. **Shakedown** — stable orbit around the home world (₵60).
2. **Plant a marker** on the home moon (₵110).
3. **Courier** 0.6 t to the cold world's depot (₵90 + 1.1·Δv-estimate).
4. **Trace the V-signal** — land at a relay on the gas giant's moon (₵260); plays Capt.
   Vela's first log.
5. **Follow the signal** — escape the home system toward the next star.

*Every other system:* **Find Vela's relay** (on one of the heaviest/hottest landable bodies,
₵(120 + 1.3·Δv) × depth bonus × risk), then **Follow the signal** to the neighbour that gains
the most depth, ₵(260 + 140·ly) × (1 + 0.5·depth). Twelve written logs tell Vela's story; a
procedural tail continues it forever.

### Side contracts
Each station offers three contracts; a radio contract pops up every 2½–4 minutes (expires
after 4). Up to four side contracts at once. Before accepting you see the reward, distance,
estimated Δv, cargo mass, hazard tags, and the destination on a system map.

| Kind | Task | Reward (× depth bonus 1 + 0.6·depth, × risk) |
|---|---|---|
| Courier | 0.3–2.2 t to another station | 45 + 1.25·Δv (+30 per tonne) |
| Passenger | 0.15 t, chatty | 60 + 1.35·Δv |
| Survey | land at a marked site | 50 + 1.2·Δv |
| Rescue | land by a wreck, carry the pilot to the nearest station | 70 + 1.2·Δv |
| Low orbit | one full revolution below an altitude limit | 55 + 1.0·Δv |
| Corona | dip into a star's heat zone | 320 |
| Salvage | match a drifting pod (< 30 m, < 4 m/s), deliver it | 90 + 1.3·Δv |

Δv is a surface-to-surface patched-conic estimate (ascent + Hohmann + capture). Risk multiplies:
hot ×1.2, heavy (g > 12) ×1.35, radiation ×1.25, pulsar system ×1.2. **Survey Guild bonus:**
first landing on any body pays round5(30 · (1 + 0.5·depth) · (1 + g/12)).

### Characters
* **MOTH** — the ship computer ("Mostly Obedient Trajectory Handler"), dry, helpful, a little
  smug. Explains controls in context and comments on rough landings, heat, assists.
* **Juno Okafor** — dispatcher at the home port, gives the home chain.
* **Capt. Vela** — a pilot who left 41 years ago; her logs at each relay are the story.
* **Station keepers** — each with a name and mood that colours their greeting.

All dialogue is skippable (X / tap), never blocks controls, and story lines can be switched
off in the pause menu (tutorial hints stay).

---

## 9. Upgrades and economy

Every upgrade adds dry mass, so nothing is free: buy what the next destination needs.

| Upgrade | Price | Mass | Effect | Opens |
|---|---|---|---|---|
| Auxiliary tank (×3) | 380 | 0.35 t | +1.6 t fuel | longer trips, bigger escapes |
| Kestrel Mk2 engine | 650 | 0.6 t | 340 kN | heavy worlds (g ≈ 13–20) |
| Torch Mk3 engine (needs Mk2) | 1500 | 1.3 t | 480 kN | the heaviest deep worlds (g up to 25) |
| Vacuum nozzle | 820 | 0.25 t | ve 760 m/s, thrust ×0.9 | +27 % Δv per tonne |
| Armor plating (×2) | 340 | 0.7 t | +40 hull | belts, rough landings |
| Shock struts | 300 | 0.25 t | safe 9 m/s & 30°, fatal 20 m/s | forgiving landings |
| Control gyros | 240 | 0.12 t | RCS ×1.75 | snappier turns |
| Heat shield | 520 | 0.5 t | heat ×0.25 | hot worlds, corona jobs, star slingshots |
| Radiation vault | 600 | 0.6 t | radiation ×0.25 | giant moons in belts, pulsar systems |
| Flight computer | 880 | 0.1 t | autopilot | precision landings, rendezvous |
| Long-range scanner | 450 | 0.1 t | 360 s prediction, cruise range ×1.25 | 3.4 ly jumps |
| Cryo bay | 560 | 0.35 t | required v∞ ×0.65 | cheaper long jumps, esp. from outer worlds |

The shipyard shows each upgrade's effect on *your* ship before you buy: Δv (full tank),
thrust-to-weight on this world, hull. Installed upgrades sell for 50 % at any
station (stations without a shipyard still have a scrap dealer), so a broke pilot is never
stuck. Fuel and repair
prices rise with depth; contract rewards rise faster.

---

## 10. Interstellar travel

* Target a star system (main objective or map). Requirements:
  1. hyperbolic excess speed relative to the system **v∞ ≥ (40 + 35·distance in ly) m/s**
     (× 0.65 with the cryo bay),
  2. escape asymptote within **±32°** of the target star's direction,
  3. outside every planet's sphere,
  4. target within **2.7 ly** (3.4 with the scanner).
* Hold all of them for 3 s → interstellar cruise (a 7 s skippable interlude with the honest
  coasting time, millions of years, which MOTH files as "a nap").
* Arrival: the ship appears on a flyby of the new system's gateway world, 26 s before
  periapsis at 2.4 R, arriving at 45 % of the v∞ you left with (clamped 14–42 m/s). The
  arrival is integrated **backwards** from periapsis with the exact inverse step, so the path
  you see is the path you fly, and placements that would hit something are re-rolled. The
  ship points retrograde, ready to brake into orbit.
* Escaping without a target, or missing badly, leads to *Lost in interstellar space* beyond
  3.2 × the system radius (MOTH warns at the system edge).
* *Reason for the v∞ numbers:* the star's own well dominates — at the home world the local
  escape speed is 426 m/s and v∞ adds to it in quadrature. A 1 ly jump (75 m/s) costs about
  101 m/s from low orbit, a 2.7 ly jump (135 m/s) about 114 m/s, i.e. a pad-to-cruise budget of
  155–170 m/s out of 306. That leaves enough to brake at the other end, but only if you fly
  efficiently (burn at periapsis, use the gas giant). Departing from an outer world, where
  the star's escape speed is lower, makes v∞ matter more — that is where the cryo bay pays.
  Deeper systems are wider (×1 + 0.14·depth), so v∞ weighs more there too.

---

## 11. Scoring and difficulty

* **Score** = total mission money earned this run (main, side, radio, survey bonuses), including
  money already spent. Debt from fuel drones doesn't reduce it. Best score is stored in
  `localStorage` (`escapev.best`) and shown on the HUD and the run-end screen.
* **Difficulty comes from location, never from the ship:** deeper systems have stronger gravity
  (up to ×1.9), wider spacing, more hostile stars (pulsar beams, black holes), belts, fewer
  stations and pricier fuel; contracts pay 1 + 0.6·depth more and the jump reward grows with
  depth. Upgrades make the ship able to go there; they never make the universe easier.
* Early game is forgiving by construction: the start is landed on a pad, the home world has
  TWR 2.4, the moon is a 1.2–4 g hop, the first missions are short and the guidance explains
  every landing before it happens.

---

## 12. Presentation

* **Style:** calm retro-technical — dark navy space, thin cyan/amber/magenta vector lines,
  monospace type, soft radial shading toward the star, slow parallax-free starfield.
* **Thrusters:** the main flame grows with engine power from the nozzle (bigger bell for bigger
  engines); RCS jets fire from the nose and tail ports on the sides that produce the torque,
  sized by it; exhaust puffs and surface dust follow the body's motion.
* **Sound (WebAudio, synthesized):** engine rumble and hum scaling with power, RCS hiss, touch-
  down thuds and crunches, warning tone for imminent impacts, geiger clicks in radiation, chime
  for payouts, explosion, a cruise whoosh, and a slow generative ambient pad whose chord
  changes with the star type. Sound and music toggle separately in the pause menu (M mutes).

---

## 13. Important numbers (and why)

| Number | Value | Reason |
|---|---|---|
| Physics step | 1/60 s | stable leapfrog for 10 m/s² gravity at metre scale; identical at any fps |
| Home world | R ≈ 200 m, g = 10 | low orbit ≈ 45 m/s: a whole orbit in under a minute |
| Ship Δv | 306 m/s | home orbit + moon landing + return with margin; jumps need planning |
| TWR at home | 2.4 | lift-off is easy; heavy worlds (g > 20) need the Mk2/Mk3 engine |
| Engine ramp | 0.6 s | taps give gentle thrust for landing, holds give full power |
| Safe landing | 6 m/s, 20° | forgiving yet needs a deliberate braking burn |
| Fatal landing | 16 m/s | rough landings are survivable lessons, crashes are not |
| SOI shielding | 75 % core | perfect orbits inside, true n-body outside |
| Prediction | 150 s, ≤ 12 000 steps/frame | sees a full low orbit and a moon transfer; 0.7 ms/frame median |
| Warp | ×1–×16 in 0.3 s steps | fast cruising, capped near the ground so landings stay controllable |
| Imminent warning | 8 s | enough to react with TWR ≥ 2 |
| Jump range | 2.7 ly | always several reachable neighbours (60 % cell occupancy) |
| v∞ requirement | 40 + 35·ly | near jumps fit one tank; far ones need good flying |
| Escape cone | ±32° | generous aim, but you still plan the departure |
| Site radius | 45 m | land "at" a marker without pixel hunting |
| Start money | ₵120 | a refill, not an upgrade: the first upgrade is earned |

---

## 14. Technical notes

* Single entry `index.html`, plain classic scripts (`js/*.js`) on a `window.EV` namespace, no
  build step, no backend, relative paths only — works from any folder on any static server.
* Modules: `physics` (ephemeris, gravity, step/stepBack, orbit elements), `predict` (ring-buffer
  predictor, validated against the live ship), `sim` (one fixed step of the world + events),
  `ship`, `universe`, `missions`, `story`, `guidance`, `camera`, `render`, `effects`, `inset`,
  `hud`, `ui`, `audio`, `input`, `game` (run state and wiring), `main` (boot and loop).
* Tests: `node tests/physics.test.js` (orbit stability, prediction exactness, takeoff from all
  sides); `node tests/browser.js <scenario> [mobile]` drives headless Chrome through
  scenarios (smoke, orbit, land, station, jump, arrive, death, touch, exotic, screens, perf) at
  1920×1080 and 390×844 @3×.
