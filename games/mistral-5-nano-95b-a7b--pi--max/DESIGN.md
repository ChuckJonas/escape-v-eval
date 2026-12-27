# ESCAPE-V — Game Design Document

## 1. Premise and run loop

**ESCAPE-V** is a self-contained browser roguelike about flying a small rocket through a compact, living solar system and then outward into procedurally generated systems. The visual language is calm retro-technical: dark blue space, thin cyan ephemeris lines, amber objectives, mint safe-flight information, and a small detailed rocket.

A run begins safely landed on the starting moon of system 01. The ship has fuel, hull, credits, and an assigned survey contract; waiting on the ground is safe and does not complete a non-landing contract. The basic loop is:

1. **Depart** with the main engine (hold `SPACE`; ignition also lifts off).
2. **Navigate** using gravity assists, moving moons, prograde/retrograde flight, and predictive paths.
3. **Complete a contract**: make a close survey pass, make an actual touchdown, or fly through an outbound corridor.
4. **Land at a service port** to refuel, repair, buy upgrades, or sell upgrades for emergency credits.
5. **Thread the corridor** into the next generated system. Difficulty and distance increase independently of the ship's upgrades.
6. **Lose the hull** to end the run. The run-end screen offers a button for a completely new procedural universe; there is deliberately no keyboard shortcut for starting that run.

Credits are spendable money. **Score is cumulative mission revenue**, including revenue already spent on fuel, repairs, or upgrades. Selling an upgrade adds credits but does not add score. The best score is stored in `localStorage` under `escape-v-best-v1`.

## 2. Baseline controls (fixed meanings)

| Action | Keyboard | Touch |
|---|---|---|
| Turn left / right, hold | `←` / `→` | Lower-left arrow buttons; left is counter-clockwise on screen |
| Point prograde / retrograde, hold | `↑` / `↓` | Upper two lower-left buttons |
| Main engine, hold | `Space` | Large amber lower-right button |
| Stabilizer on/off | `S` | `STAB` button |
| Time warp, hold | `W` | `WARP` button |
| Zoom out / in, hold | `-` / `=` | Two-finger pinch; mouse wheel also zooms |
| Next mission target | `Tab` | `TARGET` button |
| Targets menu and map | `T` | `MAP` button |
| Show the star system, hold | `V` | `SYSTEM` button |
| Open station when landed | `Enter` | `DOCK` button |
| Pause, settings, controls help | `Esc` | `MENU` button |

The right hand can fly on the arrow keys while the left hand uses throttle and utility controls. The phone layout puts four hold buttons at lower left, a large engine button at lower right, and seven utility buttons along the bottom edge.

Menus accept arrow-key navigation and `Enter` confirmation as an additional accessibility feature. This does not change any flight key meaning when the menu is closed. Map/station/pause/help menus hold the simulation so reading them cannot cause an accidental collision. Every radio/toast message has a **SKIP** button; no story reading is required to play.

## 3. Flight model and important numbers

### World scale and integration

- Simulation distances are small arcade-scale units, displayed as metres/kilometres by the navigation readouts. The solar systems are intentionally close together rather than a literal astronomical scale.
- Physics uses a fixed **60 Hz** step with an accumulator, so 30–240 Hz displays advance the same amount of simulation time. Rendering is independent and high-DPI canvas scaling is capped at 4× device pixel ratio for sharpness without unbounded backing stores.
- Gravity is summed over massive stars, planets, and moons in a bounded two-system neighbourhood on either side of the current system:
  `a = Σ μ body (bodyPosition - shipPosition) / distance³`, with a small softening radius inside solid bodies. Solid impacts use swept segment/circle tests against the moving body, not just point overlap.
- Planet and moon ephemerides are analytic circular Keplerian orbits: `ω = sqrt(μ parent / orbitRadius³)`. Moons inherit their planet's position and velocity. This gives exact future body positions for prediction without an expensive N-body integration. Body–body perturbations are intentionally simplified; the ship is fully affected by every massive body in the active neighbourhood.
- Stars remain at fixed system origins. Systems are placed outward along a chain, so travel between them is real flight through overlapping stellar gravity rather than a teleport.

### Rocket and actuators

- Base main-engine acceleration is **24 units/s² before mass and upgrades**. Actual acceleration is divided by `1 + 0.0018 × fuel + 0.12 × tankLevel`; burning fuel therefore slightly increases acceleration, and auxiliary tanks have a real mass tradeoff.
- Engine power ramps at **3.4/s**, from an ignition value of 0.55 to full power. Releasing the engine removes thrust immediately. Full-power fuel use is **2.4 units/s**, multiplied by `0.85^leanBurnLevel` for the lean-burn upgrade.
- Starting fuel is **78/100**; hull is **100/100**; starting credits are **900**.
- Base RCS angular acceleration is **2.5 rad/s²**. Turning inputs accumulate angular velocity; releasing them does not directly set a heading. Left input decreases canvas angle, which is counter-clockwise on screen.
- The stabilizer starts **ON**. After **0.12 s** without turn/guidance input it applies counter-RCS torque to cancel rotation only. It never selects a direction. With it off, angular velocity persists.
- Prograde and retrograde use the **inertial velocity shown by the green VEL marker**. A cascaded RCS controller requests at most 2 rad/s of correction rate and applies bounded torque; it settles on the requested heading while continuing to respond if velocity changes. The local relative-velocity arrow in LOCAL NAV is separate information.
- During ×4 warp, gravity and ephemerides advance four world steps per pilot tick. RCS and main-engine impulse are divided across those substeps so their effect **per real second is identical to normal speed**. Releasing `W` immediately returns the orbital clock to ×1. Warp works while safely landed too; it does not make the grounded ship vulnerable.

### Takeoff, landing, and damage

- Ignition starts with a small surface-clearance geometry and the engine supplies actual lift. A departure check tests candidate initial attitudes through the same gravity, moving-body, fuel, and ×1/×4 substep equations. It selects a clear ignition attitude when a neighbouring body occupies the naive radial line; once airborne, all steering is ordinary RCS flight. There is no direct in-flight position or velocity cheat.
- A departing ship has a **0.8 pilot-second outward-motion grace** for the body it left. It remains subject to gravity and can collide if it comes back. Tests cover every surface angle of moving planets/moons, including warp ignition.
- A safe touchdown requires closing speed at most **4.0 units/s**, tangential speed at most **3.0**, total relative impact speed below **6**, and nose within roughly 49° of the outward surface normal (`dot > .65`). This deliberately forgiving arcade envelope covers the last-metre gravity gain on a careful approach. It attaches to the moving body with zero local velocity.
- Rough but survivable landings damage hull using `max(2, (impactSpeed - 3) × 4 + uprightPenalty)`, where the upright penalty is 8. On landable bodies, impacts at **19 units/s or greater**, or with closing speed **15 units/s or greater**, are fatal; stars and other non-landable solid bodies (apart from the separately handled debris) are always catastrophic. Debris separately causes `max(1, (relativeSpeed - 2) × 5)` damage and bounces the ship; its predicted marker is FATAL when that damage would exhaust the current hull.
- Stellar heat inside `3 × starRadius + 35` damages hull at **2.5 + 0.45 × systemIndex** hull units per simulated second. Debris and rough landings provide the other hazard sources.

## 4. Guidance, target, and view

### Primary guidance

The cyan path is the ship's **inertial world-frame coasting prediction**. It includes gravity from all active massive bodies and their future analytic motion, uses the same fixed-step ballistic integrator as flight, and stops at the first solid impact. Time marks appear at +1, +2, +4, and +8 seconds **at the currently held warp rate**; during ×4 warp the world integration horizon is extended correspondingly so countdowns remain real-time meaningful. The default horizon is 12 real seconds; each Deep-space nav level adds another 8 seconds, with a **24-second cap** to keep late-run prediction bounded. An intercept ring appears when the predicted path enters a target's encounter radius (three body radii plus ship radius, gate radius +34, or derelict scanner radius +24).

A coasting ship follows this prediction exactly in the fixed-step model. Engine/turn inputs are not silently added to the “do nothing” prediction; when the player acts, the next prediction is rebuilt from the new state.

### Secondary/local guidance

The game selects the body with the strongest gravitational influence using `μ / max(distance - radius, 1)²`. LOCAL NAV shows the trajectory relative to that moving body, altitude, radial speed, tangential speed, ship heading, velocity direction, main flame, RCS puffs, and nearby surface. It is available in close landing/orbit views as well as when a zoomed-out view makes the main rocket too small to read.

### Impact and target information

- The first predicted solid impact gets a surface marker with **time, relative impact speed, and SAFE/RISKY/FATAL** classification. Distant predictions are muted; only impacts within about 2.5–3 seconds become bright warnings or produce an audible alert. There is no alarm for an irrelevant body on the far side of the system.
- The current target has a ring, name, range, and closing/separating speed. Target `closing` is positive while range shrinks; LOCAL NAV radial speed instead uses the conventional positive-outward sign. If it leaves the view, an edge arrow points toward it with its name and range.
- Nearest-body and map readouts show mass as a ratio to the local star (scientific notation for small moons). Fuel, hull, engine power/thrust, stabilizer, warp, zoom, credits, score, speed, altitude, nearest body, and target range remain visible in the responsive HUD.

### Camera and inset

The automatic camera fits ship and target with smooth position/zoom interpolation. A landed ship or an imminent impact moves to a close view of that place instead. `V` temporarily fits the whole current system plus the ship; releasing it restores the previous navigation view. `-`/`=`, wheel, and pinch apply a smooth player zoom multiplier without rotating the world. When orientation is too small in the main view, the LOCAL NAV inset supplies the close rocket view.

## 5. Procedural universe and difficulty

Each run uses a fresh random seed, while each system has its own deterministic generator stream so its ephemeris remains consistent during prediction.

- System 01 starts at the origin. Later systems are placed outward with spacing `max(2700, (previousMaxRadius + 500) × 4)` and a small lateral offset. The game generates systems ahead of the ship as it approaches them; there is no final system or win screen.
- Stellar gravitational parameter is `160000 × (1 + 0.13 × systemIndex)`.
- The three planetary orbit radii start at **190, 295, 425**, increasing by **22 per system index** with small deterministic jitter. Planet visual radii start at **18, 23, 28**, with a slight increase in later systems. Their gravitational mass ratios to the star are **0.008, 0.011, and 0.016**.
- The first planet has two moons; the others have one. Moons orbit their moving parent with physically related angular rates and much smaller masses. Planets have stations; the starting moon is also a station. Other moons can be field landing sites.
- Each system has **3 + min(systemIndex, 7)** non-gravitating debris bodies, one moving non-solid derelict scanner trigger (`Mira’s Echo`, `Dead Air`, or `The Quiet Box`), an outbound fixed beacon, varied colours/names, and increasing stellar heat hazard. Farther systems are larger and more spread out; their stronger stars and debris make them genuinely harder regardless of upgrade level.

## 6. Contracts and rewards

Every system receives an initial main survey contract, two available side contracts, and one optional derelict recovery contract. The main sequence is:

1. **Survey** a nearby body (close fly-by).
2. **Land** on a selected landable body (actual touchdown required).
3. **Survey** another place.
4. **Thread Corridor**, then generate the next system's first contract.

Side contracts include random survey/landing assignments plus one optional derelict recovery contract per system. Recovery is a fly-through scanner event with a skippable Mira radio message, not a solid collision. `Tab` cycles and accepts/tracks contracts; `T` shows descriptions, distances, rewards, orbital positions, and explicit ACCEPT/TRACK buttons. Free-navigation target selection leaves the main contract active. A survey/corridor cannot be completed while safely landed; a landing contract requires being landed on its exact target.

Reward formula:

```
orbitPart = target.parent ? target.orbitRadius × 0.42 : 180
risk      = corridor 3, derelict recovery 1.5, moon 1.2, other body 2
reward    = round((150 + orbitPart + risk × 85) × (1 + systemIndex × 0.28))
```

Thus distance, body type, corridor risk, and outward progression all increase revenue.

## 7. Stations, fuel, repairs, and upgrades

Planets provide full service; the starting moon provides full service too. A non-station field lander still offers basic refuelling/repair and a one-per-system emergency beacon, but no upgrade stock. This prevents an unrecoverable zero-fuel run without removing the cost of running dry.

- Refuel: up to **25 units**, price `ceil(amount × 2.15 × (1 + 0.06 × systemIndex))`.
- Repair: up to **30 hull**, price `ceil(amount × 1.7 × (1 + 0.06 × systemIndex))`.
- Distress beacon: **+15 fuel once per system**, with no credit charge.
- Upgrade stock is three deterministic choices per full station. Station prices are base price × `(1 + 0.17 × systemIndex)`. Installed upgrades can be sold for **45%** of their purchase price.

| Upgrade | Effect per installed level | Base price |
|---|---|---:|
| Vector nozzles | +22% main thrust | ¢420 |
| RCS servo kit | +25% RCS torque | ¢360 |
| Auxiliary tank | +30 fuel capacity and +0.12 dry mass | ¢300 |
| Ablative hull | +25 maximum hull | ¢390 |
| Lean-burn controller | Fuel use ×0.85 | ¢460 |
| Deep-space nav computer | +8 seconds per level, up to a 24-second predicted horizon | ¢330 |

These are meaningful choices: range versus mass, thrust versus fuel economy, survivability versus credits, and longer planning versus immediate needs. Difficulty comes from location and hazards, never from scaling enemies to the ship.

## 8. Presentation, sound, and implementation

- `index.html` contains all HTML, CSS, JavaScript, canvas drawing, procedural generation, audio synthesis, and input handling. It has no imports, backend, external assets, or network dependency and can be served from any folder.
- The main canvas uses fixed world axes (never camera rotation), high-DPI backing stores, smooth camera interpolation, detailed body shading, visible engine/RCS flames, orbit lines, target/impact markers, and a compact local inset.
- WebAudio is optional and starts only after a user gesture. It synthesizes engine noise, mission chimes, and impact warnings. The pause menu toggles sound on/off.
- Desktop uses the top-left flight panel, centred objective, right credits/score panel, bottom ship condition bar, and low toast messages. Phone portrait uses measured responsive offsets to prevent HUD overlap, keeps the middle clear for guidance, and places touch controls at the bottom edge.

The implementation is organized into clearly commented sections in the inline script: procedural model, fixed-step physics/prediction, interface/services, rendering, and input/bootstrap. `DESIGN.md` and the code use the same constants and mechanics described above.
