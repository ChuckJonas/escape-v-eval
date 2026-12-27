# Escape-V

_A small ship. A moving universe._

Escape-V is a solo, continuous-flight orbital roguelike. You are a courier in the Kestrel, a small rocket with a good view and very little ceremony. Read a coast trajectory, make a short burn, meet a moving world, land, and put the payment back into the ship. The run ends when the hull reaches zero or the pilot deliberately abandons it.

The finished game has no backend, build step, external assets, ads, accounts, or network dependencies. `index.html` is the entry point. All distances use compact game meters, with kilometers above 1,000 m. This is an intentionally miniature universe, not an astronomical scale model.

## The experience

The player starts secured to Verdant with full fuel, full hull, 180 credits, the stabilizer on, and the first contract already selected. Waiting on the ground is safe. There is no modal tutorial to dismiss. The flight director teaches the current action; the opening instruction recommends a roughly two-second burn followed by coasting.

Three contracts remain on the board. Tab cycles their targets. The chart also allows arbitrary destinations, including stations, moons, stars, and neighboring systems. Selecting a contract is free and immediately tracks it. All listed contracts can make progress, so a useful incidental pass can earn a reward. Completing the tracked destination selects its successor. Completing a background contract preserves a custom destination.

The first sequence is deliberately local: survey Morrow's moving relay, then land there for a parcel. Two other initial choices offer an inner-world delivery and the next star system. The player can ignore the recommended route immediately.

Stations pause the simulation and sell fuel, repairs, and equipment. Farther systems contain more expensive contracts, increasingly punishing radiation and debris, and heavy planets that need engine upgrades to depart. Difficulty is a property of a place. It never reads the player's upgrade level. Returning to a familiar world leaves its physical properties unchanged.

## Controls

| Action                            | Keyboard             | Touch                                         |
| --------------------------------- | -------------------- | --------------------------------------------- |
| Turn counterclockwise / clockwise | Hold ← / →           | Hold ↶ / ↷ with the left thumb                |
| Face prograde / retrograde        | Hold ↑ / ↓           | Hold PRO / RETRO                              |
| Main engine                       | Hold Space           | Hold the large THRUST button                  |
| Stabilizer                        | S                    | S button                                      |
| Time warp                         | Hold W               | Hold W, labeled 3×                            |
| Zoom                              | Hold − / =, or wheel | Pinch the flight canvas; − / + also available |
| Next mission                      | Tab                  | NEXT on the objective                         |
| Targets and map                   | T                    | Map icon                                      |
| Full star system                  | Hold V               | Hold expand icon                              |
| Open landed station               | Enter                | Open station button                           |
| Pause, settings, manual           | Esc                  | Pause icon                                    |

The one additional flight shortcut is **A**, which toggles the purchased rendezvous computer. The same toggle is available in the chart and pause menu; the entire game works without this shortcut. AUTO beside the zoom display restores automatic framing. In paused menus, arrows move between buttons and Enter activates the focused button. The run-end button is clicked or tapped to start a new run; flight keys do not restart it.

Keyboard and pointer releases, pointer cancellation, and lost pointer capture all release held controls. Losing window focus pauses and clears input. Touch supports simultaneous turning and thrust, with separate pointer capture for each control. The portrait controls remain at the bottom edge.

## Flight model

### Time and forces

The simulation runs fixed **1/60-second steps**, independent of rendering. The integrator is velocity Verlet. Holding W advances three times as much simulation time; it never multiplies thrust, torque, fuel efficiency, or controller gains. Live flight and prediction call the same integration, gravity, ephemeris, and swept-collision functions.

The engine produces **38 m/s²** before upgrades. Throttle rises at **1.8 per second**, reaching full power in approximately 0.56 s; release cuts it immediately. Fuel use is **1.25 units/s at full power**. A 100-unit tank therefore provides 80 seconds of full-power burning. Low fuel scales down the final burn rather than allowing negative fuel.

RCS applies up to **4.6 rad/s²** of torque. Angular momentum persists when the stabilizer is off. The stabilizer begins damping rotation **0.16 s** after releasing manual turn input, using proportional angular-velocity feedback, capped by the same RCS torque. It never selects a heading. Held prograde and retrograde use a bounded heading controller relative to the explicitly named strongest-gravity body. Releasing either returns to the selected stabilizer behavior. RCS uses the ship's electric system and does not consume main-engine fuel.

Every main-engine and RCS command is rendered at its nozzle. The same drawing function powers the ship and attitude scope. Opposed front and rear jets produce the correct visible torque. The main exhaust length responds to throttle.

### Moving bodies and stable orbits

Stars sit at fixed inertial positions. Planets and moons follow analytic circular ephemerides with angular speed `sqrt(parent.mu / orbitalRadius³)`. A moon inherits its parent's position, velocity, and acceleration. Positions are evaluated at the actual simulated time; neither prediction nor time warp freezes bodies.

The gravity model uses **smooth patched orbital frames**. In open space it sums inverse-square gravity from nearby stars, planets, and moons. Within a body's neighborhood it smoothly blends toward that body's two-body gravity plus its prescribed orbital-frame acceleration. This makes low orbits stable without pretending that the fixed ephemerides are a full N-body integration. It is an explicit arcade-model choice: uncorrected, massive prescribed planets would pull an orbiting ship away from a moon that was not receiving the same forces.

The neighborhood uses a Hill-like radius:

`H = orbitalRadius × cbrt(body.mu / (3 × parent.mu))`

The local model has full weight inside **0.65 H**, and a cubic smoothstep reaches zero at **1.25 H**. Large neighborhoods are blended before small ones, giving moons priority within their own neighborhoods. There are no instantaneous velocity or position changes at a boundary. Moving-frame encounters allow gravity assists and escape trajectories. The model intentionally prioritizes stable, readable, playable orbits over exact many-body energy conservation.

Gravity fades smoothly between **20 km and 32 km**. Spatial neighborhoods include enough neighboring systems to cover that range. Prediction generates the neighborhoods it will traverse as well; a future sector crossing does not introduce an omitted gravity source. Body surfaces stop trajectories before the interior gravity softening can matter.

### Starting system

`mu` is the effective gravitational parameter; displayed mass is its ratio to the local star's `mu`, labeled S.

| Body      |    Radius | Orbital radius / parent |        mu | Approximate period | Services                                               |
| --------- | --------: | ----------------------- | --------: | -----------------: | ------------------------------------------------------ |
| Peregrine | 105–130 m | Fixed star              | 3,600,000 |                  — | None; heat hazard                                      |
| Verdant   |     100 m | 1,080 m / star          |   130,000 |              118 s | Fuel, repairs, all equipment                           |
| Morrow    |      27 m | 255 m / Verdant         |    10,000 |               71 s | Fuel, repairs                                          |
| Ember     |      48 m | 570 m / star            |    60,000 |               45 s | Fuel, repairs, engine, shield, tanks                   |
| Ossuary   |     148 m | 2,230 m / star          |   480,000 |              349 s | Fuel, repairs, tanks, computer, struts, shield, nozzle |
| Wisp      |      36 m | 430 m / Ossuary         |    12,000 |               81 s | Fuel, repairs                                          |

The starting moon is close enough for a brief burn to reach its survey region. Inner-world travel and crossings to the outer planet take tens of seconds, not astronomical transit times. Orbital timing matters, but direct transfers are viable without time warp. Interstellar flight rewards accelerating early, coasting, and carrying fuel for the braking burn. The deep-space nozzle makes these crossings easier.

### Launch, contact, and landing

A landed ship is a surface constraint at `body.radius + 5 m`, attached at a fixed surface angle. It inherits the body's complete translational velocity. The only takeoff action is thrust. The constraint releases when the outward component of engine plus gravity, relative to the body's acceleration, exceeds **0.6 m/s²**. There is no launch kick, temporary collision immunity, or teleport. Swept collision excludes outward departure from exact surface contact and catches fast crossings of small moving moons.

Landing uses total velocity relative to the contacted body and nose angle relative to the outward surface normal:

| Outcome | Base rule                                                                                 |
| ------- | ----------------------------------------------------------------------------------------- |
| Safe    | Speed ≤19 m/s, ≤24 m/s at a refuge like Verdant; nose within 0.9 radians (52°) of outward |
| Rough   | Above safe speed or poor attitude, but at or below the fatal threshold                    |
| Fatal   | Speed >68 m/s, or contact with a star                                                     |

Struts add **8 m/s** to safe speed, **12 m/s** to fatal speed, and **0.15 rad** to allowed attitude per level. Rough damage is `clamp((speed − 12) × 1.35 + abs(angle) × 12, 7, 95) / (1 + 0.3 × strutLevel)`. A settled landing stops relative motion, aligns the resting ship with the surface, cuts thrust, and disengages the pilot. These are contact constraints, not flight aids.

## Guidance and view

The main dashed mint trajectory is inertial, relative to the current star system's fixed center. Its horizon is **65 simulation seconds** and it updates approximately every **0.42 real seconds**. It integrates every fixed step, stores points every **0.25 s**, and stops at the first swept impact. Labels mark 1, 2, 5, and then ten-second intervals when space permits.

The solid orange secondary trajectory subtracts the future position of the dominant body and adds its current position. This gives up to **16 seconds** of local motion around a body that is itself moving. The named frame is always visible; a frame change is announced for four seconds. Altitude and nearest body remain separately identified, so nearest terrain is not silently confused with the velocity frame.

Target brackets or an edge pointer provide name, surface distance, and signed approach speed. **Positive approach speed means closing.** The chart shows body masses, distances, services, hazards, and high-gravity warnings when a world's surface gravity exceeds available thrust. A regional chart mode locates neighboring systems and the outward route before the player selects a discovery contract.

Predicted contacts mark the corresponding surface point on the moving body, showing arrival time, relative impact speed, and safe/risky/fatal assessment at the predicted contact attitude. A prominent warning appears only for a non-safe impact within **7 seconds**. The forecast assumes released flight controls, including the resulting coast spin and stabilizer braking. An ongoing engine burn changes the next forecast, as expected.

The flight director is contextual: launch instruction, survey link progress, target-relative braking advice, local orbital speed and altitude band, exposure notices, fuel-reserve advice, and closest predicted encounter. The closest-pass marker also draws the target's future location, helping distinguish where a body is from where it will be.

Automatic framing includes ship and destination, switching to the nearby surface while landed or descending, or for a predicted contact within seven seconds. Camera position and scale use exponential easing. Manual zoom is a smoothly adjustable multiplier; AUTO resets it. Held V frames the entire local star system. The ship is constrained to the usable viewport. The view never rotates.

The attitude scope remains visible at every scale and shows heading, local velocity, engine, RCS, and nearby surface. Display resolution follows device pixel ratio, capped at 3× on phones and 2× on larger displays. Flight information is top left; objective at top; condition along bottom; radio messages low; phone controls at the bottom edge. The central flight space remains the primary visual focus.

## Universe and difficulty

A random seed defines each run. It controls phases, surface textures, colors, names, future-system variation, and mission choices. Revisited systems retain their seed-defined properties.

The universe is an unbounded outward chain embedded in 2D space, not a set of levels joined by teleporters. System centers lie approximately **10.8 km apart**, with a seed-dependent vertical sinusoidal offset up to **3.2 km**. The chart shows the local system and neighboring route. Flying across space continuously generates further neighborhoods. The player can return to previous systems.

For zero-based sector index `n`, geometric scale is `1 + 0.055 × min(n, 20)`. Orbits and radii scale by this amount; stellar `mu` scales cubically and baseline planetary `mu` quadratically. Frontier body radii vary by ±10%, with squared mass compensation. Non-refuge orbits vary by ±10% and use randomized phases. Moon angular velocities use their actual generated parent mass.

Depth is capped at 16 for the additional heavy-world mass multipliers: outer planets use `1 + depth × 0.085`, inner planets use `1 + depth × 0.045`. Eventually an unmodified engine cannot depart a heavy outer world. The chart warns about this before landing. Refuges keep dependable surface gravity; new hazards and destination choice, rather than player upgrades, determine danger.

Every third frontier system uses a pale blue star palette. Region labels, body textures, phases, colors, hazards, and supply choices provide variation within a consistent navigable structure.

### Environmental damage

Damage changes hull only; it does not secretly change the predicted flight path.

- Stellar heat within **3.4 stellar radii**: `14 × (1 − distance / heatRadius)` hull/s.
- Radiation around inner planets from sector index 2 onward, within **3 body radii**: `(1 + index × 0.45) × (1 − distance / radiationRadius)` hull/s.
- Outer-planet debris annulus between **1.45 and 1.95 body radii**: `0.6 + index × 0.25` hull/s.
- Ceramic skin multiplies all environmental rates by `0.6^level`.

Secured surface stations protect the ship from environmental exposure. Fuel exhaustion preserves inertia and RCS control. Each sector provides one emergency canister of **30 fuel**, charged at **60 credits**. Unaffordable cost becomes debt against later mission payments. This is a finite recovery opportunity, not automatic unlimited fuel. Coasting to a station, selling equipment, or opening the reserve can save a run.

## Contracts and economy

| Contract                   | Completion                                                | Reward                       |
| -------------------------- | --------------------------------------------------------- | ---------------------------- |
| Initial Morrow survey      | Within 95 m of surface, relative speed <65 m/s, for 2.2 s | 180                          |
| Initial Morrow parcel      | Land on Morrow                                            | 270                          |
| Initial Ember delivery     | Land on Ember                                             | 340                          |
| Initial frontier discovery | Enter the next system's radius (3,100 m × scale)          | 620                          |
| Generated survey           | Same survey conditions at the selected body               | Generated formula            |
| Generated delivery         | Land at the selected body                                 | Generated formula            |
| Orbital observation        | Maintain a local circular-speed band and altitude for 6 s | Generated formula +150       |
| Later discovery            | Enter the designated system radius                        | 620 +300 × destination index |

Generated local reward is **220 +170 × sector index + round(body orbital radius × 0.055)**. The first scan becomes the Morrow delivery. Later local replacements select a different body, with approximately 20% orbital observations, 22.4% surveys, and 57.6% deliveries. A frontier completion introduces a local delivery and preserves an outward contract.

Survey progress decays at 0.15 per second outside its conditions; orbital progress decays at 0.1. An orbital observation requires radial speed below **9 m/s** and total local speed between **72% and 130%** of circular speed. Its clearance band adapts to the body: minimum 3 m for bodies under 60 m radius, otherwise 15 m; maximum `max(minimum + 8, min(190, 0.58 H − body.radius − 5))`. The director displays the actual numbers for the selected body. This keeps small-moon observation contracts attainable in stable low orbits.

Fuel costs **1.1 credits/unit**; repair costs **1.5 credits/hull point**. A service button buys as much as available funds permit, up to full condition. There is no required dialogue. Stations without outfitters still accept resale of fitted equipment.

| Upgrade           | First level | Max levels | Effect per level                                                  |
| ----------------- | ----------: | ---------: | ----------------------------------------------------------------- |
| Vector engine     |         190 |          3 | +25% of base thrust                                               |
| Long-range tanks  |         150 |          3 | +40 fuel capacity, supplied with the added fuel                   |
| Soft-touch struts |         170 |          3 | Better touchdown speed, attitude tolerance, and damage absorption |
| Ceramic skin      |         210 |          3 | 40% reduction in remaining environmental damage                   |
| Flight computer   |         260 |          1 | Optional rendezvous pilot                                         |
| Deep-space nozzle |         330 |          1 | Double thrust where strongest raw gravity is below 1.2 m/s²       |

Upgrade price at current level `L` is `round(basePrice × (1 + 0.65 L))`. Selling refunds 65% of the last level's formula price, rounded down. Selling a tank discards fuel above the reduced capacity. Selling the computer disengages it. These choices trade endurance, forgiving landings, radiation access, heavy-world access, and automation against immediate solvency.

The rendezvous computer is **off until purchased and explicitly enabled**. It uses surface departure, moving obstacle waypoints, target-relative velocity control, RCS turns, and the ordinary main engine. It accelerates and brakes physically; it spends fuel and can be interrupted with manual flight input. It does not reposition or directly set velocity. It is still a pilot in an exposed rocket, not immunity to hazards or poor fuel planning. Turning it on is possible through the baseline menus.

Score is the **gross sum of all mission payments**, including money subsequently spent or used to settle reserve debt. Starting credits, resale proceeds, and unused balances do not count. Best score updates immediately after earnings and persists through `localStorage`, as does the sound preference. A new run resets the ship, seed, balance, contracts, discoveries, and current score, while keeping the best.

## Character, sound, and presentation

The art is drawn in Canvas: dark blue-green space, muted geological colors, warm orange guidance, restrained instrument typography, quiet stars, and fine orbit lines. Procedural surface textures are generated once per visible body and cached. No images or fonts are downloaded.

The courier network and station controllers offer short messages rather than blocking conversations. Every message can be dismissed, expires on its own, and is unnecessary for completing the game. The voice is warm, dry, and optimistic about a very small ship.

Sound consists of local Web Audio cockpit effects: filtered engine noise and brief control, reward, and damage chirps. There is no music. Audio starts after interaction, respects the pause-menu switch, and silences thrust while paused.

## Implementation and validation

- `src/universe.js`: seeded generation, persistent bodies, analytic ephemerides, spatial force neighborhoods.
- `src/physics.js`: integrator, gravity blending, local reference, landing classification, swept contacts, prediction.
- `src/game.js`: fixed-step loop, controls, contacts, missions, hazards, score, and flight computer.
- `src/render.js`: camera, procedural art, trajectories, target markers, scope, local and regional charts.
- `src/ui.js`: live instruments, touch-accessible menus, stations, controls, and contextual director.
- `src/upgrades.js` and `src/audio.js`: equipment definitions and cockpit effects.

`npm test` runs deterministic physics and generation checks. `node tests/browser.mjs`, with the development server running and Playwright/Chrome available, plays the opening contract through actual keyboard input, tests 240 moving-surface takeoffs, exercises menus and economy, checks controllers and all landing classes, flies the purchased pilot to three destinations, compares 30–240 fps flight, and plays through actual multi-touch and pinch events at 390 × 844 with a 3× display. It writes screenshots to `artifacts/`.

The implementation intentionally uses circular prescribed ephemerides and smooth local orbital frames rather than full N-body evolution. The predictor is exact for this chosen force model and released thrust. There is no automatic flight-time skip, instant transfer, or speed cap.
