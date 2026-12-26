# Escape-V — Game Design Document

Version 1.0. Entry point: `index.html` (single self-contained file; no backend, no external assets). Source lives in `src/` and is bundled by `node build.mjs`.

## 1. Overview

**Escape-V** is a calm, retro-technical 2D space roguelike about a small rocket, a loud sun, and a signal pointing outward. The player starts on Haven Spacedock in the Vela Reach system, flies milk runs between moons and planets, refits the rocket at stations, and follows the "V-signal" through an endless chain of procedurally generated star systems. A run ends when the hull reaches zero; the score is the lifetime total of mission rewards, including money already spent, and the best score is saved in `localStorage`.

The design goals, in order:

1. **Gravity is the game.** Orbits, slingshots, moving targets and moving landing pads matter every flight. The predictor is exact, so a coasting ship follows the drawn path.
2. **Playable without help, without waiting.** The first mission is a short hop to the moon overhead. Home-system orbits are 35–260 s, so bodies visibly move at normal speed and a direct flight takes seconds, not minutes. Time warp exists to hurry long transfers, not to make the game playable.
3. **Every upgrade is felt.** Engine, tank, plating, shielding, warp coil, landing computer and scanner each change what the player can do or where they can go. Difficulty is a property of where you fly, never of the ship.

The visual language is dark teal/navy, warm cream/amber for the ship and HUD accents, cyan for system guidance, amber for body-relative guidance, green/amber/coral for safe/risky/fatal. Fonts are system sans-serif condensed headings and system monospace readouts; no web fonts or network requests are used.

## 2. Controls

Baseline controls are always available and always mean the same thing:

| Action | Keyboard | Touch |
|---|---|---|
| Turn left / right | `←` / `→` (hold) | `LEFT` / `RIGHT` buttons, left thumb (hold) |
| Point prograde / retrograde | `↑` / `↓` (hold) | `PRO` / `RETRO` buttons (hold) |
| Main engine | `Space` (hold) | Large `THRUST` button, right thumb (hold) |
| Stabilizer on / off | `S` | `STAB` utility button |
| Time warp | `W` (hold) | `WARP` utility button (hold) |
| Zoom out / in | `-` / `=` (hold), or mouse wheel | Two-finger pinch on the flight view |
| Next mission target | `Tab` | `NEXT` utility button |
| Targets menu and map | `T` | `MAP` utility button |
| Show star system | `V` (hold) | `SYS` utility button (hold) |
| Open station when landed | `Enter` | `DOCK` utility button |
| Pause, settings, help | `Esc` | `MENU` utility button |

Added keys, all optional:

- `L` toggles the Landing Computer once bought (and the matching `LAND` touch button appears).
- `0` resets manual zoom bias.
- Overlay buttons are ordinary buttons, so native Tab/Enter activation works in menus.

Touch controls sit in a deck along the bottom edge: a utility row of 8 slots (the `LAND` slot is hidden until bought), two 66 px turn buttons on the left, two 56 px orbit buttons in the centre, and a 90 px engine button on the right. Utility buttons are 44 px tall; all holds use pointer capture and work with simultaneous fingers. In short landscape (≤560 px height) the deck compresses to 118 px and 54/46/74 px main buttons. Synthetic clicks after a touch press are swallowed for 420 ms so an overlay opened on pointer-down cannot be activated by the ghost click.

## 3. Flight Model and Physics

### 3.1 Units and integration

World distances are kilometres (HUD shows km), speed km/s, acceleration km/s², time seconds. Fixed simulation step **H = 1/60 s**. The render loop accumulates real time and consumes fixed ticks, so the game runs at the same speed from 30 to 240 fps. Deterministic debug/test hooks can drive the same fixed tick.

Each fixed tick advances one tick normally, or `w = 6/10/15` simulation ticks while time warp is held (see 3.2). Within each simulation tick the ship is integrated with **velocity Verlet**:

```
a0 = gravity(position, t)
v_half = v + a0 * H/2
x' = x + v_half * H
a1 = gravity(x', t + H)
v' = v_half + a1 * H/2
```

The ship's gravity is **patched-conic** (section 3.6): it has one local primary body at a time. Inside a planet's or moon's sphere of influence the ship feels that body's two-body pull plus the primary's own frame acceleration; outside all planetary SOIs it feels the star(s). With the primary's frame acceleration included, motion relative to the primary is exactly `r̈ = −μ r/r³`; with tiny softening `(max(0.45, R*0.025))²` on the local body. Body positions and velocities come from closed-form Kepler orbits. Because the predictor uses the same primary-selection rule, the same order of operations and the same `H`, a coasting ship matches the predicted trajectory to floating-point precision (measured end-point error over 1800 ticks in test: 0, including across SOI transitions).

### 3.2 Time warp and controls

Holding `W` runs each fixed real tick as `w` fixed simulation ticks of `H` seconds each, so universe time advances 6× (or 10×/15× with Warp Coil). Controls do **not** scale with warp:

- Each substep uses `rdt = H / w` for real-time control effects: RCS angular acceleration, attitude integration, throttle spool-up/down, fuel burn and engine Δv.
- `sdt = H` for simulated effects: body motion, gravity, position integration, hazards, mission timers and deadlines.

Over one real tick, the ship receives exactly the normal Δv and normal angular impulse, burns the normal fuel, and turns at the normal rate; the universe simply advances `w` ticks. In a test of 60 real ticks with the engine held: normal vs warp fuel burn and Δv matched within ~1% (substep rounding), turn angle 1.576 vs 1.554 rad, tick rate 60.8/s normal vs 359.6/s at ×6. Warp also accelerates mission clocks, express deadlines, heat, radiation and orbital motion, because those are universe time.

### 3.3 Attitude, RCS, stabilizer

- RCS authority: **3.1 rad/s²**, both for manual turns and the stabilizer. No artificial angular-speed cap; angular momentum persists.
- Turning left (`←`, touch `LEFT`) is counter-clockwise on screen (`+heading`), right is clockwise.
- **Stabilizer** starts ON. After a turn key is released it waits **0.18 s**, then fires counter-torque at full RCS authority until angular velocity reaches zero (it never picks an absolute direction). If turned off, the ship keeps rotating. Turning it back on while spinning stops the spin after the same delay.
- **Prograde / retrograde** hold: while either is held, a PD controller uses real RCS torque (Kp 8.2, Kd 5.2, capped at 3.1 rad/s²) to point along or against the ship's velocity **relative to the dominant body**. If relative speed < 0.35 km/s there is no meaningful direction, so it holds heading and damps rotation. Releasing returns to stabilizer behaviour after a short delay. Manual turn keys take priority over prograde/retrograde.
- Visual RCS plumes are drawn at the physically correct diagonal corners: a left/CCW torque vents at the nose-right and tail-left nozzles, and right/CW uses the opposite pair. Plume length scales with torque demand; when the stabilizer coasts no plume is drawn, and counter-thrust is visible.

### 3.4 Main engine, fuel and throttle

- Thrust: `A(L) = 34 × (1 + 0.18 L)` km/s², `L = 0..4` → 34.0 to 58.5 km/s².
- Full-throttle fuel burn: `B(L) = 6.2 × (1 + 0.08 L)` units/s → 6.2 to 8.2 units/s. Base tank 100 units, +35 per Extended Tank level (max 240).
- Manual throttle builds from 0 to 1 over 0.70 s while `Space` is held and **cuts to zero immediately on release** (power stops on release). The Landing Computer, when active, eases its own throttle down over 0.45 s. Thrust applies along heading; fuel burn follows throttle. At zero fuel the engine cuts out; RCS and stabilizer still work (cold-gas attitude jets).
- Engine plume is anchored to the tail nozzle, longer/wider with throttle, with a white-hot core and warm outer plume, drawn with additive blending. It is visible at every zoom; at very small zoom the ship is kept at a minimum visual scale and the inset gives full detail.

### 3.5 Lift-off and landing

**Lift-off.** While landed, holding the engine immediately releases the pad and applies an outward kick of **7.0 km/s**, raises throttle to at least 0.35 and inherits the moving body's exact velocity. The ship starts 0.45 km above the contact radius, with a lift-off guard that ignores that body's collision while the gap is below 8 km and radial relative velocity is positive (plus 0.3 s). This makes take-off reliable from every side of a moving body; once clear, normal collision applies, and a quick tap that falls back is treated as a normal gentle landing. Tested from 16 angles on each of four moving bodies across orbital phases: 64/64 successful lift-offs, no hull loss. RCS attitude is clamped upright on the pad; turning becomes available on lift-off. The engine spools from the moment of hold, so simply holding `Space` lifts off without another key.

**Touchdown.** Contact uses a swept segment vs. sphere test against every body at radius `R + 4.4 km` (ship visual length 11 km, engine nozzle at the tail). On contact:

- `vIn` = inward velocity relative to the body, `vTan` = tangential speed, `tilt` = angle between ship heading and the outward surface normal.
- Safe thresholds scale with body radius: `safeSpeed = 18 + 0.11 × clamp(R, 10, 90)` km/s (Haven 23.9, Kestrel 20.0); `safeTan = 0.52 × safeSpeed`; `fatalSpeed = 1.75 × safeSpeed`; `fatalTan = 1.35 × safeSpeed`; safe tilt 28°, fatal tilt 68°.
- **SAFE**: `vIn ≤ safeSpeed`, `vTan ≤ safeTan`, `tilt ≤ 28°` and a landable, hazard-compatible body. No damage.
- **RISKY**: inside fatal limits but above safe limits. Damage is `round(6 + 62·eSpeed + 18·eTan + 16·eTilt)`, where each `e` is the normalised excess over the safe limit up to the fatal limit. If that damage would equal or exceed current hull, the result is **FATAL** instead, so the preview always matches the outcome. A surviving rough landing costs hull and snaps the ship upright onto the surface.
- **FATAL**: speed/tangential/tilt past fatal limits, non-landable body (star, gas/ice giant, black hole horizon), or a hazard world whose required shielding is missing. The run ends immediately.

The same `classifyLanding()` function is used by the trajectory predictor and by the real contact handler; tests on safe, risky-speed, risky-tilt, fatal-tilt and fatal-speed approaches produced identical preview and actual results (safe 0 damage, risky −26 and −8 hull, fatal deaths). At touchdown the ship is anchored to the moving surface and stays there as the body orbits. The surface is treated as non-rotating for landing/physics (the texture turns visually only).

### 3.6 Dominant body, spheres of influence and patched-conic gravity

A distant star's raw acceleration would outvote the small moon you are landing on, even though both are in free-fall together. We therefore use a patched-conic hierarchy for both guidance and gravity:

- **Moon SOI:** `min(0.62 × a_moon, 0.42 × (a_moon − R_parent))` — e.g. Kestrel 52.9 km, Thal 74.8 km. The `a − R_parent` term keeps a moon's domain clear of its planet's surface and low orbits; the `0.62a` term caps it. Every moon's SOI is at least about 3× its own radius (≈1.9× its surface contact radius R+4.4), so a 2R orbit and a landing approach always fit inside.
- **Planet SOI:** `max(6 R, 0.30 × a_planet)` — e.g. Cinder 168 km, Haven 324 km, Ochre 492 km, Borealis 444 km. This contains the planet plus the whole SOI of its (at most one) moon.
- **Star domain:** everything outside planetary SOIs. In a binary, both stars pull directly.
- **Selection:** if inside any moon SOI, that moon dominates; else the planet with strongest local μ/r² among planet SOIs containing the ship; else the star with strongest μ/r². A 1.06 margin on the previous body gives hysteresis at boundaries. Landed ships use their landing body. The same function supplies the gravity primary at the start of each physics step.
- **Ship acceleration:** inside body X's SOI, `a_ship = −μ_X (r_ship − r_X)/|r_ship − r_X|³ + a_frame(X)`, where `a_frame` is the inertial acceleration of X's analytic orbit: `−μ_central r/r³` for a planet, and `a_frame(parent) − μ_parent ρ/|ρ|³` for a moon. This cancels the primary's own orbital acceleration and gives exact, stable Kepler orbits relative to every body, while SOI transitions, moving primaries, star fields and flybys still produce real slingshots, escape trajectories and interplanetary transfers. A 0.42 moon SOI and one moon per planet guarantee that moon and planet domains do not fight.
- A dominant-body change flashes the flight console, updates its reference chip immediately, rebuilds guidance, and shows a short `INFLUENCE · NAME` toast.

## 4. Guidance

### 4.1 Trajectory predictor

Every `updatePrediction` rebuild copies the ship's current state and integrates **240 s** of pure coasting (no thrust, no RCS) with the exact live integrator and analytic future body positions. It stops at the first swept-sphere body contact. It is recomputed at most every 50 ms real while thrusting, 85 ms while warping, and 110 ms while coasting, plus immediately after touchdown, SOI changes, target changes or jump. The drawn path prepends the current ship position and drops already-passed samples, so the line never jumps backwards.

Output: sampled world points (every 5 ticks), time marks at +10, +30, +60, +120, +180 s, the impact record, secondary relative points, and the closest approach to the current target. The primary path is cyan and uses system-barycentre coordinates. The secondary path is dashed amber, built from the same future positions expressed relative to the dominant body and drawn anchored to that body's current position (so it shows the orbit/landing shape around a moving moon or planet). Both paths stop at the same impact point.

### 4.2 Impact preview and warnings

The predictor marks where the coast line meets the first body: ring + inward chevron on the surface, label with time-to-impact, impact speed, body name and safety class (`SAFE LANDING`, `RISKY −N HULL`, `FATAL` / `SURFACE TOO HOT`, etc.). A soft dashed connector appears when useful. Predicted tilt accounts for the stabilizer's future stopping motion (delay + constant counter-torque). The warning only becomes an alarm inside **TTI ≤ 5.0 s**: the top alert turns green for safe touchdown, amber/pulsing for risky, red/pulsing for fatal, and a warning chirp plays once as the threshold is crossed. Far-away predicted impacts remain calm markers and never trigger alarms. Bodies not on the coast line get no alarm at all.

### 4.3 Secondary console (body-relative guidance)

The left `FLIGHT CONSOLE` shows relative to dominant:

- Dominant name, mass `M`, relative speed, and radial/tangential components (`↓/↑ descent · → drift`).
- Two-body orbital state from relative position/velocity: bound `Pe … · Ap …`, escape `ESCAPE · Pe …`, or `ON SURFACE`.
- Landing row `SAFE`, `RISKY −n`, `FATAL`, `NO CONTACT`, `NO SURFACE`, or `LANDED`, with reason/ETA.
- Three mini-bars — DESCENT, DRIFT, TILT — showing the predicted contact values (or current motion when there is no contact predicted) against each safe limit, with a white tick marking the safe limit. Green is safe, amber risky, red fatal.
- A trajectory/contact note: `TOUCHDOWN NOMINAL`, `IMPACT SPEED TOO HIGH`, `EST. DAMAGE −N HULL`, `COAST PATH CLEAR — ORBIT`, `COAST HITS <body>`, `ENTER — <station>`, etc.

When there is no contact with the dominant body but the coast line will hit another body, the note names that body and its verdict; that other body's marker carries the full impact preview.

### 4.4 Target, mass, added guidance

- The current target always has a reticle and label with name, mass (if a body), distance to surface, and closing/receding speed. Off-screen, it becomes a direction arrow with a compact 3-line label (name; mass and distance; closing speed) at the edge of the flight area. Target changes show a toast, the top objective updates, the marker re-targets and the camera glides.
- The Nav Map lists every body's mass (`M` in μ units), services/offerings, hazards, lock requirements, distance and mission tags. World body labels also show `M` when they fit; labels are decluttered against HUD panels and the target/impact labels. The target label itself includes mass, so every visible body's mass can be read without opening a menu.
- **Secondary predicted path:** the amber relative coast line (4.1).
- **Closest-approach ghost:** the predictor reports the closest predicted target miss and ETA. A dashed ghost target ring, ghost ship point and short connector appear when the closest pass is >0.75 s away and not an actual hit; objective also shows `COAST · <miss> MISS @ +Ns` or `COAST · INTERCEPT @ +Ns`.
- **Primary path time marks** (+10/+30/+60/+120/+180 s) count relative to now and refresh with each rebuild.
- **Reference-change notification:** SOI change flash/toast; target-change toast; objective ownership tag (`MAIN OBJECTIVE`, `SIDE CONTRACT`, `NAV TARGET`).
- **Objective foot:** scan percentage, express countdown, rescue step, jump destination or land instruction.
- **Landing Computer** (bought upgrade, off by default): chooses the nearest accessible landable body with surface gap ≤ `max(240, 2.6 R)` and commands the real RCS and engine. It computes a gentle vertical descent velocity (`17 km/s` far, easing down to ~3.2 km/s near touchdown), tilts the ship so thrust cancels gravity and nulls relative velocity, blends upright near the surface, and opens throttle only when aligned. It uses the same throttle spool, fuel burn, RCS torque and physics — no direct state changes. Toggled by `L` / `LAND`; automatically switched off on lift-off and if fuel is exhausted. Tested from 160 km above Kestrel from 4 starting headings: all landed safely with 100 hull, ~93 fuel left (≈7 units used) and took ~11–12 s.

### 4.5 HUD readouts (always visible while flying)

Flight panel (top-left): speed relative to dominant, altitude above nearest surface, nearest body + gap, zoom, heliocentric speed, time warp, current system. Wallet (top-right): credits, score, best. Objective (top-centre). Condition strip (bottom): hull, fuel, engine power %, stabilizer state, warp state, active heat/rad/assist chips. The secondary console completes the body-relative data. At low fuel (<25% max) a one-time tip mentions refuelling and Emergency Tow.

## 5. Camera and View

- The camera never rotates. It smoothly interpolates pan (`rate 5/s`, title 1.5/s) and log-zoom (`3.2/s`, system view 3.0/s).
- **Automatic view:** frames ship + current target inside a rect that excludes the top HUD, left consoles, and condition strip. `fitZoom` is the zoom that fits both; manual zoom is a persistent log2 bias `2^bias` applied to it. When the player zooms in past the fit, the camera slides from the midpoint to the ship so the ship remains visible; when zoomed out it keeps both in view. Max zoom 7.5 px/km; min zoom fits the whole star system.
- **Close view:** when landed, the camera holds a close composition (~5.2 px/km desktop, 5.6 mobile) with the ship slightly above centre and the curved surface below (60% width on mobile so off-screen target arrows do not cover the ship). When a coast-line impact is within 10 s, it frames the ship and predicted contact point close. When hovering below 22 km over a landable body at <90 km/s, it frames ship + nearby ground.
- **Star system view:** holding `V` fills the safe flight rect with the whole system (star/gates included) and ignores manual zoom bias until released.
- **Zoom input:** `-`/`=` change bias at 1.45 log2/s; wheel 0.0018 per pixel; pinch log-ratio ×1.35; all clamped by achievable range so reversing direction responds immediately. All changes are smoothed; `0` resets bias.
- **Ship always in view:** besides target framing, a per-frame guard nudges the smoothed camera just enough to keep the ship ≥30 px inside the viewport even during a rapid target switch from a 5× zoom-in (verified).
- **Close-view inset:** fades in whenever `zoom × 11 km < 31 px` (fade rate 7/s). It is a 162 px desktop / 96 px portrait / 74 px short-landscape panel positioned clear of HUD: dark glass, ship drawn with real scale, true heading with compass bearing (`HDG 032`), dashed heading ray, cyan relative velocity arrow, engine plume and RCS puffs in real time, and nearby bodies at true relative geometry (textures/clipped discs). If the actual dominant surface lies outside the tiny inset but is within 95 km, a contextual curved horizon is drawn scaled by altitude. Inset visible in system view and whenever zoomed far out.
- **Target outside view:** edge arrow at the boundary of the safe flight area.
- All zoom changes smooth; reference changes are flagged by toasts/flashes rather than teleports (only interstellar jump uses a deliberate fold-flash transition).

## 6. Universe Model and Generation

### 6.1 Body motion

Every gravitating body follows an analytic Kepler ellipse around its parent (system barycentre for stars/planets, parent planet for moons). For `e ≤ 0.11` the eccentric anomaly is evaluated with the 3rd-order equation-of-centres series (`E = M + e sin M + ½e² sin 2M + ⅛e³(3 sin 3M − sin M)`), accurate to far below a pixel and much cheaper than Newton iteration. Positions/velocities are pure functions of time. `bodyStatesAt(sys, t)` caches one timestamp. This makes prediction exact, keeps body orbits stable forever, and means adding large planets costs no simulation time. Binary stars share a relative orbit about the barycentre with opposite phases, split by mass ratio. Moons add their parent's state. Surfaces do not rotate physically. The ship moves under patched-conic gravity (3.6): stable two-body conics inside each SOI, plus a real star field and moving-primaries for transfers and slingshots. Tested circular orbits at 1.6R, 2R and 2.5R around Kestrel and Haven, at 2.2R around Cinder, Thal and Borealis, and at 1.9R/2R around planets and moons in generated systems all held their altitude to within a fraction of a km over 60–90 s.

Central μ, planet/moon μ, masses displayed = μ (in `M` units), and radii are tuned for a small, fast arcade solar system: orbital speeds are tens of km/s, while the base engine provides 34 km/s², so burns are decisive and planetary flybys visibly bend paths.

### 6.2 Home system — Vela Reach (index 0)

| Body | Type | Orbit a (km), e | R (km) | μ (M) | Services |
|---|---|---|---|---|---|
| Vela | Yellow dwarf star | centre | 108 | 1.90e6 | none; heat boundary 253.8 km |
| Cinder | Barren rock world | 390, 0.035 | 28 | 7.21e3 | Landing, fuel, repair (×1.35) |
| Haven | Ocean world | 760, 0.015 | 54 | 3.65e4 | **Haven Spacedock**: fuel, repair, refit (×1.00), primary pad |
| Kestrel | Rocky moon of Haven | 180, 0.02 | 18 | 1.81e3 | Landing, fuel, repair (×1.25) |
| Ochre | Ringed gas giant | 1120, 0.022 | 82 | 7.40e4 | No landing; home has no radiation belt |
| Thal | Ice moon of Ochre | 260, 0.025 | 24 | 3.34e3 | Landing, fuel, repair (×1.30) |
| Borealis | Ice world | 1480, 0.055 | 40 | 1.68e4 | **Borealis Waystation**: fuel, repair, refit (×1.15) |

Plus an outer-rim debris belt (13 pieces, radii 1600–1685 km), one hidden scanner signal at a=1035 km worth 128 CR, outer gate at 1800 km, view radius 1990 km. The ship starts on Haven at surface angle 2.6 rad, with Kestrel initially almost directly overhead (~99 km above the pad; its SOI dominates from about 30 km altitude downward). Orbits: Cinder 35.1 s, Haven 95.5 s, Kestrel 79.5 s, Ochre 170.8 s, Thal 96.9 s, Borealis 259.6 s. Moons are spaced so their SOIs (Kestrel 52.9 km, Thal 74.8 km) never overlap each other or their planet's surface/low orbit zone. Planet SOIs: Haven 324 km, Ochre 492 km, Cinder 168 km, Borealis 444 km.

### 6.3 Outer systems (index ≥ 1)

Deterministic from `(run seed, index)`:

- `tier = min(index, 12)`, `scale = 1 + 0.055 × min(index, 10)` (1.00 → 1.55).
- **Names:** unique mixed-radix selection from 34 prefixes × 16 suffixes for the first 544 outer systems, then sector-numbered. Every run uses different layouts because seeds include the run seed; names are tied to system index so gates and maps are consistent within a run.
- **Star:** weighted type table by index: early systems orange/red/yellow; mid white/blue/binary; from index 6 blue/white/neutron/binary; deep systems black hole/neutron/blue/binary/white. Base values (μ scaled by `scale²`, radius by `√scale`, with 0.94–1.06 jitter):
  - Yellow: R108, μ1.90e6, heat ×2.35, intensity 1.0
  - Orange: R94, μ1.65e6, ×2.20, 0.9
  - Red: R78, μ1.25e6, ×2.10, 0.8
  - White: R72, μ2.25e6, ×2.45, 1.2
  - Blue giant: R122, μ3.05e6, ×2.85, 1.6
  - Neutron star: R13, μ2.60e6, ×6.5, 1.7, plus pulsar-wind radiation belt
  - Black hole: R30, μ3.30e6, no heat, accretion-disk rendering, photon-ring collision = fatal, plus accretion-glare radiation belt
  - Binary: two stars separated by 128·scale km, total μ = 1.90e6·scale²·(1.0–1.2), mass split 0.54–0.64, radii derived from yellow/orange/white/red types ×0.72/0.66, heat ×0.85, opposite circular phases about the barycentre.
- **Planets:** 4 usually, or 3 with 35% chance. Orbits use factors `[0.44, 0.63, 0.82, 1.0]` (3 planets: `[0.52, 0.76, 1.0]`) × 1500·scale km, giving gaps of at least ~270·scale km; eccentricity 0.005–0.055 + 0.0015·tier (capped 0.11). The outermost planet is always a gas or ice giant; at most one giant, and a system always ends up with at least three landable solid planets (a 3-planet system's giant is converted to an ice world). Radius = archetype range × `scale^0.45` × 0.92–1.08; surface gravity = archetype g (+0.06·tier), μ = gR².
- **Archetypes (base radius km):** rock 18–30, ocean 26–38, desert 20–32, ice 18–30, lava 18–30 (heat hazard), toxic 22–34 (possible rad hazard), scorched 18–30 (possible heat), gas giant 32–42, ice giant 26–36. Compact planets leave room for moons and close orbits; the star and gas giants still dominate visually. Styles/colours are procedural; textures are generated once per body and cached in a WeakMap (384×384). Rings appear on many giants.
- **Moons:** every giant gets one moon at 3.05–3.3 R; solid worlds with R > 25·scale^0.45 have a 40% chance of one moon at 3.0–3.25 R. Moon eccentricity is kept to 0–0.012. Moons are always landable, radius 12–25 km ×scale^0.35 ×0.9–1.1 capped at 0.28 × parent radius, g 4.8–7.4; late systems can give a moon a level-I hazard (small chance). One moon per planet means its SOI (about 0.70–0.97 planet radii) sits well inside the planet's SOI and never overlaps another moon's domain, while still leaving a 2–3 moon-radius orbit zone.
- **Services:** the best safe solid planet is the primary station (refit bay, ×0.95–1.05, gold map dot). Every other landable body gets an automated pad (fuel + repairs; ×1.20–1.55; 22% of safe ones also get a refit bay). 12% of safe moons get refit bays. Every landable body has fuel and repair; not every planet has upgrades.
- **Hazards:** from index 3 there is at least one hazard planet; from index 7 at least two; from index 6 at least one hazard is level II. Built-in hazard chances rise with tier (lava always, scorched/toxic 35–40% from index 2, late ice/rock 18% for level-II rad, plus a general index/tier chance). Hazard worlds keep their pads but cannot be landed on safely without the matching Thermal Plating (heat) or Rad Shielding (rad) level I/II; preview says `SURFACE TOO HOT` / `RADIATION FATAL` and map shows `LOCKED · THERMAL I` etc. Primary station is always hazard-free. Also level-I/II hazard guarantees are applied after archetype rolls so outer systems always offer a shielding goal.
- **Radiation belts:** neutron/black-hole systems always have a central belt `r0 = R×2.6 / 2.1`, `r1 = R×9 / 7.5`, strength `8 + 1.5·tier`; from tier 2 gas giants have a chance of a belt at 4.4–5.3 R, strength `5 + 1.2·tier`. No moon sits inside a giant belt (outer moon orbit + SOI ends at 4.27 R).
- **Debris:** a field around the gas giant at 4.4–4.9 R (16 + 2·tier pieces, capped 40) when a moon exists (or 2.1–3.0 R otherwise); plus a sparse barycentre belt near the rim (10 + 2·tier pieces) for tier ≥ 3 or when no field exists. Home has a 13-piece rim belt. Positions follow circular Kepler motion, rendered as rotating rock chips; collisions remove the chip and hurt the ship.
- **Derelict signals:** 1 (2 from index 6) drifting scanner contacts on circular orbits at 0.58/0.82 × outer orbit radius, worth 70 + 32·index + 20–90 CR (rounded to 5), with names like "Derelict Moth-Eaten".
- **Gates and extent:** outer extent includes eccentric orbits, moons and radii; gate radius = extent + 250·scale, rounded up to 10 km; outer gate at a deterministic angle, inner gate roughly opposite. View radius = gate radius + 170. Gates are non-gravitating ring targets at gate radius. Passing within 30 km of a gate while it is the current target folds to the adjacent system; passing without targeting shows `GATE LOCKED · SELECT A DESTINATION IN THE NAV MAP`. Arrival places the ship 76 km inside the destination's inbound gate with 34 km/s inward velocity and a 120-tick cooldown.
- **System cache:** up to 8 generated systems are retained; revisited names/reseeds are deterministic. Claimed derelicts are remembered globally for the run, so salvage cannot be farmed. Station offer boards and visit counters live in the cached system.

### 6.4 Endless difficulty and pacing

Difficulty comes from the system index (hotter stars/black holes/neutron stars, more radiation belts and debris, guaranteed hazard worlds, and level-II shielding requirements), never from ship upgrades. Systems grow to 1.55× scale by system 11, which makes transfers longer; the Warp Coil (×10/×15), engine upgrades and route planning keep that fun. Hazard worlds, salvage and side contracts make the outer systems more interesting. Mission rewards and jump bounties rise with index and tier. Names continue indefinitely (sector-numbered beyond 544 outer systems).

## 7. Missions and Contract Flow

### 7.1 Main chain

Every system visit has a chain of **three local main missions followed by a jump mission** to the next system. On arrival/relaunch/new run a fresh chain starts. Home's first visit uses a fixed tutorial chain:

1. **Cold Start** — deliver: lift off and land on Kestrel. About 100 km from the pad. Reward 220.
2. **Sunspot Survey** — survey Cinder: hold within `R + 96 km` for 5 s. Reward 260.
3. **Parts for Thal** — deliver: land on Thal, moon of Ochre. Reward 360.
4. **Follow the V-Signal** — jump: pass through the Outer Gate to system 2. Reward `(260 + 95·tier + 85·index)·(1 + 0.10·index)`, rounded to 5 (260 at home).

On returning to home after leaving, procedural local missions replace the tutorial. A main mission is always active and normally becomes the target immediately. If the player selected another target, completing a main contract still assigns the next one without stealing the selection (unless the completed mission was the target, in which case the new main becomes the target).

Procedural local kinds (weighted picks, falling through if targets are unavailable):

- **Deliver** — land on a pad world. Target prefers accessible pads distinct from the current body and scores closer/farther targets randomly (more reward for farther); landing completes it.
- **Survey** — hold within `R + 96 km` (landable) or `R + 155 km` (giant) of a non-star body for 5 s; progress accumulates while inside the radius and is displayed in the objective.
- **Express** — deliver with a deadline in simulation time. `timeLimit = round5(clamp(55 + centerDist/(16·√scale) + 10·localCount, 70, 270))`. If the deadline passes before touchdown, the contract expires, the local chain advances and a new main is assigned (`Window closed` quip). Main express deadlines start on assignment.
- **Rescue** — two steps: reach within `R + 68 km` of a stranded surveyor near a body, then land at the return pad (normally the primary station or the station that offered it). Target changes to the return pad on pickup with a toast and marker update.

Weights: local #0 = deliver×3, survey, express; local #1 = survey×2, express×2, deliver, rescue; local #2 = rescue×3, express, survey, deliver. Main titles and descriptions are drawn from small banks; side titles use the side bank plus the target name.

**Reward formulas** (d = centre distance at generation clamped 60–5200 km, tier = min(index,12)):

| Kind | Base reward (before rounding to 5 CR) |
|---|---|
| Survey | `(55 + 0.18d + 26·tier) × (1 + 0.22·index)` |
| Deliver | `(70 + 0.22d + 30·tier) × (1 + 0.22·index)` |
| Express | `(95 + 0.27d + 36·tier) × (1 + 0.22·index)` |
| Rescue | `(85 + 0.25d + 34·tier) × (1 + 0.22·index)` using `0.55 × (pickup distance + return distance)` as d |
| Jump | `(260 + 95·tier + 85·index) × (1 + 0.10·index)` |

Side contracts multiply the local base by **0.72** (minimum 20–30 CR depending on kind). Delivering/surveying/rescuing completes a contract even if it was not the selected target; only completing the selected target auto-switches to the next mission.

**Jump missions** target the Outer Gate; the destination system name is on the marker, objective and map. Completion (and reward) is granted when the arrival transition lands in that destination system. Jumping elsewhere, or jumping while holding local contracts, cancels local main/side work (no penalty beyond losing those rewards) and generates a fresh main chain on arrival; the dialogue says local contracts were dropped. The jump ship keeps fuel and hull.

### 7.2 Side contracts

- Station boards lazily create **3 offers** per pad per generated system: one deliver, one survey, and one express/rescue (50/50). Offers are generated from the pad's position so reward/time are fixed per offer and do not change with when the board is opened. Each offer shows kind, title, description, target, about-distance from the current ship, reward, time limit (if any), and a `VIEW ON MAP` button that opens the paused map zoomed on that target (`CONTRACT SITE` bracket); the map highlights freely and returns to the Contracts tab.
- At most **2 side contracts** active. Accepting a side express starts its deadline then. Distance shown is live surface distance. Offers never reroll; accepted offers leave the board. Side offers may be dropped from the station Contracts tab or map list; dropping counts as a failed contract (`stats.failed`).
- On jump, all active sides are dropped and the arrival board/chain starts fresh. `Tab` cycles `[main, ...active sides]`; when the target is not a mission, `Tab` selects the main. The objective panel tags the owner (`MAIN OBJECTIVE`, `SIDE CONTRACT`, or `NAV TARGET`).
- Derived contract/orbit positioning helper `estimateTransferTime` is present for future tuning; rewards use the direct formula above.

### 7.3 Reaching targets, map and target selection

- `Tab` cycles active missions; `T` opens the paused Nav Map; selecting a map row or canvas object sets it as the target and closes the map.
- The Nav Map draws a live schematic: orbits, heat and radiation zones, debris dots, gates, scanner signals, bodies, ship arrow, target/preview brackets, labels. Clicking the map canvas uses hit-testing on the same projection. The side list groups every body (name, type, mass, tags, live distance, surface alt vs gate), scanner derelicts when owned, gates with destination and danger tier, and active contracts with a `SET TARGET` action. Target rows show `TARGET`; preview-selected rows show `SELECTED`; main/side targets are marked.
- After a mission completes/side completes/jump arrives, the next mission target is selected automatically where required. If the current target is a free-navigation body (picked from the map, not owned by a mission), touching down on it counts as reaching it and the main mission becomes the target; arriving through a jump gate likewise hands the target to the new main mission, and claiming a scanner signal does the same.

## 8. Economy, Upgrades and Score

### 8.1 Starting state and prices

- Start: 60 credits, full 100 fuel, 100 hull, no upgrades, score 0, best = saved best. Starting credits are not score. 
- Fuel price per unit: `1.15 × priceMul × (1 + 0.025 × min(index, 8))`. Full Haven fill = 115 CR. Repair price per hull point: `1.35 × priceMul × (1 + 0.03 × min(index, 8))`.
- All landable worlds have a pad and sell fuel and repairs (via station or automated fabricator); price multiplier varies 0.95–1.55. Refit bays exist only at major stations/selected depots/pads; they sell upgrades. Owned upgrades can be sold at **any** pad for 45% of the current tier's list price — useful for fuel/repair in a pinch, and a reason to check the Refit tab's sell buttons on field pads too.
- Credits and score are separate. Purchases, repairs, fuel, tow fees and upgrade refunds change credits only. Mission rewards add the same amount to credits and score, whether later spent or not.

### 8.2 Upgrades

| Upgrade | Levels | Base costs | Effect per level | Notes |
|---|---|---|---|---|
| Ion Nozzle (`engine`) | 4 | 260, 480, 820, 1280 | Thrust +18% base (34 → 40.1 → 46.2 → 52.4 → 58.5 km/s²); burn +8% base (6.2 → 6.7 → 7.2 → 7.8 → 8.2/s) | More thrust, slightly thirstier |
| Extended Tank (`tank`) | 4 | 180, 320, 520, 760 | Fuel capacity +35 (100 → 135 → 170 → 205 → 240); buying adds the new capacity to current fuel | |
| Ablative Plating (`hull`) | 4 | 200, 360, 580, 840 | Max hull +30 (100 → 130 → 160 → 190 → 220); buying adds 30 hull | |
| Thermal Plating (`thermal`) | 2 | 420, 760 | Heat gain scales by `1 − 0.42L` (L2 = 16%); above-100 heat damage scales by `max(0.1, 1 − 0.55L)`; unlocks hazard worlds needing Thermal I / II | L2 largely shrugs off stellar coronas |
| Rad Shielding (`rad`) | 2 | 380, 700 | Rad gain scales by `1 − 0.42L` (L2 = 16%); above-100 rad damage scales by `max(0.1, 1 − 0.55L)`; unlocks worlds needing Rad I / II | |
| Warp Coil (`warp`) | 2 | 340, 720 | Time warp ×10 / ×15 (base ×6) while `W` held; controls still unchanged | |
| Landing Computer (`lander`) | 1 | 620 | Installs assisted descent (see 4.4). Off until toggled with `L` / `LAND`. | Real RCS + engine only |
| Resonance Scanner (`scanner`) | 1 | 480 | Reveals 1–2 drifting derelict signals per system. Flying within 38 km claims `70 + 32·index + 20–90 CR` (credits only, not score). | New optional targets on map and world |

- Prices at a station are multiplied by its `priceMul` (e.g. Haven 1.00, Borealis 1.15, remote stations up to 1.35) and rounded to 5. Sell refund is always 45% of the **list** price of the tier being removed (not the marked-up price paid).
- Selling clamps current hull/fuel to the new maxima, turns the Landing Computer off and clears assist, removes scanner-only markers (if the current target was a signal it falls back to the main target), and is blocked if removing Thermal/Rad would make the body you are standing on — or an active landing contract — unsafe.
- Every upgrade is intended to be legible: engine and tank change flight numbers immediately, hull shows on the gauge, shielding changes hazard rates/unlocks worlds, Warp Coil changes the warp readout, lander adds a visible chip/button and a manoeuvre, scanner adds diamonds/rows. The choice pressure is credits vs. immediate fuel/repair/hull reserve and which hazard worlds and routes you want to open.

### 8.3 Scoring and saving

- **Score** = sum of all mission rewards earned this run (main, side, jump). It is not reduced by spending; salvage is ordinary credit and not added to score. Starting credits, upgrade sales and salvage therefore never change score.
- **Best score** is stored at `localStorage["escapev.best"]` whenever score exceeds it and at run end. Settings (`sound`, `story`, `touch`) are stored at `localStorage["escapev.settings"]`. All storage access is wrapped in try/catch for private mode / unusual file origins.
- **Run end** occurs when hull reaches 0: fatal impact (speed/tilt/star/giant/black hole/unshielded hazard world), heat/radiation damage, or debris damage. The overlay shows cause, score, best, new-best badge, missions, jumps, landings, salvage count, furthest system and real run time. `NEW RUN` is a button only; no keyboard shortcut or key starts a new run. `Abandon Run` in pause ends the run with the same screen (`RUN ENDED`, no explosion). A new run resets the seed, systems, credits, upgrades, score, missions and stats but keeps best score and settings.

### 8.4 Running out of fuel

Zero fuel cuts the main engine but leaves RCS and the stabilizer. When flying with less than **15% fuel**, the pause menu enables **Emergency Tow**: fee `min(credits, 120 + 30·min(systemIndex, 8))`, hull −10 (never below 1 — towing cannot kill), fuel +25% of max, heat/radiation reset, 20 simulated seconds added to the clock, ship placed landed on the system's primary pad. Consequences are real (credits, hull, time, express windows possibly expiring), but it is never a dead end and never ends the run by itself.

## 9. Hazards and Hull Damage

- **Stars — heat.** Each star has an effective heat boundary `effectiveHeatRadius = R × heatMul × heatFactor` (Vela 253.8 km; neutron and blue giants are much larger; black holes have no heat). Inside, heat stress `h = (1 − d/boundary) × heatFactor × 1.15`. Heat rises `h × 38 × (1 − 0.42·thermal)` per simulated second (clamped 0–140), cools 12/s outside. Above 100 heat, hull loses `(heat − 100) × 0.18 × max(0.1, 1 − 0.55·thermal)` per simulated second. A dashed warm boundary ring is drawn; HUD shows `HEAT n%` above 3, warning chip, and a one-time tip at >55.
- **Radiation belts.** Spherical-shell zones around neutron stars/black holes and some gas giants. Ring shape `s = [1 − ((d − mid)/half)²]^0.45` inside the annulus, `radIn = s × (0.55 + strength/16)`. Dose rises `radIn × 24 × (1 − 0.42·rad)`/s (clamped 0–140), decays 7/s outside; above 100 hull loses `(rad − 100) × 0.16 × max(0.1, 1 − 0.55·rad)`/s. Purple belt fill with dashed boundaries; HUD `RAD n%`, warning chip, one-time tip at >55. In tests, 4 s in a ~10–11 strength belt reached roughly 110–120 rad with up to 1 hull damage unshielded, vs ~18 rad and no damage at Rad Shielding II.
- **Debris.** Active rock chips orbit analytically. Collision within `size + 2.6 km`: damage `clamp(6 + 0.22·relativeSpeed, 8, 30)`, an outward kick `clamp(relativeSpeed·0.28, 5, 22)` km/s, chip removed, sparks and camera shake. The toast reports `DEBRIS IMPACT · −N HULL`. The trajectory predictor models gravitating bodies, not debris.
- **Hazard worlds.** Landing without the required Thermal Plating / Rad Shielding level is classified FATAL before contact and kills on contact (`Hull melted on …` / `Hull failed on …`). Selling the shielding is blocked while on the world or holding a landing contract that needs it.
- **Damage feedback:** HUD hull gauge and critical pulse, red damage vignette, camera shake, thud/crash SFX, toast, and a low-hull warning. Hull 0 ends the run. Environmental damage accumulates silently per substep but still triggers the vignette/shake throttles and end-run once crossing 0.

## 10. Presentation, Story and Audio

- **World rendering:** transparent canvas over a CSS gradient space background; 3 parallax star layers with twinkle. Orbit ellipses (solid for planets, dotted for moons), dashed heat/rad boundaries, faint debris dots/chips, gates as concentric rings + tick marks, scanner signals as rotating diamonds, procedural body sprites (rock craters, banded storms for giants, soft continents/clouds for oceans, cracked ice, glowing lava fissures, toxic cells, ring arcs drawn behind/in front of the disc), stars with cached radial glow sprites, neutron-star lighthouse beams and pulse rings, black hole with tilted accretion disk, glowing photon ring and dark horizon. Bodies culled off-screen. LOD flat circles at tiny sizes; cached sprites.
- **Ship:** custom vector rocket (cream/teal hull, coral nose/fins, amber stripe, V insignia, cockpit glint) drawn in the ship frame. Engine plume at the bell, RCS puffs at the active corner nozzles, landing skids when landed, tiny RCS nozzle dots otherwise. Inset/min-scale keeps it readable.
- **Particles:** dust on landing/lift-off, sparks on debris hits/salvage/explosion, drifting smoke from explosion; integrated in world coordinates, updated in real time.
- **HUD:** translucent dark glass panels with teal borders, corner radii, monospace readouts, amber/cyan/green/coral semantic colours. Objective panel centre top; flight panel top-left; wallet top-right; secondary console left; condition strip bottom centre; comms low centre; toasts/alerts between.
- **Comms and story:** a queue-based comms strip for MOTH (ship AI, dry), JUNO (dispatcher, practical) and flight tips. Typewriter reveal at 54 chars/s, click/tap advances (completes typing, then next), auto-advance after a duration based on length, tip priority preempts older tips, low-priority quips only play when idle. `SKIP STORY` in the strip (not shown for tips) disables story for the run, clears queued dialogue and persists; pause menu has `STORY & DIALOGUE ON/OFF`; tips remain so controls are still explained. Story beats: intro, first landing/station/lift-off/jump, first damage/upgrade/salvage, system-index milestones (1, 3, 5, 8, 12), star-type lines (black hole, neutron star, binary, blue giant), jump generic lines and random mission quips. Story never gates controls, missions or progression.
- **Audio:** fully procedural WebAudio, initialized on the New Run click/title sound button. A quiet detuned drone pad with slow filter LFO and a sparse pentatonic pluck sequence with feedback delay (0.032 pad gain, ~0.018–0.03 plucks). Loops for engine (filtered noise + 46 Hz rumble) and RCS hiss, gain/frequency tied to throttle and `rcsActive`; synthesized SFX for click, reward arpeggio, deny, pickup, scan done, landing thud, rough thud, crash, fold-jump sweep, purchase, sell, warn, tow, ignition. Pause menu `SOUND ON/OFF` ramps the master gain and persists; engine/RCS loops are forced silent while paused/overlaid. Audio failures are caught silently.
- **Title screen:** living home-system background (planets orbiting at 2.4× demo speed), large ESCAPE-V logotype, tagline, best score, sound toggle, `NEW RUN` and `HOW TO FLY` (full manual overlay).

## 11. Responsive layout and Platform

- **Desktop (1920×1080 target):** 3-column top HUD (300 px flight / centred objective up to 640 px / 212 px wallet), left console 300 px, bottom condition strip 760 px, comms 660 px max, inset 162 px bottom-right above the condition strip, optional touch deck if touch mode enabled. At 1366×768 the same layout fits with no panel overlaps.
- **Phone portrait (390×844, DPR 3 target):** objective spans the top; flight panel and wallet share the second row; smaller console stacks below on the left; inset top-right under the wallet; condition strip above the deck; comms above condition; touch deck 156 px + safe area at bottom edge. Type sizes: labels 7–9 px mono, values 8–18 px mono, objective title 16 px sans, comms 12 px. All essential panels fit with no overlap (verified programmatically).
- **Tablet portrait (768×1024):** same mobile layout, panels stretch; map/station overlays use large widths.
- **Short landscape phone (844×390):** compact HUD (desc hidden, 2-row flight grid), 118 px deck, compact inset 74 px top-right, comms moved to the right above the condition strip so it does not overlap the console; camera flight rect sits right of the console. Playable, though portrait is the primary orientation.
- Canvas backing store uses `min(devicePixelRatio, 3)`; DOM text remains vector-sharp. Pointer events unify mouse/touch/pen; `touch-action: none` on controls, `pan-y` on scrollable overlay areas. Safe-area insets respected via `env(safe-area-inset-bottom)`.
- Touch mode defaults to Auto (coarse pointer / maxTouchPoints > 0), can be forced On/Off in pause. The first canvas touch upgrades to touch mode automatically.

## 12. Testing Summary

Automated Chrome checks used during development (scripts in `tools/`, run against a local static server and `file://`):

- Predictor vs live coasting over 1800 ticks: end error 0 km; path stops at first collision.
- Take-off from 16 angles on Haven, Kestrel, Thal and Borealis while the bodies orbit: 64/64 clean launches, no hull loss, no re-collision.
- Circular-orbit stability: Kestrel at 1.6R/2R/2.5R, Haven at 1.7R/2.2R/3R, Cinder, Thal, Borealis and generated-system planets/moons all held altitude within 0.1–0.5 km over 60–90 s; predictor end error 0 km across SOI transitions.
- Safe / risky-speed / risky-tilt / fatal-tilt / fatal-speed landings: predicted and actual safety class, damage and death cause identical (safe 0 damage, risky −25 and −8 hull, fatal deaths); mission completion and next-target handoff correct.
- Baseline-controls-only scripted landing on Kestrel using only left/right RCS and engine holds: landed safely in 8.3 s, completed Cold Start, hull 100, score 220.
- Controls: CCW/CW turn signs, stabilizer stop after delay, stabilizer-off persistence, prograde/retrograde tracking, time-warp rate ×6 with unchanged fuel/Δv/turn authority, zoom keys/wheel/pinch, V hold system view, Tab cycling, T map selection, Esc pause.
- Station: fuel/repair purchases, all 8 upgrades bought with correct costs/levels/capacity effects, sell refund 117 CR for Engine I, score unchanged by purchases/sales, side offer acceptance.
- All side mission kinds (deliver, survey, express success + expiry, rescue two-step) completed and paid correctly; offer variety across systems; 80-system jump sweep no generation problems; 360 generated systems from 30 seeds all satisfy primary-station, hazard, moon-parenting and no-crossing-orbit constraints (minimum moon SOI/R = 3.0).
- Hazards: level-I/II lock and unlock, heat/rad accumulation and shield reduction, debris collision damage/kick/removal, salvage claim (credits only, target switch), Emergency Tow (fuel +25%, −10 hull, fee, +20 s, landed primary), sound/story/touch toggles, run-end overlay and button-only New Run.
- Layout/touch: no HUD overlap at 1920×1080, 1366×768, 390×844, 768×1024 and 844×390; real CDP touch holds, multi-touch pinch, ghost-click guard, overlay open/scroll on phone; 61 fps median, ~2.3 ms median predictor cost on a mobile emulation at DPR 3. `file://` load and play works.

## 13. Known Simplifications and Deliberate Choices

- Bodies follow fixed analytic Kepler orbits and do not pull on each other or respond to the ship. The ship uses a patched-conic hierarchy (local primary two-body field + primary frame acceleration, switching primaries across SOI boundaries); this is a deliberate arcade/simulation hybrid: local orbits stay stable around every body, flybys and moving primaries still slingshot, large bodies are free, and the displayed path is exact. Acceleration is discontinuous at an SOI boundary even though position and velocity are continuous.
- Surface rotation is visual only; landing pads are procedural service points rather than fixed facilities on the terrain.
- Trajectory prediction covers gravitating bodies and stops on first contact; decorative/debris rocks are omitted from the predicted path and only collide live.
- "Dominant body" uses patched-conic spheres of influence, not raw μ/r², so local guidance remains useful around low-mass moons in a strong stellar field.
- Systems beyond the 8-system cache regenerate deterministically when revisited; claimed derelicts are global, while station offer boards reset with regeneration. Main contract chains are per visit.
- The comms history is transient (no log screen); the dialogue strip, pause toggle and Skip Story cover the full story for players who want to read or ignore it.
