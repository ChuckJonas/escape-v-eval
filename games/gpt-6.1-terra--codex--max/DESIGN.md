# Escape V — design notes

Escape V is a one-ship, one-life courier game. Open `index.html` on a static web server; there is no server component, account, asset download, or build step. A new run starts on Haven with a full tank, an intact hull, 160 credits, and a delivery to the moon Morrow. The first instruction card changes to a braking and landing tip after launch. The card can be dismissed.

## The loop

Pick a contract, fly it, and spend its payment on staying alive or extending the ship's range. Three contracts are offered at a time. They are all visible in the atlas before the player selects one:

- **Deliver:** land on the named body.
- **Survey:** pass within 130 m of its surface.
- **Reach:** enter within 700 m of the named star's surface.

The selected contract is the main objective. Completing it pays immediately, replaces it with another contract, and targets the next one. The first three are a 180-credit Morrow landing, a 260-credit Ember survey, and a 450-credit neighboring-system arrival. Later contracts choose from local bodies and the next outward system. Their payment is rounded to the nearest 10 credits from `180 + 90 × system tier + type bonus + 12 × contract serial`; the type bonuses are 75 for a landing, 45 for a survey, and 180 for a system arrival. Consequently the player can decide whether to take a nearby delivery, fly a quick survey, or commit to the longer trip outward.

`Tab` cycles contracts. The atlas also allows targeting a body or neighboring star without abandoning contracts; reaching a non-contract destination returns guidance to the selected contract. An outpost can be opened after landing. All planets have fuel and repair service, and the starting moon has one too. Some outposts stock upgrades; any outpost will buy back an upgrade that the ship already owns. There is no dialogue that has to be read or dismissed to progress.

**Score** is the sum of contract payments, even after the credits are spent. The starting 160 credits are not score. The best score and sound preference are saved locally in the browser; the rest of the run ends with the ship. Running out of fuel prevents thrust but does not immediately end a run: the ship can still coast, turn, land, and purchase propellant.

## Flight and controls

| Action                      | Keyboard                   | Touch                    |
| --------------------------- | -------------------------- | ------------------------ |
| Turn with RCS               | Hold left / right arrows   | Hold left / right        |
| Point with / against travel | Hold up / down arrows      | Hold PRO / RETRO         |
| Main engine                 | Hold Space                 | Hold THRUST              |
| Toggle stabilizer           | S                          | STAB                     |
| Time warp                   | Hold W                     | Hold WARP                |
| Zoom                        | Hold minus / equals; wheel | Pinch on the flight view |
| Next contract               | Tab                        | NEXT                     |
| Atlas                       | T                          | MAP                      |
| Whole system                | Hold V                     | Hold SYSTEM              |
| Outpost when landed         | Enter                      | DOCK                     |
| Pause, sound, and help      | Escape                     | Pause                    |

There is deliberately no keyboard shortcut for a new run. The end screen's button starts one. In menus, the arrow keys move between choices and Enter activates the focused button; on the end screen Tab can focus the button without binding a restart hotkey.

RCS applies angular acceleration and has angular momentum; left is counter-clockwise. The stabilizer starts on and damps rotation after manual input stops, without selecting a heading. PRO and RETRO use a proportional RCS controller to face along or against velocity relative to the displayed gravity reference. They release control when the button is released. There is no autonomous flight aid or direct manipulation of a ship's position or velocity.

The main engine ramps from zero to full in 1.25 seconds, cuts off when released, and provides 18 scaled m/s² at full power. It uses up to 1.1 fuel units per simulated second. The initial tank holds 100 units. RCS has 3 rad/s² of angular authority and a 2.4 rad/s angular-speed limit. All thrust, including rotational thrust, is drawn on the ship and in the attitude inset. The optional engine and RCS upgrades alter these forces rather than teleporting or directly setting a velocity.

A landed ship follows its moving body's position and velocity and remains safe while waiting. When outward engine acceleration exceeds 105% of the body's surface gravity, the ship detaches just above the surface with the body's instantaneous velocity and a small outward separation speed. The same rule works on any side of a moving body. Point the nose away from the ground to launch. The 3× warp advances the same fixed simulation steps faster; forces and fuel consumption are unchanged per simulated second. Releasing warp returns immediately to 1×.

### Touchdown and hazards

A touchdown is safe at **8.5 m/s or less** relative to the body with the nose within 0.95 radians (about 54°) of the outward surface normal. This generous cone makes the early landing approachable. A faster or badly aligned contact up to 22 m/s damages the hull; below 14 m/s it settles, and above that it bounces. The damage is `clamp((speed − 5) × 3 + 12 if tilted, 6, 65)` hull points. Impact above 22 m/s is fatal. Stars are fatal on contact. Hull reaching zero ends the run.

Stellar heat starts within 240 m of a star's surface and increases linearly toward it. At maximum heat it removes 2 hull points per second, or 0.35 with thermal plating. These are local environmental hazards, not values that respond to the ship's upgrades.

## Guidance and view

The mint dotted **coast** line is the ship's future path in the inertial frame of the stationary system centers if the player releases the controls. It has five-second ticks. A hollow marker and connector show the closest predicted approach to the target's _moving_ future position, including distance and time. Close to the strongest gravitational reference, the blue dotted **relative** path subtracts that body's predicted motion. Reference selection has 18% hysteresis, and a message names changes so the readout does not chatter between bodies. Speed, radial velocity, and the circular speed at the current radius are relative to that reference. Altitude and nearest body use the closest surface. A positive closing speed means the target is getting closer.

A prediction runs the same 1/60-second integration, moving-body positions, gravity field, and collision test as live coasting for up to 32 seconds. It is refreshed about every 0.38 real seconds. It ends on the first collision and marks the corresponding point on the body's current surface, with time, relative impact speed, and SAFE / RISKY / FATAL classification. The predicted attitude includes passive rotation and stabilizer damping. A prominent impact alert appears only during the last six seconds. Thrust changes the future, so a line shown during a burn is the coast that would follow releasing the engine.

The automatic camera fits the ship and destination, or moves closer to the surface during landing and imminent impact. Zoom and camera changes are smoothed; the ship remains in view. Manual zoom is a multiplier over the automatic framing and holding SYSTEM temporarily fits the local system. When zoom is too distant to read the ship's attitude, an inset shows its nose, relative velocity, thruster activity, and a nearby surface. The view never rotates. Body labels and the atlas show the scaled gravitational mass, `μ`, in thousands. The HUD also reports fuel, hull, engine power, stabilizer, warp, zoom, credits, and score.

## Universe and simulation

The universe is an unbounded grid of star systems, 3,600 scaled metres apart. The game generates the 3 × 3 neighborhood around the ship from a run seed and integer grid coordinates and keeps generated systems consistent for that run. A new run gets a new seed. Names, colors, orbital phases and directions, service availability, and the presence of an extra outer planet vary. A system's tier is the integer distance of its grid cell from the origin. Tier increases stellar and planetary gravity and contract rewards; the gravity multipliers have upper bounds, and no body's difficulty depends on the ship. Higher-tier worlds can require the engine upgrade for a comfortable escape.

Bodies follow circular Kepler tracks about their parent, with angular rate `sqrt(parent μ / orbital radius³)` and occasional reversed direction. In the first system:

| Body    | Radius | Gravitational parameter μ |        Orbit radius |
| ------- | -----: | ------------------------: | ------------------: |
| Solace  |    100 |                   150,000 |       system center |
| Haven   |     70 |                    34,000 |   900 around Solace |
| Morrow  |     20 |                     2,000 |    240 around Haven |
| Ember   |     32 |                     4,500 |   500 around Solace |
| Bracken |     86 |                    18,000 | 1,400 around Solace |

The moon circles Haven in about 127 seconds; the inner planet moves visibly as well. Outer orbits are larger and slower, but engine power and the relatively short distances allow a direct flight rather than requiring the player to wait for a transfer window. Bracken is physically large but has modest surface gravity, so its size does not make takeoff a long chore.

The ship is a test particle integrated with velocity Verlet at a fixed 60 steps per simulated second. Bodies are prescribed tracks, not a full mutually interacting N-body system. Stars and nearby planets contribute inverse-square gravity; distant planetary contributions fade with distance from their systems. Because prescribed bodies do not themselves react to all neighboring bodies, near a dominant planet or moon the solver smoothly removes the uniform acceleration that its prescribed track omits. Tidal differences remain. This moving-frame correction prevents a local orbit from drifting merely because a scripted planet ignores a distant pull, while retaining assists and changing encounter geometry. The correction and all the same moving sources are used by both the live solver and the predictor.

## Outpost economy

Propellant is bought in units of up to 25 for 1.6 credits per unit, rounded up. Repairs restore up to 25 hull points for 2 credits each. Partial fills and repairs charge only for what is needed. These are the available upgrades:

| Upgrade          | Price | Effect                                                             |
| ---------------- | ----: | ------------------------------------------------------------------ |
| Peregrine engine |   250 | Full acceleration increases from 18 to 25.5 m/s².                  |
| Long-range tank  |   220 | Capacity rises to 160; installing it adds 30 fuel units.           |
| Precision RCS    |   160 | Angular acceleration increases from 3 to 4.5 rad/s².               |
| Thermal plating  |   260 | Reduces stellar heat damage from 2 to 0.35 hull/s at maximum heat. |

An owned upgrade sells for half its purchase price. Selling the tank caps remaining fuel at 100. The player has to choose between better escape authority, longer trips, easier attitude changes, and closer stellar passages; outposts do not all carry the same stock.
