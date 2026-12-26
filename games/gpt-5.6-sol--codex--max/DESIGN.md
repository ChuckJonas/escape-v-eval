# Escape-V — Finished Game Design

## High concept

Escape-V is a run-based 2D orbital game about flying a fragile courier rocket through a chain of compact, moving star systems. The simulation uses one consistent force model for play and guidance. The player learns to read a coast line, make short burns, use local gravity, land for supplies, and eventually cross an outbound relay into a newly generated system. A destroyed hull ends the run; a new run gets a new universe seed.

The intended rhythm is **launch → shape a coast → rendezvous or land → refuel/modify → take a riskier contract → escape to the next system**. Hearth, the authored first system, teaches that rhythm without a modal tutorial. Later systems use the same rules with wider spacing, heavier debris, stronger radiation, stranger stars, and better rewards.

## Controls and onboarding

The fixed baseline controls are implemented unchanged:

| Action | Keyboard | Touch |
|---|---|---|
| Turn | `←` / `→` | Left-side turn buttons |
| Hold prograde / retrograde | `↑` / `↓` | PRO / RETRO buttons |
| Main engine | `Space` | Large THRUST button |
| Stabilizer | `S` | STAB |
| Time warp | Hold `W` | Hold WARP |
| Zoom | Hold `-` / `=`, wheel | Pinch |
| Next active mission | `Tab` | NEXT |
| Targets and map | `T` | MAP |
| Whole-system view | Hold `V` | Hold VIEW |
| Surface services | `Enter` | DOCK |
| Pause, settings, help | `Esc` | Top-right pause button |

A run begins landed upright on Pica. The first objective is a 45 km launch trial, the target marker is directly above the pad, and a low prompt says to hold the engine. Completing it immediately selects a forgiving rendezvous with Kestrel Array. Context prompts then teach prograde pointing, braking before a predicted impact, and opening services. Nothing blocks play and no story must be read. Only the button on the loss screen starts a new run.

## Flight and physics model

World distance is displayed as kilometres and velocity as km/s, but the constants are deliberately compressed for arcade pace.

- Simulation runs at a fixed **1/120 s** step, independent of display rate. Position and velocity use velocity-Verlet integration.
- Stars, planets, moons, stations, and gates follow deterministic circular Kepler orbits around a parent. Nested body velocity includes every parent velocity. Bodies move visibly; the first moon completes an orbit in roughly two minutes.
- The ship is pulled by every massive body in the current system. Force is `mu / r²`; gates and stations have no artificial gravity. Fixed analytic body paths keep large planets cheap to simulate.
- Hearth's star has `mu = 215,000` and radius 82 km. Its planets orbit at 370, 665, 1,050, and 1,510 km. Planet `mu` ranges from 1,250 to 6,900. Pica has radius 19 km and `mu = 235`.
- Base main-engine acceleration is **8.5 km/s²**. It spools from zero to full in 0.61 s while held and shuts off on release. Full thrust consumes **1.12 fuel/s** from a 100-unit tank.
- Base RCS angular acceleration is **3.85 rad/s²**. Rotation is inertial. With stabilization on, braking starts 0.16 s after manual or alignment input ends. Prograde and retrograde are relative to the currently dominant gravity source; the close-view inset names that reference.
- Holding warp advances the universe at **4×**. Gravity and orbital motion advance four times faster, while engine impulse, fuel use, and RCS authority are divided across the extra simulation steps. A one-second burn therefore provides the same player-controlled impulse at 1× and 4×.
- Atmospheric worlds apply continuous density-based drag. High-speed atmospheric flight also heats the hull.

When landed, the ship is constrained to a stored point on the moving body and inherits the body's velocity. Thrust must point at least partly outward and exceed local surface gravity. Detachment begins just above the surface with short collision immunity; this makes launch work from every side of a moving body without a teleport or hidden velocity change.

### Landing

Contact is evaluated in the body's moving frame.

- Safe: at most **5.3 km/s** and within **45°** of upright.
- Rough: at most **10.3 km/s** and within **72°**; the ship lands but loses hull.
- Faster or more sideways contact is fatal.
- Stations accept any orientation but still require a survivable relative speed.

Compliant Struts raise the thresholds to 7.7 and 14.8 km/s. The predicted-contact card continuously shows body, time, speed, upright error, and SAFE/RISKY/FATAL. The same thresholds color the future impact mark.

## Guidance and view

The cyan **system coast** is an inertial prediction relative to the system centre. The amber dashed **local coast** subtracts the future motion of the strongest local gravity source and redraws the path around that body's current position. This makes an orbit, escape, or landing shape readable even while the planet itself moves.

Both use the same moving-body gravity and atmosphere model as flight. Prediction uses smaller Verlet steps (0.075 s for the first 35 seconds, then 0.13–0.20 s), stops at first contact, and normally reaches 108 seconds. It includes:

- time diamonds every ten seconds;
- a future target ghost and closest-approach line;
- miss distance and time;
- the target's future position, not its current position;
- a future body outline and exact contact point for impacts.

Far-sight Computer extends the horizon to 190 seconds and uses eight-second time marks. During testing, a five-second coast differed from the displayed path by less than 0.0002 km.

The automatic camera normally frames ship and target. It moves close when landed or within eight seconds of impact. Player zoom multiplies that framing, biases a close view toward the ship, and never rotates the world. Holding `V` frames the entire current system. When the physical ship becomes too small to read, a fixed-orientation inset shows its heading, local velocity vector, engine flame, RCS jets, reference body, speed, and nearby surface.

The HUD places flight/reference information top-left, objective top-centre, ship resources along the bottom, and transient messages low on screen. Target labels show distance and closing/opening speed; off-screen targets use a clamped directional arrow. Mass is a one-to-five-dot visual code on world labels and the map.

## Contracts and progression

There is always one accepted primary contract. Two side offers are kept on the map's contract board. The board shows destination, live distance, service information, risk, and reward before selection; selecting an offer accepts it. `Tab` cycles the primary and accepted side contracts.

Contract types are:

- **Launch:** clear 45 km from the starting moon.
- **Land:** make a survivable touchdown on the named body.
- **Rendezvous:** enter a radius-plus-28 km beacon with relative speed below 18 km/s.
- **Scan:** remain within radius-plus-55 km for three seconds without landing.
- **Escape vector:** cross the outbound relay.

The first two primaries are authored; later ones are generated. A primary reward starts around 125–180 credits, then adds 0.11 credit per current kilometre, 42 per risk level, and 95 per system depth. Landing work pays more than a rendezvous. After four completed primaries in a system, the next primary is its outbound relay. Passing it instantly generates the next system and places the ship just inside its arrival wake with a physical inward velocity.

Side work can be ignored. Completing the currently selected contract selects the next primary automatically. Rewards immediately add to both credits and run score.

## Service economy and ship modifications

The run starts with **160 credits**. Every planet has fuel and hull service; moons and stations vary. Upgrade markets are limited and are listed on the map. Fuel costs `1.35 + 0.08 × depth` credits per missing unit. Hull costs `2.1 + 0.12 × depth` per missing point. Installed parts can be sold at any service terminal for **60%** of list price.

| Modification | Cost | Effect |
|---|---:|---|
| High-flow Injector | 240 | Main acceleration 8.5 → 10.6 km/s² |
| Long-range Tank | 220 | Capacity 100 → 135; added capacity is filled |
| RCS Flywheel | 180 | Angular acceleration 3.85 → 5.2 rad/s² |
| Compliant Struts | 260 | Landing thresholds 5.3/10.3 → 7.7/14.8 km/s |
| Ablative Veil | 320 | Environmental damage ×0.48 |
| Far-sight Computer | 285 | Prediction 108 → 190 seconds, denser marks |
| Corona Scoop | 360 | Collects up to 0.105 fuel/s inside radiation zones |
| Contract Cipher | 400 | New contract rewards ×1.20 |

The choices deliberately trade reach, control, information, income, and survivability rather than forming one mandatory damage ladder. Difficulty is attached to space, not ship level: upgrades make Hearth genuinely easier, while deeper systems introduce new pressure.

Running dry disables only the main engine. RCS, gravity assists, landing, stations, and time warp continue to work, so an empty tank is a serious trajectory problem rather than an automatic game-over.

## Universe generation and difficulty

Hearth is fixed for learning, but its orbital phase continues from simulation time. Each relay beyond it uses a deterministic seed derived from run seed and depth. A generated system contains:

- one star (pale, orange, variable, white dwarf, or at high depth a neutron ember);
- 3–6 planets, circular orbits, and 0–2 moons per planet;
- occasional moving orbital stations;
- at least one upgrade market, an inactive arrival wake, and an outbound relay;
- one or two hidden echo anomalies;
- a moving-looking debris belt from system two onward.

Orbital spacing grows **3.5% per depth**, capped at 35%, while planet count can rise. Star mass rises up to 2.5% per depth. Environmental damage rises **13% per depth**, and debris density also rises. Higher rewards pay for the equipment needed to survive these locations; nothing examines the ship and scales up in response.

Radiation is strongest from the stellar surface to 3.25 stellar radii (5.2 for neutron embers). Debris inflicts continuous speed- and density-dependent hull damage. Atmospheres add drag and re-entry heat. These regions are visible, predicted gravity remains smooth through them, and warnings appear only while exposed or shortly before impact.

Echoes become visible within 180 km and resolve within 24 km. They grant credits and a short piece of optional flavour, but do not inflate mission score.

## Run end, scoring, and presentation

Hull starts at 100. Rough contact, radiation, heat, and debris reduce it. A fatal impact or zero hull ends the run. The loss screen reports score, contracts, systems, and landings and contains the only new-run control.

**Score is the sum of all mission credits earned**, unaffected by spending or selling. Echo salvage is excluded. The highest score is stored in `localStorage` between runs.

The visual style is dark, calm, and technical: fine orbital lines, restrained cyan/amber guidance, scanlines, compact mono typography, shaded procedural worlds, and no screen rotation. Engine power changes flame length. Counter-torque RCS plumes appear at opposite nose and tail corners in the correct direction. Web Audio synthesizes engine, RCS, warning, reward, impact, and low ambient tones after the first user gesture. Sound and guidance density can be changed from the pause screen.

Desktop and portrait-phone layouts share the simulation and HUD. Phone controls reserve the lower edge, use a large right-thumb engine and left-thumb attitude cluster, and keep all secondary baseline buttons in a separate row. Rendering is resolution-aware up to 2.25× device pixel ratio, while fixed-step simulation keeps motion consistent from 30 to 240 Hz.
