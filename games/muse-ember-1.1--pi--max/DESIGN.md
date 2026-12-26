# ESCAPE-V — Game Design Document

*Matches the shipped game (`index.html`, single file, no backend, no external assets).*

## 1. Fantasy and loop

Verdant's star is flaring apart. Your one small ship keeps flying outward — system by system,
always deeper — earning passage money by landing, orbiting, sampling and surveying, spending it
on fuel, repairs and upgrades, until the ship is lost. Score is money earned; depth is how far
out you got.

**Loop:** land soft → take the next contract (main or side) → fly the gravity (prediction line
shows your coast future) → land/approach → get paid → refuel/repair/upgrade at ports → ride the
Jump Gate outward → repeat, in bigger, weirder, richer systems.

A run starts **landed on the starter spaceport** (safe indefinitely, full tank/hull, 140 cr)
with a guaranteed gentle first contract: land on the starter planet's moon. The ship never
leaves the pad without an objective on screen.

## 2. Flight model (baseline, exactly as specified)

Fixed-timestep simulation: **DT = 1/60 s** of game time, semi-implicit (kick–drift) Euler.
A real-time accumulator feeds fixed steps, so the game is identical at 30–240 fps. Time warp
only changes how many fixed steps run per real second — thrust and RCS authority per game
second are unchanged (verified by a determinism test: same inputs + same step count from the
same state produce bit-identical results, warped or not).

| Control | Behaviour |
|---|---|
| ← / → (hold) | RCS angular acceleration 3.0 rad/s² (upgradable). Rotation **persists** after release (ω clamp 3.8 rad/s). Left = counter-clockwise on screen. |
| Stabilizer (on at start, `S` toggles) | 0.16 s after turn keys are released it brakes ω at 2.1× RCS accel — rotation stops in ≈0.5 s. Off = she keeps turning (verified in tests). |
| ↑ / ↓ (hold) | Steering controller turns to velocity direction (prograde) or its opposite (retrograde) and holds there; desired ω = clamp(angle error × 3.4, ±2.6 rad/s). Authority overrides stabilizer while held. |
| SPACE (hold) | Engine power spools 0 → 100 % in 0.65 s, cuts at 3.4/s on release. Thrust 690 u/s² base. Fuel use 2.3 u/s at full power ÷ efficiency factor. |
| Takeoff | While landed, heading is locked nose-out. If thrust × power beats the *local* gravity component along the surface normal (+25 margin), the ship lifts off already carrying the body's orbital + surface-spin velocity — it cannot re-collide with the body it left (verified from 8 surface angles on a moving planet; a short clear-timer also projects the ship out of the departure body). If thrust is insufficient for that world's gravity, she stays down burning fuel and the HUD says so. |
| W (hold) | Time warp ×5 base, only while held. |
| − / = , wheel, pinch | Smooth zoom, manual factor 0.12–18× on the auto framing (view span clamped 430 u … 2.35× system diameter); `0` or the ZOOM pill returns to AUTO. |
| V (hold) | Whole-system view (centre + full diameter); ship is kept in frame by the camera clamp. |
| TAB | Steps through active mission targets (main → accepted sides → offered sides; stepping onto an offered contract accepts it). |
| T | Targets map & mission board (game pauses while open). |
| ENTER (landed) | Opens the station at ports/outposts. |
| ESC | Pause menu: resume, sound on/off, story messages on/off, screen shake, controls help, abandon run. |

Added keys (documented in the pause menu): **X** Nav Core mode cycle (only after purchase),
**R** tug request (only works on a dry tank), **0** zoom auto, **M** mute. New Run is a button
only, on the title and run-end screens — it has no keybinding, per spec.

Touch (portrait-first): left thumb ◀ ▶ turn; ▲ PRO / ▼ RETRO above them; big THRUST button
right thumb; STAB / WARP (hold) / SYSTEM (hold) / NEXT / MAP / NAV buttons above it; pinch to
zoom; station button appears when landed at a serviced body. Condition meters sit in a compact
bar above the touch clusters; flight info top-left, objective full-width below it (390×844
layout verified by screenshot).

### Flight aids (off until bought — Nav Core, 650 cr)

Modes cycle with X: OFF → PROGRADE HOLD → RETROGRADE HOLD → TARGET INTERCEPT.
TARGET is a velocity-matching PD autopilot: it flies a closing-speed profile
`clamp((dist − desiredDist)·0.12, −45, 165)` toward a station-keeping offset
(170 u above the surface, 55 u from a derelict, inside gate capture for gates), steering with
RCS to the velocity-error vector and burning only within 0.4 rad of it. It rendezvouses and
**holds station**; touchdown stays the pilot's job from a matched-velocity hover. It changes
nothing directly — same RCS, same engine, same fuel (flame shows).

## 3. Gravity, bodies and scales

Bodies move on analytic rails (position is a pure function of system time — this is what makes
exact prediction possible):

- **Stars** at the barycentre; **binary stars** (depth ≥2, 16 %) orbit each other (separation
  760–1080 u), planets orbit the barycentre; **black holes** (depth ≥3, ~14 %) replace the star.
- **Planets**: Keplerian orbits `ω = √(μ★/a³)`, slight eccentricity on some (≤0.14, solved with
  a 2e·sinM approximation used identically everywhere). Central μ ≈ 150–195 M × (1+0.17·depth),
  binary ≈230 M, black hole ≈255 M (× same depth scale).
- **Moons/derelicts**: circular orbits around their planet, `ω = √(μ/a³)` with μ from their own
  surface gravity; moons are tidally locked (spin = orbital rate).
- Ship gravity = Σ μ/r² over stars/planets/moons (gate/derelict μ=0), with a <0.03 u/s²
  negligibility cutoff applied *identically* in flight and prediction, and distant moons skipped
  in prediction only beyond √(μ/0.03)+a+600 u — i.e. only where flight would ignore them anyway.

Scale choices (the "small, fast solar-system model"): starter-planet period ≈45 s, moon periods
≈25–85 s, typical crossing speeds 300–700 u/s. Worlds are close and moving visibly; a careful
player rarely needs warp, and warp exists for long waits (outer-planet geometry, rendezvous).

**Prediction is exact.** The guidance path integrates the same stepper, same DT, same gravity,
same analytic body positions, from the current state. A coasting ship follows the drawn line
with **0.000 u error** over the overlapping horizon (measured in-browser). The line stops at
impact, at system escape (1.9× rim, outbound), 7 s after closest approach if receding, or at
gate capture. Horizon 55 s base; Deep Scanner extends to 93 s / 131 s.

## 4. Guidance (two systems + the landing kit)

- **Primary** (inertial, system-centre frame): teal coast path with adaptive time marks
  (+2/5/10/20/30 s steps, ≤7 labels), a CA reticle ("closest approach 123u T+18s") at the
  predicted closest point to the target, SYS CENTRE marker and orbit rings for reference.
- **Secondary** (strongest-gravity body in range, or the predicted impact body when impact is
  <25 s away): amber dashed body-relative path (same points re-anchored on the body *now*, so
  the body is stationary in that frame and the path ends on its surface), plus the encounter
  card (top-left): altitude, sink/rise, sideways speed, relative speed, circular & escape
  velocity at current range, predicted periapsis (altitude + time), ASSIST Δv (relative-speed
  change through periapsis — the slingshot readout), orbit bound/escape state, active hazards,
  and landing lights.
- **Impact**: X at the future inertial impact point + a coloured surface arc on the body at the
  impact patch. The arc/X are neutral teal until impact is <10 s away, then they take the
  SAFE/RISKY/FATAL colour, a banner shows countdown + impact speed + advice ("RETRO BURN NOW"),
  with a sparse beep. Nothing alarms for distant bodies.
- **Touchdown-now lights**: when altitude <620 u and sinking, the encounter card grades an
  immediate touchdown (sink, sideways, tilt). The predicted-impact line in the card grades the
  coast path. Landing is forgiving early: safe sink ≤46 u/s (+14 in depth-0 systems, +gear),
  sideways ≤58 (+12/+gear), tilt ≤0.5 rad. RISKY = damage 6–44 scaled by excesses; FATAL =
  >128 u/s total, >104 sink, or inverted above 60 u/s.
- **Mass**: every label carries 5 mass pips (moon 1–2, planet 3–4, star/black hole 5);
  dominant/target bodies get a dashed influence ring (Hill-radius∼ visual).
- **Inset SHIP CAM**: appears whenever the ship is <34 px on the main view — ship enlarged with
  heading (HDG°), velocity vector + prograde diamond, engine % and RCS puffs, nearby bodies
  drawn relative to the ship (surface presence), rotation direction arc.
- **Target**: name, distance and closing/opening speed on the objective panel; off-screen edge
  arrow with name + distance; brackets on the body when visible.
- Always-visible display: speed, altitude + body, nearest body, velocity heading, fuel, hull,
  engine %, stabilizer, warp factor/active, zoom (span or AUTO), credits, score, system/depth.

Camera: auto-frames ship + target (span = distance×1.32+750, clamped ≥1050 u), moves close on
the body when landed / about to land (impact <14 s) / below 420 u altitude; all motion is
exponentially smoothed; the view never rotates and a clamp guarantees the ship stays in frame.

## 5. Universe generation (endless, outward = harder, never ship-scaled)

Depth = systems from home. Per system (seeded from run seed × depth):

- 5–9 planets (count grows slightly with depth), orbit radii geometric from just outside the
  star to (9.8–12.4k u × (1+0.09·depth)) — systems literally grow outward.
- Terrestrial radius 118–243 u, surface gravity 205–470 u/s²; gas giants 210–295 u, 175–325.
  Starter planet guaranteed: a=2050 u, R=185, g=252, spaceport, plus a close moon (R=58, g=230).
- 0–3 moons per planet (radius 28–78 u, g 140–290) — much gentler wells than planets.
- Spaceports guaranteed on ≥2 planets; more at 28 % per terrestrial planet. Moon outposts 30 %
  (fuel+repair, no yard). Per-port economy multiplier 0.85–1.50.
- Jump Gate at 0.92× outer orbit + 500 u. 55 % derelict orbiting a mid planet.
- Hazards scale with depth: radiation belts and debris fields (≈10 % + 3.5 %/depth each),
  hot inner worlds, binary stars, black holes. Nothing scales with the player's ship — upgrades
  make *familiar* depth easier; new depth is a challenge again.

## 6. Missions, rewards, score

Always a main contract; when it completes the next main is issued immediately and targeted.
Two side contracts are offered alongside (visible on the T-board/chart with distance, reward,
mass and hazards before accepting). Types: **Land**, **Orbit** (planets only — close moons
barely have room to orbit in, so moon orbit jobs become flybys), **Buzz** (flyby),
**Sample** (land + 2.5 s drill), **Cargo** (pickup → deliver; requires Cargo Bay),
**Rendezvous** (match a derelict), **Star survey** (hold in the heat zone), and every ~6th main
is **Ride the Jump Gate outward**.

Reward = base by type (115–340 cr) + distance/26 + 16×massPips + 75 (hazard) + 50 (hot) +
45 (heavy gravity), × (1 + 0.32·depth), ×1.35 in black-hole systems, floored at 120 cr,
rounded to 10. Discovery bonuses: first touchdown per body (moon 35 / planet 60 cr); new-system
arrival 75+30·depth. A gate contract pays its stated reward on jumping, on top of the arrival bonus. **Score = all money ever earned from missions/discoveries** (spending never
reduces it); best score and best depth persist in localStorage between runs.

Marlin, the League dispatcher, delivers short lines on completions/discoveries. Messages are
non-blocking, click/time-dismissed, and can be switched off in the pause menu without affecting
gameplay alerts. The full game is playable unread.

## 7. Ship, fuel, hull, upgrades

Base ship: hull 100, tank 100 u, thrust 690 u/s². Fuel-empty = no thrust (reserve RCS puffs
only): you drift, glide, and can still land — or call the tug (**R**, 150 cr, external tow to the
nearest port; a LeagueWire grant tops a broke pilot back up to 80 cr so a dry tank is never a
soft-lock). Stranded on a heavy world you cannot lift from: same tug, or sell gear.

Damage: rough landings, fatal impacts, debris strikes (9 u, 1.7 s cooldown), heat near stars
(30 u/s at the photosphere × (1−range/zone) × 0.6^heatLvl), radiation belts (≤7 u/s × 0.58^radLvl),
hot worlds at low altitude, black-hole horizon = death. Hull 0 = run over (explosion, run-end
screen with score/best/stats, NEW RUN button).

Twelve upgrade lines (levels, base costs before port economy; sell back at 45 %):

| Upgrade | Lv | Cost | Effect |
|---|---|---|---|
| Main Engine | 3 | 450/850/1500 | thrust 690→845→1005→1190, burn efficiency +12 %/lv |
| Fuel Tank | 3 | 260/520/950 | 100→165→235→340 u |
| Hull Plating | 3 | 280/560/1020 | 100→160→235→340 (buying adds the delta to current hull) |
| RCS Thrusters | 3 | 240/480/880 | 3.0→5.85 rad/s², stabilizer brakes proportionally |
| Landing Gear | 3 | 200/420/780 | safe sink +16/+32/+52, sideways +14/+28/+45 |
| Heat Shielding | 2 | 300/620 | heat damage ×0.6^lv |
| Radiation Shielding | 2 | 300/620 | radiation ×0.58^lv |
| Deep Scanner | 2 | 520/980 | prediction 55→93→131 s; hazards plotted on the chart (otherwise "unclear") |
| Nav Core | 1 | 650 | unlocks X autopilot modes (§2) |
| Warp Coil | 3 | 380/760/1300 | warp ×5→8→12→18 |
| Cargo Bay | 2 | 320/680 | unlocks cargo contracts; +40 cr sample bonus |
| Atmospheric Scoop | 1 | 420 | landed on gas giants/ice worlds: distils 2.4/2.0 u/s fuel |

Fuel costs 0.55 cr/u and repairs 1.15 cr/hull-pt, scaled by the port's economy multiplier.
Choices are real: engine opens heavy worlds, scanner/nav/warp change *how* you fly, tank/hull
change how far you dare, shields open star surveys and belt crossings. Selling a fitted level
for 45 % is the emergency lever for fuel/repairs.

Farther systems growing larger is handled by speed, not waiting: engine thrust and warp factor
rise with upgrades, the gate sits at 0.92× the outer orbit, and mission distances/rewards grow
with the map — while inner-system pacing (periods scale weakly because central μ also grows
with depth) stays brisk.

## 8. Presentation & sound

Calm retro-technical vector look: deep-navy technical panels, monospace type, teal/amber
accents, dashed orbit/influence rings, mass pips, seeded surface features, gas-giant bands,
terminator shading toward the star, black-hole accretion ellipses, rotating gate segments.
Every firing is visible in place and proportion: main flame ∝ power (world + inset), RCS puffs
at the nose/tail on the correct sides of the torque couple, stabilizer puffs opposing rotation.
Sound is fully synthesized (WebAudio): engine noise ∝ power, calm pad chords per system,
mission chimes, impact thuds, imminent-impact beeps. Mute lives in the pause menu (and `M`).

Performance: ≤ ~39 bodies/system, prediction bodies filtered far from the ship, particle cap
420, canvas DPR clamped to 2 — comfortably 60 fps at 1920×1080 and on the 390×844 phone
emulation used for testing.

## 9. Testing notes (how the numbers above were verified)

Headless Chrome (Playwright) playtests: takeoff from 8 surface angles on the moving starter
planet (always separates, never re-collides); prediction-vs-flight tracking (0.000 u error);
stabilizer stop time (~0.5 s) and off-state persistence; prograde/retrograde convergence
(<0.01 rad); warp determinism; scripted final-approach landing completing the first contract
undamaged (+190 cr, +35 discovery); orbit-contract completion from a circular start; Nav Core
rendezvous to a matched-velocity station-keep; gate jump depth 0→1 with arrival bonus; shop
buy/sell arithmetic; explosion → run-end → new run; desktop 1920×1080 and phone 390×844
screenshots for every screen (title, landed, flight, impact warning, map, shop, pause, end).
