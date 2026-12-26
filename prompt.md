# Build "Escape-V"

Build a 2D space roguelike that runs in the browser. The player flies a small rocket through an endless, procedurally generated universe with realistic physics. Every run is different and ends when the ship is lost.

The physics must feel real, but this is an arcade game. Think of a small, fast model of a solar system: things are close together, gravity is strong, and the player is rarely waiting. The world feels alive while the player flies: moons and planets move visibly, and their motion shapes the ship's path. The player doesn't have to wait ages for a planet or a moon to come around, but savvy players still gain from planning and timing their flights, or from catching an assist. Large planets must not slow the game down. Flying is fun without time warp, and a game that needs much time warp has the wrong pace. Farther out, systems can become larger and more spread out, and how the game keeps that fun is yours to decide.

The result will be judged, and it is expected to be a fully finished game. A new player can pick it up and fly without help.

This document has two parts. **The baseline** defines the controls, the flight control, the target, the guidance, the screen layout, and the view. Build it as written, because players move between different versions of this game and must not have to learn to fly again. **The game** describes the rest. The details, the variety, the balance, and the character are yours to design.

## The baseline

### Controls

| Action | Keyboard | Touch |
|---|---|---|
| Turn left / right | `←` / `→` (hold) | Two buttons, left thumb (hold) |
| Point prograde / retrograde | `↑` / `↓` (hold) | Two buttons (hold) |
| Main engine | `Space` (hold) | Large button, right thumb (hold) |
| Stabilizer on / off | `S` | Button |
| Time warp | `W` (hold) | Button (hold) |
| Zoom out / in | `-` / `=` (hold) or mouse wheel | Pinch |
| Next mission target | `Tab` | Button |
| Targets menu and map | `T` | Button |
| Show the star system | `V` (hold) | Button (hold) |
| Open the station when landed | `Enter` | Button |
| Pause, settings, and controls help | `Esc` | Button |

The right hand flies on the arrow keys, and the left hand provides the throttle and the other controls. A new run starts from a button on the run-end screen. It has no key. These keys always have these meanings. You can add features on other keys. The full game must be playable with the baseline controls alone.

### Flight control

- **Turning.** Reaction control thrusters (RCS) turn the ship, and it keeps turning until something stops it. Turning left is counter-clockwise on the screen.
- **Stabilizer.** It is on at the start of a run. Shortly after the player releases the turn keys, it fires the RCS to stop the rotation. It does not choose a direction. With the stabilizer off, the ship keeps turning.
- **Prograde and retrograde.** While the player holds the key, the ship turns to point along its direction of travel, or against it, and stays there. On release, the stabilizer takes over again.
- **Main engine.** Power builds up while the key is held and stops on release.
- **Takeoff.** The main engine lifts the ship off. No other step is necessary. Take extra care here: bodies move, and a ship that takes off must not collide with the body it is leaving. Test it from every side of a moving body.
- **Time warp.** Time runs faster only while the player holds the key, and normal speed returns on release. The controls do not grow stronger with the warp: turning and the engine have the same effect on the flight as at normal speed.

You can add more flight control if it helps the game. These additions are off until the player turns them on or buys them. Every flight aid works through the real physics: an autopilot turns the ship with the RCS and fires the main engine, and the flame shows. Nothing changes the ship's speed or position directly.

### Target

The player always has a target: a mission, or any other place to go, such as a station, a planet, a moon, or another star system. The view is built around it, and the guidance helps the player get there.

- **Choosing a target.** When the target is reached, the next mission becomes the target. `Tab` steps through the missions. `T` opens a map with a list of the places to go, their distance, and what they offer, and the player can pick any of them.
- **On the screen.** The target is marked, with its name, its distance, and the speed at which the ship approaches it. When the target is outside the view, the edge of the screen shows its direction.

### Guidance

The guidance has two systems. The information needed to pilot the ship is clean, clear, and shown where the player is looking or next to the thing it describes. Nothing jumps, and when a reference changes, the player can see it. How the systems look, and what else they show, is yours to design.

- **Primary guidance** is for traveling through the solar system. It is always relative to the center of the solar system. It shows the path that the ship will take if the player does nothing, with a few time marks, and how that path meets the target.
- **Secondary guidance** is for flying close to a body. It shows how the ship moves relative to the body with the strongest gravitational influence, and provides the information needed to land, orbit, etc.
- **Predicted paths.** Every predicted path includes the gravity and the movement of the bodies. The player must be able to trust it: a ship that coasts follows the path exactly, and arrives where and when it shows. Paths are smooth and steady, and stop where the ship would hit something. How far ahead it reaches is yours to design.
- **Impact.** When the ship is going to hit a body, the target or any other, the game marks the point on that body. It shows the time until the impact and the speed at impact, and if that speed is safe, risky, or fatal. It becomes a warning only when the impact is imminent. There are no alarms for a body on the other side of the solar system.
- **Mass.** The game indicates the mass of each body. Whether it shows a number or a visual system is up to you.
- **Your guidance.** Beyond this base, invent guidance that helps the player plan and fly. It is part of the game design that is judged.
- **Display.** The player can always see speed, altitude, the nearest body, fuel, hull, engine power, stabilizer state, time warp, zoom, money, and score.

### Screen layout

Flight information is at the top left. The current objective is at the top. The condition of the ship is along the bottom. Messages and dialogue appear low on the screen. The middle stays clear for the ship and its guidance. On a phone, the touch controls take the bottom edge. Other elements, such as the map, alerts, and your own displays, use the rest of the screen as needed. How each area looks and what else it shows is yours to design.

### View

- **Automatic view.** The view shows the ship and the target. When the ship is on the ground, or about to land on something or hit something, the view moves in close on the ship and that place instead. All zoom changes are smooth.
- **Star system view.** Holding `V` shows the whole star system.
- **Player zoom.** The player can zoom in and out at any time, from the ship up to the full star system. Holding `-` or `=` zooms smoothly.
- **Close view.** When the main view is too far out to show the ship's orientation, a small inset shows the ship up close. It shows the heading, the direction of travel, the engine and RCS firing, and any surface nearby.
- **Orientation.** The ship stays in view, and the view does not rotate.

## The game

### Gameplay loop

- **Explore.** The universe has no end. New star systems are generated as the player travels outward, and they become more dangerous and more interesting.
- **Take missions.** The player always has a main objective. When it ends, the game gives the next one. The game generates missions that give the player a reason to land, take risks, and change course. Missions give rewards, and the rewards grow with distance and risk. Side missions, encounters, and story that make the game deeper are welcome. Each mission shows its distance, and the player can see where it is on a map before accepting it.
- **Refuel, repair, and upgrade.** Landing on a planet allows the player to buy fuel, repair the hull, and purchase upgrades (not available on every planet). Upgrades improve the ship's performance or unlock new capabilities. The upgrade system must create interesting choices for the player. The player can feel the effect of each upgrade, and the new capabilities open up new areas and new things to do. Difficulty comes from where the player goes, and never scales with the ship: familiar areas get easier as the ship improves, and new areas are a real challenge again. Upgrades can be sold in a pinch to buy fuel or repair the hull.
- **Fuel.** Fuel is limited. Running out has real consequences, but it does not have to end the run.
- **Hull.** Rough landings, collisions, and hazards such as heat, radiation, and debris damage the hull. The ship is lost when the hull is destroyed.
- **Score.** The score is all the money earned from missions, including money already spent. The best score is saved between runs.

### Flight

- **Gravity.** Planets, moons, and stars pull on the ship and move on their own orbits. The player can feel it: the path bends near a planet, leaving one takes a real burn, and a small moon is much gentler. Distant bodies do not need to matter unless they are massive. Gravity must be fun and interesting. You can exaggerate or tune it for that goal, but it must feel natural and seamless.
- **Realism.** How far you take the simulation is your choice, from planets on fixed orbits to bodies that pull on each other, double stars, and black holes. The game is judged on how convincing its gravity and orbits are, but a game that is fun and playable comes first. At its core, this is a gravity sim. Go as far as you can do well, and simplify when the simulation starts to get in the way of the game.
- **Orbits.** The scale and the strength of gravity let the ship orbit most planets and moons, and an orbit stays stable. A good pilot can set up an encounter or an orbit from far away and let it happen. Slingshots and escape trajectories work, and a good pilot gains from them.
- **Landing.** A slow, upright touchdown is a safe landing. A rough one damages the hull, and a hard one destroys the ship. Landing is forgiving at the start of a run: a careful landing does not need perfect timing. Before touchdown, the game shows clearly whether the landing will be safe.
- **Start.** A new run starts in a safe place, where the player can wait without losing the ship. The player does not leave it without a first objective.

### Style

The look is a calm, retro-technical space style. Every thruster that fires can be seen, in the correct place on the ship and in proportion to its power.

### Your own ideas

The baseline is fixed, but the game around it is yours. Surprise the player. Story, characters, dialogue, humor, events, discoveries, sound, music, ship design, and new mechanics are all welcome. Choose a few strong ideas and finish them well.

The player can skip all dialogue and story at any time, and can play the full game without reading it. The pause menu lets the player turn the sound on and off.

### Desktop and mobile

The full game must be playable on a phone with touch controls, and on a computer with a keyboard. On a phone, portrait is the main way to play. Design the layout and the text size for both. The game fills the screen and is sharp at every screen size and resolution. It runs at the same speed on every screen, from 30 to 240 frames per second. It is judged on a 1920 × 1080 desktop screen and on a 390 × 844 phone with a high-resolution display.

## The output

### Implementation

The language, the libraries, and the tools are your choice. The final output must be deployable, with a single HTML file as the entry point and no backend. It must work from any folder on a web server.

Care about the quality of the code. It should be easy for another developer to read and change.

### Game design document

Include a game design document, `DESIGN.md`, that captures the details of the finished game: the gameplay loop, the flight model, anything you added to the baseline controls and guidance, the universe generation, the missions, the rewards and upgrades, the scoring, and the difficulty. Give the important numbers and the reasons for your design decisions. It must match the game.

### Before you finish

Play your game and test it, on a computer screen and on a phone screen. Chrome is available as `google-chrome`.

Then do a final check. Read this document again from the top, and confirm that the game follows every rule in it. Fix everything that does not, and check again.

At the end, reply with a short summary.
