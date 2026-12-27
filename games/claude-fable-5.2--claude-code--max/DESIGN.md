# Escape-V: game design

Escape-V is a 2D space roguelike about flying one small rocket, ESCAPE-V, outward
through an endless chain of generated star systems. Everything in it is a gravity
problem: getting off a world, meeting a moon that will not wait, staying at a
planet instead of flying past it, building the speed to leave a star. The run ends
when the ship is lost.

This document describes the finished game. Numbers are the ones in the code; the
file that holds each of them is named so they are easy to find and change.

Contents

1. [The loop](#1-the-loop)
2. [Flight model](#2-flight-model)
3. [Controls](#3-controls)
4. [Guidance](#4-guidance)
5. [View and screen layout](#5-view-and-screen-layout)
6. [The universe](#6-the-universe)
7. [Missions](#7-missions)
8. [Ports, money and upgrades](#8-ports-money-and-upgrades)
9. [Running out of fuel](#9-running-out-of-fuel)
10. [Score and saving](#10-score-and-saving)
11. [Difficulty](#11-difficulty)
12. [Story, sound and style](#12-story-sound-and-style)
13. [Implementation notes](#13-implementation-notes)

---

## 1. The loop

1. **Take a job.** There is always a main objective (top of the screen), and every
   port has a contract board with three to five side jobs.
2. **Fly it.** Lift off, coast, meet a moving world, land. Fuel is the budget of
   every flight; the hull pays for every mistake.
3. **Get paid, then spend.** Fuel, repairs, and at shipyards upgrades that open
   places the stock ship cannot go: heavy worlds, hot worlds, radiation belts,
   long hauls.
4. **Go further out.** The main objective leads through the jump gates. Each jump
   outward the systems are heavier, stranger, more spread out and worse supplied,
   and every job pays more.

A run starts landed at Meridian Port on Tessa, a safe place where the ship can
stand for ever, with the first objective already given. It ends when the hull is
gone. The score is all the money earned from missions.

### The strong ideas

The game is built around four ideas, each finished rather than many started:

- **A solar system small enough to feel.** Moons pass overhead once a minute,
  a planet's year takes a few minutes. Timing matters, and nothing takes long.
- **Guidance you can trust and act on.** The predicted path is exact. On top of
  it the game says the one thing to do next (the brake mark, the launch window,
  the landing verdict, "this path leaves Wynis: burn to stay").
- **Jumps are flown, not selected.** Leaving a star system means reaching escape
  speed and crossing its rim through a gate arc. Where you cross decides where
  you arrive.
- **Difficulty is geography.** Nothing scales with the ship. Brask, next door to
  the start, cannot be left by the stock engine at all; the game tells you so
  before you go, and the yard on its moon sells the answer.

---

## 2. Flight model

Source: `src/sim/` (physics), `src/game/balance.ts` (tuning).

### Scale

Units are metres, seconds and m/s, at toy scale. The home planet has a radius of
120 m and a surface gravity of 13 m/s²; the ship is about 6 m long. A low orbit of
the home planet takes 35 s at 32 m/s, its moon comes round every 72 s, its year
is 4 minutes. The whole home system is 29 km across.

Why this scale: at 13 m/s² and 120 m radius a lift-off, a hop and a landing fit
into twenty seconds, orbital speeds are slow enough to read on screen, and the
moon moves fast enough that the player sees it coming. The first flights need no
time warp at all.

### Bodies

Stars, planets, moons and comets move on Kepler orbits ("rails") computed exactly
for any time (`sim/system.ts`, `Ephemeris`). Planets orbit the star (or the
centre of mass of a double star), moons orbit planets, comets ride long ellipses.
Bodies do not pull on each other; the ship is pulled by them. A black hole and a
pulsar are stars with their own rules (below). Bodies do not rotate, which keeps
a port where the map shows it.

Rails were chosen over a full n-body simulation because the prediction has to be
exact for twenty minutes ahead and because generated systems must stay stable for
ever. The simplification is invisible in play.

### Gravity

`sim/field.ts` is the single function that the simulation and the predictor both
call. It is Newtonian gravity (1) with two tuned elements (2 and 3):

1. **Stars and planets pull everywhere**, as a plain sum. Flying between planets
   is a true multi-body problem: a planet bends the path of a ship that passes it,
   and a pass behind a planet gives a real gravity assist.
2. **Tide-free spheres.** Inside a planet's sphere of influence (0.9 Hill radii)
   the pull of everything else is taken at the planet's centre, so the ship is
   carried along with the planet and close orbits are exact, closed ellipses that
   never decay. Between 0.9 and 1.3 Hill radii the field blends smoothly into the
   plain sum. Nothing is discontinuous anywhere.
3. **Moons are local.** A moon (and a comet) pulls only inside its own sphere, with
   the same smooth blend. A parking orbit around a planet therefore keeps its
   shape instead of breathing with each pass of a moon, and the moon is still a
   real gravity well when the ship goes there.

Why: at toy scale a planet races round its star, and with untuned gravity the
star's tide tears low orbits apart within a few revolutions. The game needs
orbits that stay stable; the tide-free sphere gives exactly that and costs
nothing the player can feel. The spheres are drawn as faint rings, because
crossing one changes the reference of the readouts.

Special stars:

- **Double stars** orbit their common centre and both pull. Paths between them are
  not ellipses; the predictor shows what they are.
- **Black holes** use the Paczynski-Wiita pseudo-Newtonian potential (the pull
  grows faster than Newton's close in), so close orbits precess and there is a
  distance inside which nothing orbits. The horizon is 64 to 84 m; a ring of
  debris marks the dangerous region.
- **Pulsars** are small, heavy and wrapped in a radiation belt that reaches 2.3 to
  3.1 km out.
- **Red dwarfs flare** on a fixed clock (every 55 to 95 s for 8 to 12 s, 3.5 to
  5.5 times the heat). The shadow of the world the ship is at is real shelter:
  its true umbra and penumbra are computed.

### Integration, and the same speed on every screen

The live simulation advances with fourth-order Runge-Kutta in sub-steps of at most
1/120 s of game time (`SIM_STEP`), however long the frame is; a frame is cut into
as many equal sub-steps as needed, and frames longer than 0.1 s are clamped
(a hidden tab does not fast-forward the game). Engine power, fuel flow, RCS
torque and the stabilizer are integrated exactly over each sub-step (mean power,
mean heading), so a burn delivers the same impulse at 30 and at 240 frames per
second. Tests fly the same manoeuvres at 30, 60, 144 and 240 fps and with uneven
frames, and compare the results.

The predictor integrates the same field with an adaptive Dormand-Prince 5(4)
stepper: long steps in empty space, short ones near a body.

### The ship

Stock ship (`sim/ship.ts`, `game/upgrades.ts`):

| | Value | Why |
|---|---|---|
| Main engine | 30 m/s² at full power | 2.3 times the home world's gravity: lifts off briskly, hovers at 43% power, and is too weak for the heavy worlds (see Difficulty). |
| Ignition | starts at 12% power, full after 0.7 s | "Power builds up while the key is held." A tap is a fine correction of about 0.5 m/s; a held key is a real burn. |
| Fuel | 400 units = 400 m/s of delta-v | One number to plan with. Leaving Tessa for good costs 79; the trip to its moon and the landing there about 90; from there to the yard at the next planet about 140; from the yard through a gate to a port under the next star 110 to 190. |
| RCS | 5 rad/s² torque, no more spin than 2.6 rad/s | A half turn takes under two seconds: quick enough to save a landing, slow enough to need thinking ahead. |
| Stabilizer delay | 0.12 s after the turn keys are released | "Shortly after." Long enough to see that it is the stabilizer that stops the turn. |
| Landing gear | safe to 8 m/s, wrecked at 20 m/s | A wide rough band: the first mistakes cost hull, not the run. |
| Hull | 100 points | |
| Module bays | 2, one of them holding the stock drogue chute | |

**Turning.** The RCS applies a torque; the ship keeps turning until a
counter-torque stops it. Left is counter-clockwise on the screen.

**Stabilizer.** On at the start of a run. 0.12 s after the turn keys are
released it fires the RCS against the spin until the ship stops turning. It
never chooses a heading. `S` switches it off: the ship then keeps turning.

**Prograde / retrograde.** While `↑` or `↓` is held the RCS turns the ship to
its direction of travel (or against it) and keeps it there as the direction
changes. "Direction of travel" is relative to the reference body named at the
top left, the body the ship is flying around or coming down on, so `↓` plus the
engine is always the braking burn for the thing under the ship. On release the
stabilizer takes over.

**Main engine.** `Space`. Power builds from 12% to 100% in 0.7 s while held and
is zero on release.

**Take-off.** The engine alone lifts the ship off: as soon as thrust exceeds the
local gravity the ship is released with the velocity of the ground under it,
pointing straight up. The ship and the body then move together under the same
tide-free field, so a rising ship cannot be overtaken by the world it is
leaving. Tests lift off from 16 sides of every landable body, at three different
moments, in the home system and in thirty generated systems, and check that the
ship never touches the body again on the way up.

**Time warp.** `W`, only while held: up to ×6 inside a system, up to ×24 beyond
the fold limit, where there is nothing to hit. It eases in and drops quickly on
release. The controls do not grow stronger: the RCS and the engine act in real
time, and the warp falls back to ×1 while the engine fires, so a burn is the same
burn. The warp also eases off by itself within 21 s of an impact (×1 within 7 s),
before a braking point, and on arrival at the world of the target, so holding `W`
cannot fly the ship through the moment that matters.

Why ×6: the longest ordinary coast in the home system (to the gas giant) takes
about five minutes; ×6 makes it under a minute. The first three jobs never need
the warp at all.

### Air

Some worlds have air (`Atmosphere`: density at the ground, scale height, top).
Drag is `k · ρ · v²` against the motion relative to the world. Air does three
things:

- **It forgives.** The stock ship carries a drogue chute that opens by itself
  when the ship sinks through air at under 45 m/s, and multiplies the drag by
  nine. On Tessa a ship that falls all the way with an empty tank touches down at
  11 to 14 m/s: a rough landing, not a wreck. The chute is a part, not a
  control: it is drawn above the ship when open, it acts only through drag, it
  takes a module bay and it can be sold.
- **It brakes.** A pass through the upper air takes speed off for free
  (aerobraking), and the predicted path shows the result.
- **It burns.** Above `ρ·v³ = 9000` the hull heats up (9 hull/s at twice that).
  Fast, deep entries need the heat shield.

### Landing

A touchdown is judged by the speed relative to the ground, plus a penalty for
tilt (`sim/world.ts`):

- upright within 32°, no tilt penalty; beyond it the tilt counts as extra speed;
- effective speed up to the gear's safe speed (8 m/s stock): **safe**;
- between safe and crash speed: **rough**, 6 to 60 hull points, linear in between;
- at or above crash speed (20 m/s stock): the ship is **lost**.

Landing is forgiving at the start because the first world has air and a chute, the
safe band is wide, a rough landing on the first flight is repaired for free, and
the guidance counts the braking burn down (next chapter).

### Hull and hazards

`sim/hazards.ts`. Heat and radiation are exact functions of where the ship is,
so the predictor adds them up along the path and warns before the hull pays.

| Hazard | Rule | Counter |
|---|---|---|
| Star heat | flux = (heat radius / distance)²; above 1 the hull loses 7 points/s per unit of excess. Shadows block it. | Heat shield (tolerates 2.4×), shadows, speed |
| Flares | red dwarfs: heat × 3.5 to 5.5 for 8 to 12 s, on a clock | Shadow, distance; announced 12 s ahead |
| Entry heat | `ρ·v³` above 9000 | Heat shield, a shallower pass |
| Radiation belts | around gas giants and pulsars, 2 to 4.5 hull/s and more with depth, strongest mid-belt | Radiation vault (−80%), crossing fast |
| Debris | rings and asteroid belts; hits are random, more and harder the faster the ship moves against the flow; harmless below 14 m/s relative speed | Whipple plating (−75%), matching the ring's speed |
| Rough landing | see above | Better gear |
| Fold shear | jumping outside a gate arc, 16 hull per radian of miss | Aim |
| Falling into a star, a gas giant or a black hole | the ship is lost | |

### Fuel

Fuel is the only propellant: 1 unit gives 1 m/s with the stock engine. An empty
tank does not end the run but strands the ship on whatever path it is on (see
[Running out of fuel](#9-running-out-of-fuel)).

---

## 3. Controls

The baseline, exactly as specified:

| Action | Keyboard | Touch |
|---|---|---|
| Turn left / right | `←` / `→` (hold) | two buttons, bottom left (hold) |
| Point prograde / retrograde | `↑` / `↓` (hold) | `PRO` / `RETRO` buttons above them (hold) |
| Main engine | `Space` (hold) | large `ENGINE` button, bottom right (hold) |
| Stabilizer on / off | `S` | `STAB` button |
| Time warp | `W` (hold) | `WARP` button (hold) |
| Zoom out / in | `-` / `=` (hold), mouse wheel | pinch |
| Next mission target | `Tab` | `NEXT` button |
| Targets menu and map | `T` | `MAP` button |
| Show the star system | `V` (hold) | `SYS` button (hold) |
| Open the station when landed | `Enter` | `PORT` button (shown while landed at a port) |
| Pause, settings, controls help | `Esc` | `MENU` button |

A new run starts from the `NEW RUN` button on the run-end screen, and only from
there. It has no key, and a "click" produced by a held key is ignored.

### Additions

The whole game can be played with the baseline alone. Additions sit on other
keys, and every one that acts on the flight is something the player bought.

| Key | Touch | What |
|---|---|---|
| `X` | tap the dialogue | Skip the dialogue line that is showing. |
| `C` | `CALL TULLY` button (appears when it applies), pause menu | Call the fuel tanker (needs a nearly empty tank). |
| `L` | `AUTOLAND` button | Autoland on / off. Only with the autoland computer fitted. |
| `O` | `ORBIT COMPUTER` button | Orbit computer on / off. Only with the orbit computer fitted. |
| `B` | `BOOSTER` button | Light a launch booster. Only with a booster aboard. |
| `Z` | double tap on the view | Back to the automatic view after zooming by hand. |

In menus the arrow keys move, `Enter` chooses and `Esc` closes; every menu also
works by mouse and touch.

**Autopilots are ordinary pilots.** `game/autopilot.ts` reads the same
telemetry and guidance the player sees and can do exactly two things: ask for a
heading, which the RCS turns to, and ask for a throttle, which the main engine
delivers. RCS jets and flame show as for the player, fuel is burnt, and any
flight key takes the ship back at once. Nothing sets a speed or a position.

- **Orbit computer** (620 cr): burns until the orbit is circular at the present
  height.
- **Autoland** (860 cr): deorbits if needed, coasts tail-first, starts the
  braking burn at the brake mark and sets the ship down upright at half the safe
  speed.
- **Launch booster** (160 cr, at most two aboard): 45 m/s² of extra thrust on
  the main engine for 6 s, from its own propellant. It is what gets a stock ship
  off a heavy world, once.

---

## 4. Guidance

Source: `sim/predictor.ts` (the prediction), `game/guidance.ts` (what is derived
from it), `render/paths.ts` and `render/overlay.ts` (how it is drawn),
`game/alerts.ts` (the alert line), `game/coach.ts` (the computer's hints).

### The predicted path

Every frame the predictor flies the ship forward from its present state with the
same field as the simulation, including the motion of every body, air drag and
the chute. A coasting ship follows the path exactly and arrives where and when
it shows; tests coast along predicted paths through spheres, past moons and into
the ground and compare place and time.

The prediction reaches one full revolution around whatever the ship ends up
circling (so a closed orbit closes on screen), or until the ship hits something,
burns up, or leaves the system, up to 1200 s. It ends where the ship would hit:
no line is drawn through a planet.

The path is drawn from interpolated samples and anchored to the bodies it
belongs to, so it is smooth and does not shimmer as the ship moves along it.

### Primary guidance: the system (cyan)

Always relative to the centre of the star system. It shows:

- the path the ship takes if the player does nothing;
- a few time marks along it (`20s`, `1:00` ...): the step is chosen from 2 s to
  10 min so that there are always a handful;
- how the path meets the target: a dashed pink circle where the target will be
  when the ship is closest to it, a pink dot where the ship will be at that
  moment, the distance between them (`pass 146 m`) and the time. The flying
  rule that follows is simple: turn and burn until the dot is inside the circle;
- where the path leaves the system, and to which star (`JUMP / to Helara in
  0:42`).

### Secondary guidance: the body (amber)

Relative to the body whose gravity rules the ship, named at the top left as the
reference. The same path is drawn as seen from that body: an orbit is a closed
ellipse around it, a descent ends on its ground. It shows:

- the lowest and highest point (`PE`, `AP`) with their heights;
- the orbit on the flight panel, as its low and high point (`84 × 87 m`), or in
  words when it is not a closed orbit: `ARC, TOP 42 m`, `61 × 240 m AIR` (it dips
  into the air), `ESCAPE, LOW 60 m`, `GROUND IN 0:12`. The narrow panel of a
  phone says the same in fewer letters (`ESC, LOW 60 m`, `61×240 m AIR`). This
  row is the orbit the ship is on at this moment, without air; the drawn path
  is what will happen, with air, so over a world with air the two can differ by
  what the drag takes;
- every height, on the panel and on the path, counts from where the ship would
  touch the ground (`contactRadius` in `sim/system.ts`), so `ALT 0 m` is landed
  and a `PE` of 0 m scrapes the surface. Between the planets, where there is no
  ground, `PE` and `AP` are distances from the centre of the system;
- **ESC-V**, the game's namesake readout: present speed as a share of the speed
  that sets the ship free of this body (between the planets: of the star). At
  100% the ship leaves;
- every stretch of the path inside another body's sphere, drawn around a ghost of
  that body at the place of the meeting. A pass of a moon two minutes from now is
  shown as the curve it will be, with its closest height and, for a fly-by, the
  speed it gives or takes (the gravity assist). When the ship gets there the
  ghost glides onto the real body.

### When the reference changes

The reference body changes when the ship crosses the edge of a sphere, or when
the guidance locks on to the ground ahead. The player sees it three ways: the
sphere edges are drawn and the one crossed flashes, the reference name at the top
left flashes, and a notice names the new reference. Positions on screen do not
jump: only the meaning of "speed" changes, and the panel says to what.

### Impact

When the path ends on a body, any body, the point is marked on its surface with a
cross, the time to impact, the speed, and the verdict in colour and words:
`TOUCHDOWN 6 m/s` (green, safe), `ROUGH 11 m/s` (amber, risky) or `CRASH 34 m/s`
(red, fatal); with a landing site as the target, also how far off it the ship
comes down. That is information, not an alarm. It becomes a warning on the
alert line only when the impact is imminent: closer than 9 s, or than 1.6 times
the time the engine needs to stop the ship plus 3 s, whichever is longer.

### Mass

Every body's label carries its mass as a number (`mass 187`, in thousands of
m³/s²: the surface gravity times the radius squared). The targets menu lists the
surface gravity of each body, and the size of the faint sphere ring around a
body shows how far its rule reaches.

### Own guidance

These are the additions that make the path something to act on.

**Landing lock.** When the path comes down on a landable body within 30 s, that
body becomes the reference before the ship is inside its sphere: speed is
measured against the ground ahead, `↓` points against the motion relative to it,
and the whole approach is drawn from the ship to the real surface. The lock is
kept until the impact is more than 45 s away, so it cannot flicker.

**Brake mark.** On a path that ends on the ground too fast, the guidance works
out where a full-power retrograde burn must begin to stop at the surface
(including engine spool-up, gravity, and a margin of 1.5 m of height and a
quarter of a second). The point is marked on the path with `BRAKE`, and the alert
line counts it down: `BRAKE IN 3.2 s`, `BRAKE NOW`, and if the ship points the
wrong way, `HOLD ↓ · BRAKE IN ...`. A player who holds `↓`, presses `Space` at
`BRAKE NOW` and lets go when the verdict turns green has landed.

**Landing verdict.** Low and slow over a world, or within 15 s of touching
down, a `LAND` row appears on the flight panel: sink rate, sideways drift, tilt,
and the verdict `SAFE`, `ROUGH` or `CRASH`. The alert line spells the same
verdict out with the one thing that would improve it (`LANDING: ROUGH. SLOW
BELOW 8 m/s, NOSE UP`). The verdict includes the tilt, so "safe" means safe.

**Nav ring.** A thin ring around the ship carries the directions that matter:
prograde (dot in a circle), retrograde (cross in a circle), the target, "up" near
the ground, and a double chevron for the best direction to leave a planet for a
target elsewhere.

**Launch window.** For a target on a moon of the world the ship stands on, the
target line counts down the moment to lift off straight up so that the moon
arrives overhead as the ship reaches its orbit (`launch window in 12 s`,
`LAUNCH NOW`).

**Transfer window.** For a target at another planet the target line counts down
the moment when the cheapest path (half an ellipse around the star) ends where
that planet will be, and says `TRANSFER WINDOW OPEN` for half a minute either
side. Windows are advice: the ship can leave at any time and pay in fuel.

**Arrival lock and the stay cue.** Coming in from between the planets, the world
of the target becomes the reference 20 s before the ship enters its sphere, and
the alert line says what will be needed: `WYNIS IN 17 s: HOLD ↓, THEN BURN TO
STAY`. Inside the sphere, while the path still leaves again: `THIS PATH LEAVES
WYNIS: HOLD ↓ AND BURN TO STAY`. It clears the moment the path closes. The same
cue catches a burn held too long on the way to a moon.

**Jump readout.** With a gate as the target, the gate arc lights up and the
place where the path crosses the fold limit is labelled: `JUMP` with the system
it leads to and the time, or what is wrong: `TOO SLOW TO JUMP` with the speed
it has and the speed it needs, `OFF THE GATE` with the angle (and the hull
strain that costs), `ANOTHER GATE` with where that one leads. A path that leaves
the system when no gate is targeted is labelled `LEAVING THE SYSTEM`, and
announced on the alert line 90 s ahead: the pilot may not mean to.

**Hazard forecast.** The prediction adds up heat and radiation along the path.
A path on which the hull fails ends at that point with a mark, and inside a
minute of it the alert line says `HULL FAILS IN 41 s: HOLD ↑ AND BURN`. The
flight panel gains a row for the hazard the ship is in, as a share of what the
hull can take: `HEAT` (with `SHADE` in a shadow), `AIR HEAT`, `RADIATION`,
`DEBRIS` with the speed relative to it. A flare is announced 12 s ahead.

**Heavy-world caution.** The cost of lifting off again is worked out for every
landable world with the fitted engine (a simulated climb with the real engine
and air). The targets menu and every contract say it before the pilot commits:
"heavy: lift-off costs about 210 fuel", "too heavy: getting away again takes
more fuel than you carry", or "too heavy: your engine cannot lift off there".

**The alert line.** One line, low on the screen, for the single most urgent
thing; the checks are in order of urgency and the first that applies wins
(`game/alerts.ts`). Nothing far away ever appears there. When nothing is urgent
the same line carries the landing verdict, or a prompt for the one simple thing
to do now (`HOLD SPACE TO LIFT OFF` on the first flight, `LAUNCH NOW: HOLD
SPACE` when a launch window opens).

**OPAL, the ship's computer.** Short hints, each said once per run at the moment
its situation first holds (how to turn, what the pink circle is, when to brake,
how to stay at a planet, what the chute does). Hints never queue up, can be
skipped with `X`, and can be switched off in the settings.

**Labels.** Every label on the view is placed by one layout pass
(`render/labels.ts`): next to the thing it describes, beside the path rather
than on it, never over another label, a panel or the ship. Labels that would
collide are moved to a free side or left out, the least important first; the
target's label is always placed, and a world's name stands clear of its port.

### Always on screen

Speed, altitude (with climb or sink rate), the nearest body, fuel, hull, engine
power, stabilizer state, time warp, zoom (mode and a scale bar), money and score
are visible at all times during flight, on every layout.

---

## 5. View and screen layout

### View (`render/camera.ts`)

- **Automatic view.** Frames the ship together with the target and the place
  where the path meets it. On the ground, or when a landing or an impact is
  under 14 s away, it moves in close on the ship and that place instead.
- **Player zoom.** `-` / `=` (smooth while held), the mouse wheel or a pinch
  zoom at any time, from the ship filling the view out to the whole star system.
  A hand-set zoom stays until the player zooms across the automatic level, where
  it snaps back in, or presses `Z` (double tap). The zoom readout says `AUTO`,
  `MANUAL` or `SYSTEM`, with a scale bar.
- **Star system view.** While `V` is held the whole system is shown; on release
  the view returns.
- **Close view.** When the main view is too far out to show which way the ship
  points (under 2.2 px per metre), the ship is drawn as a small arrow and an
  inset in a bottom corner shows it up close: heading, direction of travel,
  engine flame and RCS jets, and the surface if one is near. If the ship comes
  near that corner the inset fades and returns in the other one.
- The ship is always in view. The view never rotates. Every change of zoom or
  position is eased, including the change of the free area when a dialogue
  opens.

### Layout (`ui/hud.ts`, `src/styles.css`)

| Area | Content |
|---|---|
| Top left | Flight information: reference, speed, altitude and climb rate, nearest body, orbit, ESC-V, and when they apply the landing and hazard rows |
| Top centre | The current objective, and under it the target with distance and approach speed (or a launch / transfer window) |
| Top right | Money and score; map and menu buttons |
| Middle | The ship and its guidance, nothing else |
| Low on the screen | Notices, dialogue, the alert line; buttons for what is possible right now (`PORT`, `AUTOLAND` ...) |
| Bottom | Ship condition: fuel, hull, engine power, stabilizer, time warp, zoom |
| Bottom edge (phone) | Touch controls: turn left / right under the left thumb with `PRO` / `RETRO` above them, the large engine button under the right thumb, the smaller buttons between |

On a phone in portrait (the main way to play) the same areas are stacked: flight
information first, from the top left corner, in two columns; the objective and
target across the screen below it; money and score below that. The ship's
condition is a compact block above the touch controls, and the map and station
screens become scrolling sheets. A phone held sideways gets the desktop
arrangement with the touch controls in the bottom corners.

The canvas is drawn at the device's pixel ratio, so lines and text are sharp on
any display. The layout is chosen from the window size and the pointer type, and
follows a resize or a rotation at once.

---

## 6. The universe

Source: `src/gen/`.

### The galaxy

An endless tree of star systems (`gen/galaxy.ts`). Every system has one route
back towards home and two or three outward (the home system has three; elsewhere
a third appears 30% of the time). Systems are 4.2 to 7.5 light-years apart on the
chart, and routes have real bearings: the gate to a system is on the side of the
rim that faces it, and the ship arrives from the side it came from.

Nothing is stored: a system is generated from the run's seed and its place in
the tree the moment it is first needed, so it is the same every time the player
returns, and a new run is a new galaxy. `?seed=N` in the address fixes the seed.

### Jumping

Each system has a **fold limit**, a circle 18% beyond its outermost world
(14.6 km at home). A ship beyond it that moves outward faster than the local
escape speed of the star folds to the next system. On the limit, each route has a
**gate**, an arc 60° wide. Crossing inside an arc is free. Crossing outside costs
16 hull points per radian of miss, and leads to the targeted gate, or else the
nearest.

Why: the jump is the test the game is named for. Reaching escape speed from deep
in a star's well is the largest burn the player makes, so where to start it from,
which way, and whether a planet can help are the planning problems of every
system. A slingshot that adds 20 m/s is 20 units of fuel not spent.

### Arriving

After a jump the ship appears at 72% of the new system's fold radius, on the side
it came from. Where the system has a port the ship can use, it arrives on a
**lane** (`game/arrival.ts`): a coasting path that passes the port's world slowly
and at a safe height. The lane is found by solving Lambert's problem from the
arrival point to where the world will be, aiming to one side of it, and then
flying the candidate with the real predictor and correcting the aim until the
pass is right. A pilot who does nothing is carried to the port's world; a short
retrograde burn at the pass (which the stay cue calls) makes the ship stay.

About nine arrivals in ten near home get a lane (four in five further out).
Where none is safe, the ship is put on a closed orbit around the star, between
36% and 97% of the fold radius, checked with the predictor so that its first
revolution hits nothing, burns nothing and does not leave again.

Why: arriving is the moment the player knows least and has the least fuel. The
lane makes the first minute in a new system a coast with a view, and still
leaves the catching burn to the pilot.

### Star systems

The **home system** is hand-built to teach (`buildHome`): Hearth (yellow star);
Cinder, a hot lava world; Tessa, the ocean world with air and Meridian Port, and
its small moon Pip with a fuel depot; Brask, a heavy desert world with thick air
and two moons, Thimble and Sable (with the first shipyard); an asteroid belt;
Goliath, a ringed gas giant with a radiation belt and three moons, Ember,
Halcyon (a yard with cheap fuel) and Wick (retrograde); and the comet Wanderer.

Every other system is procedural (`buildProcedural`) and gets harsher with depth
(the number of jumps from home):

| | Rule |
|---|---|
| Star | yellow or red dwarf at any depth; white dwarf and double star from depth 2; blue giant from 3; pulsar from 4; black hole from 5 |
| Star mass | × (1 + 0.07 per jump), up to depth 12: more speed needed to leave |
| Planets | up to 6 (at least 2), each orbit 1.45 to 1.8 times the last, pushed apart until their spheres clear each other and each has room for a parking orbit |
| Extent | (9.5 km + 1 km per jump up to 8) × (1 + 0.06 per jump up to 10); blue giants 30% more |
| World class | by the star's heat at that orbit: lava and rock close in, rock, desert and ocean in the middle, ice further out, gas giants in the cold |
| Surface gravity | by class (ice 6 to 15, rock 8 to 20, ocean 12 to 22, desert 11 to 24, lava 13 to 24 m/s²) × (1 + 0.085 per jump, up to 12) |
| Air | ocean worlds always, desert 65%, lava 25%, ice 20% |
| Gas giants | radius 250 to 400 m, cannot be landed on, scoopable air, 55% a debris ring, 35% (+5% per jump) a radiation belt, 2 to 4 moons |
| Moons | rocky planets 0 to 2; one in eight orbits backwards; a moon's sphere always clears the planet, its air and its ring, and lies inside the planet's tide-free sphere |
| Belts and comets | an asteroid belt between two planets (30% + 4% per jump), a comet on a long ellipse (45%) |
| Ports | 3 at depth 1, 2 to 3 to depth 3, 1 to 2 to depth 6, then usually 1; every system has at least one with fuel, on a world the stock engine can leave if the system has such a world |
| Port prices | × (1 + 0.09 per jump + 0 to 0.25), another 0.12 where there is no shipyard |
| Shipyards | always to depth 3, then 80%, then 65%; the yard's tier (what it stocks) rises with depth |

"Large planets must not slow the game down": a giant's sphere reaches far, but
its moons still come round in minutes (Goliath's in 1.5 to 7), and the fastest
way past a giant is through its well, not around it. Farther out, systems are
bigger; the game keeps that fun with the fold lanes (an arrival is already on
its way somewhere), the transfer window, ×6 warp that hands back control by
itself, and ×24 beyond the rim.

---

## 7. Missions

Source: `game/story.ts` (main objectives), `game/missions.ts` (contracts).

### The main objective

There is always exactly one, shown at the top with the tag `MAIN`. When it
ends, the next is given at once. The first five are a flight school that is also
the first act:

| # | Name | Task | Pays | Teaches |
|---|---|---|---|---|
| 0 | Shakedown | Lift off from Meridian Port, climb 5 m, land again | 60 | Engine, chute, touchdown. The tank holds only 55 units: whatever the pilot does, the ship stays below the moon and comes back to the ground. Fuel and repairs are free afterwards. |
| 1 | First Hop | Land within 75 m of the Gull Rock mast, a short arc round Tessa | 100 | Turning, the predicted path, the brake mark |
| 2 | Moonshot | Land on Pip, the moon | 200 | The launch window, meeting a moving body, an airless landing |
| 3 | The Yard Run | Land on Sable, moon of the next planet | 400 | The transfer window, arriving at a planet, shipyards |
| 4 | Cross the Line | Jump through a gate and land at a port on the far side | 900 | Escape speed, gates, lanes |

After that the main objective alternates between two open-ended kinds, one jump
deeper each time:

- **Find ESCAPE-I ... IV** at depths 2, 4, 6 and 8: reach a system that deep, then
  land within 40 m of the wreck of an earlier ship and read its log. The wreck
  is placed when the pilot arrives, on a moon without a port where there is
  one. Pays 700 + 650 per jump of depth.
- **Chart the Line** at every other depth, and for ever after depth 8: reach a
  system that deep and land at a port. Pays 500 + 420 per jump of depth.

A pilot who has finished flight school once starts later runs at Moonshot
(`LAUNCH`), with the choice to fly the school again.

### Contracts

Every port has a board of 3 to 5 offers (one more at a shipyard), redrawn when
the pilot lands there again after 90 s. The ship carries two contracts at once
(four with the cargo rack) beside the main objective.

| Kind | Task | Base |
|---|---|---|
| Delivery | Land at another port in this system | 70 |
| Long haul | Land at a port in a neighbouring system | 90 + one jump |
| Survey | Pass close to a body: a star, a gas giant, a comet, a wild planet, a black hole | 110 |
| Beacon | Land at a marked site on a world without a port (40% more for a touchdown within a third of the allowed distance) | 120 |
| Retrieve | Land beside a probe, then bring it back | 150, distance both ways |
| Rescue | Reach a stranded crew before a deadline (240 s + 45 s per km), then bring them back | 230, distance both ways |

Each offer shows its destination, its distance, its risks as tags, its reward,
and a map of the system (or the galaxy chart for a long haul) with the place
marked, before the pilot accepts. A world too heavy to leave with the present
engine is flagged on the offer.

### Rewards

```
reward = (base + 22 × km + 330 × jumps) × risk × (1 + 0.55 × depth)
```

rounded to 5 credits. `km` is the distance at the time of the offer; `depth` is
the number of jumps from home of the destination's system. `risk` multiplies up
from what the destination really is:

| Risk | Factor |
|---|---|
| Heavy gravity (over 20 m/s², landing) | 1 + (g − 13) / 45 |
| Atmosphere (landing) | 1.08 |
| Inside the star's heat | 1.5 |
| Moon inside a radiation belt / belt on the way | 1.4 / 1.2 |
| Moon by a debris ring | 1.2 |
| Flare star | 1.2 |
| Survey of a black hole / a star / a comet | 1.8 / 1.7 / 1.5 |
| Survey of a giant with a radiation belt / a ring | 1.35 / 1.2 |
| Beacon, rescue | 1.15, 1.2 on top |

So rewards grow with distance and with risk, and the same job pays more further
from home, where fuel is dearer and help is further away. In the home system a
delivery pays 75 to 550 credits (300 is typical), a survey or a beacon around
450, a retrieval or a rescue 650 to 1000 and more, a long haul to the next
system 800 and up.

---

## 8. Ports, money and upgrades

Ports are on some worlds, not all, and offer different things: every port has
fuel and a contract board, some repair, some are shipyards. A yard stocks parts
up to its tier, which rises with depth.

| | Price |
|---|---|
| Fuel | 0.30 cr per unit × the port's multiplier (a full stock tank: 120 cr at home) |
| Repair | 2.20 cr per hull point × the multiplier |
| Booster | 160 cr × the multiplier |
| Selling any part | 60% of its list price, at any port |

The run starts with 120 credits.

### The catalogue (`game/upgrades.ts`)

Fixed slots hold one item each; buying another trades the old one in at 60%,
and selling an upgrade puts the stock part back. The tier is the lowest yard
tier that stocks a part: Meridian Port is tier 0, the two yards on the moons of
the outer planets are tier 1, and tiers 2 and 3 are found two to four jumps
out.

| Slot | Stock | Upgrades |
|---|---|---|
| Engine | Kestrel: 30 m/s², range ×1 | **Mule** 55 m/s², range ×0.8 (950, tier 1) · **Lantern** 21 m/s², range ×1.9 (1150, tier 1) · **Torch** 80 m/s², range ×1.35 (4400, tier 3) |
| Tank | 400 | 620 (520) · 900 (1350, tier 1) · 1300 (2900, tier 2) |
| Hull | 100 | 150 (640, tier 1) · 220 (1700, tier 2) |
| Landing gear | safe 8 / wrecked 20 m/s | 11 / 26 (460) · 14 / 32 (1250, tier 2) |
| Thrusters | 5 rad/s² | hot-gas, 70% faster (380) |
| Module bays | 2 | 3 (760, tier 1) · 4 (1900, tier 2) |

Modules take one bay each:

| Module | Price | Does | Opens |
|---|---|---|---|
| Drogue chute | 360 (stock) | Slows the descent in air | Engine-off landings on worlds with air |
| Whipple plating | 520 | Debris damage −75% | Rings, belts, the neighbourhood of a black hole |
| Orbit computer | 620 | Circularizes the orbit (`O`) | Easy parking, cheap scooping |
| Cargo rack | 420 | Two more contracts at once | Stacked jobs along one route |
| Heat shield | 720 | Hull takes 2.4× the heat | Lava worlds, star surveys, deep aerobraking and scooping |
| Radiation vault | 820 | Radiation −80% | Belt moons, pulsar systems |
| Autoland | 860 | Flies the braking burn and the touchdown (`L`) | Heavy and airless landings without the nerves |
| Fuel scoop | 940 | Fills the tank in the upper air of a gas giant | Free fuel far from any port |

### Why it makes choices

- **Engines trade thrust against range.** The Mule gets off Brask (33 m/s²) and
  costs a fifth of the range. The Lantern nearly doubles the range and is held
  down by anything much over 20 m/s². Only the Torch has both, three or four
  jumps out and at a price that takes a long time to earn.
- **Bays are scarce.** Two bays, later four, for eight modules. The chute the
  ship starts with is worth 216 credits and a bay: keeping it keeps the home
  worlds forgiving, selling it buys the first upgrade sooner. A scoop without a
  heat shield works only on shallow passes. Shields are for where the pilot is
  going next, and can be traded back when the route changes.
- **Every upgrade is felt at once.** The engine in the first lift-off, the
  thrusters in the first turn, the gear in the landing verdict (the safe speed on
  the panel changes), the tank in the fuel bar, a shield in a hazard row that
  stays quiet.
- **They open places.** Heavy worlds (engine, booster), hot worlds and stars
  (heat shield), belt moons (vault), rings (plating), systems without fuel
  (scoop, tanks). Contracts to those places pay the risk factors above.
- **In a pinch.** Any port buys parts back at 60%: the gear or the autopilot can
  become the fuel that gets the ship home.

The fuel scoop gathers `900 × air density × airspeed` units per second in a gas
giant's air. Drag takes speed at the same time, so a skim yields about ten units
of fuel for each m/s it costs: a shallow pass brings 150 or so, a deep one brings
more and may not come out again.

---

## 9. Running out of fuel

Fuel is limited, and the game makes the pilot plan with it: the lift-off cost of
every world is known in advance, the map says when a trip is too heavy, the fuel
bar turns amber under 25% and red under 10%.

An empty tank does not end the run. The ship keeps flying on whatever path it is
on: it may be in a safe orbit, on its way out of the system, or on its way down.
With an empty or nearly empty tank (under 25%) the pilot can call **Tully's
Towing** (`C`, or the pause menu): after 14 s a tanker delivers 40% of the tank
(at least 150 units).

The consequences are real:

- it costs money: 140 credits for the first call, 70 more each further call, and
  35% more per jump from home; Tully gives credit down to −1500 credits, and a
  negative balance must be worked off before anything can be bought;
- it takes 14 s, which the ship may not have if it is falling;
- on a world too heavy to leave, Tully adds a launch booster to the bill;
- without credit left, the ship is on its own: sell parts at a port, scoop, or
  coast.

---

## 10. Score and saving

The score is all the money earned from missions in the run: every main-objective
and contract reward, including precision bonuses, whether or not it has been
spent. Money from selling parts is not score. Money and score are both on screen
at all times.

The run-end screen shows the score, the best score, and the run's figures
(missions completed, jumps, furthest from home, landings, flight time). The best
score is kept between runs in the browser's local storage (`escape-v.save.v1`),
together with the settings (sound, music, story dialogue, hints), the number of
runs and whether flight school has been finished. There is no other persistent state: every run
starts with the stock ship.

---

## 11. Difficulty

Difficulty comes from where the player goes, and never from the ship. No number
in the world is derived from the ship's upgrades or the player's success.

- **The home system has easy and hard places side by side.** Tessa and Pip are
  gentle. Cinder lies inside the star's heat. Brask's gravity (33 m/s²) is above
  the stock engine's thrust: a stock ship that lands there cannot lift off
  without a booster or a tow, and the map says so in advance. Goliath has a ring
  that shreds a fast ship, and its inner moon orbits inside a radiation belt.
- **Depth makes systems harder**: heavier worlds and stars, hot and strange
  stars, more belts, fewer and dearer ports, shipyards no longer guaranteed, more
  room between things (table in chapter 6).
- **Familiar places get easier as the ship improves.** With the Mule, Brask is an
  ordinary landing. With the vault, Goliath's inner moon is a milk run. The next
  system out is a real challenge again.
- **The pilot chooses the risk.** The main objective asks only for depth; which
  gate, which port and which contracts are the pilot's choice, and every risk is
  named and priced before it is accepted.

The start is forgiving on purpose: air and a chute, a wide rough band on the
gear, a first flight that cannot go far, free repairs after it, and guidance that
counts the burns down. None of that follows the player out through the gate.

---

## 12. Story, sound and style

**Story.** ESCAPE-V is the fifth ship of the Outbound Line. The other four went
out through the gates and never called back. The story is told in a few lines at
a time by Rosa Quill (Line Control at Meridian Port), the keepers of the ports,
OPAL the ship's computer, Tully of Tully's Towing, and the last log entries of
the four wrecks. The tone is dry. All of it can be skipped line by line (`X` or
a tap), switched off entirely in the settings, and the game is fully playable
without reading it: objectives, targets and alerts carry everything needed.

**Look.** Calm, retro-technical: a dark field, thin vector lines, one monospaced
typeface (B612 Mono, designed for aircraft cockpits), cyan for the system-level
path, amber for the body-level path, pink for the target, green / amber / red
only for safe / risky / fatal. Worlds are flat-shaded discs with a few features
of their class (continents, craters, cloud bands), lit on the side that faces
the star.

**Thrusters.** The ship is drawn with its engine bell, landing legs and four RCS
nozzles, left and right of the nose and of the tail. The main flame's length
follows the engine power. A lit booster is drawn strapped to the hull, with a
flame of its own on either side. Each RCS jet that fires is drawn at its nozzle,
on the correct side for the direction of the torque and sized by its thrust:
turning left lights the nose jet on one side and the tail jet on the other. The
same drawing is used in the close-view inset.

**Sound.** All sound is synthesized (no files): engine rumble that follows the
power, RCS hiss, wind in air, an alarm for imminent danger, short cues for
events, and slow generated ambient music. The pause menu switches sound and
music on and off; the game is silent until the first key or touch, as browsers
require.

---

## 13. Implementation notes

- TypeScript, no runtime libraries. `node tools/build.mjs` bundles everything
  (script, styles, fonts) into a single `index.html` that works from any folder
  of any web server, or straight from disk. No backend, no network requests.
- The world is drawn on one canvas (Canvas 2D); panels and menus are DOM, so
  text is sharp and menus are accessible to keyboard, mouse and touch alike.
- `src/sim` knows nothing about the game or the screen and runs headless: the
  test suite (`tests/`, 92 tests) flies real missions with scripted pilots,
  checks that coasting ships follow their predicted paths, that lift-off works
  from every side of moving bodies, that manoeuvres are the same at 30, 60 and
  240 fps, and that every generated system obeys the placement rules.
- `tests/browser.mjs` checks the baseline in the built game itself, in Chrome at
  1920 × 1080 with the keyboard and at 390 × 844 with touch: every key and
  touch button, the flight control, the menus, the view, and that every readout
  that must always be visible is on the screen and fits, also with the longest
  generated names.
- A game frame takes 0.3 to 1.6 ms of script on a desktop processor (measured
  in Chrome; the most in low orbit around the gas giant, with its ring and
  moons in view), so a large world does not slow the game down and there is
  room for 240 frames per second.
- `README.md` describes the source layout and how to build, test and deploy.
