# Escape-V — Game Design Document

**Escape-V** is a 2D orbital-mechanics space roguelike built for desktop and mobile browsers. The player pilots the **V-09 Courier** through an endless, procedurally generated chain of star systems using real multi-body gravity, responsive arcade-scale solar systems, and retro-technical spacecraft instrumentation. Every run uses a fresh seed and ends permanently when the ship's hull is destroyed.

---

## 1. Gameplay Loop

Each run follows a risk-reward frontier loop:

1. **Safe Harbor Launch**: A run starts safely landed on **Cradle Prime** in Sector 1 (`CRADLE-01`), a forgiving `0.98G` temperate homeworld with a full spaceport and an active first main mission (*Deliver Calibration Core to Pebble*, the nearby `0.48G` moon). Waiting on the pad consumes no fuel or hull.
2. **Plan & Fly**: Using the live predicted trajectory, target intercept ghost ring, and local body-relative guidance, the player launches, enters orbits, catches gravity slingshots, threads Slipstream Accelerator Rings, and executes upright landings.
3. **Complete Contracts**: Finishing the active main mission awards credits (and increases lifetime Score) and immediately assigns the next main mission. Side contracts (Orbital Telemetry Scans, Drifting Salvage Recoveries, and Gravity Flybys) offer extra payouts along the way.
4. **Refuel, Repair & Upgrade**: Landing at spaceports, outposts, or orbital docks lets the player press `Enter` (or tap `STATION`) to refuel, repair hull damage, buy upgrades that expand capability, or sell installed upgrades for a `70%` refund in a pinch. Not every body offers every service—some moons have fuel only, while uninhabited worlds offer no port services at all.
5. **Chart Deeper Sectors**: After completing 2 main contracts in a sector (or earlier at the pilot's discretion via the `T` map), the player docks at one of two orbiting **Slipstream Jump Gates**—a **Standard Frontier** route or a **High-Risk Frontier** route—to jump into Sector `N+1` with new star architectures, hazards, and higher payout multipliers.
6. **Permadeath & Mastery**: Losing the hull ends the run, records the run's score against the persisted `Best Score`, and presents a click/tap-only `LAUNCH NEW RUN` button.

---

## 2. Scale, Pacing & Flight Model

### 2.1 Arcade Solar-System Scale
To make orbits visually alive and enjoyable at `1×` speed without relying heavily on time warp, Escape-V uses a coherent mini-solar-system metric (`1 unit = 1 m`, `v` in `m/s`, `t` in `s`, gravitational parameter `μ = G·M` in `m³/s²`):

| Parameter | Value | Design Reason |
|---|---|---|
| Fixed simulation rate (`SIM_HZ`) | `60 Hz` (`SIM_DT = 1/60 s`) | Identical physics from `30` to `240 FPS` (with render interpolation between ticks). |
| Ship collision / foot radius | `7.5 m` / `8.5 m` | Compact silhouette that remains legible near `30–150 m` planets and moons. |
| Reference `1.0 G` | `75 m/s²` | Starter homeworld Cradle Prime is `0.98G` (`73.7 m/s²`). |
| Base main engine thrust | `225 m/s²` | `3.0×` TWR on Cradle Prime (`~6.2×` on Pebble) for crisp, forgiving liftoff and hover-braking. |
| Throttle response | `0.14` ignition kick → `1.0` over `0.42 s`, instant `0` on release | Short taps allow fine orbital/landing nudges; holding builds full burn smoothly. |
| Base RCS authority | `8.5 rad/s²` (soft spin cap `5.5 rad/s`) | Snappy attitude control; turning left (`←`) is counter-clockwise (`angVel < 0` in screen space). |
| Stabilizer damping delay | `0.11 s` after turn release | Stops rotation cleanly via real RCS torque without fighting rapid steering taps. |
| Starter Star (`SOL-CRADLE`) `μ` | `14,000,000 m³/s²` (`R = 175 m`) | Cradle Prime (`r = 1,480 m`) orbits at `97.3 m/s` (`T = 95.6 s`); inner Cinder (`r = 780 m`) orbits in `36.6 s`. |
| Moon Pebble | `r = 238 m` around Cradle Prime, `R = 35 m`, `μ = 44,000` (`0.48G`) | Visibly orbits Cradle Prime in `31.3 s`; first transfer takes ~`10–20 s` at `1×`. |

### 2.2 Gravity & Integrator Architecture
- **Exact Analytic Celestial Motion**: All stars (including **Binary Star Pairs** orbiting their common barycenter at exact two-body Keplerian radii `r_A = sep·μ_B/(μ_A+μ_B)`), planets, moons, orbital stations, jump gates, accelerator rings, derelicts, and asteroid debris move on exact analytical hierarchical orbits (`pos(t)`, `vel(t)`, `acc(t)`). Bodies never suffer numerical drift over long runs.
- **Simultaneous Multi-Body Gravity with Smooth Inner-Well Stabilization**:
  - Outside every planet/moon Sphere of Influence (`d >= soiRadius`), the ship experiences **100% pure simultaneous Newtonian N-body gravity** from every star, planet, and moon in the system (including full dual-star pulls in Binary systems).
  - In tight arcade solar systems, raw star/planet tidal gradients across a planet or moon's radius would otherwise destabilize close orbits. To preserve both **convincing gravity assists** and **rock-solid stable orbits around every moving planet and moon**, Escape-V applies a **C¹-continuous top-down hierarchical equivalence blend** inside each planet/moon SOI: from `d = soiRadius` (`w = 1`) down to `d = 0.68 × soiRadius` (`w = 0`), external bodies' tidal shear blends smoothly via cubic `smoothstep` to the local body's exact orbital acceleration `b.acc`, while the local body's own inverse-square pull remains `100%` Newtonian.
  - Every SOI boundary is strictly `C¹`-smooth (zero discontinuities), hyperbolic slingshots transfer full heliocentric `Δv` (verified `+38 m/s` around Boreas), and low orbits around every moving planet and moon hold `0.00 m` altitude drift across 60+ seconds.
- **4th-Order Runge-Kutta (`RK4`) Integration**: Both the live simulation and the coasting trajectory predictor step the ship using the exact same `RK4` function on the exact same `1/60 s` tick grid. As a result, a coasting ship follows its predicted trajectory with sub-picometer (`< 1e-12 m`) mathematical fidelity.

### 2.3 Takeoff & Landing Model
- **Moving-Body Takeoff**: While landed on a body at surface angle `θ`, the ship inherits the body's exact position and orbital velocity `B.vel`. Holding `Space` (or `ENGINE`) spools throttle; liftoff triggers the exact tick net outward acceleration `dot(g + thrust - B.acc, normal) > 1.0 m/s²`, nudging `+0.15 m` clear along the normal with a `0.28 s` outward-velocity clearance guard. Verified across all 8 compass angles (`0°–315°`) on every moving planet, moon, station, and gate across Sectors 1–5.
- **Forgiving Touchdown Envelope**:
  - **Safe Landing** (0 hull damage): Relative speed `≤ 26 m/s` (`+8 m/s` bonus on orbital station/gate docking rings) AND tilt within `42°` of local vertical (any angle accepted on docking rings).
  - **Rough Landing** (`7–81` proportional hull damage): Relative speed between `26` and `68 m/s`, or mild tip-over within `105°` (or very slow `< 14.3 m/s` bump). Survivable if hull remains above `0`.
  - **Fatal Impact** (ship destroyed): Relative speed `> 68 m/s`, inverted high-speed crash (`> 105°`), or touching a star, black hole event horizon, or gas giant atmosphere.

### 2.4 Time Warp & Reference Frames
- **Hold-to-Warp (`W` / `WARP`)**: Runs simulation at `4.0×` normal speed (rising to `6.0×` in wide Sector 2+ deep space when outside all planet/moon SOIs) strictly while held, immediately returning to `1.0×` on release. Because warp executes multiple fixed `SIM_DT` ticks with unchanged acceleration constants, engine thrust and RCS torque have the exact same physical effect per simulation second as at `1.0×`.
- **Prograde / Retrograde (`↑` / `↓`)**: Uses a time-optimal braking angular controller bounded strictly by real RCS torque (`rcsAccel`), displaying live RCS plumes. Automatically references the dominant local body inside a body's SOI (`REL CRADLE PRIME`, etc.) and the system center in interplanetary cruise (`REL CRADLE-01`), flashing the reference badge whenever the frame transitions.

---

## 3. Additions Beyond the Baseline Controls & Guidance

All baseline controls work identically as specified, and the complete game is playable with baseline controls alone.

### 3.1 Additional Controls (Optional)
- **`B` (or clickable HUD pill)**: Toggles the purchasable **Landing Director** flight aid. Off until bought and explicitly enabled. Operates strictly through real physics—fires real RCS jets to align retrograde/upright and real main engine throttle (consuming fuel and showing exhaust flame) to arrest rapid descents when the pilot isn't holding manual controls.
- **`0` (or clicking the `ZOOM` HUD chip)**: Smoothly returns from manual zoom back to Automatic View.

### 3.2 Additional Guidance Systems
1. **Target Intercept Ghost Ring (`CA`)**: Projects both the ship's coast trajectory and the moving target's orbital motion forward in time to locate exact closest approach, rendering a linked cyan diamond on the ship path, a dashed amber ghost ring at the target's future position, a dashed orbital travel arc, miss distance, arrival time, and relative encounter speed (`CA 48m · +14.2s · ΔV 34`).
2. **Braking Point Cue (`[BRAKE]`)**: Whenever the predicted path intersects a landable body at risky or fatal speed, calculates real braking duration `t_brake = Δv / (0.85·a_thrust - g_surf)` and places a live **`BRAKE IN X.Xs`** / **`BRAKE NOW!`** marker directly along the trajectory where a retrograde burn should start.
3. **Orbital Circularize & Descent Director**: Inside a body's SOI, draws a subtle circular-orbit reference ring at the ship's altitude, labels **Periapsis (`PE`)**, **Apoapsis (`AP`)**, orbital regime (`ORBIT` / `ESCAPE` / `SUBORBITAL`), and exact local circular speed (`Vc`). Below `150 m` altitude over landable terrain, switches to a live touchdown director showing `SAFE TOUCHDOWN` / `LEVEL UP!` / `SLOW DOWN` / `FATAL SPEED`, vertical/horizontal speed (`V/S`, `H/S`), and a safe-upright tilt arc around the ship.
4. **Gravity-Assist Slingshot Telemetry (`SLINGSHOT +Δv`)**: Detects non-colliding flybys through moving planet/moon wells and flags heliocentric velocity gains (`|Δv| ≥ 12 m/s`) right at periapsis (`SLINGSHOT +38 m/s` or `GRAV BRAKE -24 m/s`).
5. **Visual Mass System**: Concentric dashed gravity-well rings around each planet/moon plus a 5-pip mass class indicator (`●` to `●●●●●`) alongside surface gravity in Earth-like `G` units (`0.48G · ●○○○○`).

---

## 4. Procedural Universe Generation & Keeping Outer Systems Fun

Every star system is deterministically generated from `(runSeed, sectorDepth, routeRisk, branchSalt)`:

- **Sector 1 (`CRADLE-01`)**: Tuned starter system with a warm G-class star, inner fast world **Cinder**, temperate homeworld **Cradle Prime** + low-G moon **Pebble**, ringed cryo-world **Vespera** + uninhabited moon **Rime**, outer gas giant **Boreas** + orbital port **Boreas Dock** + fuel-only mining moon **Kestrel**, 2 Slipstream Accelerator Rings, 2 salvage pods, and 2 outer Jump Gates.
- **Sector 2+ Archetype Escalation**:
  - **Sector 2**: Yellow/Red Dwarfs (or Binary on High-Risk routes), first **Asteroid Debris Belts** (kinetic damage rocks), and **Magnetized Gas Giant Radiation Belts**.
  - **Sector 3**: **Binary Star Systems** (two stars orbiting a common barycenter with dynamic dual gravity wells), **Blue Giants** (wide thermal corona), or **Pulsars** on High-Risk routes.
  - **Sector 4**: **Magnetar Pulsars** (twin rotating radiation beams pilots time crossings between) and first **Black Holes** on High-Risk routes.
  - **Sector 5+ (Endless)**: **Singularity / Black Hole Systems** (`μ ≥ 24,000,000`, glowing accretion disk, extreme slingshots), Binary, Pulsar, and Blue Giant permutations continuing indefinitely.
- **Keeping Spread-Out Outer Systems Fun**:
  - System scale grows gently (`1.0×` in Sector 1 up to `1.65×` in deep sectors) so distances expand without ever turning into waiting simulators.
  - **Slipstream Accelerator Rings** (`2` to `5` per system) orbit transfer lanes between planets; flying through one awards an instant `+62` to `+100+ m/s` prograde surge plus `+4` emergency fuel capacitor trickle.
  - **Gas Giant Slingshots** and **Engine/Fuel Upgrades** dramatically increase transit speed, supplemented by `6.0×` deep-space hold-to-warp when cruising far from bodies.

---

## 5. Missions, Economy, Upgrades & Fuel Survival

### 5.1 Mission Types & Reward Formula
- **Delivery (`LAND`)**: Base `210` + high-G bonus (`+160` per `G` above `1.25G`) + distance bonus (`min(380, dist × 0.065)`), multiplied by sector `rewardMult = 1 + (sectorDepth - 1) × 0.45 + routeRisk × 0.35`. Select contracts include a `+35%` timed Express Bonus (base payout is always kept if the timer expires).
- **Orbital Telemetry Scan (`ORBIT_SCAN`)**: Hold inside a glowing altitude annulus around a planet, gas giant, or black hole for `4.5 s`. Base `210–270` + distance bonus × `rewardMult`.
- **Black-Box Salvage (`SALVAGE`)**: Rendezvous within `68 m` of an orbiting Beacon Pod at `< 36 m/s` relative speed for `2.2 s`. Base `240` + distance bonus × `rewardMult`.
- **Gravity Flyby (`FLYBY`)**: Skim inside a gas giant's or star's periapsis survey ring. Base `230` + distance bonus × `rewardMult`.
- **Frontier Jump (`JUMP`)**: Appears as the main objective after 2 main contracts in a sector; pays `300 × rewardMult` upon jumping to Sector `N+1`.

### 5.2 Economy & Fuel Survival
- **Starting Credits**: `₵ 120`.
- **Fuel**: `₵ 1.2` per unit (`100` base tank, burns `6.2 units/s` at full thrust).
- **Hull Repair**: `₵ 1.8` per HP (`100` base hull).
- **Upgrade Resale**: Any installed upgrade can be sold at any fueled/serviced port for **`70%` of purchase price** to buy fuel or repairs in an emergency.
- **Out-of-Fuel Survival**: Running dry shuts off the main engine while preserving cold-gas RCS orientation. Pilots can coast into a landing, skim a star with the **Solar Flux Scoop** for free fuel, or trigger the **Emergency Rescue Tug** (`₵ 90 + 35%` of credits, or impounds an upgrade if broke, plus `12` non-fatal grapple wear, towing the ship to the nearest fuel pad with `35%` fuel). If stranded completely broke on a fuel pad with no sellable upgrades and `< 22%` fuel, the port grants a free `25%` Emergency Fuel Ration so no softlock is possible.

### 5.3 Upgrade Catalog

| Upgrade | Cost | Min Sector | Effect |
|---|---:|---:|---|
| **Vector Bell Mk-II** | `₵ 320` | 1 | `+35%` main engine thrust (`304 m/s²`). |
| **Aerospike Drive Mk-III** | `₵ 780` | 2 | `+75%` thrust over stock (`394 m/s²`, requires Mk-II). |
| **Cryo Saddle Tanks** | `₵ 280` | 1 | `+50%` fuel capacity (`150`) & `-12%` fuel burn rate. |
| **Slush-Hydrogen Core** | `₵ 680` | 2 | `+110%` capacity (`210`) & `-22%` burn rate (requires Saddle Tanks). |
| **High-Torque RCS Pods** | `₵ 240` | 1 | `+65%` angular turn & stabilizer authority (`14.0 rad/s²`). |
| **Composite Struts & Plating** | `₵ 300` | 1 | `+45` max hull (`145`), `+40%` safe landing speed (`36.4 m/s`), `+16°` safe tilt. |
| **Thermal & Flux Shielding** | `₵ 420` | 1 | `-68%` star heat & radiation intake; unlocks pulsar & corona skimming. |
| **Solar Flux Scoop** | `₵ 460` | 1 | Harvests fuel passively while flying near stars (`up to +6.5/s`). |
| **Grav-Wave Trajectory Core** | `₵ 340` | 1 | Extends trajectory prediction from `36 s` to `70 s`. |
| **Landing Director `[B]`** | `₵ 380` | 1 | Optional real-physics descent braking aid (toggle `[B]`, off by default). |

Installed modules also modify the ship's visual silhouette (saddle tanks, expanded engine bell, collector fins, thermal hull trim, reinforced struts).

---

## 6. Scoring & Difficulty Curve

- **Score**: Strictly equals the **cumulative credits earned from completed missions** across the run, including credits later spent on fuel, repairs, or upgrades (resale refunds do not double-count score).
- **Persistence**: `Best Score` and user preferences (`Sound`, `V.E.R.A. Dialogue`, `Touch Controls`) are persisted in `localStorage`.
- **Non-Scaling Difficulty**: Sector difficulty (star archetype, high-G iron worlds up to `2.1G`, debris density, radiation belt strength, pulsar beams, and orbital scale) depends **exclusively** on `sectorDepth` and chosen Jump Gate `routeRisk`—never on ship upgrades, money, or score. Early systems become markedly easier with upgrades, while venturing into Sector 3–5+ frontier routes demands both piloting skill and smart loadouts.

---

## 7. Audio, Character & Cross-Device Design

- **Style & Audio**: Calm, retro-technical phosphor telemetry aesthetic (`#060b14` space, `#4ce0d2` primary nav cyan, `#4be38a` local orbit emerald, `#f5b041` target amber) paired with a zero-asset procedural Web Audio synthesizer (throttle-tracking engine rumble, RCS nitrogen puffs, gentle system harmonic drone, touchdown/mission chimes, and imminent-only warning pulses; toggleable in Pause `Esc`).
- **V.E.R.A. Radio AI**: Dry-humored shipboard flight assistant offering concise 1-line tips and reactions low on screen. Every message can be dismissed immediately via `SKIP ×`, never blocks flight input, and can be disabled entirely in Pause Settings.
- **Desktop (`1920×1080`) & Phone (`390×844` Retina)**: Full-screen high-DPI (`devicePixelRatio` up to `3×`) canvas, responsive CSS layout with live-measured safe insets so the Close-Up Attitude Scope inset and offscreen pointers never overlap HUD panels, and multi-touch thumb pads + two-finger pinch-to-zoom on mobile.
