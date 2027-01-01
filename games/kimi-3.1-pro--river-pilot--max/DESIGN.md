# Escape–V — design and engineering notes

## 1. Experience and scope

Escape–V is an endless, keyboard- and touch-playable 2D spaceflight roguelike. The player pilots one small craft from a familiar moving planet, learns to use gravity and limited fuel, lands on moving bodies, and follows an endlessly renewing set of contracts into increasingly strange systems. There is no final victory screen. A destroyed ship ends the run; the mission-earned best score survives.

The first-minute loop is deliberately small: hold the engine, clear the pad, orient relative to velocity, travel about fifty kilometres to Mote, then slow down and land upright. Fuel and repairs matter immediately. Contracts, stronger gravity, ring debris, hotter stars, and system-specific upgrade stock create the longer loop.

The intended feel is technical and calm rather than military: thin diagrams, large velocity readouts, a compact moving solar system, sparse radio messages, and a clear distinction between a primary path and a locally referenced path. Optional aim assistance uses the same limited RCS torque as manual steering. There is no autopilot, celestial railway, or engine-free movement.

### Runtime boundary

The complete game is `index.html`, `styles.css`, and `js/`. Serve those static files from any folder. All module URLs are relative, the favicon is embedded, fonts are system fonts, and sound is synthesized with WebAudio. There is no build step, backend, telemetry, remote asset, CDN, runtime dependency, or network request during normal play.

`README.md`, `DESIGN.md`, `tests/`, `artifacts/`, and development dependencies are not needed by the shipped game. The test-only `window.__escapeV = { game, ui, renderer, keys, touchPointers, ... }` export makes real state inspectable and permits deterministic fixture setup. Explicit seeds are supported only by test calls; a new browser run obtains random entropy.

## 2. Deterministic flight model

### Units and time

The world uses kilometres, seconds, masses represented by gravitational parameter **μ**, and km/s for velocity. A larger displayed mass number means stronger gravity at a given distance. Rendering never changes the universe's orientation or advances it.

| Parameter                        | Initial value / behavior                                       |
| -------------------------------- | -------------------------------------------------------------- |
| Fixed physics step               | `1/60 s`                                                       |
| Effective collision radius       | `1.35 km` around the ship center                               |
| Main acceleration at full power  | `19 km/s²`                                                     |
| Engine spool-up                  | Approximately `0.85 s`; power clamps from 0 to 1               |
| Release                          | Main power immediately becomes zero                            |
| Initial RCS angular acceleration | `3.5 rad/s²`                                                   |
| Angular-speed safety limit       | `±2.7 rad/s`; angular momentum otherwise persists              |
| Initial fuel / hull              | `100 kg / 100 integrity`                                       |
| Fuel consumption                 | `0.20 kg/s × engine power`, even during warp                   |
| Safe-impact threshold            | `6.2 km/s`, subject to normal speed and attitude tests below   |
| Time warp                        | `8×` while W or the touch WARP button is held                  |
| Coast forecast                   | `75 s`, extended to `105 s` and `140 s` by navigation upgrades |

Rendering converts the elapsed frame duration to seconds and limits an accepted frame delta to `0.1 s`. `Game.update()` multiplies that duration by the warp factor, accumulates it, and executes identical fixed steps, with a floating-point subtraction tolerance of `1e-10`. At most 70 steps are processed in one animation frame. Menus, the title, and game over pause simulation. Settings and survival-critical status remain available in the pause screen.

This is a simulation game rather than a numerically rescaled orbital ephemeris. Accurate relative positions, velocities, countdowns, and impacts matter more than matching Solar System dimensions. Analytic orbits are inexpensive, reproducible, and never drift apart during warp. Their parent-relative velocities are part of the ship state, not merely visual animation.

### Translation

Every airborne translation step uses velocity-Verlet integration and the same `integrateTranslation()` function in live flight and coast prediction:

```text
a0 = gravity(position, t)
vHalf = v + a0 Δt/2
xNext = x + vHalf Δt
a1 = gravity(xNext, t + Δt)
vNext = vHalf + a1 Δt/2
```

The commanded engine acceleration is added to velocity before that translation:

```text
v = v + forward(angle) × enginePower × ship.thrust × Δt
fuel = max(0, fuel − enginePower × ship.burnRate × Δt)
```

An empty tank cannot produce thrust. There is no drag in vacuum. RCS affects orientation, not translation. Warp repeats full simulated time steps: it does not enlarge angular acceleration, thrust, or fuel capacity.

### RCS and stabilizer

Turn left applies positive inertial-frame angular acceleration; turn right applies negative acceleration. The drawn ship rotates on the unrotated world canvas. Releasing a turn does not remove angular velocity.

Prograde and retrograde are complementary RCS controllers around the ship velocity **relative to the body with the strongest local gravitational acceleration**, not its star-relative velocity. Their bounded angular-acceleration law is `clamp(error × 10 − angularVelocity × 5, ±torque)`. Optional target-facing hold uses the same bounded torque around the selected body's current direction. This is assistance, not teleportation or an automatic engine burn.

If the stabilizer is enabled, a left/right/manual-alignment release waits `0.14 simulated seconds`, then applies `clamp(−angularVelocity × 6, ±torque)` to damp spin. With stabilizer off, there is no such damping. These are binary/touch controls with no hidden analog extra authority: normal gameplay uses the same public physics-step inputs as the deterministic tests.

Landed attitude and position are locked to a rotating surface material point. The ship inherits the body's analytic parent-orbit velocity and the tangential velocity due to spin. Launch builds real engine power for roughly 0.85 seconds and requires an outward-facing attitude and thrust greater than local gravity. A launch-side clearance window of `0.8 s` prevents the finite-radius contact detector from immediately recapturing the ship on the pad; inward motion is still a collision, and clearance time is also represented in prediction. After leaving, the ship remains under gravity and can return. Tests check all sides of a moving body.

## 3. Gravity, world generation, and prediction

### Local gravity and honest approximation

Raw inverse-square acceleration from each relevant body is `μ/r²`, directed toward that body's current center. The strongest raw field is always retained at full strength.

Full simultaneous sibling gravity made short-period moon orbits rapidly decay and made the first launch unreasonably sensitive to phase. The chosen **patched tidal-domain approximation** instead preserves playable local physics:

1. A moon or planet domain is the larger of `2.2 × radius` and `a × (μbody / μparent)^0.4`.
2. Within `82%` of that domain, the strongest body fully dominates.
3. From 82% to 100%, unrelated fields fade back in with smoothstep `f²(3 − 2f)`.
4. Orbital ancestors are not simply discarded: their differential/tidal acceleration is balanced with their analytically known acceleration at the orbit center. This keeps the local body and ship moving through the parent orbit without pinning the ship to the center.
5. Near a star, no planetary domain fades out its field.

Relevant systems use a 280 km gravity/geometry margin and fall back to the nearest system rather than producing NaN in empty-looking intersystem space. New/body-previous and body-next states are both supplied across those boundaries. The approximation is shared by flight and every shown path; the lines never use a more convenient version of physics than the ship.

### Elliptical bodies and procedural continuation

For each orbit, mean anomaly is `M = phase + 2πt/period`. Five Newton iterations solve Kepler's equation `E − e sin(E) = M`. The orbital plane is 2D:

```text
x = a(cos(E) − e)
y = a√(1 − e²)sin(E)
dE/dt = (2π/period)/(1 − e cos(E))
vx = −a sin(E)dE/dt
vy = a√(1 − e²)cos(E)dE/dt
```

A fixed rotating node transforms this into the system plane. Moon states are composed with their planet's state. Star centers are the fixed inertial anchors of their systems. All clocks refer to the same absolute simulated time.

A 32-bit seed initializes seven systems, with another four generated as the ship approaches the outer boundary. System centers follow a golden-angle spiral about `1350√index km` from the origin, with bounded seeded offsets. Systems grow modestly in radius and reward tier. Each has a star, 3–5 planets, optional moons, and optional outer-planet debris rings.

The home star is Solace (μ `240,000`). Its fixed design envelope is:

| Body   | Radius | Surface μ/r² | Orbit / note                                                          |
| ------ | -----: | -----------: | --------------------------------------------------------------------- |
| Haven  |  22 km |    9.3 km/s² | a=300 km, e=0.012; full-stock shipyard                                |
| Mote   |   9 km |        μ=110 | a=75 km around Haven, e=0.015; moon-period formula `2π√(75³/Haven μ)` |
| Cinder |  30 km |    8.2 km/s² | a=490 km, e=0.035; first scan destination                             |
| Iona   |  37 km |    7.1 km/s² | a=710 km, e=0.018; ringed field depot                                 |

Other planets have radii approximately 17–54 km, with local surface gravity rolling 5.4–16.3 km/s², mild-to-moderate eccentricity, locked seeded phases, and a chance of one or two moons or a ring. Star classes carry explicit strengths:

| Star type | Radius |       μ | Heat radius × physical radius | Full-strength thermal DPS |
| --------- | -----: | ------: | ----------------------------: | ------------------------: |
| Amber     |     42 | 240,000 |                           1.9 |                       4.5 |
| Red       |     56 | 290,000 |                          1.55 |                       4.5 |
| Blue      |     48 | 390,000 |                           3.0 |                         8 |
| Neutron   |     17 | 560,000 |                           6.0 |                        17 |

Heat rises toward the center and decays when no hazard is active; actual damage scales continuously with penetration into the zone. Neutron stars appear only in later tiers. These are honest hazards, not merely decorative names. Rings deal a seeded 2–6 damage strike every 0.65–1.7 seconds while the ship is physically inside the annulus.

### Trusted paths and contact warnings

A forecast starts with the current ship position, inherited body velocity, launch-clearance clock, and gravity, with main-engine power forced to zero. It uses the real `1/60 s` integrator and current orbital sampling for every predicted step. It is therefore an **engine-off coast forecast**, not a promise of where a subsequent engine burn will lead. Screenshots and HUD wording use “coast forecast” to keep that distinction visible.

- **Primary cyan path:** current star/system-relative world geometry, with +10, +30, and +60 second markers where available.
- **Secondary dashed warm-white path:** positions relative to the locally dominant body. Every sample carries its reference body id so changing domains does not lose or invent a frame.
- **Amber closest-approach cue:** closest selected-target separation available within the prediction horizon, with time and range in the target panel.
- **Impact cross:** swept against both ship and moving body. Prediction stops at first contact, preserving body, point, normal, relative velocity, predicted timestamp, and referenced local frame.
- **Braking and landing information:** target closing/opening speed, finite-thrust braking estimate, target impact countdown/speed, and near-ground relative speed and angle-to-upright.

Warnings are conservative about contact class: speed alone is not safe. Body names include their μ in map views and spatial labels at wide scales; altitude and strongest influence are always in the flight panel. Impact countdowns derive from `impact.duration − currentTime`, not a frozen label from the previous prediction rebuild. Per-expression orbital samples are cached inside individual fixed prediction steps, then the cache is discarded; they are never stale across simulation ticks.

## 4. Mission, survival, and economy loops

### Contracts and open exploration

The immediate target is Mote and the opening message points the player to the engine. Tab cycles the three visible contracts. T opens a live local-system map, a known-universe map, a contract list, and a places list with free navigation targets. Course selection does not discard or complete the underlying mission. Landing does not require choosing a destination through a menu.

Arrival generates three nearby choices using distance, system tier, and seeded variation. The indexed choices bias toward progressively more distant systems. LAND pays when the ship achieves a valid touchdown on its target; SURVEY requires three continuous airborne seconds at close altitude. A survey must be closer than 2 km to count as avoided contact, stay outside the body, and remain inside `radius + max(14, 0.6 × radius)`. Its progress decays at twice real simulation time after leaving the zone. Selecting an uncompleted mission makes it the live objective; landing chooses free course text instead of changing the contract.

Landing rewards follow `55 + distance × 0.18 + tier × 35 + stage × 9`, rounded to 5 credits, plus 25 for landings. Contract rewards are never scaled by spent money. New first-hop discovery also updates the visited-system set.

Opening fixed inspiration missions are **95 CR** for Mote, **150 CR** for a Cinder survey, and **220 CR** for an Iona landing. They may be attempted in any order. Mission generation then continues indefinitely.

### Contact and death

A swept segment–circle test uses the ship and each body's start/end states to find the earliest contact fraction. It cannot tunnel through a body in one fixed step.

| Contact quality               | Rule                                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Safe                          | relative orbital speed ≤ safe threshold; normal speed < 90% of safe threshold; attitude dot(up, outward normal) > 0.34 |
| Rough but potentially settled | nonfatal, attitude dot > −0.05, normal speed < 1.9× safe, speed < 2.25× safe                                           |
| Fatal                         | speed > 3.2× safe or normal speed > 2.75× safe; zero hull is immediately fatal, and stellar contact destroys the ship  |

Other risky contact deducts at least 5 integrity, scaled by excess speed and an upside-down multiplier. Non-settling contact has a damped physical rebound and spin. Settled ships subsequently follow that body's actual orbit, pad angle, and spin.

Death sets a proper game-over modal, destroys the current craft, and shows mission score, best score, landings, visited systems, and the specific loss reason. A new run requires the actual button. Hull zero can result from a crash, stellar heat/radiation, or debris; fuel exhaustion alone does not arbitrarily kill the pilot.

### Ports and recovery

Every surface has fuel and hull service. Upgrades are stocked at Haven, some larger ports, then vary by a stable hash of seed, body, and system type. A depot's stock does not randomly reroll when the panel reopens.

| Transaction    | Exact rule                                                                |
| -------------- | ------------------------------------------------------------------------- |
| Fuel           | `ceil(missing kg × 0.65)` credits; up to available money                  |
| Partial refuel | Amount floors to 0.01 kg at 0.65 CR/kg, then rounds the resulting cost up |
| Hull           | `ceil(missing integrity × 1.25)` credits; requires the full repair cost   |
| Resale         | 60% of the last installed level's purchase price, rounded down            |

| System        | Installed values                                                            | Purchase prices    |
| ------------- | --------------------------------------------------------------------------- | ------------------ |
| Vector engine | 19 / 23 / 27 / 32 km/s²                                                     | 180 / 420 / 780 CR |
| Cryo tanks    | 100 / 145 / 205 / 280 kg                                                    | 140 / 330 / 640 CR |
| Ablative hull | 100 / 135 / 175 / 225 integrity, +0.0 / 0.9 / 1.8 / 2.7 km/s safe threshold | 170 / 390 / 710 CR |
| RCS gyros     | 3.5 / 4.5 / 5.6 rad/s²                                                      | 150 / 360 CR       |
| Deep forecast | 75 / 105 / 140 s                                                            | 210 / 480 CR       |
| Thermal weave | 0% / 55% / 82% stellar resistance; half as effective on rings               | 260 / 620 CR       |

Larger tank/hull levels add capacity and the same amount of current fuel/hull on installation. Selling never leaves either above the lower capacity. Essential services do not depend on owning upgrades. A pilot under financial pressure can recover resources by selling an owned system.

If the tank is empty, the ship is airborne, and five simulated seconds pass, **Emergency recovery** becomes available in pause. It returns the pilot to Haven, advances 45 simulated seconds, sets fuel to at least 35 kg and hull to at least 40, and takes `min(currentCredits, 120)`. This explicit service does not increase mission score. It is the deliberate soft-lock prevention for a poor or stranded pilot.

Wallet and mission score are distinct. `score` is lifetime contract credits earned this run, not cash left after spending. Best score is the maximum of that value and the locally stored best, saved at death. Sound preference and best score use localStorage on the device.

## 5. Presentation and input

- The canvas redraws all moving positions from simulation time. The star field has slight parallax, but the technical crosshair and axes never rotate with the ship.
- Camera focus and logarithmic zoom use frame-independent exponential smoothing. Ordinary flight preserves a readable ship/target relationship without letting a distant target force the whole scene into a postage stamp.
- Holding system view fits the complete local system and disables target-specific framing until release. User wheel, pinch, and minus/equal zoom bias the automatic camera; close-up limits retain a usable pad view.
- Canvas backing dimensions use viewport size × capped device pixel ratio (`2.5` maximum). The test phone is 390×844 at DPR 3 with a 975×2110 backing canvas, rather than a low-resolution stretched bitmap.
- When the ship is tiny, an inset retains its attitude, main exhaust and RCS cues. Nearby terrain and local velocity remain visible. On desktop the inset is placed below the right target panel, not over it.
- Target bracket, edge arrow, range, closing speed, target μ, body landing marker, refuel/hull bars, spooled power ticks, fuel warning, heat vignette, and impact crosses are separate signals. Multi-line labels avoid their earlier screen-space rectangles where possible.
- Touch has independent holds for BOTH turning directions, prograde, retrograde, main engine, warp, system view, and optional target aim. Small utility buttons cover stabilizer, next target, map, station, and pause. Simultaneous pointers can steer and thrust together; cancellation/lost capture clears held inputs.
- Two pointers on the canvas produce logarithmic pinch zoom. Pointer ownership is independent of the flight buttons. Browser gestures/default key actions relevant to the game are prevented; blur clears held controls, and hidden-document handling pauses.
- A consistent technical typeface, high-contrast text, colored focus outlines, responsive map/station panels, viewport-safe bottom spacing, and semantic status regions serve keyboard and phone play. Reduced-motion preferences affect CSS ornamentation, not physics correctness.
- Audio is a quiet three-oscillator background drone with low-pass-filtered sawtooth engine audio, tonal UI/reward/discovery cues, landing/launch sounds, and damage/game-over cues. It unlocks on a user gesture. **Sound** in pause persists on/off; unsupported WebAudio leaves a playable visual game.

## 6. Validation and audit

`npm test` covers **21 deterministic checks**, including complete first-contract powered flight, scan timing/payment, services and stock, partial fuel, upgrade behavioral effects and resale, rescue, score preservation, real death/best score, frame-rate/warp equality, all-side takeoff, orbit stability, RCS momentum, attitude assistance, prediction equality, launch clearance, local-frame transitions, and first-contact speed/timing.

`npm run test:browser` uses installed Google Chrome through Playwright. It covers a 1920×1080 desktop and a 390×844 DPR 3 phone, screenshots both titles and gameplay, advances an actual takeoff, uses keyboard menus, flies the seeded first mission in Chrome, checks the Mote depot restriction, exercises a clearly identified Haven port fixture for repair and purchase/resale, verifies touch holds/releases and a simultaneous thrust+turn, checks system-view touch behavior, map navigation, station/pause controls, cancellation, and pinch zoom. It collects page/console/request failures and writes `artifacts/browser-report.json`. After load, the running game is also exercised with the browser context offline and asserted to make no backend requests.

The restricted-input test pilot is validation code, not part of the player game. Its purpose is proving that a genuine control sequence can produce a powered touchdown and earn the opening reward; it does not install a real-game autopilot or modify ship physics. Browser port-only fixtures are not counted as physical flight tests.

### Final baseline trace

| Requirement                                    | Implementation evidence                                                                         |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Arc turn with persistent momentum              | `rotateShip`, bounded optional stabilizer, off-mode test                                        |
| Prograde/retrograde thrust direction control   | Complementary RCS control uses current relative velocity; real engine remains required          |
| Strongest-body crossfade                       | `gravityAt` strongest-field/domain smoothstep plus parent tidal balancing                       |
| Slow-to-start instantaneous-stop engine        | `advanceShip`, powered spool; zeroing only on release, tested finite burn                       |
| Time warp without extra force                  | `Game.update` repeats identical full steps; deterministic warp test                             |
| Credible continuous moving world               | Keplerian bodies, inherited parent and spin states, seeded outward generation                   |
| Primary and local paths                        | Distinct cyan/world and dashed/local paths, per-sample reference ids, timeticks                 |
| Impact location and ETA                        | Shared swept detector; forecast terminates at first contact and retains a live impact countdown |
| Automatic plus manual zoom, whole-system hold  | Exponentially eased camera, zoom bias, `V` and touch `systemView` hold                          |
| Tiny-ship clarity                              | DPR canvas, engine/RCS drawing, attitude/local-velocity inset, selected target bracket/arrow    |
| Physics without autopilot                      | Test pilot outside runtime; actual RCS/engine integration; explicit paid recovery only          |
| Moving-body takeoff urgency and safe landing   | Real engine clearance, gravity, swept contact, attitude + velocity validation and warning       |
| Three-command selection and missions           | Tab, T/map/mouse/keyboard confirmation, live targets, LAND and SURVEY progression               |
| Continually generated missions and new systems | Seed-based choices and outer-boundary expansion; no terminal victory state                      |
| Fuel, hull, credits, upgrades, recovery        | All implemented as simulation state and service actions; stock variety and 60% resale           |
| Score/best preserved despite spending          | `earned` is separate from wallet; local best checked on loss                                    |
| Communications disappear/close                 | Timed notice message holder and close control; game-over screen requires button                 |
| End-to-end deployment                          | One HTML entry point, relative CSS/ES modules, static HTTP only, offline active-play check      |
| Sound switch                                   | Persisted WebAudio master setting; pause menu toggle                                            |
| Every touch control                            | Held flight controls plus utility controls, multi-pointer state, cancellation, pinch            |
| Readable UI at both target sizes               | Responsive DOM layouts, DPR-aware canvas, high-DPI mobile browser screenshots                   |

Validation does not claim a guaranteed safe outcome for arbitrary input from the opening landing site. It demonstrates a real achievable path using ordinary flight controls, visible guidance, recoverable poor landings, essential services, and honest hazards. Coast predictions are bounded in horizon and explicitly stop at impact. Future engine inputs naturally change a path; the player can read that from the changing forecast rather than from concealed corrections.
