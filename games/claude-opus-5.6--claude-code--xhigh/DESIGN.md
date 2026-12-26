# Escape-V: game design document

Escape-V is a 2D space roguelike about gravity and undelivered mail. The player is a courier of the Dead Letter Office, which delivers the mail that nobody else could. An address in space never stands still, so every delivery is a small problem in orbital mechanics.

This document describes the finished game. The numbers come from the code, and each section names the files that hold them.

1. [Ideas behind the game](#1-ideas-behind-the-game)
2. [Gameplay loop](#2-gameplay-loop)
3. [Flight model](#3-flight-model)
4. [Controls](#4-controls)
5. [Guidance](#5-guidance)
6. [View and screen](#6-view-and-screen)
7. [Universe](#7-universe)
8. [Hazards](#8-hazards)
9. [Missions and rewards](#9-missions-and-rewards)
10. [Stations, money, and upgrades](#10-stations-money-and-upgrades)
11. [Score, saving, and the next courier](#11-score-saving-and-the-next-courier)
12. [Difficulty](#12-difficulty)
13. [Story, sound, and look](#13-story-sound-and-look)
14. [How the game is tested](#14-how-the-game-is-tested)

## 1. Ideas behind the game

| Idea | What follows from it |
|---|---|
| **A pocket solar system.** Planets are 200 to 600 m wide and a few kilometres apart. | A flight to the moon takes about 15 seconds, to another planet about 50 seconds, and to the next star about 100 seconds. Nobody waits. |
| **The prediction is the truth.** The ship and every predicted path run through the same integrator. | A ship that coasts arrives where and when the line says. The player learns to trust it, and can plan. |
| **Timing is a tool, not a gate.** | Every target can be reached at any moment. A good moment saves fuel, and the game shows when it comes. |
| **Danger is a place.** It depends on where the ship is, and never on how good the ship is. | Home gets easier with every upgrade. The next ring is hard again. |
| **Mail makes a reason to land.** | Landing is the most interesting thing a small rocket can do, so nearly every job ends with one. |

## 2. Gameplay loop

1. **Stand on a pad.** The run begins on the home planet, in a safe place with no time limit. The first letter is already on board, and its target is marked.
2. **Pick a moment and lift off.** The departures chart shows what the trip costs now and later.
3. **Fly.** Burn, coast, use a moon or a planet on the way, brake.
4. **Land.** A better landing pays more.
5. **Spend.** Buy fuel, repair, choose a module or a slot, take side jobs from the board.
6. **Go farther.** The main line alternates between a job nearby and a letter to the next ring. Each ring pays more and is more dangerous.

The run ends when the hull breaks. The end screen shows what happened and the score, and a button starts the next courier in a new universe. The wreck of the last one is out there with a part worth fetching.

A test pilot that never hesitates and holds the time warp key needs about 10 minutes for the whole story. A person needs several times that. After the story the mail goes on without end.

## 3. Flight model

*Code: `src/sim`. The numbers that set the feel are in `src/sim/tuning.ts`.*

### Units and time

- One world unit is shown as one metre. The y axis points down, as on the screen.
- The simulation runs in fixed steps of **1/120 s**, whatever the frame rate. The picture is interpolated between two steps, so 30 and 240 frames per second give the same flight.
- Each step is a fourth-order Runge-Kutta step (`flow.ts`). Predicted paths use the same code with a step that adapts to the strength of gravity.

### Orbits of the bodies

Planets, moons, comets, and double stars move on **fixed Kepler orbits** (`ephemeris.ts`). They do not pull on each other.

*Why:* a system stays stable for ever, a planet can be computed for any moment in the future, and the prediction is exact. Bodies that pull on each other would give the player nothing visible in return, and would make every promise about the future a guess.

### Gravity

Every star pulls everywhere in its system. A planet pulls within its **zone**, and a moon to 1.9 times its zone, with a smooth fade. The zone is the classic sphere of influence, `a · (m/M)^0.4`, limited so that neighbours never overlap.

**Tidal shielding.** Close to a planet, inside 55 % of its zone, the pull of everything else is replaced with the acceleration of the planet itself. The zone then travels along with its planet like a lift. Between 55 % and 100 % the real pull fades in.

*Why:* in a system this small, a sun strong enough to be felt would tear every low orbit apart within a turn or two. With shielding, a low orbit is stable for as long as the player likes (the tests fly ten turns), and the ship still feels the star, the planets, and the moons everywhere else. The change is smooth, and it never adds energy that the player could notice as a kick.

Slingshots are not scripted. They follow from the motion of the bodies.

The gravity of a system fades out between 1.06 and 1.3 times its edge, so the space between the stars is calm.

### Air

Ocean and jungle worlds and gas giants have air (46, 52, and 110 m deep). Drag grows with the square of the speed relative to the turning air (`0.012 · density · v²`). Fast flight in dense air heats the hull above a limit of 2,600 (density times speed squared). Air can brake a ship for free, and it punishes haste.

### The ship

| | Base ship |
|---|---|
| Thrust | 30 m/s², full power after 0.45 s, off at once on release |
| Fuel | 100 units, 2.4 per second at full power: 1,250 m/s of speed change in total |
| Turning | 6 rad/s², at most 2.7 rad/s |
| Hull | 100 |
| Safe touchdown | 9 m/s |

- **Turn keys start gently.** A key gives 30 % of the RCS at first and all of it after half a second. A tap aims, and a long press swings the ship. Against the present rotation the thrusters use full power at once.
- **The stabilizer** fires 0.12 s after the last turn command and stops the rotation. It never chooses a direction.
- **Mass of fuel is ignored.** A ship that flies differently at the end of each trip is realistic, and hard to learn.

### Takeoff and landing

A landed ship is fixed to the turning, moving ground. When the engine lifts it off, it inherits the exact velocity of that ground, so it leaves straight up from every side of a moving body. It rises as soon as the push is greater than its weight, and a ship that moves away from the ground can never collide with it. If the engine stops too early, the ship falls back to a safe landing. After a touchdown the engine key must be released once before it lifts the ship again.

Damage of a touchdown:

```
excess = (speed − safe speed) + 14 · (tilt − 0.45 rad), each part only when positive
damage = 4 + 96 · (excess / 24)^1.25
```

A tilt over 1.15 rad does not count as standing: the ship bounces, unless it is slower than 4 m/s. The rating follows from the present hull. **Safe** does no damage, **risky** does some, and **fatal** does more than the hull has left. The same impact can be risky for a new hull and fatal for an old one.

*Why:* the first 24 m/s above the limit are a slope and not a cliff. New pilots land with a dent and a lesson.

### Time warp

`W` runs time at **6×** and only while it is held. Each simulation step stays the same, so the path is exact under warp as well. The pilot's own time is not stretched: turning takes as long for the player as before, and engine and RCS change the flight by the same amount as at normal speed.

Warp eases back to normal by itself shortly before the braking point, before an impact, and while the engine works against gravity. It never carries the player past the moment that matters.

## 4. Controls

The baseline controls are built as specified. Every menu can also be used with the arrow keys and `Enter`. The extra keys are optional, and the full game works without them.

| Extra | Key | Touch |
|---|---|---|
| Autopilot, after buying a flight computer | `A` | AUTO button |
| Tanker drone, when the fuel is too low | `F` | TANKER button |
| Automatic view again after zooming | `Z` | Tap the zoom value |
| Skip a message | `X` | Tap the message |
| Sound on or off | `M` | In the pause menu |

**The autopilot** is off until the player buys it and turns it on. It uses the ship's own controls: it asks for a heading, which the RCS turns to, and for engine power, which burns fuel and shows a flame. Any flight key gives the ship back to the player.

## 5. Guidance

*Code: `src/guidance` decides, `src/view/guidance-art.ts` and `src/view/attitude.ts` draw.*

One object, the `Navigator`, turns the flight into advice. The instruments, the marks in the world, the flight coach, and the autopilot all read it, so they never disagree.

### One colour, one meaning

| Colour | Meaning |
|---|---|
| Cyan | Primary guidance: the path around the star |
| Cream | Secondary guidance: motion relative to the nearest body |
| Magenta | The target, and advice on how to get there |
| Green, amber, red | Safe, risky, fatal. Used for nothing else |

### Primary guidance

The cyan line is the path of the ship if the player does nothing, seen from the centre of the system. It has time marks (5, 10, 20, 30, 60 s, and so on). Where it comes closest to the target, a ghost shows where the target will be at that moment, with the time and the distance. The path reaches **150 s** ahead (240 s with the Long Antenna) and ends where the ship would hit something.

While the ship coasts, the path is only extended at its far end. It is not computed again, so it cannot shake.

### Secondary guidance

The cream line is the same future seen from the body with the strongest influence. In an orbit it closes to an ellipse with its lowest and highest point. During a descent it ends at the touchdown point. A change of the leading body needs a margin of 6 %, and the old line fades into the new one.

The **impact mark** sits on the ground where the ship will hit, and turns with the body. It shows the time, the speed, and the rating. It stays calm while the impact is far off. Only when the impact is imminent (6 s for ground, 6.5 s for an obstacle, 9 s for a gas giant) does it become a warning.

### Mass

The mass of each body is given in units of the home planet (`1.00 M`). Dotted rings around a body mark where its pull has a fixed strength. A heavy body has more rings, and they reach farther.

### Guidance that this game adds

- **Burn cue.** A ring around the ship carries a magenta pointer to the best heading. An arc shows how much of the burn is left, and closes as the player burns. The course plotter behind it (`course.ts`) fires virtual ships through the real gravity until one arrives, and never proposes a path through a star or a planet.
- **Departures.** On the ground, a chart shows the fuel for the whole trip for the next 20 departures, 6 s apart. Each bar is a rehearsal: a virtual ship flies the trip through the real physics with the autopilot's hands (`rehearsal.ts`). On average it is within 3 units of fuel of the real flight. It differs more only where two routes are about equally good. The magenta bar is the best moment. *Why:* this is what makes the moving world matter. A new player can ignore the chart, and a planner can save a good part of the tank.
- **V gauge.** A bar under the speed runs from standstill to escape, with marks for ORBIT and ESCAPE at the present height. It teaches the two speeds that matter without a formula.
- **Fuel mark.** A magenta notch on the fuel bar shows what the rest of the trip needs, landing included.
- **BRAKE mark.** A point on the path where the braking burn has to begin. It plans with 70 % of the engine and a stop 20 m above the ground, and it includes the pull of the star near a hot world. A player who starts late still has a reserve. The braking burn itself is checked as well: if a moon would get in its way, the pointer asks for an earlier or a slanted burn.
- **Sink rate beside the ship.** Close to the ground the number that matters stands next to the ship, coloured with the rating.
- **Slingshot labels.** When the path swings past a body, a label shows the speed that the flyby will add or take.
- **Way around obstacles.** If something is in the way within 9 s, the pointer shows the heading that leads around it. It holds that heading for a moment, so that it does not flicker, and it stays quiet when the burn under way clears the obstacle anyway.
- **Flight coach.** One short line says what to do now, with the right key or button. A lesson retires after it has been shown five times. The coach can be turned off.

## 6. View and screen

*Code: `src/view/camera.ts`, `src/view/inset.ts`, `src/ui`.*

- **Automatic view** frames the ship and the target. It moves in when the ship is on the ground or will touch something within 9 s, and holds until 13 s so that it cannot flip back and forth. A stable low orbit keeps the wide view.
- **`V`** shows the whole system. **Player zoom** goes from the ship to the full system, and lasts until the target changes or the ship comes close to the ground.
- **Close view.** When the ship is too small to read its heading, an inset shows it up close. It picks a corner that hides neither the target nor the path, and stays there.
- **Layout.** Flight data is at the top left, the objective at the top, the condition of the ship along the bottom, and dialogue low on the screen. On a phone the touch controls take the bottom edge and the other areas move up. A phone held sideways has the controls in the corners.
- The camera only frames the part of the screen that the instruments leave free.
- All labels in the world keep clear of each other, stay on the side they have chosen, and fade instead of jumping.

## 7. Universe

*Code: `src/universe`. Everything follows from the seed of the run.*

The universe is an endless grid of sectors, 44 km wide, with one star system in each. The **ring** of a system is its number of jumps from home, and it is the one number that sets danger, prices, and rewards.

### Currents

Systems are far apart, and crossing the gap in free fall would take minutes. **Stellar currents** solve this. A current 1,240 m wide links each system with its four neighbours. A ship that steers into it is carried at up to 1,750 m/s and let out at about 160 m/s near the next system. Shorter currents are slower, so that they always have room to let the ship out gently. The current pushes along the direction the ship already has, so it works both ways. Its force is part of the flight model, and the predicted path includes it.

*Why:* the gap feels vast and fast, the trip takes about 100 seconds with both ends, and the player still flies the ship in and out.

### Star systems

| Star | From ring | Character |
|---|---|---|
| Home star | 0 | The same layout in every run, so each new game starts on known ground |
| Yellow, orange | 1 | Ordinary systems. Orange is smaller and gentler |
| Flare star | 1 | Erupts every 110 to 150 s |
| Blue giant | 2 | Huge heat radius, wide orbits |
| Double star | 2 | Two suns that circle each other, 1,100 to 1,350 m apart |
| Pulsar | 3 | Two sweeping beams |
| Black hole | 5 as the finale, common from 6 | No light. Very strong gravity, and a point of no return |

A system has 4 or 5 planets, plus one for every two rings, up to 7. Each orbit is 1.48 to 1.68 times wider than the last. The edge of a system grows from 9,900 m at home to at most 15,500 m. Larger systems take longer, and by then the ship is faster.

### Worlds

| World | Radius (m) | Ground gravity (m/s²) | Notes |
|---|---|---|---|
| Rock | 95–140 | 7–10 | |
| Desert | 115–165 | 8–11 | |
| Ice | 100–150 | 6–9 | Outer orbits |
| Ocean, jungle | 150–185 | 10–12.5 | Air |
| Lava | 110–155 | 9–13 | The ground burns the hull, 2.5 per second. Stations have cooled pads |
| Iron | 120–160 | 19–25 | More than a base engine can handle with comfort. Best shops |
| Gas giant | 240–310 | 8–11 at the clouds | No ground. Many have rings or a radiation belt |
| Moon | 34–54 | 3.4–5.4 | Always shows the same side to its planet |
| Comet | 17–23 | 1.6 | Long, narrow orbit |

The home planet has a radius of 170 m, a gravity of 11.5 m/s², and no air. Its moon circles at 500 m, close enough to see it move from the pad.

*Why the numbers:* a base ship has 30 m/s² of thrust. Normal worlds need a third of it, so there is room for mistakes. Iron worlds need between 60 and 85 %, so they are closed in practice until the player buys an engine. That is a wall the player can see, measure, and later climb.

A comet crosses the orbits of all planets. The generator turns its orbit until it keeps clear of every planet and moon for 10,000 seconds of flight, longer than a run lasts, so a ship can wait on a comet (`comet-orbit.ts`).

Surveys and rescues use only bodies whose zone has room for a stable orbit. About 1 % of the planets circle so tightly that they have none.

## 8. Hazards

*Code: `src/sim/hazards.ts`.*

| Hazard | Rule | Answer |
|---|---|---|
| Star heat | Hurts inside a marked ring, and grows fast toward the star | Stay out, or buy a Heat Shield, which also shrinks the ring by up to 56 % |
| Flares | 14 s of warning, then a wave at 1,500 m/s. Damage 26 + 3 per ring, more near the star | Stand behind a planet or on a station pad, or buy Lead Lining |
| Pulsar beams | A turn takes 26 to 36 s. 5 + 0.8 per ring each second, weaker far out. Shadows protect | Cross behind the beam |
| Radiation belts | From ring 1, around gas giants without rings, at 1.3 to 1.8 radii. 2 + 0.9 per ring each second | Cross fast, or Lead Lining |
| Planet rings | 30 rocks at 1.42 to 1.8 radii | Fly over or under |
| Debris belts | From ring 1, chance 40 % + 12 % per ring | Seen on the map, with a warning for rocks on the path |
| Heavy worlds | Iron | Kestrel Engine |
| Fast air | See section 3 | Come in slower, or Heat Shield |

A rock does up to 70 damage, depending on the speed. All zones are drawn in the world and on the map, so every hazard can be seen before it hurts.

## 9. Missions and rewards

*Code: `src/game/missions.ts`.*

Mission pay is multiplied by `1 + 0.55 · ring`. Difficult places pay more: iron and lava +50 %, ocean and jungle +12 %, moons of a planet with rings or a belt +25 %, comets +60 %. Local jobs that come as the main mission pay 20 % more than the same job on a board.

### Main missions

The player always has one, and the next one is assigned as soon as it ends.

1. A box of soap to the moon ($130). It teaches takeoff and landing.
2. A delivery to the third planet ($190). It teaches flying between planets.
3. The first registered letter, one jump away. Then local jobs and registered letters take turns, each letter one ring farther out.
4. **Return to Sender** at the black hole Poste Restante, five jumps from home: match speed with a capsule that circles the hole, and bring it down safely ($4,000).
5. After the finale, far mail and local jobs without end, always outward.

### Side missions

Every system has a board with up to four offers. The ship can carry three contracts beside the main mission. All offers can be seen on the map with their place, distance, and pay before the player accepts them.

| Job | Task | Base pay |
|---|---|---|
| Delivery | Land at a station | 105 + distance |
| Express | The same, with a bonus of 90 % that melts away | 95 + distance |
| Fragile | Touch down under 6 m/s, or lose half | 150 |
| Survey | One full turn in a marked orbit band | 125 |
| Field work | Land near a mark on a world without a station | 150 |
| Comet landing | The same, on a comet | 150, +60 % |
| Rescue | Catch a drifting pod and bring it to a station | 215 |
| Lost property | Catch a drifting parcel | 120 |
| Cloud sample | Six seconds in the upper air of a gas giant | 210 |
| Sun portrait | Three seconds close to a star | 260 |
| Flight recorder | Catch what is left of the last courier | 110 and a module |

*Why this mix:* each job trains a different skill: precise landing, soft landing, orbit, rendezvous, or nerve. Many can share one trip, so taking the right three together is a decision of its own.

### Bonuses for flying well

| Bonus | Condition | Pay |
|---|---|---|
| Bullseye | Within 14 m of the mark | +30 % |
| Close to the mark | Within 45 m | +15 % |
| Soft touchdown | Under 3 m/s | +10 % |
| Slingshot | At least 12 m/s faster after a flyby, with less than 10 m/s of burn | $0.90 per m/s, times the ring factor, paid with the next delivery |

## 10. Stations, money, and upgrades

*Code: `src/game/economy.ts`, `src/game/modules.ts`.*

A courier starts with $60, a full tank, and four module slots.

| Station | Fuel | Repair | Workshop |
|---|---|---|---|
| Outpost | yes | | |
| Depot | yes | yes | |
| Port | yes | yes | yes, up to six types of module, and slots |

Every system has at least one port on a calm world and one depot. Iron and lava worlds have a port in 75 % of cases. A shop always sells the same types, so a good one is worth remembering. Systems with radiation or lava sell the matching shield.

- **Fuel** costs $0.60 per unit and **repair** $1.30, plus 10 % per ring.
- **Free ration.** Every station fills the tank up to 22 units for nothing. That is enough to leave and reach a neighbour, so a broke courier is never stuck.
- **Running dry.** The ship drifts, and the prediction shows where. The **tanker drone** brings 45 units in about 12 seconds for `$110 · (1 + 0.4 · ring)`. It can be called when the tank is under 15 %, or when the rest of the trip needs more than is left. It works on credit: money can go below zero, and the next deliveries pay the debt. Running out costs a good part of a reward, and not the run.
- **Selling.** Modules sell for 60 % of the price, at any port.

### Modules

Every module takes **one slot**, whatever its level. There are 13 modules and at first 4 slots. More slots cost $420, $900, $1,800, and $3,200, up to 8. The highest level on sale is 1 at home, 2 from ring 1, and 3 from ring 3.

| Module | Effect by level | Price by level ($) |
|---|---|---|
| Kestrel Engine | Thrust 38 / 47 / 58, burns 2.85 / 3.3 / 3.8 per second | 320 / 780 / 1,700 |
| Long Tank | +50 / +110 / +190 fuel, thrust −4 / −7 / −10 % | 220 / 540 / 1,200 |
| Hull Plating | +40 / +90 / +160 hull, thrust −3 / −6 / −9 % | 240 / 560 / 1,250 |
| Long-Travel Legs | Safe touchdown at 13 / 18 / 24 m/s | 160 / 390 / 820 |
| Hot-Gas Thrusters | RCS power ×1.6 / ×2.4, turn rate ×1.4 / ×1.8 | 140 / 350 |
| Heat Shield | Takes 50 / 75 / 90 % of heat | 380 / 900 / 1,900 |
| Lead Lining | Takes 50 / 75 / 90 % of radiation | 360 / 860 / 1,800 |
| Ram Scoop | 5 / 10 fuel per second in the air of a gas giant | 450 / 1,050 |
| Magnetic Hook | Catches at 130 m and 28 m/s / 220 m and 45 m/s (base: 70 m, 16 m/s) | 180 / 430 |
| Course Computer | Autopilot for takeoff and cruise | 650 |
| Landing Computer | Autopilot for landing and orbit | 800 |
| Long Antenna | Predicted path ×1.6, offers from the next systems | 260 |
| Second Mail Bay | 5 side contracts instead of 3 | 300 |

*Why slots:* money alone would only decide the order in which a player buys everything. Slots make the ship a statement. Engine, tank, and one shield leave one slot for comfort. The player can feel each module on the next takeoff, and several open places: the engine opens iron worlds, the heat shield opens lava worlds and sun portraits, the lead lining opens belts and pulsars, and the scoop turns a gas giant into a filling station.

## 11. Score, saving, and the next courier

The **score** is all the money earned from missions. Spending does not lower it, and selling modules does not raise it. The best score is kept between runs.

The run is saved at every landing, and a reload continues from there. A lost ship deletes the save. These things outlive a run: the best score, the settings, the lessons of the coach, and the **wreck** of the last courier. It lies in the system that the registered letters pass in the ring where the ship was lost (ring 5 at most). When the next courier arrives there, the ship picks up its flight recorder, and fetching it gives the best module of the old ship, one level lower (at least level 1).

*Why:* death stays final, and still leaves a gift and a small story.

## 12. Difficulty

Difficulty depends on the ring alone. Nothing in the game looks at the ship.

| Ring | New | A ship that is ready has |
|---|---|---|
| 0 | Nothing hurts except the ground, the star, and the gas giant with its rings | Nothing extra |
| 1 | Debris, radiation belts, flare stars, comets | A larger tank or an engine |
| 2 | Blue giants, double stars, whales | Engine level 1, legs |
| 3–4 | Pulsars, more iron and lava worlds | One or two shields, engine level 2 |
| 5 | The black hole and its heat | Heat shield level 2 or more |
| 6 and beyond | Black holes are common, all numbers keep rising | Whatever the player has found to work |

The start of a run is forgiving on purpose. The first target is overhead, the moon is light, a careful landing needs no timing, and the dangers of the home system (the star, the gas giant) are far from the first routes.

## 13. Story, sound, and look

**Story.** Odile, at the night desk, assigns the main missions. VEE, the ship, comments dryly on the flying. Five registered letters tell of Ilse Vane, the first courier, who went to see where lost mail goes. The last one leads to her. For her, close to the black hole, three weeks have passed. Ordinary letters are read out after some deliveries. All of it can be skipped with a key or a tap, or turned off, and none of it is needed to play.

**Things to find.** Each world gives a stamp for the album. Something very large swims in some of the far currents. It is worth nothing at all.

**Sound** is synthesized in the browser: engine, RCS, warnings, touchdown, and slow music with a key for each star system. Sound and music have a switch each.

**Look.** Clean vector shapes, dark sky, few colours. Instruments of the ship are dark glass. Everything from the Office is cream paper with an airmail edge. The typeface is B612, which was designed for cockpit displays. Each RCS nozzle fires where it sits on the hull, and flame and jets grow with the power in use.

## 14. How the game is tested

`npm test` runs the real simulation without a screen:

- **Takeoff** from every side of every moving body, a hop that falls back, and a takeoff under time warp.
- **Prediction** against flight, for place and time of an impact.
- **Low orbits** for ten turns around every planet and moon.
- **Frame rate:** 30 and 240 frames per second give the same flight.
- **Warp:** controls have the same effect at any warp.
- **Legs:** the guidance reaches every place in several home systems.
- **Hops** between planets and their moons, where the ground is always close.
- **Currents** let every ship out gently, near home and far out.
- **Comets** never fly through a planet or a moon.
- **Beginner:** a slow, imprecise pilot that uses only the baseline keys completes the first three missions in several universes.
- **Departures:** the forecast matches the real flight.

Balance was set with the same tools: whole runs flown by the autopilot, and beginners in 120 universes. In the last round, a test pilot with both flight computers from the start finished 275 of 280 runs through the finale and beyond. The other five ended in a flare, a pulsar beam, or the black hole. None of them carried Lead Lining. The beginner completed the first three missions in all 120 universes. The flight model is fair, and what is left is up to the pilot.
