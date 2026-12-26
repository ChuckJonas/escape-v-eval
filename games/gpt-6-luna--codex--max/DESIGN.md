# Escape-V · game design

## The promise

Escape-V is a short-loop orbital survival game. A pilot leaves a safe port, follows a contract or a chosen place, and uses gravity to shape a route. A low-energy rendezvous or careful landing earns credits. Credits buy fuel, repairs, and ship improvements. The route can continue into generated systems; a destroyed hull ends the run.

The first run starts parked on Nacre with the Hush Relay contract already active. The first job is a moving rendezvous, so the player can lift off immediately and learn how a nearby orbit changes the route. `T` opens the live map: selecting a contract makes it the active flight plan, while selecting a body makes it the navigation target. `Tab` cycles contracts. On reaching the active contract, its fee is credited and that slot receives a new job.

## Flight model

World coordinates are kilometres and kilometres per second. The values are deliberately compressed and gravity is tuned for an arcade pace; they are simulation units, not a reproduction of the Solar System. The ship is a point mass for gravity and a 3.5 km radius for contact checks.

The live simulation uses a fixed 1/60-second step and semi-implicit Euler integration. The ship feels the sum of the gravity from every body in the current system. For a body with gravitational parameter `μ`, displacement vector `r`, distance `d`, and softening length `s`, acceleration is:

```text
a = μ r / (d² + s²)^(3/2)
s = max(2 km, 0.45 × body radius)
```

`μ = Gm` is displayed beside each body as the mass readout. The softening prevents singular forces at a centre and makes near-surface motion controllable. Celestial bodies follow prescribed circular Kepler orbits. Their mutual perturbations are omitted; they still move continuously, and their full position and velocity are included in ship gravity, forecasts, target closure, and collision checks. This keeps the largest system at eight gravity sources and avoids a frame-rate cost that grows with planet size.

The central star has `μ = 39,000` in sector one. Four planets orbit at 650, 1,130, 1,780, and 2,772 km. Planet surface gravity parameters are 0.22, 0.115, 0.17, and 0.19 km/s². Two or three moons orbit planets; the home moon orbits at 160 km, with later moon tracks at 290 and 480 km. Each orbit starts at a seeded phase, so the bodies keep moving but each system has a consistent layout. A system has at most eight gravity sources.

The rocket begins at Nacre’s surface, 5 km above its centre radius, with the body’s orbital velocity and an outward facing attitude. It is held on the surface until thrust exceeds 108% of local surface gravity. This makes takeoff a single engine hold and clears the contact radius before free flight begins, including when the port is on a moving body’s other side.

| Flight setting | Value |
|---|---:|
| Main-engine acceleration | 1.28 km/s² at full power; +19% per engine tier |
| Engine spool up / down | 1.15 / 2.5 throttle units per second |
| Fuel use | `2.3 + 1.4 × throttle` units per second while firing |
| Starting fuel / tank tiers | 100 units; +50% capacity per tier |
| RCS angular acceleration | 4.2 rad/s²; +35% per gyro tier |
| Stabilizer | Starts on; waits 0.16 s after manual turn, then brakes spin with RCS |
| Prograde / retrograde | RCS PD steering: `7 × heading error − 3.4 × angular rate`, torque limited by RCS |
| Time warp | 4× while held; the physics step and control forces are unchanged |

Arrow keys give constant RCS torque: left turns counter-clockwise on screen and right turns clockwise. The ship keeps its angular momentum when stabilization is off. Stabilizer braking, prograde, and retrograde all use the same visible RCS thrusters. The engine only applies thrust along the ship’s heading, and throttle falls after release. Fuel exhaustion leaves the ship in orbit or on a coast path; it does not end the run by itself.

## Guidance and camera

The amber primary line integrates a 74-second coast forecast at the same 60 Hz step and with the same gravity calls as live flight. It samples every 0.5 seconds. The forecast includes moving body positions and stops at the first predicted impact. The flight-plan header reports the closest pass and its time, or the miss distance. The target also shows range and signed closing speed.

Within seven body radii of the strongest gravitational source, a cyan dashed line shows the same forecast in that body’s moving frame. Speed and gravity refer to that local frame; the gravity readout uses the softened force magnitude. Altitude and “nearest body” use the geometrically nearest surface. Predicted impacts mark the point, body, ETA, relative impact speed, and a safe/risky/fatal result. The warning strip appears only inside 12 seconds. Near a surface, the ship label also shows current touchdown risk and attitude error.

Safe touchdown requires relative speed no greater than `clamp(1.25 / (1 + 0.5g), 0.42, 1.2)` km/s and attitude within 34° of local vertical. Impacts above 5.2 km/s, or above 3.8 km/s with more than 70° of attitude error, destroy the ship. Other rough contacts cost hull according to impact speed and attitude, damp velocity, and leave the ship bouncing clear. Shield tiers reduce that damage by 22% each.

The camera eases toward the ship and target midpoint. It widens to fit both; a landing or imminent impact reframes around the ship and the nearby body. Player zoom multiplies this automatic framing. Holding `V` fits the current system. At distant zoom, an inset draws heading, prograde, engine plume, RCS firing, and the nearby surface. The camera never rotates.

## Contracts, stations, and progression

Each system offers three contracts at a time. The first is always a Hush Relay rendezvous: enter 31 km and match velocity to within 3.4 km/s. Later jobs rotate between landing deliveries, planetary surveys, and another relay run. Mission text is optional; every job identifies its destination and fee in the map before it is selected. The current three jobs are all selectable as the main flight plan.

Sector-one fees are 460 credits for the opening relay, 650 for a moon delivery, and 820 for a planetary survey. Fees rise by 180, 250, or 310 credits per sector respectively. Route selection and piloting determine difficulty; the ship itself does not raise encounter difficulty. Later systems are wider and their gravitational parameters rise, so familiar sectors become easier as the player upgrades while new sectors bring stronger encounters.

Ports are available on Nacre, Porcelain, and selected generated worlds. Landing there and pressing `Enter` opens services. The run starts with 240 credits. Fuel costs 2.2 credits per missing unit and hull repair costs 4.5 credits per restored point. Four improvements have three tiers each:

| Part | Tier effect | First tier cost |
|---|---|---:|
| High-pressure bell | +19% thrust | 520 CR |
| Folded cryotank | +50% capacity | 420 CR |
| Gyro lattice | +35% RCS torque | 360 CR |
| Impact honeycomb | −22% collision damage | 480 CR |

The next tier costs the listed base multiplied by the new tier number. The most recently installed part can be sold for 60% of its purchase cost. Upgrades are felt directly in thrust, tank range, turning response, or impact survival.

Score is the sum of all contract fees earned, including credits later spent. The best score is stored locally in browser storage between runs. A destroyed ship shows the run total and offers a button-only new expedition; starting a new run resets credits, ship upgrades, and sector while preserving the best score.

## Endless systems

Each expedition gets a fresh random seed; within that run, a system’s layout is deterministic from the run seed and sector number. Names, planet phases, moon counts, and surface palettes therefore vary between runs but remain stable while playing. The first system is Nacre Anchorage. Planet spacing grows by 11.5% per sector to a 2.55× cap; gravity scaling grows by 13% per sector to a 2.7× cap. This increases planning distance and local danger while keeping body count and simulation work bounded.

The map includes a system-boundary target beyond the outer orbit. Crossing the 1.08× outer boundary makes a brief transit and places the ship at the outer edge of a newly generated system, carrying fuel, hull, credits, score, and upgrades forward. The next system immediately supplies a fresh set of contracts. The path therefore has no last sector.

## Display, controls, and sound

All baseline keyboard controls keep their requested meanings. The mouse wheel and pinch gesture adjust zoom. Touch controls occupy the phone’s bottom edge: left/right turn, prograde/retrograde, and a large hold-to-fire engine, with compact stabilizer, warp, target, map, system-view, port, and pause buttons above them. Desktop HUD places flight telemetry upper left, the contract at top centre, ship condition at the bottom, and navigation modes at upper right. The phone keeps telemetry and the contract at the top, ship condition just above touch controls, and mode/score values along the lower edge.

The graphics use Canvas vector shapes, seeded stars, surface marks, restrained grid lines, and translucent instrument panels. There are no external images, fonts, libraries, network calls, or backend. A low engine oscillator provides flight sound. The pause/help panel can turn sound off. All canvas and UI sizing follows the viewport and device pixel ratio.
