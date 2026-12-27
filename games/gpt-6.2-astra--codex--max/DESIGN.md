# Escape-V

Escape-V is a 2D orbital survey roguelike. The Kestrel is a single-seat rocket with one main engine, a pair of reaction-control couples, and enough propellant for several short transfers. The pilot earns money by putting the ship in particular places at particular speeds. A flyby, a quarter orbit, and a touchdown each ask for a different flight plan.

## A run

A run opens on a prepared pad on Pelagos in the Vela system. The ship has 100 fuel units, 100 hull points, ₡120, and a score of zero. The stabilizer is engaged. The pad carries the ship with the moving planet and can support it indefinitely.

The first contract pays ₡180 for passing within 105 m of Luma. The pad initially faces the moon's bearing. Luma moves while the pilot prepares, so launch timing matters even on the first flight. An immediate two- to three-second burn followed by a coast usually reaches the survey volume in a few seconds. The passing moon gives the pilot a first experience of relative motion without requiring a landing. A successful opening survey assigns a ₡250 return delivery to Pelagos.

Later contracts send the pilot between ports, along low orbital arcs, and through arrival relays in other star systems. Touchdown opens access to fuel, repairs, and the local outfitter. Hull loss ends the run. The results screen contains the new-run button.

## Flight controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Apply counterclockwise or clockwise torque | Hold ← or → | Hold the corresponding turn button |
| Track local prograde or retrograde | Hold ↑ or ↓ | Hold Pro or Retro |
| Fire the main engine | Hold Space | Hold Thrust |
| Toggle the stabilizer | S | Stab |
| Run the simulation at 3× speed | Hold W | Hold Warp |
| Zoom out or in | Hold − or =, or use the wheel | Pinch the plot or use − and + |
| Track the next mission | Tab | Next on the objective card |
| Choose a contract or destination | T | Map in the header |
| See the entire current system | Hold V | Hold System or the ship scope |
| Open the port while landed | Enter | Open station |
| Pause, adjust audio, or read the controls | Esc | Pause in the header |

The focus button beside the zoom readout restores automatic framing. The pause menu also offers this action after a manual zoom. The desktop deck buttons accept mouse input. Touch inputs have independent pointer capture, so a pilot can combine thrust with rotation or alignment.

The map pauses the simulation. Its left and right arrow controls change lists, up and down preview destinations, and Enter tracks the selected row. The chart also accepts taps on bodies. Buttons throughout the menus support ordinary keyboard focus and activation. Releasing the system-view control restores the previous camera mode.

## Flight model

Distances are metres and velocities are metres per simulated second. Larger world coordinates point right and down on the screen. The displayed mass unit M gives a gravitational parameter of 900 m³/s² per M. Pelagos has a radius of 108 m and a mass of about 105 M. Its local circular speeds are around 25–29 m/s.

- **Clock.** A fixed accumulator advances the simulation in 1/60 s ticks. Time warp supplies three times as many ticks with the same thrust, torque, gravity, fuel consumption, and collision calculations per simulated second. Pause menus freeze the clock. Losing window focus releases held controls and pauses an airborne flight.
- **Bodies.** Planets follow circular orbits about their star. A moon's position, velocity, and carrier acceleration include its parent's orbit. Angular frequency is the signed square root of μ/r³. The mass-weighted displacement, velocity, and acceleration of all these orbits give the star its reflex motion about the fixed system barycentre. Ephemerides are evaluated from the run clock and cached so the predictor and live ship use identical body motion.
- **Gravity.** Every participating body contributes an inverse-square acceleration. Within 1.55 body radii of a planet or moon, the ship uses that body's central gravity plus its prescribed orbital acceleration. A smooth cubic blend returns to the combined field at 2.45 radii. This gives low orbits a consistent freely falling reference frame. In the space between worlds, the moving attractors bend the trajectory and permit gravity assists. System fields fade smoothly across the outermost 20% of their reach.
- **Integration.** Velocity Verlet applies half a gravity kick, advances position, then applies the end-of-step kick. Linear swept-circle intersections against moving bodies locate first contact within a tick. The gear envelope extends 6 m from the ship centre. Surface clearance in the instruments includes that envelope.
- **Engine.** Full thrust is 30 m/s². The engine spools linearly over 0.46 s, burns 1.5 fuel units per second at full power, and cuts off on release. The fuel cost follows actual power. Empty tanks leave the ship coasting under gravity with working RCS.
- **Attitude.** Manual RCS provides 7.2 rad/s² of angular acceleration up to 3.25 rad/s of spin. Spin persists in free flight. The stabilizer waits 0.10 s after manual turning, then applies opposing torque until rotation stops. Holding an alignment control drives the same RCS toward the velocity direction in the displayed gravity frame. Engine and RCS plumes use their actual commanded powers.
- **Takeoff.** The cradle allows about 55° of pivot to either side of the surface normal. Normal thrust must overcome the local support load, including carrier acceleration, with a 0.35 m/s² margin. The departing ship inherits the instantaneous surface velocity. Swept collision detection remains active from the very first free step.

### Contact and heat

Safe touchdown requires relative speed at or below 19 m/s and a nose within 0.93 radians of the outward normal, about 53°. The opening ship can make a small hop and settle safely under gravity. A rough landing costs the rounded value of 8 + 0.83 × impact speed + 9 × absolute attitude error in radians. An impact at 55 m/s, contact with a star, or damage that consumes the remaining hull destroys the ship. Landing struts raise the two speed thresholds to 28 and 73 m/s.

A star's hot region extends 1.8 stellar radii above the surface. Volcanic heat extends 0.9 planetary radii above the surface in Vela, increasing by 0.16 radii per difficulty tier up to an additional 1.4 radii. Exposure increases linearly toward the surface. Maximum losses are 19 hull points/s for stars and 7 + tier points/s for volcanic worlds. Thermal tiles reduce the loss to 24%. A docked ship is sheltered.

## Navigation and guidance

The mint line is the engine-off forecast in the inertial frame of the current system’s barycentre. It runs the live integrator, moving-body ephemerides, swept contact test, heat model, and released-control attitude model up to 36 s ahead. The line samples positions every 0.10 s and terminates at the fractional contact point or at thermal destruction. Time marks are anchored to the simulation clock, with two-second marks near the ship and six-second marks farther ahead. Closely spaced labels yield to the flight instruments.

The amber dashed bearing leads to the actual target. For a survey, the amber dotted perimeter shows the sensor limit. Closest pass is evaluated along the relative motion of the target and ship within each forecast segment. A future-target diamond, a connector, and the pass time show where their courses meet. The guidance distinguishes a resolved closest pass from a course still closing at the forecast horizon.

The secondary blue dotted path expresses the same forecast about the current gravity reference, translated back to the body's present position. A blue prograde pip shows local velocity. Telemetry gives relative speed, nearest-surface clearance, nearest body, and the strongest gravity source. A change of reference briefly displays the previous and new names. Radial and tangential speeds help the pilot remove descent or acquire an orbit. Near a world, the circular-speed readout gives the target sideways speed for the current radius.

The impact cross is attached to the struck body's present surface at the forecast contact angle. Time, relative speed, and safe, risky, or fatal grade include angular settling, equipment, and remaining hull. An unsafe contact becomes a warning inside six seconds. The approximate braking altitude includes a half-spool allowance and the distance needed to cancel inward radial speed with an outward burn against local gravity.

### View and instruments

Automatic framing fits the ship and destination during a transfer, then favours the local surface near takeoff or within seven seconds of a predicted impact. Camera position and logarithmic zoom ease toward their goals. The view keeps the same orientation. Off-plot targets have bearing arrows with distance and signed closing speed. The display treats opaque instrument panels as edges of the usable plot.

The system scope becomes a close ship inset when the main scale gets too small to read attitude. It shows the rocket, compass heading, local prograde direction, active jets, and a nearby surface. The upper-left telemetry and upper objective leave the central plot available for flying. Comms and warnings sit low. The bottom deck shows fuel, hull, engine power, flight state, credits, and score, with stabilizer, warp, and zoom states on their controls.

## Universe generation

A fresh 32-bit seed determines each run. A system is generated from its two signed grid coordinates and the run seed. Travel is continuous across the plane. Crossing between systems preserves ship position, velocity, fuel, and the selected destination. The active system changes when its barycentre is at least 35 m closer than the previous centre at a sector check. The check runs five times per simulated second.

Difficulty tier is the greater absolute grid coordinate. The origin is tier zero and is displayed as Sector 01. Along each axis, a system’s nominal centre is its grid index multiplied by 8,200 + 540 × ln(1 + absolute index) metres. Non-origin system centres receive up to 375 m of seeded offset on each axis. The orbital distance scale is 1 + 0.14 × ln(1 + tier). Nearby systems and future positions are cached. Distant entries can be regenerated from their coordinates.

| Family | Typical layout and flight character |
| --- | --- |
| Vela | Pelagos and Luma, inner volcanic Cinder, outer ringed Oriel and its moon Mica. Familiar names give the pilot landmarks. Terrain, orbits, and launch geometry vary with the run. |
| Ice belt | An ice primary, stony survey moon, hot inner neighbour, and ringed outer ice world. Ice atmospheres support the vapour scoop. |
| Ember belt | A volcanic primary and a 24% stronger stellar gravity parameter. Protected low approaches and short exposure times open valuable contracts. |
| Tidal chain | Ocean primary and outer ocean world around a star with 83% of the standard gravity parameter. Moving moons and coasting fuel collection favour orbital routes. |

The standard stellar gravity parameter is 2.15–2.53 million m³/s² times the square of the distance scale. The main orbital lanes begin at 770–840 m, 1,710–1,830 m, and 2,680–2,855 m before distance scaling. Planet radii stay compact. The primary moon orbits at 3.72–3.90 parent radii. Outer systems can add a counter-orbiting rocky world, guaranteed from tier two, and can omit the outer moon. Systems choose their orbital handedness and moon directions from the seed.

Outward travel increases surface gravity, heat exposure, system spacing, and rewards. These values depend on location. Returning to a familiar port with better engines, landing gear, or thermal protection gives the pilot a lasting advantage.

## Contracts, money, and score

Three offers are available. A contract preview shows its position, distance, task, and reward. The pilot can also select a local body or a relay serving one of the four neighbouring systems. Reaching a free-navigation destination restores a contract target. Only the tracked contract earns a payout. A completed job is replaced immediately, and crossing into another system brings new local offers.

| Contract | Completion and purpose |
| --- | --- |
| Close survey | Approach within 105 m of the surface, or 205 m with the survey array. A fast grazing pass can earn the reward without contact. |
| Surface delivery | Land at the named port. A survivable rough landing delivers the payload and may create a repair bill. |
| Orbital mapping | Fly a cumulative 90° arc below a clearance of 1.1 body radii + 20 m, rounded to metres. Angular progress follows motion around the body. Reversing direction unwinds it. Excursions outside the band, docking, and switching targets suspend sampling. |
| Relay chart | Pass within 140 m of a fixed arrival relay. The beacon is 61% of the way from the origin system’s centre to its neighbour’s centre. It provides a fly-through destination beyond the new sector boundary. |

Survey, delivery, and mapping jobs start at ₡130, ₡175, and ₡305. Add ₡0.035 per metre of assignment distance and ₡85 for a hot destination, multiply by 1 + 0.32 × tier, then round to the nearest ₡10. The opening survey and return delivery have fixed payouts. A relay contract pays the rounded sum of ₡350, ₡110 per destination tier, and ₡0.025 per metre to the destination system’s centre at assignment. The contract generator introduces orbital maps after two completions and can issue a relay after three.

**Score** is gross contract income. Starting cash, equipment resale, station purchases, and loan repayment affect the wallet separately. The best score and sound preference are saved in local browser storage. A new run gets a new universe and a fresh ship.

## Port economy

Every landable world sells fuel at ₡1 per unit and repairs at ₡2 per hull point. A service purchase fills to capacity or to the limit of the pilot's available credits. A pilot with under three fuel units, under ₡12, and no outstanding advance can take 12 emergency units. The next payout covers the ₡24 advance. This gives a stranded ship another departure at a cost.

| Upgrade | Price | Effect |
| --- | ---: | --- |
| Vector nozzle | ₡220 | 39 m/s² thrust and 1.65 fuel/s at full burn. Higher acceleration makes steep departures and late braking possible. |
| Landing struts | ₡190 | Safe and fatal speed thresholds increase to 28 and 73 m/s. Upright attitude still matters. |
| Survey array | ₡155 | Adds 100 m of sensor reach, allowing wider surveys around dangerous surfaces. |
| Thermal tiles | ₡260 | Absorb 76% of heat damage, buying time in close stellar and volcanic passes. |
| Auxiliary tank | ₡170 | Adds 55 units of capacity. The additional storage arrives empty. |
| Vapour scoop | ₡345 | Recovers 2.4 fuel/s while coasting below 0.9 body radii of clearance over ocean or ice. A sustained low orbit can replenish the tank in flight. |

The ship can carry one of each module. Pelagos stocks the nozzle, array, and struts. Hot inner ports carry tiles and tanks. Outer ports offer struts, tanks, and scoops. Other systems vary their stock and ordinary moons provide basic services. Any port buys installed equipment for 65% of its purchase price rounded down. Removing a tank reduces usable fuel to the remaining capacity.

## Art, sound, and deployment

The flight plot uses a seeded star field, procedural relief and cloud textures, cratered moons, and an illustrated two-tone rocket. The map shares the flight ephemerides, body colours, and planet portraits. All graphics are rendered locally. Canvas geometry and instruments follow the device pixel ratio. The desktop deck uses keyboard legends and the portrait deck reserves its bottom edge for independent thumb controls.

Filtered noise follows engine power and RCS valves. Mechanical sounds mark touchdown, purchases, contracts, and signal loss. Flight audio starts after a user gesture and can be switched off in Pause. Comms can be dismissed and the recorder can be read while paused.

Serve this directory from any static web server and open `index.html`. All asset and module paths are relative. The local font licences are in `assets`. The simulation, contract logic, artwork, renderer, controls, and interface live in separate modules under `js`.

The self-contained HTML edition embeds its fonts, code, artwork generator, and styles for direct play. The ZIP contains the editable static project. To regenerate both editions in `release`, run `python3 tools/package.py` with the esbuild CLI installed. In the source project, run `node --test tests/flight.test.mjs` with Node 24 to check takeoff around moving surfaces, stellar reflex motion, stable low orbits, forecast agreement, thermal loss, and relay handoffs.
