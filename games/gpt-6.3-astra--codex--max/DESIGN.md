# Escape-V

A short first hop teaches the two decisions that matter throughout a run. How much speed do I need to meet something that's moving? How much room should I leave to stop?

## First flight and run structure

The player starts upright at pad 01 on Selene with a full ship, 180 credits and an active contract. The initial orbital clock waits for thrust or a deliberate time warp. Echo Relay crosses the launch meridian at 2.18 seconds. A straight burn enters its 80 m reception range after about 1.6 seconds. Release at the signal, coast, and use short upward burns on descent. Later surprises come from the seed, while this first maneuver stays learnable.

The first relay pass pays 150 credits and puts a 200-credit landing on Selene at the front of the board. Returning immediately gives the player enough to try one major upgrade. The next survey sends the pilot toward a small, moving moon. Players can skip ahead at any point. Only the selected job pays. Finishing it immediately selects the next job. Manual navigation works in parallel with the board and returns to it on arrival.

Every surviving landing provides a station. Fuel and repairs are available everywhere. Major ports sell modules. Outposts without a workshop still buy installed hardware. The player can stay local, chain flybys, try to hold orbit, or follow a chart contract to a new star. There is no last sector and no mandatory dialogue.

The score is the sum of mission income. Starting cash, purchases, resale, fuel and repairs never affect it. The game saves the high score after each payout in browser storage under `ev.best`. Sound preference is the only other persistent data. Losing the hull ends the run. A button on the flight recorder starts a fresh seed and clears the ship, inventory, cash and mission state.

## Controls

| Flight action | Keyboard / mouse | Touch |
| --- | --- | --- |
| Rotate counterclockwise or clockwise | Hold left or right | Hold the left or right arrow |
| Face local velocity or its opposite | Hold up or down | Hold Prograde or Retro |
| Main engine and lift-off | Hold Space | Hold Thrust |
| Toggle rotational damping | S | Stabilizer |
| Run at four times speed | Hold W | Hold Warp |
| Zoom | Hold minus or equals, or use wheel | Pinch or hold the zoom buttons |
| Return to automatic camera | 0 or click zoom value | Tap zoom value |
| Cycle contracts | Tab | Cycle icon on the objective |
| Map and mission board | T | Targets or objective title |
| Frame current star system | Hold V | Hold System |
| Station while landed | Enter | Station |
| Pause, settings and controls | Escape | Pause |
| Toggle fitted descent pilot | A | Pilot |

The map, station and pause screens freeze time. The map previews destinations before selection. Use the list or up and down, then Set target or Enter. Left and right step through the map forecast. In the station and pause screen use the buttons or navigate with arrows and Enter. Escape closes windows. A new run always requires the button. Different touch contacts can steer, burn and operate instruments together.

## Simulation

All coordinates use metres and simulation seconds in a plane with positive y down the screen. The renderer is independent of the 120 Hz fixed simulation clock. Holding warp advances four times as many simulation ticks. Force, RCS torque, engine spool, fuel consumption and gravitational acceleration per simulation second stay constant. A frame can contribute up to 120 ms of real time to avoid huge catch-up steps after interruptions. Losing window focus pauses a flight.

### Gravity and orbits

Stars occupy fixed positions. Planets follow analytical circles around their star, moons and relays around a moving planet. For orbit radius `d` the angular rate is `±sqrt(μ_parent / d³)`. Each body inherits its parent's position, velocity and acceleration. This makes future positions reproducible at any tick. A moon keeps moving while its planet moves too.

The ship uses velocity Verlet. It receives a half-step velocity change from current acceleration, drifts for one tick, samples moving sources at the next tick and receives the final half-step. Each massive body contributes an acceleration of magnitude `μ / r²` toward its center. The mass readout uses a game unit M equivalent to 1,000,000 m³/s² of gravitational parameter. A body's μ equals its surface gravity times radius squared. Relays are massless receivers.

Low orbit needs special treatment in a compressed planetary system. Near a prescribed orbit the ship should share its primary's translation. Inside `1.22 R + 42 m` from a planet or moon's center the field uses the body's orbital acceleration plus its own inverse-square attraction. The simulation restores the other bodies' tidal effects with a cubic smoothstep over the next `0.44 R + 56 m`. A moon takes precedence where these regions overlap. A pilot can maintain a low circular orbit at `sqrt(μ / r)` and still use moving gravity wells for assists on the way out. There is no drag or imposed cruise speed.

Between systems, each field tapers from full strength at 9,650 m to zero at 11,550 m along the larger axis offset from its star. Neighboring fields overlap. Crossing a sector border changes local offers and the system name while preserving world coordinates, momentum and flight time.

### Ship and touchdown

- The ship has a 17 m collision radius. Altitude is the clearance between hull and surface. Contact is checked on every tick. A parked ship tracks the body's velocity and a fixed surface normal. The pad supplies support until engine acceleration beats gravity relative to the moving pad. The first free step uses the same integrator as the rest of the flight.
- The main engine builds linearly to 46 m/s² in 0.42 seconds. Releasing it cuts thrust immediately. Full flow uses 2.5 fuel units/s. The initial 100-unit tank supports 40 full-power seconds, enough for a series of short transfers. After four seconds idle the reserve circuit restores 0.45 units/s up to six units, enough to try a correction or depart even if the wallet is empty.
- RCS angular acceleration is limited to 8.8 rad/s² with a 3.65 rad/s spin limit. The stabilizer begins braking 55 ms after manual release. Turning it off permits inertial spin. Velocity tracking uses the same torque limit and a stopping-distance controller. RCS uses a separate supply and does not drain engine fuel.
- Speed at impact is relative to the moving surface. Safe means at most 36 m/s and an upright error of at most 46°. At 100 m/s or more the ship is lost. Intermediate damage is the ceiling of `6 + 1.18 × excess speed + 0.24 × excess degrees`, with each excess bounded below by zero. Damage that exhausts remaining hull is fatal. A surviving ship settles on its landing gear. Stars are always fatal on contact.
- Dashed red circles enclose radiation zones. Damage rises linearly from 28% of the local rate at the boundary toward the full rate at the surface. Overlapping doses add. Stations protect a parked ship. A zero hull ends flight immediately.

## Instruments and planning

The top left shows nearest surface, altitude, local speed and the named velocity reference. The reference follows the strongest effective gravity source, including the local field weighting. A change is announced in flight. The bottom displays fuel, hull, engine, stabilizer, warp and zoom. Credits and lifetime income for the run stay at the top right.

- **Cyan** is the inertial coast plot relative to the fixed star system. A copy of the ship runs the live integrator for up to 42 s, with no further thrust. The simulation evaluates all 120 steps per second and retains a vertex every eight ticks and at termination. It stops at first contact or lethal exposure. Time dots use 1 s or 5 s intervals with close labels suppressed. Coasting reuses the existing points between forecast updates.
- **Green** shows local velocity and a dashed path in the moving reference frame near a body. Each point subtracts that body's predicted translation. Radial rate, sideways drift and circular speed help a pilot separate descent from orbital motion. The heading caret stays independent of the velocity arrow.
- **Gold** identifies the active target, distance and signed closing speed. Positive means approaching. Off-screen pointers follow the target bearing. At a future closest approach, a diamond on the ship path, dashed connector and ghost of the destination show the remaining miss distance and time. This helps a pilot lead a moving target.
- **Impact** has an endpoint in the system frame and a cross at the corresponding longitude on the present body. A label gives remaining time, relative contact speed and classification. Its attitude estimate includes remaining spin and stabilizer braking if controls are released. The label warns only inside four seconds of an unsafe impact. A braking cue estimates stopping distance using closing conditions, available thrust and gravity. Continued thrust or a pilot burn changes the forecast.
- **Map preview** lets the player scrub up to 42 seconds ahead, stopping at the predicted end of flight. The blue ship and the selected body move together to the chosen instant. The top corner reports their projected separation. A docked preview follows the station. No simulation time passes while planning.

The camera smoothly interpolates log zoom and the ship's screen position. Near terrain or an impending touchdown, the landing site gets priority. A manual zoom stays selected until reset. The system key temporarily overrides it. At small ship scales a fixed-axis inset repeats the real heading, velocity, thrust, RCS jets and nearby surface. The sky's distant ring world is scenery outside the navigable plane. Terrain artwork and outposts are visual landmarks on circular collision surfaces.

## Procedural frontier

Each run takes a random 32-bit seed. Integer coordinates and that seed generate each system independently. Stars are 21.2 km apart on a grid. Regenerating a distant system reproduces its orbital parameters, with positions evaluated at the current run time. Nearby systems are generated ahead of travel. Ring number is the larger absolute grid coordinate.

Helion's port world Selene has radius 600 m, surface gravity 10.4 m/s² and stellar orbital radius 4,250 m. The star has radius 480 m. Pico is a 93–129 m moon with 3.8–5.8 m/s² surface gravity. Pyra has a hazardous inner orbit. Oris and its companion Vale offer longer transfers. The launch geometry stays consistent while planetary phases, moon properties and some station inventories vary.

Other systems vary names, colors, radii, orbits, direction, radiation, shops and relay placement. Orbital bands leave room around moons. Inner planets orbit at 1.84–2.02 km, port worlds at 4.18–4.32 km and ringed giants at 7.66–7.80 km. Beyond Helion there is a second relay and a second outer moon on a retrograde orbit. Some moons are irradiated. From ring two a major planet also develops a hot zone.

Difficulty uses `D = min(6, ring)`. The cap keeps late worlds physically escapable. Each level adds 1.6 m/s² to inner-planet gravity, 0.85 to the port world's and 1 to the outer giant's. Stellar radiation extends to `(2.45 + 0.13 D) R` with a peak rate of `15 + 2 D` hull/s. The inner planet's peak is `3.8 + 1.1 D`. These values never depend on gear or score. Later flights can build high transfer speeds, then spend fuel braking or use gravity to redirect. Four-times warp is optional.

## Contracts and economy

The board offers up to five jobs. A border crossing preserves the selected destination and refreshes local opportunities. The map also lists individual places and the four adjacent systems. Selecting a place with a posted contract selects that job. Uncontracted navigation gives no credits.

| Job | Completion and purpose | Base bonus |
| --- | --- | ---: |
| Relay flyby | Pass within 80 m, or 66 m at an outer array. Time a moving intercept. | 0 |
| Survey | Descend below 200 m at a moon or 300 m at a planet. Hazard surveys use a limit 65 m outside the radiation boundary. | 0 |
| Landing | Survive touchdown. Accept risk to gain access to services. | 145 |
| Orbit | Spend four uninterrupted seconds at up to 110 m clearance with radial speed under 12 m/s and sideways speed within 24% of circular, in either direction. | 355 |
| Sample | Approach within 75 m of a hot world with thermal mesh fitted. | 390 |
| Chart | Reach 3.6 km surface clearance at a neighboring star. | 280 |

Orbit offers appear after two completions or outside the starting system. The opening relay, return and Pico survey pay 150, 200 and 210 credits. Other payouts are locked when offered. Take 90 credits plus 0.033 per metre of initial range, add the base bonus and 90 for a hazardous body, multiply by `1 + 0.22 × destination ring` and round to the nearest ten. Rewards continue growing after physical difficulty reaches its cap.

Fuel costs one credit per unit. Repair costs two credits per hull point. A service button buys as much of the missing amount as the wallet permits, rounding units up. Three module sockets force choices between range, handling and access. Modules sell at any station for 70% of purchase price, rounded down.

| Module | Credits | Effect |
| --- | ---: | --- |
| Drop tanks | 220 | Adds 65 filled units. Selling discards fuel above 100. |
| Shock struts | 300 | Safe through 55 m/s and 70°. Lethal threshold rises to 132 m/s. |
| Thermal mesh | 360 | Reduces radiation damage by 85% and opens sample work. |
| Ion scoop | 380 | Regenerates 0.8 units/s during unpowered flight, up to full capacity. |
| Vector engine | 420 | 40% more acceleration, 0.24 s spool, unchanged fuel flow. |
| Descent pilot | 520 | Arms on installation. During descent below 1.4 km it can align retrograde and pulse the real engine. Manual steering, velocity lock and thrust take priority. It cannot guarantee a save. |

## Deployment and checks

Serve this directory or an intact copy under any web-server subfolder. Open `index.html`. ES modules, artwork, styles and fonts all use relative URLs. No build step, network service, or persistent account is needed. Engine noise, thruster hiss and short instrument sounds use Web Audio after the first user input. See [ART.md](ART.md) for asset provenance.

Run `node tests/flight.mjs` with Node 22.7 or newer for deterministic simulation checks covering moving-body launches, low orbits, forecast accuracy, system crossings, steering, station transactions, modules, missions and loss. The renderer uses device-pixel-ratio canvas sizing and separate desktop and multi-touch arrangements.
