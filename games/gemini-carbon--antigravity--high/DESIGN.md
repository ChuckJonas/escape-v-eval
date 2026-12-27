# Escape-V — Game Design Document

**Escape-V** is a 2D orbital-physics space roguelike built for the browser in a calm, retro-technical telemetry style. You pilot the **Mark-V Postal & Survey Rocket** for the Meridian Courier Guild outward from a safe Cradle sector into an endless, procedurally generated frontier ("The Uncharted Drift") of compact, visibly moving solar systems.

The title reflects the core physical motif of the game: reaching local escape velocity ($v_e = \sqrt{2\mu/r}$) to break free of a planet's gravity well, and reaching system **Escape-V** across the heliopause to leap between star systems.

---

## 1. Core Gameplay Loop

1. **Launch & Navigate**: Every run starts safely landed on **Vespera Guild Shipyard** in `SOLACE-01` (Sector Depth 0) with full fuel (`100`), full hull (`100`), `₡90` operating float, the RCS stabilizer engaged, and an immediate short-hop calibration mission (~1.2 km to Vespera's moon **Selene**). Waiting on the pad is completely safe.
2. **Take Contracts & Side Encounters**:
   - The player **always** has an active Main Objective; completing it immediately generates the next one.
   - Each star system also offers **Side Contracts** (Supply Drops, Low-Orbit Telemetry Scans, Gravity-Assist Slingshot Trials, Distress Pod Orbital Rescues) and orbital discoveries (**Derelict Black-Box** transponders).
   - After completing 2+ contracts in a system, the Main Objective invites an **Escape-V Frontier Jump** to an outward neighboring star system, naturally pushing exploration deeper while allowing players to linger or take side work at their own pace.
3. **Land, Refuel, Repair & Upgrade**:
   - Landing anywhere on any planet or moon lets the player open the local depot (`Enter` / `OPEN STATION` / `DOCK`) to buy propellant and repair hull damage. Landing within `0.55 rad` (`~31.5°`) of a world's lighted **Station Beacon Pad** grants a **15% Precision Pad Discount** on fuel and repairs.
   - **Upgrades** are sold only at inhabited **Guild Shipyards** (`1–2` planets per star system, marked with `⚙` on screen and in the `T` Map).
   - Any installed upgrade can be **sold at 75% of its purchase price** at *any* landed station—including remote automated depots—so a cash-strapped pilot can liquidate hardware in a pinch to buy emergency fuel or hull patches.
4. **End of Run & Persistence**:
   - Rough touchdowns, orbital ring debris, solar corona heat, and giant-planet radiation belts wear down the hull. When hull reaches `0` (or upon any contact with a star or micro-singularity), the ship is destroyed and the Run-End summary appears.
   - A new run starts **exclusively** from the clickable/tappable **`LAUNCH NEW RUN`** button on the Run-End screen (no keyboard hotkey triggers it) with a fresh 32-bit procedural seed.

---

## 2. Flight Model, Scale & Numerical Tuning

### Simulation Architecture & Frame-Rate Independence
- **Units**: Meters (`m`) and seconds (`s`). The rocket measures `8.5 m` from center-of-mass to landing gear pads (`~17 m` overall length).
- **Fixed Discrete Timestep**: Physics runs strictly at `DT = 1/60 s` (`60 Hz` ticks) using symplectic **Velocity-Verlet** integration.
- **30–240+ FPS Consistency**: `requestAnimationFrame` accumulates elapsed wall-clock time (`realDt * warpMultiplier`), steps discrete `DT` ticks, and renders using sub-tick linear/angular interpolation (`alpha = accumulator / DT`) against continuous analytical ephemeris evaluation. Game speed is identical across 30 Hz, 60 Hz, 144 Hz, and 240 Hz displays.
- **Time Warp (`W` hold)**: Multiplies the simulation accumulator rate by `5×` (`WARP_FACTOR = 5`) only while held, running `5×` as many `DT` ticks per real second. Engine acceleration and RCS torque per simulation tick are unchanged, so controls never grow artificially stronger or twitchier under warp.

### Arcade Solar System Scale (Why Flying Needs Minimal Time Warp)
Real-scale space is 99.999% empty waiting. Escape-V compresses distances and strengthens gravitational parameters ($\mu = GM$) while keeping exact Keplerian orbital velocities ($v_{\text{orb}} = \sqrt{\mu / r}$):

| Body Class | Radius ($R$) | Surface Gravity ($g$) | Typical Orbit Radius ($a$) | Orbital Speed / Period |
|---|---|---|---|---|
| Central Star (Depth 0) | `1,050 m` | Non-landable (`FATAL`) | `0 m` (or `~950 m` binary) | $\mu_\star = 1.85 \times 10^8\text{ m}^3/\text{s}^2$ |
| Inner Cinder World | `260–360 m` | `21–36 m/s²` (`0.75–1.3G`) | `~3,550 m` | `~228 m/s` (`T ≈ 98 s`) |
| Starter Planet (*Vespera*) | `360 m` | `28 m/s²` (`1.0G` ref) | `~6,800 m` | `~165 m/s` (`T ≈ 259 s`) |
| Banded Giant World | `500–660 m` | `40–54 m/s²` (`1.4–1.9G`) | `~11,200 m` | `~128 m/s` (`T ≈ 548 s`) |
| Heavy Iron World (Outer) | `290–440 m` | `45–65 m/s²` (`1.6–2.3G`) | `4,000–19,000 m` | `100–215 m/s` |
| Moons (*Selene*, etc.) | `108–155 m` | `9.5–16.5 m/s²` (`0.34–0.6G`) | `1,000–1,900 m` around planet | `65–100 m/s` (`T ≈ 60–125 s`) |

**Design Rationale**:
- **Interplanetary flight takes 20–45 seconds in real time**: Neighboring planets are `3.2–5.5 km` apart and cruise speeds are `150–350 m/s`. Moons visibly circle their host planets roughly once per minute, shaping launch windows and gravity assists in real time.
- **Large planets never slow the game down**: Rather than scaling mass as $R^3$ (which would make large planets inescapable gravity traps), surface gravity is explicitly bounded to `40–54 m/s²` on giant worlds and `<= 65 m/s²` across the entire universe. Because the un-upgraded ship has `102 m/s²` thrust, even a stock rocket maintains a `>= 1.57×` thrust-to-weight ratio everywhere (`3.64×` on starter *Vespera*).
- **Stable Orbits + True Slingshots**: Every body moves on an exact analytical Keplerian ellipse ($M = E - e \sin E$). Distant non-star bodies taper smoothly to zero between `1.8×` and `3.0×` their Sphere of Influence (`soiRadius`) so planets on the far side of the system do not add noise. Inside each solid body's disjoint orbital band ($r < 2.0 R$), external parent tidal shear blends smoothly via a $C^1$ cubic smoothstep (`localTideWeight` from `0.03` at `1.52 R` to `1.0` at `2.0 R`) relative to the host body's exact orbital acceleration $\mathbf{a}_H(t)$. This preserves 100% Newtonian interplanetary transfers and hyperbolic slingshots while allowing low planetary and lunar orbits to stay rock-solid stable revolution after revolution.

### Thrusters, Attitude, Takeoff & Fuel Depletion
- **Turning & Stabilizer**: Four physical RCS ports (nose-port, nose-starboard, tail-port, tail-starboard) apply `±5.4 rad/s²` torque couples (capped at `5.2 rad/s` under manual hold). Turning left (`←`) rotates counter-clockwise (`+angle`). When the stabilizer (`S`, ON at run start) is active, releasing manual turn keys starts a `0.13 s` delay, after which opposing RCS jets fire automatically to arrest angular velocity to `0` without choosing a heading.
- **Prograde / Retrograde (`↑` / `↓`)**: Uses an optimal-stopping RCS rate controller (`computeRcsSteerToAngle`) to align with or against velocity **relative to the dominant gravitational body** (star in interplanetary space; local planet/moon inside its gravity well). On release, the stabilizer resumes.
- **Main Engine (`Space`)**: Ignites at `18%` kick for responsive fine taps and ramps smoothly at `3.8 /s` to `100%` (`102 m/s²` base acceleration) in `~0.22 s`, cutting immediately to `0%` on release. Every RCS port and the main nozzle render flames proportional to instantaneous thrust.
- **360° Moving-Body Takeoff**: While landed at surface angle $\phi$ on moving body $B$, the ship inherits exact analytical position $\mathbf{r}_B(t) + (R_B + 8.5)\hat{\mathbf{n}}$, velocity $\mathbf{v}_B(t)$, and pad normal reaction force while throttle builds up. Liftoff triggers on the exact tick outward radial acceleration $(\mathbf{g}_{\text{total}} + \mathbf{a}_{\text{thrust}} - \mathbf{a}_B(t)) \cdot \hat{\mathbf{n}} > 0.4\text{ m/s}^2$, advancing cleanly outward from every side ($0^\circ\text{–}360^\circ$) of fast-moving planets and moons without surface re-collision.
- **Fuel & Non-Fatal Depletion**: Base tank is `100` units (`0.0155` burn per `m/s²·s`, `~63 s` full-throttle burn). Running dry cuts main combustion—a serious hazard during high-G descent—but engages a sputtering **17% Cold-Gas Vapor Reserve** (`~17 m/s²`) while passive **Solar/Thermal Trickle** recharges up to `10` emergency units when coasting (`0.24 × clamp(4500/r_star, 0.35, 3.6)` units/s), letting resourceful pilots limp to a low-G moon or wait for trickle reserve.

### Landing & Hull Damage Formula
Impact evaluation combines inward normal speed $v_\perp$, tangential slide $v_\parallel$ ($v_{\text{eff}} = \max(0.94 v_{\text{rel}}, \sqrt{v_\perp^2 + (0.85 v_\parallel)^2})$), and attitude tilt $\Delta\theta$ from surface normal:
- **SAFE** (`0` damage): $v_{\text{eff}} \le 21\text{ m/s}$ (`32.5 m/s` with Hydraulic Gear) AND $\Delta\theta \le 33^\circ$ (`44°` with Hydraulic Gear).
- **RISKY** (`8–92+` hull damage): $21 < v_{\text{eff}} \le 64\text{ m/s}$ deals $10 + 82 \left(\frac{v_{\text{eff}} - v_{\text{safe}}}{v_{\text{fatal}} - v_{\text{safe}}}\right)^{1.35}$ damage; landing tilted beyond $33^\circ$ adds `8–34` scrape damage and rights the rocket onto its struts if hull remains `> 0`.
- **FATAL** (ship lost): $v_{\text{eff}} > 64\text{ m/s}$ (`86 m/s` with Hydraulic Gear), hull reduced to `<= 0`, or touching any star or micro-singularity.

---

## 3. Controls, Dual Guidance & Invented Flight Aids

### Baseline Controls
All 11 baseline actions (`←/→`, `↑/↓`, `Space`, `S`, `W`, `-/=` + wheel, `Tab`, `T`, `V`, `Enter`, `Esc`) and their full mobile touch equivalents (left-thumb `◀/▶` + `PRO/RET`, right-thumb large `BURN` pad, `STAB`, `WARP`, `SYS`, `DOCK`, top `NEXT`/`MAP`/`⚙`, and two-finger canvas pinch-zoom) work identically across the entire game. No extra keys are required.

### Bit-Exact Dual Guidance System
An `8,192`-tick `Float64Array` ring buffer caches body ephemerides so `predictTrajectory()` executes the **identical** `verletStep()` and `checkSurfaceContact()` math as live coasting (`< 0.2 ms` per frame for `3,300`–`5,760` ticks = `55–96 s` lookahead, `< 0.2 mm` drift over 15 seconds):
1. **Primary Guidance (Cyan)**: Always relative to the solar system center `(0, 0)`, displaying `+10s / +20s / +30s...` time ticks.
2. **Secondary Guidance (Emerald)**: Smoothly cross-fades in around the non-star body with the strongest gravitational pull (`1.04×` hysteresis, highlighted by a dashed green SOI ring so reference changes are visibly telegraphed without jumping), plotting $\mathbf{r}_B(t_{\text{now}}) + (\mathbf{r}_{\text{ship}}(t_k) - \mathbf{r}_B(t_k))$.
3. **Impact Markers & Imminent-Only Warnings**: Marks the body-anchored surface contact point `×` with `T-Xs · Y m/s · SAFE/RISKY/FATAL`. Alarms and the top `IMMINENT IMPACT` warning banner activate **only** when `severity !== 'SAFE'` and $t_{\text{imp}} \le \min(13.5\text{ s}, \max(4.8\text{ s}, 1.75 t_{\text{min\_brake}} + 1.8\text{ s}))$.
4. **Close View Scope Inset**: Smoothly fades in at top-right whenever main zoom `< 1.32 px/m`, rendering the rocket at `3.2 px/m` magnification with heading pip, prograde travel ring, firing main engine & 4 RCS jets, nearby terrain curvature, and touchdown safety status.

### Invented Guidance & Physics-Driven Aids
- **Target Intercept Bridge (`CA` / `INTERCEPT`)**: Connects the ship's predicted position at closest approach to a ghost outline of where the moving target body will be at that exact future second.
- **Braking Horizon Pip (`BRAKE IN Xs` / `▶ BURN RETRO NOW`)**: Walks backward along the Secondary descent curve by the exact stopping distance $d_{\text{stop}} = \frac{v_{\text{imp}}^2 - v_{\text{touch}}^2}{2(0.88 a_{\text{thrust}} - g_{\text{surf}})}$, telling pilots visually *where* and *when* to start a retrograde landing burn.
- **Periapsis Orbital Maneuver Tag (`PE` / `AP` & `CIRC ±Δv`)**: Shows exact $\Delta v$ at local periapsis needed to circularize into a closed orbit.
- **Purchased Physics Flight Aids**: *Soft-Touch Landing Aid* and *Periapsis Orbit Computer* are off until bought and toggled on via HUD pills; both operate strictly by feeding target attitude angles to the physical RCS controller and throttle booleans to the physical main engine (burning real fuel and showing real flames).

---

## 4. Endless Procedural Universe & Pacing Outer Systems

Star systems live on an infinite jittered 2D grid `(gx, gy)` (`4.2 LY` grid spacing) generated deterministically via Mulberry32 hashing of `(gx, gy, runSeed)`. Sector Depth is $d = \text{round}(\sqrt{gx^2 + gy^2})$.

- **Depth 0 (Cradle System)**: Single warm G-star, 4 approachable planets + 3 moons, full Guild Shipyard on *Vespera*, no radiation belts or debris rings.
- **Depth 1–2 (Frontier & Radiation Giants)**: `1.14–1.28×` system span; introduces physical orbiting **Debris Rings** (elastic knockback + `4–34` hull damage above shield threshold), hot inner **Cinder Worlds**, and giant-planet **Magnetosphere Radiation Belts** (`4–15 hull/s` unshielded).
- **Depth 2–4 (Binary Suns & Heavy Forges)**: `1.28–1.56×` span; true **Binary Stars** orbiting their mutual barycenter (`T ≈ 70–90 s`, creating dynamic rotating gravity fields ideal for high-energy slingshots) and high-gravity **Iron Worlds** (`45–65 m/s²`).
- **Depth 3–5+ (Singularity Pairs & Deep Drift)**: Up to `1.95×` system span; pairs a bright star with a compact **Micro-Singularity** (`R = 165 m`, intense gravity well + fatal event horizon).
- **Keeping Larger Outer Systems Fast — Orbital Flux Rings**: Systems at `Depth >= 1` spawn `2–3` orbiting **Flux Gates** (`115 m` magnetic ring apertures). Flying through a Flux Gate imparts a clean `135–230 m/s` directional velocity boost along inward or outward transfer corridors, rewarding precision aiming and keeping wider outer systems brisk without forcing time warp.
- **Interstellar Escape-V Jumps**: Crossing a directional **Jump Gate Buoy** (`0.90 × heliopauseRadius`) or crossing `heliopauseRadius` outward (`v_radial > 30 m/s`) transitions seamlessly into the neighboring star system aligned with the ship's departure bearing.

---

## 5. Missions, Rewards, Upgrades & Scoring

### Mission Types & Reward Scaling
Rewards scale with flight distance $D$, hazard/gravity risk multiplier ($1.0\text{–}1.85\times$), and Sector Depth multiplier ($1 + 0.36 d$):
- **Courier / Supply Landing**: Base `₡210 + 0.015 D` (`+20%` Gentle Landing Bonus for `SAFE` touchdown).
- **Low-Orbit Telemetry Scan**: Maintain altitude below `max(220 m, 0.72 R)` around target world for `4.0 s`; base `₡240 + 0.014 D`.
- **Slingshot Pass**: Fly below `1.15 R` around a massive body exceeding high hyperbolic speed; base `₡280 + 0.015 D`.
- **Distress Pod Orbital Rendezvous**: Match orbit within `72 m` at `< 42 m/s` relative speed; base `₡340 + 0.012 D`.
- **Escape-V Frontier Jump**: Outward interstellar transit contract; `₡(460 + 170 d_target) × (1 + 0.36 d)`.
- **Derelict Black-Box Salvage**: `₡220 + 105 d` upon flying within `85 m` (hidden until within `1,500 m` passive range or revealed system-wide by the *Deep-Range Telemetry Array*).

### Upgrade System (8 Core + 6 Auxiliary Slot Modules, 75% Sell-Back)
The ship has **3 Auxiliary Module Slots** (expandable to **4**), forcing tactical loadout choices:

| Upgrade | Slot | Cost | Min Depth | Effect |
|---|---|---|---|---|
| **Vector Nozzle Mk.II** | Core | `₡260` | 0 | `+30%` thrust (`132.6 m/s²`), `+35%` throttle spool speed |
| **Plasma-Isp Injector** | Core | `₡320` | 0 | `-28%` fuel burn rate, cyan ion exhaust plume |
| **Helios Fusion Torch** | Core | `₡680` | 2 | `+40%` thrust (`142.8` or `185.6 m/s²` stacked), `-18%` fuel burn |
| **Conformal Propellant Tanks** | Core | `₡220` | 0 | `+55` max fuel (`155` total), visible fuselage saddle tanks |
| **Hydraulic Landing Gear** | Core | `₡200` | 0 | Safe impact `21 → 32.5 m/s`, fatal `64 → 86 m/s`, tilt `33° → 44°` |
| **Titanium-Carbon Hull** | Core | `₡280` | 0 | `+60` max hull (`160` total) |
| **High-Torque RCS Pods** | Core | `₡190` | 0 | `+55%` RCS angular acceleration (`8.37 rad/s²`) |
| **Expanded Module Bay** | Core | `₡520` | 1 | `+1` Auxiliary Module slot (`3 → 4`) |
| **Solar Ram-Scoop Vanes** | Aux | `₡340` | 0 | Scoops propellant up to full tank while coasting (fastest near stars) |
| **Ablative Mag-Thermal Shield** | Aux | `₡420` | 1 | `-80%` solar corona heat & radiation belt hull damage |
| **Whipple Debris Deflector** | Aux | `₡330` | 1 | Deflects orbital ring debris impacts below `95 m/s` without damage |
| **Deep-Range Telemetry Array** | Aux | `₡290` | 0 | Extends trajectory prediction `55s → 96s` & reveals hidden black-boxes |
| **Soft-Touch Landing Aid** | Aux | `₡390` | 0 | Toggleable physics auto-lander (`< 420 m` alt, real RCS & main engine) |
| **Periapsis Orbit Computer** | Aux | `₡440` | 1 | Toggleable physics orbit circularizer inside local planet/moon SOI |

### Difficulty & Scoring Rules
- **Location-Driven Difficulty**: Enemy/environment stats **never** scale with ship upgrades. Sector 0 stays forgiving and becomes effortless with a Fusion Torch and Hydraulic Gear, while Depth 4+ Singularity Pairs, Heavy Iron Worlds, and radiation-wrapped moons demand both upgraded kit and sharp piloting.
- **Scoring**: `Score` equals strictly the sum of all credits earned from completed missions and orbital salvage/rescue discoveries—including money later spent on fuel, repairs, or upgrades. Starter float (`₡90`) and `75%` upgrade sell-back refunds restore spendable `Credits` without ever inflating `Score`. `Best Score` is saved across runs in `localStorage`.
