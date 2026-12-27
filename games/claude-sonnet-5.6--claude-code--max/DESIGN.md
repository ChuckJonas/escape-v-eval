# Escape-V: design document

A small rocket, an endless sky, and a radio that keeps picking up three short
tones and one long one.

Units are metres and seconds. Fuel is measured in Δv: the change of speed it can
still buy, in m/s.

## 1. The loop

1. A run starts landed at Hearth Dock with $200, a full tank and a first
   objective.
2. Fly to the objective, do it, get paid. The next main objective arrives at once.
3. At stations, refuel, repair, take side jobs and buy upgrades.
4. Upgrades let the ship survive and reach further out, where pay and danger are
   higher.
5. The run ends when the hull reaches zero. The score is compared with the best,
   and the lost ship becomes a wreck you can find in your next run.

**Scale.** The universe is a model, not a map: moons orbit in about two minutes,
planets in two to twelve (the farthest ones of big systems in about twenty), a low
orbit takes about 40 s, and most trips inside a system take 20 to 90 s without
time warp. Worlds move visibly, so timing matters,
but nothing makes the player wait long.

## 2. Flight model

### Gravity

- Every star, planet and moon pulls with inverse-square gravity.
- Planets and moons move on **fixed rails** (circles; comets on ellipses). This
  keeps the universe learnable and exactly predictable. Rails never carry solid
  things into each other: a comet shares one planet's year from the far side of
  the star (a 1:1 resonance), and asteroids keep to separate lanes of their belt.
  A ship resting on either is never flown into anything.
- Inside a world's sphere of influence, the pull of everything outside its family
  is faded out and replaced by the world's own motion. Low orbits therefore stay
  put, and take-off and landing behave the same on every side of a world moving at
  200 m/s. Transfers and flybys still feel full gravity, so slingshots work.
  Moons still tug on low orbits, which breathe by up to about a tenth but do not
  decay.
- Double stars orbit each other and both pull. Black holes are very heavy and
  tear the ship apart up close.

### The ship

| Item | Stock | Upgraded |
|---|---|---|
| Thrust | 55 m/s² | 70 / 88 / 110 |
| Fuel | 2,400 | 3,400 / 4,600 / 6,200 |
| Fuel burned per Δv | 100% | 80% / 66% |
| Hull | 100 | 150 / 210 / 280 (each plate −3% thrust and turning) |
| RCS | 4.5 rad/s², up to 3 rad/s | 7 rad/s², 4 rad/s |

- The engine lights at 30% power and builds to full in about half a second.
  Releasing cuts it at once.
- Turning is angular momentum: the ship keeps spinning until the RCS stops it.
  The stabilizer (on at the start) does that 0.1 s after the turn keys are
  released. It never picks a heading.
- Prograde and retrograde turn the ship along or against its motion relative to
  the current world, or relative to a station or derelict being approached.
- Controls act in the player's time, so time warp does not make them stronger.
- A press shorter than one physics step still counts, at any frame rate.

### Take-off and landing

- The engine lifts the ship off as soon as it beats local gravity. No other step.
  Touching down cuts it until the key is pressed again, so a braking burn never
  bounces the ship straight back off.
- A touchdown is judged on three things at once. The same function drives the
  card shown beside the ship before touchdown, so the two cannot disagree.

| Landing struts | Safe sink | Safe drift | Safe tilt | Fatal above |
|---|---|---|---|---|
| Stock | 16 m/s | 11 m/s | 22° | 40 / 31 m/s, 65° |
| Sprung | 22 | 15 | 28° | 46 / 35 m/s, 65° |
| Active | 29 | 19 | 34° | 53 / 39 m/s, 65° |

  Between safe and fatal the hull loses 8 to 70 points. Below half the safe sink
  speed, tilt alone is never fatal: a ship that topples at a crawl is dented, not
  lost. Stations in orbit are
  docked with: only the closing speed counts (safe 12 / 16 / 20 m/s). The dock
  then swings the ship round to its forward port, so that undocking always climbs
  away from the planet.

### Time warp

Hold to run up to ×6. It returns to normal on release. It eases off before an
impact (keeping about 2.5 s of warning), and is ×1 while thrusting near a surface
or while a flight computer flies.

### Simulation

Velocity-Verlet with step sizes from 1/20 to 1/120 s, chosen from the ship's state
alone. The live ship and the predicted path run the same code with the same steps,
so a coasting ship follows its path **to the last bit**. Rendering interpolates
between steps, and the game runs at the same speed from 30 to 240 fps.

## 3. Controls and guidance

### Controls added to the baseline

| Keys | Touch | What it does |
|---|---|---|
| `O` / `L` / `K` | ORB / LAND / RDV | Orbit, landing and rendezvous computers (bought) |
| `X` or `Backspace` | Skip ✕ | Skip dialogue |
| `Z` or `0` | Tap the zoom readout | Back to automatic zoom |
| numpad `−` / `+` | | Zoom |

The flight computers only steer with the RCS and fire the main engine. Any manual
input switches them off. The orbit computer climbs from wherever you are into a
round orbit; the landing computer brakes and sets down on the world below; the
rendezvous computer takes over within 900 m of the target, goes round what is in
the way, matches speed and holds there. Longer trips are flown by hand with the
navigation computer: a simple autopilot cannot be trusted across a system.

### Primary guidance (relative to the star)

- The **blue path**: where the ship goes if nobody touches anything, 150 s ahead
  (360 s with the long scanner), with time marks.
- Where it meets the target: a cross at the closest approach with its distance and
  time, a line to where the target will be then, and its outline there.
- Where it crosses the jump ring, when the target is another star.
- Expected hull damage along the path from heat, radiation and debris.

### Secondary guidance (relative to the nearest world)

- The **violet path**: the same future as seen from the world whose sphere of
  influence the ship is in (or from a nearby derelict, station or targeted comet
  tail), with low and high points.
- Speed, altitude and the kind of path (suborbital, orbit with its low and high
  points and period, flyby, leaving). Beside a targeted station or wreck the speed
  is relative to it, and the altitude row names the planet it is measured from.
- Prograde and retrograde markers round the ship.
- A change of reference is announced and ringed in violet, and the reference
  line in the flight panel flashes, so nothing changes silently.

### Beyond the baseline

- **Navigation computer.** A chevron beside the ship says where to burn, how
  much, and why: lift off, climb clear, brake now, build orbit speed, drift to the
  beacon, steer clear, go round the sun, burn to intercept, burn to escape, dock
  gently. It takes a ship to any place picked from the map and, where there is
  ground, all the way down. When braking would run into something, it says to
  swing past instead.
  The chevron turns green when the nose is on it. Transfers are real solutions: a
  Lambert first guess, then Newton iteration on simulated flights with every body
  moving, one trial per frame, scored by fuel, time and the heat (air friction
  included) and radiation on the way. Because a real burn takes time, each
  suggestion is also flown ahead, including the time to turn and spool up, and
  bent clear of anything it would hit; if no heading is clear it says to wait.
- **Calls made for a human hand.** The engine runs on until the key comes up,
  so the computer calls **LET GO** that much early. It starts from 0.35 s, times
  how long this pilot really takes (0.2 to 0.65 s), and asks for no correction
  smaller than about one quick press, which could only overshoot. After braking
  it waits 5 s before asking for speed again. It stops calling for the brakes
  once simply falling would land safely, so a light ship on a small moon is not
  bounced back up, and on a rock too slight to pull the ship in it says to ease
  in at 6 m/s. It stays quiet about the worlds beyond when the jump drive will
  fire before reaching them. The arrow can be turned off in the pause menu.
- **Impact marker** on the body the path runs into, moving with it, with time,
  speed and SAFE / RISKY / FATAL. It becomes an alarm only in the last seconds.
- **Touchdown card**: sink, drift and tilt in green, yellow or red; what you
  would get by coasting on from here; and BRAKE NOW when only the engine can
  still save the landing.
- **Mass**: one to six dots (logarithmic) plus surface gravity, or suns for stars.
- **Close view**: a round inset whenever the ship is too small to read, showing
  heading, direction of travel, every firing thruster, the ground and any station
  or wreck beside the ship.

### View

Automatic zoom frames the ship and the target, and moves in close on the ground
when landed, landing or about to hit something. Holding `V` shows the system.
Manual zoom lasts until the situation changes. The view never rotates, and it
keeps the ship out from under panels and messages.

## 4. The universe

The galaxy is rings around home. Ring *k* holds 6*k* systems, and the gap to the
next ring grows from 11 ly to 30 ly, so reaching further needs a better drive.
There is no last ring. Each system is generated from the run's seed and its
position, so it is the same every visit and never depends on the ship.

### Home: Lantern

A gentle, hand-shaped system with random details.

| World | Radius | Gravity | Orbit | Station |
|---|---|---|---|---|
| Lantern (yellow star) | 850 | | | heat inside 1,750 |
| Hearth (air) | 300 | 18 | 4.5 km | Hearth Dock: all services |
| ↳ Pip | 70 | 5 | 900 m | Pip Relay: fuel |
| Ember (thin air) | ~250 | 16 | 8.2 km | Ember Yard: all services |
| ↳ Cinder | 58 | 4 | 700 m | |
| Bellwether (gas giant) | 760 | 30 | 13.6 km | |
| ↳ Tallow | 90 | 6 | 1.75 km | Tallow Post: all services |
| ↳ Wick | 64 | 4 | 2.45 km | |

### Further out

- **Stars.** Ring 1: yellow, orange, red. From ring 2: blue giants, white dwarfs
  and double stars. From ring 4: neutron stars with sweeping beams. From ring 5:
  black holes.
- **Planets.** Two to five: rocky, desert and lava inside; terran, ocean, ice and
  heavy in the middle; gas and ice outside. Lava, crystal and more heavy worlds
  come with distance.
- **Extras.** Moons, an asteroid belt, a comet on an ellipse, rings, radiation
  belts, flaring stars, orbital docks, and sometimes something singing above a gas
  giant (one without a radiation belt, so it can be approached).
- **Size.** Outer orbits are capped at 13.5 km + 0.7 km per ring (17.5 km at
  most), and the jump ring sits at 9 to 12 km, so a big system is not a long wait.

| World | Radius | Surface gravity |
|---|---|---|
| Moon / asteroid | 55–105 / 26–46 | 3–7 / 1.2 |
| Rocky, desert, ice, crystal | 190–340 | 10–21 |
| Terran, ocean | 270–420 | 15–24 |
| Lava (hot surface) | 220–320 | 17–25 |
| Heavy | 380–520 | 40–52 |
| Gas giant | 680–980 | 27–35 |

### Jumping

Pick another star as the target and burn outward. Beyond the jump ring, on an
escape path, the drive spools up for 3 s and fires by itself; braking or
retargeting cancels it. It costs 28 fuel per light year, **half** if you leave
within 45° of the destination's direction (the gold arc). A tank that cannot pay
the full price still jumps off the arc: it gives what it has above 150, and never
less than the half price. So burning a little too much on the way out costs money
rather than stranding the ship. It drops the ship about
4.8 km from your goal, closing at 150 m/s on a course with nothing in the way, so
arriving is never a chore or a trap. A ship only passing through is set down on
the jump ring, on a clear line towards the next star. If the goal is beyond your
fuel or drive, the
marker points to the nearest fuel, or to the nearest shipyard that sells a longer
drive (however many jumps away), and says so.

## 5. Missions and story

### The main line

One main objective at all times. Finishing it gives the next.

1. **Flying school** at home: a test hop to 80 m ($150), a parcel to Pip ($350), an orbit
   of Hearth ($400), a delivery to moving Ember ($700).
2. **The Long Signal.** Ember's dish hears an old test call, V V V, last used by
   the survey ship Vesper sixty years ago. Five chapters go outward one ring at a
   time: a buoy ($1,200), a crash beacon on a moon ($2,200), a fuel pod between two
   suns ($3,600), an antenna round a pulsar ($5,400), and the Vesper herself by a
   black hole ($12,000). If a ring has no pulsar (or the like), the chapter goes to
   the next ring that does.
3. **Follow the call**, forever: listening posts and microphones on heavy worlds,
   further out each time ($4,000 + $900 per ring, ×1.4 on a heavy world).

Juniper (dispatch), TINK (the ship), Gus (the tow drone) and Captain Vance talk
over the radio. Dialogue types itself low on the screen, moves on by itself, can
be skipped or turned off, and never stops the game.

### Side jobs

Station boards post 3 jobs (4 from ring 2), and new ones after every job you
finish. Up to three can be carried. Each shows its distance and pay, and can be
seen on the map before accepting. From ring 1 a distress call may arrive on
entering a system (30%, paying 25% extra).

| Job | Base pay | What it asks |
|---|---|---|
| Parcel / long haul | $280 / $600 | Land at another station, maybe in another system |
| Soil samples | $300 ($520 asteroid) | Land anywhere and wait |
| Map a world | $340 | Hold an orbit |
| Sky or sun photo | $320 / $560 | Pass close to a giant, comet or star |
| Salvage | $460 | Match speed with a drifting object |
| Rescue | $560 | Land within 110 m of a beacon, then return |
| Comet ice | $520 | Spend 5 s in the tail; the target is a point 400 m down it, moving with it |
| Record the Leviathan | $1,100 | Drift slowly beside it, in its own low orbit of a gas giant |
| Your old wreck | $600 | Recover the black box of last run's ship |

**Pay** = base + 70 per light year (or 0.025 per metre), × (1 + 0.6 × ring),
× risk (black hole or neutron 1.45, heavy world 1.35, lava or star 1.25, radiation
belt 1.3, rings 1.15).

**Bonuses.** On a delivery, touching down within 90 m of the pad adds 10%. Gaining more
than 25 m/s from a flyby without touching the engine earns a slingshot bonus
(the gain × (1 + 0.5 × ring), in dollars), paid with the next job.

## 6. Stations, fuel, hull and upgrades

Fuel costs $0.09 per unit and repair $3.50 per hull point, each × (1 + 0.12 ×
ring). A stock tank fills for about $216 (Pip Relay, a lonely pump, charges 10%
more). Not every world has a station, and not every station repairs or sells
parts. Each shipyard stocks 5 to 7 upgrade lines up to the level of its ring; at
home, Tallow Post out by the gas giant already sells the second engine and drive.
Elsewhere, a system's first station always stocks a drive if it has a shipyard.

| Upgrade | Price (from ring) | Effect |
|---|---|---|
| Main engine | $900, $2,200 (1), $4,800 (3) | More thrust: heavy worlds, quicker trips |
| Fuel tank | $700, $1,600 (1), $3,400 (3) | Longer range |
| Nozzle | $900, $2,600 (2) | Less fuel per burn |
| Hull plating | $800, $1,900 (1), $4,200 (3) | More hull, a little heavier |
| Landing struts | $600, $1,500 (2) | Harder landings survive |
| Quad thrusters | $500 | Faster turning |
| Jump drive | $1,200, $2,600 (1), $5,200 (2), $9,500 (4) | 13.5 → 17.5, 22.5, 29, 37 ly |
| Heat shield | $900, $2,400 (2) | −55% / −85% heat |
| Radiation shield | $1,000, $2,600 (2) | −55% / −85% radiation |
| Debris deflector | $800 | Debris hits −70% |
| Ram scoop | $1,300 | Free fuel by skimming gas giants |
| Long scanner | $750 | Predicts 6 minutes; flare warnings twice as early |
| Orbit / landing / rendezvous computer | $700 / $1,100 / $900 | The flight aids |

**Interesting choices.** Money is always short of the whole list: a tank or an
engine, a drive to go further or shields to survive there. Heavier hull costs
thrust. Any station buys parts back at 60%, so there is always cash for fuel or
repairs. Two sales are refused because they would strand the ship for good: an
engine you could not take off without, and a jump drive without which no
shipyard that sells it would be in reach.

**Running dry** does not end the run. Gus flies out with 650 fuel for a fee of
$140 + $60 per ring + $60 per earlier rescue, on credit if need be (money goes
red). If the ship is falling he hurries. If it sits on a world too heavy for its
engine, he straps on a booster that lasts until the next touchdown.

## 7. Hazards and difficulty

| Hazard | Effect | Answer |
|---|---|---|
| Star heat | up to 40 hull/s | Keep your distance; heat shield |
| Lava surface | up to 10 /s | Do not linger |
| Atmosphere at speed | friction heat | Brake before the air, or aerobrake gently |
| Radiation belts, disk | 7–8 /s | Cross fast; radiation shield |
| Pulsar beams | up to 22 /s in the beam, about 1.2 /s on average | Radiation shield; nothing else helps much |
| Black hole tides | up to 30 /s | Stay outside the ring |
| Flares (every 100–150 s) | 32 damage | Hide in a world's shadow |
| Rings and asteroid belts | 4 per hit; more hits the faster you cross | Match speed with the rocks; deflector |
| Gas giant core | crushes | Skim, do not sink |

A pulsar is the one hazard that flying well cannot avoid: an unshielded ship
lasts a minute or two. So as soon as the target lies at one, the objective says
so, with the price of Lead lining and the nearest shipyard that sells it. It is a
warning, not a lock.

Difficulty comes only from where you go. Home stays gentle however weak or strong
the ship is; each ring brings heavier worlds, harsher stars and pricier services,
and pays more. Nothing scales with upgrades, so old places get easy and new ones
stay a challenge.

**Teaching.** The first four missions teach one idea each (burn and coast,
transfer, orbit, lead a moving target), with a one-line hint that follows what the
ship is doing. After that hints only appear for new situations.

## 8. Score and saving

Score is all money earned from missions, including bonuses, whether spent or not.
Fees, sales and refunds never change it. The best score, settings and the last
wreck are kept in the browser's local storage.

## 9. Style and sound

Calm retro-technical: thin lines, a dim star field, amber for goals, cyan for the
future, violet for the local frame. The ship shows its upgrades, and every
thruster that fires is drawn where it is, sized by its power. All sound is
synthesised: engine and RCS noise that follow the ship, short event sounds, and a
slow generative score that now and then slips in three short notes and a long one.

## 10. Code

No build step and no dependencies: `index.html` loads ES modules, so it runs from
any folder on a web server.

| Folder | Holds |
|---|---|
| `js/sim` | Physics, prediction, ship, landing, hazards, flight computers. No DOM |
| `js/world` | Galaxy and system generation |
| `js/game` | The run: missions, story, upgrades, encounters, navigation computer |
| `js/view` | Camera and canvas drawing |
| `js/ui` | HUD, screens, map, station, input |
| `js/audio` | Synthesised sound |
| `tests` | `npm test` (Node 20+): the flight model's promises |

The simulation and game layers never touch the page; they announce what happens
through events, so they run headless in the tests. Add `?seed=123` to the address to replay a universe,
or `?touch` to show the touch controls on a computer.
