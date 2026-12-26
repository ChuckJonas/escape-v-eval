# Escape-V — game design

A courier in a small rocket, a compressed universe with real gravity, and one life.
This document describes the game as built. Numbers are in game units: metres (m), seconds (s).

## Running it

Static files, no build step, no dependencies. Serve the folder from any web server and open
`index.html` (for example `python3 -m http.server`). It uses ES modules, so it needs a server
rather than a `file://` path.

| Folder | Contents |
|---|---|
| `js/world` | star system, gravity field, galaxy generator |
| `js/sim` | integrator, collisions, predicted paths, ship, autopilot laws |
| `js/guide` | the navigator (route search and flight cues) |
| `js/game` | run state, missions, upgrades, story |
| `js/view`, `js/ui`, `js/audio.js` | rendering, HUD, menus, input, sound |
| `test` | headless bot and rule checks (Node), browser scenarios (Chrome) |

Tests: `node test/check.js` (physics rules), `node test/features.js` (systems),
`node test/bot.js <seed> <minutes>` (a bot that plays by following the on-screen cue),
`node test/browser.js test/scenario-screens.js desktop|phone|landscape`.

## Gameplay loop

1. Take the main objective (always one), plus up to three side jobs from station boards.
2. Fly there under gravity, following your own plan or the navigator's cue.
3. Get paid on arrival; refuel, repair and buy upgrades where there is a station.
4. Upgrades open hazards, heavy worlds and finally other stars, which pay more and bite harder.
5. The run ends when the hull reaches zero. The best score is kept.

## Flight model

| Item | Value |
|---|---|
| Main engine | 46 m/s² (56 / 68 / 82 with upgrades), 0.45 s spool up, 0.1 s down |
| Fuel | a Δv budget: 900 (1400 / 2000 / 2800). Burn = throttle × thrust × time |
| RCS | 7 rad/s² up to 3.2 rad/s (11.5 and 4.2 upgraded) |
| Stabilizer | acts 0.12 s after the turn keys are released |
| Safe touchdown | ≤ 15 m/s (19 / 24) and within 30° of upright |
| Fatal touchdown | more than 2.4 × the safe speed |
| Time warp | 5× near a planet or moon, 10× in open space, 2× within 8 s of an impact |

- **Touchdown speed** is `√(vertical² + (0.8 × sideways)²)`, relative to the moving body.
  Damage rises from 4 at the safe limit; a tilt over 30° adds 10–45.
- **Takeoff**: the ship stays on its legs until thrust exceeds 108 % of local gravity, so it
  leaves cleanly from any side of a moving body. Only a closing contact counts as a collision.
- **Warp and controls**: rotation, spool and Δv per *real* second are identical under warp;
  only the world runs faster. Thrusting on or near the ground drops warp to 1×.
- **Prograde / retrograde** are relative to the body you are near (the star in open space).
  Holding `↓` and tapping the engine brakes a descent; for the last metres, stand upright.

### Gravity

Planets, moons and binary stars move on analytic circular orbits whose periods match the masses
pulling on them. The ship feels every body (inverse square, with a finite reach for planets and
moons). One adjustment makes this compressed scale playable: **inside a planet's sphere of
influence, everything outside the planet-and-moons system is smoothly replaced by the planet's
own orbital acceleration** (and likewise for a moon inside its planet's). Close to a body the
ship flies a clean two-body orbit that travels with it; low orbits stay stable indefinitely
(checked for ten minutes each), while farther out it is ordinary n-body flight, so
perturbations and slingshots work. The blend is a smoothstep, so nothing is felt as a switch.

Moons have a deliberately short reach so they cannot slowly wreck a low orbit around the planet.

### Scale and pace

| Thing | Home system value | Low-orbit / orbit period |
|---|---|---|
| Halm (star) | radius 320, μ 1.8×10⁷ | — |
| Cinder | orbit 1500, R 100, g 13 | ~86 s year |
| Harbor (start) | orbit 2800, R 200, g 16 | low orbit ~40 s, year ~220 s |
| Pip (moon) | 560 from Harbor, R 45, g 6 | ~104 s month, low orbit ~37 s at 12 m/s |
| Rust + Flint | orbit 4300 | |
| Bellows + Tin, Oriel | orbit 7200, gas giant R 420, g 28 | Tin ~96 s |
| Asteroid belt / jump line | 5200 / 9400 | |

Most trips take 15–60 s, so warp is a convenience rather than a need. Bodies move fast enough
to matter (Pip 34 m/s, Harbor 80 m/s).

### Prediction

The coasting ship does not integrate separately: it reads its position from the predicted path
(RK4 with a step chosen from the local dynamical time, cubic Hermite in between). The line on
screen *is* the flight, at any frame rate and under warp. Paths are recomputed only while the
engine fires, stop at the first solid contact (bodies and asteroids) and reach 2 minutes
(4 / 8 with the nav computer).

## Controls

The baseline controls, unchanged. Additions:

| Key | Touch | What |
|---|---|---|
| `L` | AUTO LAND | landing computer (bought): lands on the nearest body, or on a targeted beacon |
| `O` | AUTO ORBIT | orbit autopilot (bought): circularises |
| `X` (also `Enter` away from a station) | tap the message | skip dialogue |

Autopilots are off until bought *and* engaged, fly only through the RCS and engine, and
disengage the moment the player touches the turn, pro/retrograde or engine controls.

## Guidance

- **Primary** (cream): the coasting path in the star's frame, with time marks, the closest
  approach to the target, and a ghost of where the target will be then.
- **Secondary** (teal): the path relative to the dominant body, with low and high points,
  "STABLE ORBIT", and near the ground a touchdown panel: verdict, vertical and sideways speed,
  limit, tilt, and the speed you would hit at with the engine off.
- **Impact**: a cross on the body with time, speed and SAFE / RISKY / FATAL. A banner and sound
  only when it is under 6 s away and not safe.
- **Mass**: five-dot pips on every body, plus dotted contour rings where gravity reaches
  8, 4, 2 and 1 m/s²: heavier bodies have more, wider rings.
- **Reference changes** are announced beside the ship and flash in the flight panel.

Our additions:

- **Navigator cue** (the main help for new players). A ring marker around the ship says where to
  push: *AIM* (amber), *BURN* (green, when lined up) or *WAIT* (grey), with the Δv needed. Far
  from the target it searches burns by simulating them with the real gravity, a few milliseconds
  per frame, preferring cheap, quick, gentle arrivals that avoid terrain, star heat and
  radiation; your own burn counts down the remaining Δv. Close in it switches to climb, approach,
  landing, orbit or rendezvous guidance. It also calls *PULL UP*, *TOO HOT* and *DODGE*.
  It is good advice, not a guarantee: patient pilots find cheaper routes.
- **Burn preview** (nav computer): a dotted violet line showing where a short burn along the
  nose would lead.
- **Jump line**, **hold progress ring** (orbit and rendezvous), **relative velocity** near
  objects, **close view** inset whenever the ship is too small to read, and one-line hints
  during the first flights.

## Universe generation

The galaxy is an endless hex grid around the home system; each cell is generated from the run
seed when first seen. A system's *ring* is its distance from home.

- **Stars**: yellow, red, binary; from ring 2 also blue giants (huge heat zone) and black holes.
- **Planets**: 3–5 (desert, ocean, ice, lava, heavy iron, gas giant), up to 3 moons, rings of
  rock, radiation belts on some giants, sometimes an asteroid belt, always a comet and at least
  one station.
- **Wider and faster** with distance: orbits scale by `1 + 0.12 × ring` (to 1.6) and star mass
  by its cube, so periods stay similar while speeds and Δv needs rise. That is how far systems
  stay large without becoming slow.
- **Travel**: set another star as the target and fly out across the jump line; the drive
  charges for 3 s and costs 180 fuel. Each jump goes to a neighbouring star; you arrive on a
  safe circular orbit at the edge. The first visit to a system pays a survey bonus of
  $200 × ring (money, not score).

## Missions

The opening is fixed and teaches one thing at a time: **hop** to a beacon 100 m round Harbor,
**deliver** to Pip (moving target), **orbit** Harbor. After that, contracts are generated.

| Kind | Task | Base pay |
|---|---|---|
| Survey | land within 45 m of a beacon | $260 |
| Delivery | land on a station world | $320 |
| Orbit | hold a stable orbit, engine off, 6 s | $320 |
| Scan | pass close to a star or gas giant | $420 |
| Salvage | match speed with cargo in the belt (< 90 m, < 18 m/s, 1.5 s) | $440 |
| Rescue | match a drifting pod, then land it | $560 |
| Comet | match a comet on its long ellipse | $700 |

Pay = base × (1 + 0.7 × ring) × risk (hot or irradiated ×1.6, heavy gravity ×1.3, star or
belt-giant scan ×1.6) × (1 + 0.5 × jumps) + 0.025 × distance. Irradiated moons are only offered
once you own a radiation shield; heavy worlds only if your engine can lift you off again.
Station boards show three jobs, each with distance and a map, refreshed after each main objective.

**Story.** Vera-V, a probe that reached escape velocity ninety years ago, is still talking.
Four echoes lie at home, ring 1, ring 2 and ring 3 ($800, $1800, $3000, $8000); they appear
when your jump drive can reach them. The last is Vera herself. The game continues afterwards.
Dispatcher Mags comments along the way. **Discovery:** a Lantern Whale circles Bellows; match
speed with it and it sings ($900).

## Money, upgrades, fuel and hull

Start: $150, full tank, hull 100. Fuel $0.25–0.60 per unit and repairs $1.6–4 per point,
dearer farther out.

| Upgrade | Prices | Effect |
|---|---|---|
| Main engine | 600 / 1500 / 3200 | thrust 56 / 68 / 82; heavy worlds become landable |
| Fuel tank | 450 / 1100 / 2400 | 1400 / 2000 / 2800 Δv |
| Efficient nozzle | 700 / 1800 | 18 % / 32 % less fuel |
| Hull plating | 450 / 1100 / 2400 | 145 / 200 / 280 |
| Landing struts | 350 / 900 | safe speed 19 / 24 |
| RCS | 300 | turns 60 % faster |
| Nav computer | 400 / 1200 | longer paths, burn preview, slingshot-range search |
| Heat shield | 700 | 85 % less heat |
| Radiation shield | 800 | 90 % less radiation |
| Fuel scoop | 1200 | free fuel from gas giant atmospheres |
| Jump drive | 1500 / 3200 / 6500 | ring 1 / ring 2 / unlimited |
| Landing computer | 800 | autoland |
| Orbit autopilot | 600 | auto circularise |

The interesting choice: every dollar in a gadget is a dollar not in the tank. Stations stock
different things, and any upgrade can be sold back at 60 % of its price at any station.

**Out of fuel** does not end the run: turning still works, and a tug (map menu) tows you to a
station with 30 % fuel for $150 + 60 × ring. If you cannot pay, the rest is taken from later
earnings.

**Hazards**: star heat (rising steeply inside the heat ring), radiation belts, friction heat at
speed in a giant's atmosphere (which also aerobrakes), asteroid strikes (2–30 damage and a
bounce). Falling into a star, gas giant or black hole is fatal. Heat and radiation scale by
`1 + 0.25 × ring`.

## Scoring and difficulty

**Score** = all money earned from missions, spent or not. Survey bonuses and discoveries add
money only. The best score is saved in the browser.

**Difficulty** comes from where you go, never from your ship: home stays the same and gets easy
as you improve; rings add faster orbits, stronger hazards, hotter stars and heavier worlds.
The start is safe: you are landed on a station and nothing happens until you light the engine.

## Presentation

Flat retro-technical vector art on deep navy: cream for your path and ship, teal for local
guidance and stations, amber for targets and cues, violet for jumps and radiation. Every
thruster is drawn where it is: the main flame grows with power and engine level, and RCS jets
fire in opposite pairs at nose and tail. Upgrades show on the hull (tanks, struts, nozzle, gold
heat cap). Sound and music are synthesised in the browser and can be switched off separately,
as can story and radio messages.

Screen layout: flight data top left, objective top centre, messages low, ship condition along
the bottom; on phones the touch controls take the bottom edge. The frame loop advances in
equal slices of at most 1/120 s, so speed is the same from 30 to 240 fps.
