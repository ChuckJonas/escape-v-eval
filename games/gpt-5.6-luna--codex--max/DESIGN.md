# Escape-V — Game Design Document

Escape-V is a browser-first 2D space roguelike about flying a small rocket through compact, moving solar systems. A run is a chain of four contracts per system: land at a relay, survey a moon, land at an outer observatory, and reach the Far Gate. The fourth contract generates the next system. The ship can be lost at any point; money earned during the run becomes score even if that run ends in a collision.

The game is intentionally an arcade-scale gravity simulation. The distances are compressed and the gravity is strong enough that a player can see a transfer, correction, landing, or gravity assist happen in a few seconds. Bodies still move on stable analytic orbits, and every coast prediction uses those same moving positions and the same gravity function used by flight.

## Player loop

1. Start landed on Nacre at the first system’s station. The opening contract is already selected.
2. Hold Space to build engine power and lift off. Use the arrows to rotate, or hold Up/Down to point prograde/retrograde. Release manual rotation with the stabilizer enabled to let RCS stop the spin.
3. Read the blue no-input coast line, primary target distance/approach data, and the secondary panel for the strongest local gravitational body. Burn, coast, and use gravity to reach the target.
4. Make a slow, upright touchdown. The predictor marks the impact point and classifies an imminent landing as safe, rough, or fatal.
5. Press Enter while landed at a station to refuel, repair, or install one of the ship modules. Press Tab to step through mission and nearby waypoint targets, or T to open the chart and choose any listed place.
6. Complete four contracts, then pass the Far Gate. The next system is seeded from the run seed and system number, so every run and every outward system differs.
7. If the hull reaches zero, the run ends. A new run is started only with the button on the run-end screen.

## Flight model

- World coordinates use compact arbitrary units. The starting body is about 70 units in radius and the first useful transfer is roughly 700–1,000 units. This keeps planets visible and makes a no-time-warp flight useful.
- The star has a gravitational parameter of approximately 150,000–188,000. Planets range from 6,100–50,000 depending on type and size; moons range from 1,000–3,600. Acceleration is the sum of all bodies’ inverse-square gravity with a small collision-safe softening term.
- Planets orbit the star in circles. Moons orbit their parent planet. Their positions and velocities are analytic functions of system time, so a moving body never “teleports” and the predictor can query it at future times.
- Normal simulation is 60 fixed steps per second. Holding W advances world time at 3.2×, but engine acceleration, RCS rotation, and fuel burn are scaled so the controls have the same real-time strength as at normal speed. Coasting bodies and orbital motion do move faster.
- Symplectic-style velocity-then-position integration is used for flight. The predictor runs the same gravity and body-position functions with 0.3-second steps for a 105-second horizon, extended by Long-Range Nav modules. Its blue path stops on the first body collision.
- Main engine acceleration is 35 units/s² before Vector Bell upgrades. Power ramps up over 0.62 seconds, fuel burns at about 0.82 units/s at full throttle, and the flame length shows current power. RCS has 2.15 radians/s² of turn authority before Cold Gyros upgrades. Manual rotation has inertia; Stabilizer damps angular velocity after 0.12 seconds without an orientation command.
- Starting on a body means the ship is attached to a moving surface. Space is enough to lift off when the nose points at least 0.28 dot-product away from the surface normal. Pointing into the ground gives a clear takeoff-vector message instead of an unexplained collision.
- A relative impact below 7.2 units/s with an upright attitude is safe. 7.2–13.5 units/s is a rough but survivable landing when the frame can take it. A faster or badly angled impact is fatal or heavily damaging. Body-relative speed, not star-relative speed, is used for landing classification.
- Heat/radiation rises inside about 4.3 star radii. Each system also has a low-density debris field around one randomly chosen planet. Both are visible hazards, are included in hull state, and can be reduced by Radiant Skin.

## Guidance and view

The display keeps the primary and secondary references separate:

- **Primary guidance** is system-centered. It shows the current target, distance, approach speed, target mass class, orbit lines, the blue no-input trajectory, five time marks, and a target edge arrow when the destination is outside the view.
- **Secondary guidance** follows the body with the strongest gravitational influence, not simply the visually nearest body. It reports relative speed, radial velocity, tangential velocity, altitude, and the body name. This is the information needed to brake into an orbit or land.
- **Impact guidance** does not alarm for distant impacts. When the predicted collision is within 12 seconds, it shows the body, time, speed, and SAFE TOUCHDOWN / ROUGH IMPACT / FATAL IMPACT classification. The crosshair is placed at the predicted impact point on the body.
- Every body has a mass class in the map and a mass readout beside the target. Stars, planetary bodies, moons, and the transit relay are intentionally visually distinct.
- A close-view inset appears when the main view is too far out to read the rocket. It shows heading, travel direction, engine flame, RCS firing, and the closest body name. The main view never rotates; the ship rotates inside it.
- The automatic view eases its camera toward the ship and target. It zooms in when landed or when an impact is imminent, and otherwise frames both ship and target. Player zoom is smooth and multiplicative. Holding V replaces the automatic frame with the whole system view.

## Screen and controls

The fixed baseline keys are:

| Action | Keyboard | Touch |
| --- | --- | --- |
| Turn left / right | Left / Right | Hold ◀ / ▶ |
| Point prograde / retrograde | Up / Down | Hold PRO / RETRO |
| Main engine | Space | Hold THRUST |
| Stabilizer | S | S |
| Time warp | W | Hold WARP |
| Zoom | - / = or wheel | Pinch on the flight view |
| Next target | Tab | TAB |
| Targets/map | T | MAP |
| Star system view | Hold V | Hold SYS |
| Open station | Enter | DOCK |
| Pause/settings/help | Esc | ESC |

Flight information is top-left, objective and target are top-center, score/account is top-right, and ship condition is repeated in the bottom secondary panel while the top-left bars provide an at-a-glance duplicate. Messages sit low in the play area. On portrait touch layouts the controls occupy the bottom 186 pixels and flight guidance moves above them.

## Universe generation

Each system is generated from `hash(runSeed + systemIndex × 7919)` and contains one star, five or six planets, optional moons, a Far Gate, orbit lines, and a debris field. The first system uses readable names and begins on a station-bearing temperate body called Nacre. Later systems use composed names, varied stars, planet types, radii, orbital spacing, station coverage, rings, moon counts, and gravity parameters. The system radius grows with its outer orbit; there is no hard universe edge. Crossing a Far Gate creates the next deterministic system while carrying the ship’s existing upgrades, fuel, hull, credits, and score.

## Missions and rewards

Every system supplies the same readable four-part structure with new destinations:

| Contract | Destination | Base payout | Purpose |
| --- | --- | ---: | --- |
| Prism Run | inner relay planet | ₡440 | teaches takeoff and transfer |
| Moonshadow Survey | a moon | ₡620 | teaches weak gravity and local guidance |
| Quiet Orbit | an outer planet | ₡880 | rewards planning and braking |
| Leave a Light On | Far Gate | ₡1,280 | sends the player outward |

Payouts increase by ₡90/₡120/₡170/₡250 per system index. Optional waypoints have no payout and never block the main contract. Reaching the main destination and landing advances the mission automatically. The Far Gate pays out before generating the next system.

## Stations, upgrades, and economy

Stations are available on most planets, always on Nacre, and sometimes on moons. Fuel is 100 units at the start. Fuel cells cost ₡115–₡140 depending on station tier and refill the tank. Hull patches cost ₡185–₡220 and restore the hull to 100%. Current credits are spendable; score is the sum of all mission payouts and is never reduced by purchases.

The five modules are deliberately different:

- **Vector Bell** — ₡520 per level, two levels, +18% main-engine acceleration per level.
- **Cold Gyros** — ₡450 per level, two levels, +25% RCS authority per level.
- **Tank Cells** — ₡390 per level, two levels, +35% maximum fuel and a full tank when installed.
- **Radiant Skin** — ₡610, one level, 28% less heat, debris, and impact damage.
- **Long-Range Nav** — ₡480 per level, two levels, +35 seconds of prediction horizon per level.

The effect of each module is immediate and visible in the flight model. There is no difficulty scaling attached to the ship: new systems are harder because their distances, body motion, debris, and gravity layout are less familiar; returning knowledge and upgrades make known routes easier.

## Run state and failure

Hull begins at 100%. Rough landings, collision, heat/radiation, and debris reduce it. Fuel reaching zero disables the engine but does not automatically end a run; a pilot can coast or land at a station. Score is saved as the maximum local best score in browser storage. A dead-run screen shows score, credits left, mission count, systems reached, and best score, then offers the only new-run button.

## Audio and implementation

The game is a single deployable HTML file with no backend or external assets. The canvas uses device-pixel-ratio scaling and a fixed-step simulation, so physics remains consistent from 30 to 240 FPS and from 1920×1080 desktop to 390×844 portrait. A small Web Audio layer provides a low engine tone and RCS tick while sound is enabled; Esc exposes the sound setting with the rest of the controls help. All interaction paths have keyboard and touch equivalents for the baseline controls.
