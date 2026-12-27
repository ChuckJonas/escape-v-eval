# Escape-V

A courier starts with 90 credits, 100 hull and 100 fuel on Haven. The first job is a flyby of its amber moon. A short vertical burn when the moon passes overhead puts the scan within reach. Later flights ask the pilot to intercept fast moons, brake into hot ports and bring cargo to the outer relay. The pilot can wait safely at any landing site.

## Running the game

Serve the folder as static files and open `index.html`. The scripts, fonts and licenses travel with it. There are no service calls or build steps. The canvas art is generated at runtime. Web Audio supplies thrust and event sounds. Sound preference and best score use local storage when available.

- `physics.js` contains the orbital states, ship, flight integration, forecast and contracts.
- `art.js` draws the sky, surface textures, vehicles and flight overlays.
- `game.js` connects the inputs, real-time loop, menus, audio and economy. `style.css` contains the screen layouts.
- Run `node tests/physics.cjs` from the project directory to exercise liftoff in multiple sectors and compare actual coasts with the preview.

## Piloting

| Keyboard | Action |
| --- | --- |
| Left / right | Apply counterclockwise / clockwise torque |
| Up / down | Hold prograde / retrograde relative to Ref |
| Space | Hold to build thrust, release to cut it |
| S | Toggle rotation damping, initially enabled |
| W | Hold for 3× simulation speed |
| Minus / equals or wheel | Continuous manual zoom |
| V | Hold to see the system |
| Tab / T | Cycle jobs / open the map |
| Enter | Open a station while landed |
| Esc | Pause, sound, help or back |

Touch players hold the lower pads and pinch the sky for zoom. Station access appears on touchdown. Tap the objective to open Targets. Menus freeze time and accept taps or clicks. Arrows move focus and Enter activates a focused menu option. A lost ship can only be replaced via the New run button. Auto view is available from pause and Targets. It resumes on touchdown and system transfer.

The ship rotates at up to 4 rad/s with RCS acceleration of 10 rad/s². A 65 ms release delay makes taps useful before the stabilizer brakes rotation. With damping off, angular velocity persists. Heading holds brake as they approach the chosen angle. Main thrust rises at 2.6 full scales per second to 28 m/s², consuming 3.4 fuel per second at full power. The basic tank allows about 29 seconds of full burn. Accelerating, coasting and braking should beat holding the throttle throughout a trip.

The optional landing pilot in Targets starts off. Engage it in flight with a landable destination selected. It commands an inward approach speed capped at 85 m/s, reduces it near contact, corrects velocity error and accounts for gravity. It uses normal torque and only burns within 0.35 rad of its command. Manual steering or thrust interrupts it. Use it for final approach with room to brake. It has no obstacle avoidance and cannot guarantee a landing.

## World and time

Distances are arcade meters and time is in seconds. The star sits at the origin. Each other body follows a circular orbit at angular speed √(μ_parent / distance³), with either sign. Moons inherit their parent's position and velocity. These prescribed orbits keep the architecture intact over long runs. The ship feels the sum of all inverse-square accelerations. M in the displays is μ in thousands of m³/s², a mass scale with constant G. Each body's μ equals its assigned surface gravity times radius squared.

The 120 Hz velocity Verlet solver samples gravity before and after each step, including the movement of every body. Positions are cached by integer tick. Warp advances more identical steps, keeping thrust and torque per simulated second unchanged. The loop limits recovery from a stalled frame to 100 ms. Focus loss pauses flight.

A landed ship rides a fixed surface normal, inheriting body velocity. Liftoff requires outward thrust to overcome gravity in the accelerating surface frame with 0.5 m/s² to spare. This avoids a false collision from the body's own orbital acceleration. Contact occurs at radius plus 4 m. The launch world has radius 100 m and 10 m/s² surface gravity. Its moon has radius 21 m, gravity 5 m/s² and a 180 m orbit lasting about 48 seconds. A shift of a few seconds changes the flyby substantially.

## Reading a flight

The camera keeps its axes fixed. Automatic framing follows the ship and destination, closing in on the pad, below 15 m altitude or with a predicted collision less than 2.7 seconds away. At small scales the inset shows the local surface, nose, relative motion and jets. The nearest surface determines altitude. Ref names the strongest gravitational pull and supplies speed, radial and signed cross-track velocity. For a nearly circular orbit, aim for zero radial speed and match the absolute cross speed to √(μ / distance), shown as Orbit. Other bodies perturb this estimate.

Mint shows up to 12 seconds of unpowered travel in the star frame. The forecast uses the actual flight integrator for up to 1,440 ticks and draws samples every six ticks, with countdown marks spaced to avoid crowding. Within 140 m of Ref, violet dashes subtract the body's predicted displacement from the same samples. Gold shows closest approach, including a ghost of the moving target. Positive closing speed means the range is shrinking.

A dot marks contact in space. The crosshair translates that point onto the body's current disk. Risk, time and relative speed appear there, with an additional message inside three seconds. The forecast assumes release of flight controls, including normal stabilizer behavior. A burn or a change of orientation can change the outcome. Near a fast approach the braking estimate uses closing speed squared divided by twice the available deceleration plus a quarter-second of travel. It assumes an aligned engine and local gravity, so allow extra room for turning.

## Contracts and scoring

Three jobs are on offer. The first three send the player to the local moon, Vesper and Borealis. Tab changes the active contract. The map also permits unpaid visits and shows distance, mass, danger and services. Only the selected job pays. Finishing it selects the first remaining job and fills the vacancy from other destinations. Random replacements begin as 40% scan and 60% delivery. On bodies of radius at least 40 m there is a 45% chance to substitute an orbit job if none is already listed.

| Job | Completion | Base credits |
| --- | --- | --- |
| Scan | Fly within 48 m of the surface | 120 |
| Deliver or dock | Survive touchdown | 235 |
| Orbit | Stay within 65 m altitude for 3 continuous seconds, radial speed under 8 m/s and cross speed within 25% of circular | 410 |
| Survey | With the scanner, enter the star's 105 m survey zone once per system | 120 |

Orbit progress resets when switching away or leaving tolerance. Offers multiply base pay by 1 + center distance / 3,600 (capped at 2), then by 1 + 0.35 per sector beyond the first. One destination bonus applies, with 1.6× for hot planets, 4× for the star, 1.45× for Borealis or 1.35× for tiny Pip. Rewards round to whole credits. Earned contract credits accumulate as score. Spending and resale leave score unchanged.

## Outfitting and loss

Every landing permits refueling at 1 credit per unit and repair at 2 per hull point, buying as much as affordable. All ports buy back equipment at 70% rounded down.

| Part | Price | Effect | Sold at |
| --- | ---: | --- | --- |
| Vector engine | 230 | 39 m/s² maximum acceleration | Home, Borealis |
| Drop tanks | 160 | 170 capacity, filled on purchase | Home |
| Shock struts | 180 | +14 m/s safe speed | Home, Vesper |
| Ceramic skin | 260 | 80% heat reduction | Vesper, Borealis |
| Deep scanner | 300 | Corona surveys | Vesper |
| Ion scoop | 390 | Regenerate 0.85 fuel/s at zero power | Vesper, Borealis |

Choosing range, landing tolerance or faster burns early changes which routes are practical. The hot inner port offers the equipment to take on stellar surveys. Losing fuel leaves steering and gravity intact. A rescue tow in Targets returns the ship to the home pad with at least 25 fuel for 60 credits, or 25 hull if short of credits and able to survive the cost.

Upright touchdown is safe through 23 m/s. Each radian of tilt beyond the first subtracts 6 m/s from tolerance. Excess speed costs 3 hull per m/s. Stars destroy the ship on contact. Hot worlds drain up to 7 hull/s inside 54 m, and stars up to 38 hull/s inside 170 m, increasing linearly toward the surface. Stations shelter landed ships. A destroyed hull or crossing the signal boundary ends the run. The boundary lies at 2.5 times the outer planet's orbital radius plus a scaled margin of 1,000 m. A warning starts at 62% of this distance.

## Endless route

Borealis offers a one-way jump at its station. Each jump generates another system and preserves equipment, money, score, fuel and hull. The home port gives the player a familiar starting point. New orbital phases, radii, textures, star colors and moon positions change the transfers. The first system places Vesper, Haven and Borealis at 450, 970 and 1,630 m. Later base distances vary within 390–470, 875–1,085 and 1,470–1,635 m. Retrograde Vesper carries Pip and Borealis carries Rime.

Each sector adds 9% of the original distance scale up to 2.3×. Stellar mass and surface gravities on Vesper and Borealis grow with this scale. The next five systems introduce additional hot outer planets on alternating orbital directions, spaced at 370 scaled meters. Layout size and body count then plateau so crossing times and computation remain bounded. Generation and reward growth continue indefinitely. Difficulty depends on the destination and sector, independently of equipment.
