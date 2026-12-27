# Escape-V — Game Design Document

**Escape-V** is a single-file, zero-backend, retro-technical 2D orbital roguelike built for desktop (`1920 × 1080`, keyboard/wheel) and mobile portrait (`390 × 844`, high-DPI touch/pinch). Every run generates an endless procedural sequence of living star systems with real gravity, moving planets and moons, dynamic hazards, contracts, upgrades, and persistent best scoring.

---

## 1. Gameplay Loop & Core Pillars

1. **Launch from Safety:** Every run starts landed upright on **Haven** in Sector 0 (*Solis Reach*), a forgiving amber main-sequence system with a full Guild Depot, low-gravity moon (**Cinder**), inner desert depot (**Vesta**), ringed gas giant (**Opal** + floating **Opal Sky-Dock** + icy moon **Rime**), eccentric comet (**Kite**), sparse debris belt, golden transit boost ring, derelict salvage beacon, and outer **Sector 1 Jump Gate**.
2. **Fly Contracts:** The player always has **one active Main Objective** plus 2–3 optional Side Contracts previewable (distance, risk, reward, location) in the Target Map (`T`) before accepting. Completing a contract awards credits and advances the main chain toward the **Rim Jump Gate**.
3. **Explore Outward:** Entering a system's Jump Gate pays a large bonus and warps into the next procedurally generated star system (`Sector 1, 2, 3, ...`), where scale, gravity, hazards, star archetypes, and payouts increase endlessly.
4. **Refuel, Repair, Upgrade:** Landing at a Depot world (or entering a gas giant's floating Sky-Dock ring) opens the Station (`Enter` / `DOCK`). Players buy fuel, repair hull integrity, purchase ship upgrades (creating visible changes and unlocking new capabilities), or sell installed modules for a **70% refund** in a pinch.
5. **Consequences Without Cheap Dead-Ends:**
   - **Fuel depletion** cuts the main engine (emergency cold-gas keeps RCS attitude control alive). Players can still coast, catch gravity assists, trickle-charge via a **Corona Siphon**, sell an upgrade at a depot, or invoke the **Guild Rescue Tow** button (costs 30% of current wallet, min `$40` or free if broke, never reduces `score`, restores 32% fuel at the nearest depot).
   - **Hull destruction** (hard/tilted landing, gas-giant storm crush, star/black-hole impact, overheating, radiation, pulsar beams, debris hits) ends the run permanently and opens the Run-End summary with a **button-only** `NEW RUN` control (no keyboard shortcut).
6. **Scoring:** `Score` equals all money earned from missions and gravity-assist bonuses throughout the run, including money already spent. The highest score persists in `localStorage` (`escape_v_best_score`).

---

## 2. Architecture & Portability

Modular ES sources live under `src/` for maintainability and compile via zero-dependency `build.mjs` into a single standalone [index.html](file:///work/index.html) (~259 KB) with inlined CSS, JS, and an inline SVG favicon:

| File | Responsibility |
|---|---|
| `src/prng.js` | Seeded Mulberry32 PRNG and run seed generator (`XX-XXXX-NN`) |
| `src/math.js` | Vector, angle, formatting, collision distance, and color helpers |
| `src/upgrades.js` | Base ship constants, 8 upgrades, wet/dry mass & stat derivations |
| `src/universe.js` | Procedural star systems, analytic Kepler ephemeris, blended gravity |
| `src/physics.js` | Fixed-step (`1/120 s`) RK4 integrator, SOI hysteresis, swept collisions, landing grading, autopilot |
| `src/guidance.js` | Trajectory predictor, AP/PE, CPA, suicide-burn countdown, Δv budget |
| `src/missions.js` | Mission generator, target state resolution, skippable radio cast |
| `src/audio.js` | Procedural Web Audio synthesizer (ambient pad, engine, RCS, chimes) |
| `src/renderer.js` | DPR-aware Canvas 2D retro-technical renderer, decluttered labels, close-up inset |
| `src/ui.js` | HUD, touch pad, dynamic-aspect map preview, Station, Pause/Help, Title & Run-End |
| `src/game.js` | Fixed-timestep loop, inputs (keyboard + multi-touch pinch), smooth camera, state |
| `src/styles.css` | Responsive desktop & mobile portrait layout styles |

No external assets, CDN requests, or backend services are used; the game runs cleanly from any folder path on a web server.

---

## 3. Controls & Flight Aids

All baseline controls match the specification identically:

| Action | Keyboard | Touch |
|---|---|---|
| Turn left (CCW) / right (CW) | `←` / `→` (hold) | Two buttons, left thumb (hold) |
| Point prograde / retrograde | `↑` / `↓` (hold) | `PG ↑` / `RG ↓` buttons (hold) |
| Main engine | `Space` (hold) | Large `BURN` button, right thumb (hold) |
| Stabilizer on / off | `S` | `STAB` button |
| Time warp | `W` (hold) | `WARP` button (hold) |
| Zoom out / in | `-` / `=` (hold) or wheel | Two-finger pinch |
| Next mission target | `Tab` | `NEXT` button |
| Targets menu & map | `T` | `MAP` button |
| Show star system | `V` (hold) | `SYS` button (hold) |
| Open station (landed / docked) | `Enter` | `DOCK` button |
| Pause, settings & controls help | `Esc` | `ESC` button |
| Start a new run (Run-End) | *None (button only)* | `NEW RUN` button |

**Optional additions (never required; flight assists start OFF and require purchase + toggle):**
- `B` — **Lander OS** Auto-Brake / Powered Landing Assist (outputs real RCS & throttle commands only; flame and puffs render normally).
- `O` — **Kepler OS** Circularize Assist (burns prograde/retrograde via real RCS & engine; also raises deep-space `W` warp ceiling from `4×` to `8×`).
- `A` — Re-enable Auto-View framing after manual zooming (also clickable via the `AUTO` HUD pill).
- `M` — Quick mute toggle (also in Pause menu and Title screen).
- `E` — Dismiss current radio dialogue line (also `SKIP` button and `Skip Dialogue` toggle in Pause).

---

## 4. Flight Model & Physics Numbers

### Coordinate System & Units
- `1 world unit = 1 m`. Screen space is north-up / world-up (`+X` right, `+Y` down; view never rotates).
- Turning **left** decreases heading angle (`ω < 0`, CCW on screen).
- Fixed physics timestep: **`FIXED_DT = 1/120 s` (`8.33 ms`)**, integrated with **4th-order Runge-Kutta (RK4)**. Frame deltas are clamped to `≤ 0.05 s`, guaranteeing identical flight speed from **30 fps to 240+ fps**.
- **Time warp** runs more fixed `1/120 s` substeps per real frame (`4×` default, `8×` in deep space > `480 m` altitude with Kepler OS) and returns instantly to `1×` on release. Controls apply identical force/torque per simulation second regardless of warp.

### Ephemeris & Smooth C¹ Blended Gravity
Planets, moons, stars, and binary pairs move on exact analytic Keplerian ellipses (`Newton-Raphson`, 6 iterations) with `G = 1` and `μ = g_surface · R²` so surface gravity and orbital speed are tuned directly:

- **Haven** (1.00 M reference): `R = 110 m`, `g = 22 m/s²`, `μ = 266,200`, `a = 1,220 m` (orbital speed `35.6 m/s`, period `215 s`). Low orbit at `70 m` altitude (`r = 180 m`) has `v = 38.5 m/s` and period `29.4 s`.
- **Cinder** (moon of Haven): `R = 40 m`, `g = 10 m/s²`, `μ = 16,000`, `a = 325 m`, `SOI = 96 m`.
- **Solis** (Sector 0 star): `R = 215 m`, `μ = 1,550,000`, heat zone `495 m`, solar scoop range `720 m`.
- **Opal** (gas giant): `R = 168 m`, `g = 36 m/s²`, `μ = 1,016,064`, rings `215–292 m`, **Sky-Dock** at `345 m`, icy moon **Rime** at `415 m`.

**Design Decision — Smooth Tidal/Patched Gravity:**
In analytic planet ephemerides, planets accelerate only toward their parent body, so naive full N-body summation inside a planet's low orbit adds phantom uniform drift from distant giants (which decayed low Haven orbits in `< 1` revolution during early testing). `computeGravity(system, x, y, t)` solves this cleanly and continuously:
- In interplanetary space (`r ≥ 1.15 · SOI`), ALL massive bodies pull simultaneously (enabling twin-star binary trajectories and natural slingshots).
- Deep inside a planet/moon's SOI (`r ≤ 0.65 · SOI`), non-dominant bodies smoothly fade via cubic Hermite `smoothstep` while the dominant body's own analytic orbital acceleration `a_dom(t)` smoothly blends in (`w: 0 → 1`).
- Result: low orbits around moving planets and moons are **rock-solid stable** (`alt [70.0, 70.0] m` over 2.1 orbits), while crossing `0.65–1.15 · SOI` produces smooth, exact slingshots and multi-body assists.

### Ship Control & Landing Tuning
| Parameter | Base Value | Notes |
|---|---|---|
| Dry mass / Fuel mass factor | `1.0` / `+0.0038` per fuel | Wet full ship = `1.38`; feels lighter as tanks burn |
| Main thrust force | `78` (`56.5 m/s²` full, `78 m/s²` empty) | Haven TWR `2.57–3.55` |
| Max fuel / Burn rate | `100` / `7.4 u/s` | ~`13.5 s` continuous full burn |
| Throttle ramp up / down | `2.35 /s` (~`0.43 s` to 100%) / `12.0 /s` | Short taps give crisp hover control |
| RCS angular accel / max spin | `4.9 rad/s²` / `3.1 rad/s` | Emergency cold-gas retains `62%` authority at 0 fuel |
| Stabilizer delay | `0.10 s` | Stops rotation smoothly after turn release |
| Pro/Retro PD hold | `kp = 10.5, kd = 5.4` | Active in current reference frame; hands damping back to stabilizer on release |
| Safe / Risky landing speed | `≤ 23 m/s` / `23–39 m/s` | Forgiving start; scales up with **Ceramic Rib** |
| Safe / Risky tilt angle | `≤ 28.6°` / `28.6°–51.5°` | Upright = radial surface normal |

### Moving-Body Takeoff Safety
While landed, the ship pins to the moving body's surface position and exact orbital velocity `(v_b)`. When `Space` is held, liftoff evaluates `(a_thrust + a_grav - a_body) · normal > 0.15`, immediately executes the first exact RK4 step from surface contact (zero teleport), and grants a `0.65 s` outward-only self-collision grace (cleared as soon as `alt > 8 m` or `v_rad < -0.8 m/s`). Verified across **64 launches (16 compass angles × 4 moving bodies including moon Cinder)** with **0 self-collisions**.

---

## 5. Guidance Systems & Screen Layout

- **Primary Guidance (solar-system frame):** Dashed/solid phosphor-cyan predicted coast curve derived from the exact shared RK4 integrator & `computeGravity()`, with time marks (`+5s, +10s, +20s, +40s, +70s, +110s, +160s`). Max error vs 120 Hz live flight over 20 s: **`0.034 m`** in orbit, **`0.080 m`** crossing Opal's SOI boundary.
- **Secondary Guidance (dominant-body frame):** Smooth hysteresis SOI selection (`enter < 0.96 · SOI`, `exit > 1.12 · SOI`) with animated `REF FRAME → X` transition banner. Transforms predicted states into the dominant body's moving frame to draw clean local ellipses, **AP/PE** diamonds, vertical/horizontal speeds, and `ORBIT / SUBORBITAL / ESCAPE` status.
- **Added Guidance Innovations:**
  - **Moving-Target CPA Caliper:** Shows the closest approach between the predicted path and the target's future position at `t_cpa` (`CPA 186 m · T+2.0s`).
  - **Suicide-Burn / Braking Countdown:** Real-time `BRAKE IN X.Xs` / `▲ BRAKE NOW` badge on landing trajectories, color-coded by Δv sufficiency.
  - **Transfer Lead Ghost:** Subtle dashed lead ring during interplanetary cruises.
  - **Impact Markers & Quiet Alarms:** Drawn on the *moving body's surface angle* with ETA, impact speed, and `SAFE` / `RISKY` / `FATAL` grading. Visual frame pulse and sonar ping trigger **only when imminent** (`η ≤ 13.5 s` or `η ≤ 1.9 · t_burn + 3.5 s` and non-safe).
  - **Mass Indicators:** Concentric gravity-well contours plus normalized mass readout (`1.00 M` = Haven, plus surface `g` on landable worlds).
  - **Label Decluttering:** Screen-space rectangle collision table prevents overlapping tags across desktop and narrow 390 px mobile portrait screens.
- **Screen Layout:** Top-left flight telemetry, top-center objective card, top-right system & menu buttons, bottom ship status bar, lower comms/dialogue strip, unobstructed middle viewport, bottom-edge thumb controls on mobile/touch, and a circular **Close-Up Attitude Inset** (live heading, prograde/retrograde rim markers, magnified main plume, exact RCS puffs, nearby horizon arc) fading in automatically whenever zoom makes ship length `< 12 px`.

---

## 6. Endless Universe Generation & Pacing

Every run gets a unique seed (`EV/KR/VX/SL/OR/AR/ZN/HX/PL/CY-XXXX-NN`). Sector `s` derives its own deterministic seed and scales gently (`scaleFactor = min(2.1, 1 + 0.22s)`), while **guaranteed moon/ring clearance envelopes** prevent planet/moon overlaps across every sector (`0` overlaps audited across Sectors 0–15).

**Star System Archetypes:**
- **Amber Reach** (Sector 0 & beyond): Balanced amber star and mild heat zone.
- **Twin Binary** (Sector 1+): Two stars orbiting a shared barycenter (`sep = 420·√scale`), creating dynamic twin-body gravity wells.
- **Blue Forge** (Sector 1+): Scorching blue giant (`1.75×` heat, strong radiation ring).
- **Shattered Belt** (Sector 1+): Twin dense orbiting asteroid debris fields.
- **Pulsar Drift** (Sector 2+): Rapidly spinning neutron star sweeping twin radiation beams—**physically occluded behind planets/moons** so pilots can hide in real eclipses!
- **Singularity Rim** (Sector 3+): Black hole with golden accretion disk, extreme slingshot gravity, high radiation, and maximum contract payouts.

**How Larger Outer Systems Stay Fast & Fun:**
1. **Transit Boost Rings** (1–4 orbiting golden accelerator hoops per system adding `+62` to `+140+ m/s` real Δv along flight direction).
2. **Gas Giant Slingshots** (unpowered close flybys past periapsis gain real orbital velocity + bonus credits!).
3. **Thruster & Warp Upgrades** (`Kestrel Bell` up to `+75%` thrust, `Kepler OS` raising deep-space warp to `8×`).

---

## 7. Missions, Upgrades, Economy & Difficulty

**Mission Types:** `LAND` / `DELIVERY`, `SURVEY` (flyby scan ring), `SALVAGE` (orbital rendezvous hold), `DEEP DIVE` (star corona skim), `SLINGSHOT` (unpowered gravity assist), and `JUMP GATE` (sector progression).
- Rewards scale strictly with **distance, gravity/hazard risk, and sector depth** — never with installed ship upgrades. Revisiting easier regimes feels genuinely empowered; pushing deeper sectors restores real challenge.
- Fuel costs `$1.25 / unit`; hull repair costs `$1.60 / unit`. Starting wallet is `$120`.

**Upgrades (all visibly rendered on the ship; sellable for 70% refund):**

| Upgrade | Max Tier | Tier Costs | Effect & Unlocked Capability |
|---|---|---|---|
| **Kestrel Bell** (`thruster`) | 3 | `$180 / $390 / $760` | `+24% / +48% / +75%` thrust, better efficiency, wider bell. Conquers high-G worlds. |
| **Pannier Casks** (`fuelTank`) | 3 | `$160 / $340 / $680` | `140 / 185 / 235` fuel (slight dry/wet mass tradeoff), external side tanks. |
| **Ceramic Rib** (`hull`) | 3 | `$170 / $360 / $720` | `135 / 170 / 210` hull & `+22% / +45% / +70%` safe landing speed + tilt margin. |
| **Aegis Foil** (`shield`) | 3 | `$220 / $460 / $880` | `38% / 64% / 82%` heat & radiation resist + faster cooling. Opens Blue Giants/Pulsars/Black Holes. |
| **Vernier Pack** (`rcs`) | 2 | `$140 / $320` | `+38% / +75%` turn authority, lower cold-gas drain. |
| **Corona Siphon** (`scoop`) | 2 | `$260 / $560` | Passive solar fuel trickle (turbocharged close to stars). |
| **Lander OS** (`landerOs`) | 1 | `$240` | Unlocks optional `[B]` Auto-Brake physics autopilot (OFF by default). |
| **Kepler OS** (`keplerOs`) | 1 | `$310` | Unlocks optional `[O]` Circularize physics autopilot & `8×` deep-space warp. |

---

## 8. Story, Cast & Audio

Four concise, witty, **100% skippable** radio characters deliver one-line flavor on contracts and events low on screen: **MIRA-7** (Guild Dispatcher), **CAPT. BORIS** (Veteran Pilot), **DR. VEX** (Xenogeologist), and **THE BROKER** (Jump-Gate Operator). Dialogue can be dismissed line-by-line (`SKIP` / `E`) or disabled permanently in Pause (`Skip Dialogue / Story`).

All audio is synthesized via Web Audio (`src/audio.js`) with zero external files: archetype-reactive ambient space drone, throttle-scaled filtered engine rumble, RCS air puffs, clicks, toggles, reference chimes, slingshot chords, boost swooshes, imminent warning sonar pings, touchdown/crash effects, and mission arpeggios. Mute state persists in `localStorage` (`escape_v_muted`).

---

## 9. Verification Summary

- **`tests/physics_test.mjs`:**
  - 64/64 moving-body takeoffs across 16 compass angles on Haven, Cinder, Vesta, and Kite (`0` self-collisions).
  - Trajectory predictor vs 120 Hz RK4 coasting over 20 s: `0.0339 m` max error (and `0.080 m` crossing Opal's SOI boundary).
  - Low Haven orbit stability over 2.1 full revolutions (`61.8 s`): altitude held `[70.0, 70.0] m`.
  - Time-warp invariance (`1×` vs `4×` step batching identical to `1e-9`).
  - Turn CCW, stabilizer ON/OFF, prograde/retrograde release damping, landing safety grading, upgrade refunds, pulsar shadow occlusion, and procedural sector `0–15` generation & orbital clearance (`0` overlaps).
- **`tests/playtest.mjs` (headless Chromium `google-chrome`):**
  - Verified at **`1920 × 1080` desktop** (served from `/nested/sub/index.html` to prove folder portability) and **`390 × 844` mobile portrait (3× DPR, touch enabled)** with `0` console/page errors.
  - Verified all baseline controls, Station modal, Target Map modal (true circular aspect ratio on mobile), Pause/Help/Mute, close-up Attitude Inset, and Run-End button-only restart (confirming `Enter`, `Space`, `R`, `Escape`, `N` do not restart).
