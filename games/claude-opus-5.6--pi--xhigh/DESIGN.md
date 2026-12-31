# Escape-V: game design

You fly for the Postal Union. Somewhere in the mail is a letter to a certain
E. V., posted four hundred years ago. At every address there is only a note, and
the next address is always one star farther out. The letter gives the endless
universe a direction, and the roguelike a reason: when a ship is lost, the letter
is found undamaged, as always, and given to the next carrier.

Three ideas carry the game:

1. **Gravity you can trust.** Paths are computed with the same steps as the
   flight. What the line shows is what happens.
2. **A needle, not a tutorial.** One needle on a ring around the ship always
   shows what a good pilot would do now. A beginner follows it. A good pilot
   beats it.
3. **A letter that is always one star ahead.** It pulls the player outward, and
   its notes teach one trick of flying at a time.

## Gameplay loop

1. Lift off, follow or ignore the needle, land where the mission asks.
2. Get paid. At ports, refuel, repair, take contracts, and at yards buy parts.
3. Find E. V.'s address in this system, then choose the next star on the map.
4. Repeat, farther out, where systems are stranger and pay is better.

A star takes three to five minutes.

**The main story.** There is always exactly one main mission.

| Chapter | What to do | Pay |
|---|---|---|
| First delivery | Land on the home world's moon, 13 seconds away | 200 |
| Dead letter | Land at the yard of the next planet, pick up the letter | 350 |
| Last known address | Land on a moon of the gas giant, find the first note | 450 |
| Forwarding address | Reach any new star, land at its gateway port | 520 × pay level × danger |
| An address there | Depends on the star, see below. Find the next note | 480 × pay level, up to × 1.4 |

The last two alternate for ever. The address hunt suits the system: a comet to
land on, two moons in a row, an ironworld to read from orbit, a pass over a black
hole. The next star is the pilot's choice between the unvisited neighbours, so
the player sets the danger. Whoever flies on without finding an address is not
stuck: the story continues at the next star.

There are 12 written notes, and more behind them. Notes are kept between runs,
and can be read again under `Esc` → Letters.

## Flight model

Units are metres, seconds, and tonnes. The universe is a toy: planets are 70 to
340 m in radius, the ship is 12 m long, and most planets circle their star in two
to twelve minutes.

**Pace.** Radius and gravity of a world are chosen together, so that a low orbit
takes about half a minute everywhere, on a moon as on a giant, and even less on the
small, dense worlds. Large planets are simply stronger. Moons come around in one to
three minutes. The first hop to the moon takes 13 seconds, takeoff and landing
included, a trip between planets about a minute, and one between stars two. All of
this is without time warp, which helps on the longest coasts, but is never needed.

**Integration.** Leapfrog steps at a fixed 60 per second. Frames only decide how
many steps are due, and drawing blends between two steps. The game runs the same
at 30 and at 240 frames per second.

**Bodies** move on exact Kepler ellipses around their parent. Every period follows
from the parent's mass, so a ship that coasts beside a planet moves as the planet
does. Double stars circle their common centre. Rails were chosen over free n-body
motion because generated systems must stay stable for hours, and because the exact
position of every body is needed far ahead of time.

**Gravity on the ship.** Far from planets, the ship feels the stars. Every planet
has an influence radius, about 1.2 times its Hill sphere. In the inner 80 % of it,
the ship falls together with the planet and feels only the planet's own pull. The
outer 20 % blends smoothly into open space. Moons do the same inside a planet's
influence. This removes tides, and with them the one part of real gravity that
would make low orbits decay. Orbits here are closed and stable, moons can be
orbited too, and slingshots still work, because the planet's motion does real work
on the ship. A pass behind a planet of the home system gives 20 to 30 m/s.

**Air** slows the ship with the square of its speed and turns with the ground. Its
top is drawn as a dotted ring. Braking in thin air is free up to a load of 0.8
(about 100 m/s at ground density), above that it burns the hull.

**The ship at the start:** 14 t without fuel, 8 t of fuel, 528 kN, 2100 m/s exhaust
speed. That is 24 m/s² with a full tank, 38 with an empty one, and 949 m/s of
speed change. Everything on board has mass, so fuel, cargo, and parts all make
the ship slower to climb and to brake.

- *Engine.* Starts at 18 % and reaches full power in 0.6 s. Releasing stops it at
  once. Short taps give small pushes, which is all the throttle one needs.
- *Turning.* 5 rad/s², up to 3 rad/s. A tap of 0.1 s turns about 6 degrees.
- *Stabilizer.* Acts 0.1 s after the turn keys are released.
- *Prograde and retrograde* refer to the same body as the speed display. Close to
  the ground they count against the surface. The last bit of speed is blended with
  “down”, so holding retrograde until touchdown ends upright.
- *Takeoff.* The ship leaves when its thrust exceeds the local gravity, with the
  exact velocity of the moving, turning ground. Contact only counts while the
  distance shrinks, so a body cannot run into a ship that is leaving. Tests lift
  off from eight sides of every body in several systems.
- *Time warp* runs at up to 5 ×. While the player turns or burns, it waits, so the
  controls have exactly their normal effect. It also eases off before an impact or
  a braking point.

**Landing.** Touchdown up to 16 m/s and 28 degrees of lean is free. From there the
damage rises to 100 points at 50 m/s. Speeding, sliding, and leaning all count.
The legs level the ship out. A start hull has 100 points, and a careful landing is
around 5 m/s, so there is a lot of room at the start.

## Controls

The baseline controls are exactly as specified, and are enough for the whole game.
Added keys:

| Key | Touch | Action |
|---|---|---|
| `A` | AUTO | Autopilot, once it is bought |
| `Z` | Tap the zoom display | Back to the automatic zoom |
| `X` | Tap the message | Put messages away |

In menus, the arrows move, `Enter` selects, `←` `→` change tabs. On the phone, the
button that the guidance asks for lights up, which replaces a tutorial.

## Guidance

**Colours** mean the same everywhere: blue is primary, relative to the star.
Yellow is secondary, relative to the body nearby. Coral is the target. Green,
yellow, and red are safe, risky, and fatal.

**Primary.** The path of the next 150 s in the star's frame, at most once around
the star, with time marks at round intervals. A dashed ghost shows the target
where it will be at the meeting, with the time and the speed or the miss distance.
Stretches that would burn the hull are red. If the path ends on another body, that
body gets a grey ghost, and a small mark on the body itself.

**Secondary.** The path as seen from the reference body: its low and high points
with altitudes, the time of a closed orbit, and the impact mark with speed, time,
and rating. The reference is the body whose influence the ship is in, or the one it
will hit within 14 s, so the numbers for a landing are there in time. On a change
one line fades into the other, a ring runs outward from the new body, its name
flashes in the panel, and two soft notes play. The closer the body, the fainter the
primary path.

**Warnings.** An impact is quiet information until 9 s before it. Then it becomes an
alert, unless the ship is climbing, or the plan is to brake later anyway.

**Mass** is written next to each body, relative to a standard world of 1.0. Rings
around a body also show it: each ring is one level of gravity (16, 8, 4, 2, 1, and
0.5 m/s²). Heavy bodies wear more and wider rings. The dashed outer ring is the edge
of the influence.

**The needle** is the heart of the added guidance. A solver looks for the burn that
leads to the target:

1. Lambert's solution of the two-body problem gives a first guess.
2. The guess is flown through the real gravity field, with the burn at its real
   length, and corrected with Newton's method until it arrives.
3. Eight flight times and both ways around are compared by fuel, time, heat, and
   bodies in the way. A second is worth 1/170 of the remaining range, and more on the
   way to another star, so ships with large tanks are sent on faster courses.

It keeps working during the burn, so a late or crooked burn only moves the needle a
little. Small errors far from the target are left for later, so the needle stays calm. Around it, a *director* handles the rest of the flight: climb, burn, coast,
dodge, brake, descend, circularize. The ring shows the nose, the direction of
travel, the needle, and what is left of the burn. Two lines of text next to the ship
name the next action and its key. The plan brakes with 70 % of the engine's power, so
a late reaction is forgiven, and stays within 20 degrees of retrograde, so holding `↓`
and `Space` flies the whole burn.

**More aids**

- *Slingshot label.* Where a path leaves a planet, it shows the speed won or lost.
- *Trip estimate.* The map tells time, speed change, and share of the fuel for every
  place before the pilot commits.
- *Almanac* (a part to buy). Shows the cost of leaving now and at 17 later moments,
  6 s apart, and points out the best. This is for players who like to plan.
- *Autopilot* (a part to buy). Flies the needle with the same thrusters and the same
  engine as the player. Any flight key switches it off. It is good, not perfect: it
  loses about one ship in 80 missions.

## View

The automatic view frames the ship, the target, and little else. On the ground, and
from 9 s before an impact, it moves in on the ship and the place of the landing.
The player's own zoom stays until the situation changes: a landing, a takeoff, a
new target. All changes are eased. Below 20 pixels of ship length, a round close
view opens. It gets its own strip on a large screen, and changes sides on a phone
when the ship comes near.

## The universe

Stars stand on a jittered grid, about 17 km apart near home and up to 35 km farther out.
Every system is generated when first needed, from the seed of the run and its place
on the grid. The *tier* of a system is its distance from home in stars × 0.9, rounded.
Tier sets danger and pay, never the state of the ship.

| System | From tier | What is special |
|---|---|---|
| Home | 0 | Green home world, one moon, a desert yard, a gas giant with moons |
| Calm | 1 | Four quiet planets |
| Belt | 1 | A band of loose rocks to cross |
| Archipelago | 1 | One giant with up to six moons |
| Nomads | 1 | Comets on long ellipses, which can be landed on |
| Binary | 2 | Two suns that circle each other every 30 s |
| Flare star | 2 | A shell of radiation every 75 to 95 s. Hide in a planet's shadow |
| Red giant | 3 | A sun 880 m in radius, hot out to 1750 m |
| Ironworks | 3 | Small worlds with 22 to 28 m/s², which the first engine can only leave with a nearly empty tank |
| Pulsar | 3 | Two beams sweep around every 22 to 30 s |
| Black hole | 4 | Fast orbits, strong slingshots, a deadly horizon |

Damage from flares, beams, and radiation belts grows with the tier. Outer systems
are up to 1.5 times larger, and their stars are heavier in proportion, so planets
keep their pace. Three things keep the longer distances short: larger tanks make the
needle choose faster courses, engines grow stronger, and from tier 2 there are
**slings**. These are ancient accelerators at the edge of a system. Fly through one
and it throws the ship at 650 m/s along a lane to its twin at the next star, which
catches it. The predicted path knows all of this.

Every system has a gateway port and at least one yard. Ports stand only on worlds
that the starting ship can leave again. Ships may land anywhere on a world with a port.

**Hazards**

| Hazard | Effect | Answers |
|---|---|---|
| Star heat | 2 to 40 points per second inside the dashed circle | Distance, speed, heat shield |
| Air friction | Above about 100 m/s in dense air | Brake high, heat shield |
| Radiation belts of giants | 3 + tier per second | Cross fast, pass below, lead coat |
| Flares | 7 + 1.5 × tier per second for up to 2.6 s | Shadows, night side, lead coat |
| Pulsar beams | 8 + tier per second at the centre | Shadows, timing, lead coat |
| Lava | 3 per second on the ground | Leave quickly, heat shield |
| Rocks | By size and speed. Shown on the path in time | A small push aside, deflector |

## Missions

Contracts wait at ports (four per board), and calls come in by radio every 150 s.
Up to three side missions fit beside the main one. Distance, place on the map,
load, risk, and pay are all visible before accepting.

| Contract | What to do | Why it is there |
|---|---|---|
| Parcel | Land somewhere. Loads weigh 0.1 to 3 t | The basic trip, changed by weight |
| Express | The same, with a 70 % bonus for speed | Fuel against time |
| Rescue | Land in the wild, bring someone back | Landing without a port |
| Survey | One orbit below a ceiling | Teaches orbits |
| Photograph | A pass below a limit, sometimes of a star | Nerve |
| Salvage | Touch down on a small wreck, bring its log back | Rendezvous |
| Slingshot | Gain at least 15 m/s from a planet, engine off | Real orbital skill |
| Tour | A close pass, then a landing | Planning two legs |
| Long haul | Deliver to a neighbouring star | A reason to choose a star |

**Pay** = (110 + 0.055 × distance in metres + 55 × (risk − 1)) × kind factor ×
(1 + 0.5 × tier), with a kind factor from 0.75 to 1.3. Risk runs from 1 to 5 and
counts tier, gravity, heat, tiny targets, and the star.

The *address book* is a standing order: the first landing on any new body pays 25,
or 65 on lava, iron, comets, and wrecks, × the pay level. Wrecks also hold fuel, or
now and then a free part.

## Money, parts, and score

A run starts with 150 credits. Fuel costs about 16 per tonne and repairs about 3 per
point, 12 % more per tier. A trip in the home system costs 40 to 80 in fuel and earns
300 to 600, so two or three missions pay for the first part.

The ship has one engine, one tank, and **four bays**. Yards show up to nine of the
parts, different at each yard. Any port buys parts back at 65 %, so an upgrade is also
an emergency fund. Engine and tank are traded in at the same rate.

| Part | Price | Tier | Effect |
|---|---|---|---|
| Heron engine | 750 | 0 | +45 % thrust, +1 t |
| Albatross engine | 900 | 0 | +45 % range per tonne, +0.6 t |
| Condor engine | 2400 | 1 | +130 % thrust, −5 % range, +2.5 t. Opens ironworlds |
| Shearwater engine | 5200 | 3 | +120 % thrust, +55 % range, +1.8 t |
| Long / Double / Leviathan tank | 550 / 1500 / 3400 | 0 / 1 / 3 | 13 / 20 / 32 t of fuel |
| Quick thrusters | 320 | 0 | +90 % turning |
| Shock legs | 420 | 0 | Safe touchdown up to 26 m/s |
| Ribbed hull | 480 | 0 | +60 hull, +1.4 t |
| Almanac computer | 500 | 0 | Path of 300 s, departure windows |
| Rock deflector | 600 | 1 | −80 % damage from rocks |
| Ice melter | 650 | 0 | Refuels on ice worlds and comets, 0.45 t/s |
| Heat shield | 700 | 0 | −75 % star heat, −80 % friction, lava is harmless |
| Lead coat | 800 | 1 | −75 % radiation |
| Fuel scoop | 850 | 0 | Refuels in the air of giants, 1.5 t/s |
| Autopilot | 1300 | 0 | Flies the needle |
| Mender swarm | 1500 | 2 | Repairs 0.6 hull per second |

The choices pull against each other. A large tank on a small engine can hardly climb.
Shields open places, legs and hull forgive mistakes, scoop and melter replace ports.
Nobody can have all of it.

A ship that is too heavy to lift off vents fuel, 1.5 t per second at full power, until
it is light enough. If even a dry tank would not help, it has to leave its heaviest
part there. So no landing is a dead end, but an ironworld takes its toll.

**Running dry.** After two seconds without fuel, TOBY the drone is on its way. It
arrives after 14 s, during which the ship flies on without an engine, fills 40 % of
the tank, and takes 25 % of the money, or at least 100 × the pay level. Every call
costs more. Money may go below zero, and pay settles the debt first. Ports always sell
the first 3 t on credit. So nobody is stranded, but running dry hurts.

**Score** is all money earned from missions, including the address book, whether it
is spent or not. The best score is kept in the browser.

## Difficulty

Danger comes only from the place. Tier 0 has a gentle moon, a visible target, cheap
fuel, and no hazard except the sun. Each tier outward adds one new kind of trouble,
and each trouble has a part or a trick as its answer. The ship never makes the
universe harder, so flying home feels easy.

The balance was checked with pilots that play without a screen (`npm run bot`):

- The *autopilot* flies the needle. Over 160 seeds, 9 of 10 ships are alive after 7
  minutes and about 10 missions. After 20 minutes the typical run is at tier 7 or 8
  with a score near 36,000, and 7 of 10 ships are still flying.
- The *novice* reads only the words next to the ship and presses the named keys, a
  quarter of a second late. Over 160 seeds, almost 9 of 10 still fly after 6 minutes,
  with 7 missions done. Hardly any fail before the third mission. That is how we know
  that the words and the needle are enough to start with.

## Look, sound, and voices

Flat shapes, few colours, thin lines, and the B612 typeface, which was drawn for
cockpit displays. Night falls on planets in three flat steps, as on an old poster.
Every flame and jet sits where its nozzle is and grows with its power. Upgrades can be
seen on the ship.

All sound is synthesized: the engine follows its power, jets hiss, air rushes,
radiation ticks. The music is an endless, slow series of chords that never repeats in
the same way. Sound, music, and story can each be switched off in the pause menu.

Three voices, none of which ever stops the game: **Mags** in dispatch, dry and kind.
**E. V.**, who writes notes. **TOBY**, a drone who is very glad to have met you.
Messages fade by themselves, go away on a tap, and can be switched off as a whole.

## Screens

On a computer, flight data is at the top left, the objective at the top, money at the
top right, the ship's condition along the bottom, and messages at the lower left. On a
phone held upright, the same panels stack above the thumbs: turning on the left, engine
on the right, warp in between. The view measures the panels and centres the flight in
what is left. Text on the phone is never smaller than 10.5 px at three device pixels
per pixel. Menus pause the game.
