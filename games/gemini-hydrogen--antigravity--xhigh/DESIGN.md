# Escape-V — Game Design Document

## 1. Concept & Design Philosophy

**Escape-V** is a 2D orbital physics space roguelike built for instant playability without external assets or backend services. You pilot the **V-07 "Kestrel"**, a Deep-Space Transit Guild courier rocket navigating an endless procedurally generated expanse of star systems.

The core tension pairs **convincing inverse-square orbital mechanics** with a **compact, brisk solar-system scale**:
- Planets and moons visibly glide along their orbits as you fly, bending trajectories and granting real gravity assists.
- Low-orbit periods take roughly 12–60 seconds rather than hours, so flight feels immediate and rewarding without needing heavy time warp.
- Every run is distinct and ends permanently when the ship's hull is destroyed (`hull <= 0`), saving the career best score across runs.

---

## 2. Gameplay Loop

1. **Launch & Navigate**: Every run starts safely landed on **Haven Guild Port** in the **Solis Reach** starter system with full fuel (`100`), full hull (`100`), `¤ 120` credits, and an active **First Hop: Pebble** contract.
2. **Take Contracts & Choose Routes**: You always have an active Main Mission (`Tab` cycles tracked targets/contracts). Opening **Targets & Navigation (`T`)** shows a live system/sector preview, all bodies and services, and optional **Side Contracts** with distance, hazard rating, and payout before you accept.
3. **Fly, Orbit, Slingshot & Land**: Coasting trajectories account for moving bodies and gravity wells. Good pilots save fuel using Hohmann-style intercepts, slingshots around heavy worlds/gas giants, and **Slipstream Corridors**.
4. **Refuel, Repair & Upgrade**: Landing on a planet, moon, or orbital station with services lets you open the Station Console (`Enter`). Pad landings within `±0.24 rad` of the landing pad beacon earn a **10% Guild service discount** (and a `+¤35` pinpoint pad bonus on delivery missions). Not every planet carries repairs or upgrades. Any installed upgrade can be sold at any station (even fuel-only depots) for **70% refund** to cover fuel or hull repairs in an emergency.
5. **Fuel Depletion Survival**: Running out of fuel (`0`) shuts down the main engine, leaving the ship on ballistic drift with reduced emergency reaction-wheel torque (`35%`). The run does not immediately end: you can still coast into a safe landing, drift through a salvage wreck, siphon near a star/gas giant if equipped, or activate the **Guild Rescue Drone** (`+24` fuel for `¤ 120` or free emergency credit if broke).
6. **Push Outward**: Crossing a system's **Escape Horizon** (`escapeRadius`) heading outward transitions seamlessly into the targeted neighboring star system (or best-aligned outward sector), entering on an inbound orbital capture trajectory with fresh missions and steeper environmental hazards.

---

## 3. Baseline Controls & Optional Flight Aids

### Baseline Controls (Strictly Preserved)

| Action | Keyboard | Touch |
|---|---|---|
| Turn left (CCW) / right (CW) | `←` / `→` (hold) | Left-thumb `←` / `→` (hold) |
| Point prograde / retrograde | `↑` / `↓` (hold) | Left-thumb `PRO ↑` / `RET ↓` (hold) |
| Main engine | `Space` (hold) | Right-thumb `MAIN ENGINE` (hold) |
| Stabilizer on / off | `S` | `STAB` button |
| Time warp (`5x`) | `W` (hold) | `WARP` button (hold) |
| Zoom out / in | `-` / `=` (hold) or mouse wheel | Two-finger pinch |
| Next mission target | `Tab` | `NEXT` button |
| Targets menu & map | `T` | `MAP` button |
| Show whole star system | `V` (hold) | `SYS` button (hold) |
| Open station when landed | `Enter` | `PORT` button |
| Pause, settings & help | `Esc` | `ESC` button |
| Start new run (Run-End screen) | Button click only (**no key**) | Button tap |

### Optional Additions (Off Until Earned/Activated)
- **Auto-View Reset (`Z` / Tap `ZOOM` chip)**: Returns camera from manual zoom back to Automatic View framing.
- **Landing Autopilot (`A` / `ASSIST` toggle)**: Unavailable until purchased at a Shipwright (`¤ 250`), and **OFF by default**. When enabled near a dominant body (`alt <= max(460, 3.5 * R)`), a PID descent controller computes a vertical sink target and lateral drift cancellation vector, turning the ship with real RCS torque and firing the main engine with visible exhaust flames and normal fuel consumption. Nothing modifies position or velocity directly.

---

## 4. Flight Model & Physics

### Integration & Frame-Rate Independence
- **Fixed Timestep**: `FIXED_DT = 1/60 s` (`16.667 ms`). Real frame `dt` is clamped at `0.1 s`, accumulated, and stepped via **Velocity Verlet** (`2nd-order symplectic`). Visual rendering interpolates between `prev` and `curr` physics states by `accumulator / FIXED_DT`, keeping behavior identical across **30–240 FPS**.
- **Time Warp**: Holding `W` sets `warpFactor = 5`, executing `5x` simulation substeps per real second. Every physics constant (`thrustAccel`, `rcsAccel`, `fuelBurnRate`, gravity) operates per simulation second, so controls never become stronger relative to flight dynamics during warp. Releasing `W` immediately restores `1x`.

### Ship Base Parameters (`SHIP_BASE`)
- **Collision / Land Standoff**: `collisionRadius = 9 m`, `landOffset = 9.5 m`.
- **Main Engine**: `thrustAccel = 195 u/s²`. Throttle ramps smoothly from `0` to `1` over `engineRampUpTime = 0.32 s` while held and cuts immediately to `0` on release. Base burn rate is `4.2 fuel/s` at 100% power (`maxFuel = 100`, giving `~23.8 s` full burn and `~4,643 ΔV`).
- **Attitude & Stabilizer**:
  - `rcsAccel = 6.4 rad/s²` (`maxManualSpin = 8.5 rad/s`). Turning left applies counter-clockwise torque on screen (`omega < 0`), visibly firing nose-starboard and tail-port RCS nozzles.
  - **Stabilizer** (`stabilizerOn = true` at run start): waits `stabilizerDelay = 0.08 s` after turn-key release, then fires opposing RCS at `stabilizerAccel = 7.2 rad/s²` until `|omega| <= 0.03 rad/s`.
  - **Prograde / Retrograde (`↑` / `↓`)**: tracks `ship.vel - domBody.vel` when relative speed `> 1.5 m/s` using an energy-bounded braking curve (`sqrt(2 * maxAlpha * |err| * 0.82)`) to eliminate overshoot. On release, stabilizer logic immediately resumes.

### Gravity, Orbits & Moving-Body Takeoff
- **Analytical Hierarchical Bodies**: Stars, binary pairs (orbiting shared barycenter), planets (circular and elliptical Keplerian via 5-step Newton Kepler solver), moons, and orbital docks follow deterministic analytical paths `evaluateSystemBodies(system, t)`.
- **Gravity Wells**: Inverse-square attraction `μ / r²` (softened only inside `0.25 * R`). To prevent distant fixed-rail sibling bodies from imparting phantom dipole drift onto low planetary orbits while preserving multi-body flybys and slingshots, non-star bodies smoothly C¹-taper (`smoothstep`) outside `[1.25..1.95] * soiRadius` (`[1.45..2.35] * soiRadius` for gas giants). Stars and black holes never taper.
- **Moving-Body Takeoff**: While landed, the ship rides on `body.pos + n * standoff`. When holding `Space`, relative radial acceleration subtracts the planet's own orbital acceleration (`a_rel = g_world - a_body + a_thrust`). Liftoff occurs only once `dot(a_rel, n) > 1.5`, advancing onto the next body state with outward separation and an active outward-velocity guard (`liftoffIgnoreBodyId` for `0.14 s` when `dot(v_rel, n) >= -0.5`) so takeoff succeeds cleanly from all 360° sides of moving planets and moons.

### Landing Thresholds (`base`)
- **Safe**: Landable body, `relSpeed <= 52 m/s`, upright tilt `<= 0.62 rad (~35.5°)` -> `0` hull damage.
- **Risky**: Landable body, `relSpeed <= 94 m/s`, tilt `<= 1.05 rad (~60°)` (and predicted damage `< currentHull`) -> proportional hull damage (`>= 8`).
- **Fatal**: Non-landable body (star, black hole, gas giant), extreme speed (`> 1.32 * riskyLandingSpeed`), tilt `> 1.38 rad`, or damage `>= currentHull` -> ship destroyed.

---

## 5. Guidance, View & Camera Design

### Exact Trajectory Prediction
`predictTrajectory` runs the **exact same `FIXED_DT` Velocity Verlet loop** and `computeWorldAccel` over `3,000` steps (`50 s` ahead; `4,800` steps / `80 s` with **Nav Computer Mk II**):
- **Primary Guidance (Cyan Dashed)**: Solar/barycenter coast path with fixed-interval absolute time marks (`+5s`, `+10s`, `+20s`...) so labels remain steady without crawling.
- **Closest Approach (CPA, Gold)**: Tracks minimum future distance between `ship(t)` and moving `target(t)`, displaying a ghost target ring at `target(t_cpa)`, connecting dashed vector, miss distance, and time (`CPA 120m · +14s`) whenever `t_cpa > 0.35 s`.
- **Secondary Guidance (Mint Solid)**: Engages when inside a non-star body's **Sphere of Influence** (`r_soi = max(3.0*R, min(0.44*a, a*(μ/μ_parent)^0.36))` for moons, `max(2.8*R, min(0.45*a, a*(μ/μ_star)^0.4))` for planets). Draws the body-relative orbit anchored to `domBody`, marking **PE** and **AP** nodes, plus an objective-bar speed tape (`V`, `Vc` circular speed, `Ve` escape speed, `ORBIT / SUBORBITAL / ESCAPE`).
- **Impact & Suicide-Burn Aid**: Truncates path cleanly at exact surface contact, marks the surface impact point directly on the body with `SAFE / RISKY / FATAL`, impact speed, `T-` countdown, and braking burn duration (`BRK` / `BURN NOW`). Imminent warnings (`alertBanner` + warning pulse) trigger **only** when `timeToImpact <= 8.0 s` and impact is `RISKY` or `FATAL`.
- **Gravity Assist Readout**: Detects solar-frame ΔV gains `> 16 m/s` from planetary flybys and displays `GRAVITY ASSIST +XX m/s`.
- **Mass Indicators**: Bodies display concentric gravity-well contour rings, 1–5 tier mass bars (`▪▪▪`), and surface gravity (`62G`).

### Camera & Close-View Inset
- **Automatic View**: Smoothly frames ship and target (`damp` exponential rate), zooming in close (`zoom 0.62..1.28`) when landed, within `130 m` altitude, or within `7 s` of impact. Ship is always clamped inside the safe central screen region and camera never rotates.
- **Close-View Inset PIP**: Smoothly fades in whenever `zoom < 0.45`, showing an enlarged ship at true world heading, prograde/retrograde vectors, proportional engine/RCS flames, and nearby terrain curve or proximity horizon arc (`alt < 480 m`).

---

## 6. Procedural Endless Universe & Difficulty Scaling

Systems radiate outward from Sector `0` (**Solis Reach**) along deterministic galactic rings (`ring k` holds `2 + 2k` sectors, connected inward, laterally, and outward forever). Difficulty is tied strictly to **where you travel** and never scales dynamically with your ship upgrades:
- **System 0 (Solis Reach)**: Safe starter **Haven** (`R=112, 62G`), gentle moon **Pebble** (`R=40, 16G`), fast inner planet **Cinder** (`R=82, 64G`), ringed gas giant **Boreal** (`R=165, 46G`) with moon **Rime** and **Boreal Orbital** dock.
- **Outward Archetypes (Tier `1+`)**:
  - **Standard / Frontier**: Escalating surface gravities (`up to 115G`), eccentric orbits, fuel/repair depots, Shipyards, and salvage wrecks.
  - **Binary Gravity**: Twin stars orbiting their shared barycenter with wide circumbinary worlds.
  - **Solar Heat (Scorched)**: Enlarged red star with an inner thermal damage halo (`heatZones`), demanding **Thermal & Rad Shield** for inner deliveries/probes.
  - **Radiation Belt (Magnetar)**: High-flux magnetar ring (`radiationBelts`) punishing slow crossings.
  - **Debris Hazard (Kessler)**: Physical rotating asteroid belt (`debrisRings`) dealing `22` hull impact damage unless avoided or intercepted by **Kinetic Deflector**.
  - **Singularity (Tier `3+`)**: Super-dense Black Hole (`μ = 1.35e7..1.75e7`) with accretion radiation ring and extreme gravity slingshots.
- **Keeping Spread-Out Outer Systems Fun**: Outer sectors increase `spreadScale` (`1 + min(tier * 0.22, 1.35)`), balanced by multiple **Slipstream Accelerator Rings** (`260 + 35*tier u/s²` boost corridors), rich gas-giant slingshots, and upgraded player propulsion (`Plasma Injector` + `Cryo Tanks`).

---

## 7. Missions, Upgrades & Scoring

### Mission Archetypes & Rewards
1. **Surface Delivery / Survey (`land`)**: Land on target planet, moon, or orbital station (`+¤35` pad bonus).
2. **Orbital Reconnaissance (`flyby`)**: Hold within scan altitude around a planet or gas giant for `2.5 s` (ideal for slingshot passes).
3. **Corona / Hazard Probe (`hazard_skim`)**: Hold inside high-risk star corona or black-hole radius for `2.5 s` for major bonus payouts.
4. **Salvage Recovery (`salvage`)**: Rendezvous within `90 m` of a drifting wreck for `1.5 s`, awarding credits plus `+25..30` fuel.
5. **Frontier Jump (`sector_jump`)**: Reach the escape horizon toward an outward neighbor star system.

Rewards scale with **distance from ship**, **target surface gravity**, **sector tier (`+125..210` per tier)**, and **hazard class**.

### Shipwright Upgrades (`MAX_UPGRADE_SLOTS = 6`)

| Upgrade | Max Lv | Cost(s) | Effect |
|---|---|---|---|
| **Plasma Injector** | 2 | `¤220 / ¤380` | `+32%` main engine acceleration per rank |
| **Vector RCS Array** | 2 | `¤170 / ¤290` | `+45%` rotational authority & stabilizer braking per rank |
| **Cryo Fuel Tanks** | 2 | `¤180 / ¤320` | `+45` max fuel capacity per rank |
| **Reinforced Airframe** | 2 | `¤200 / ¤340` | `+45` max hull & `+12 u/s` / `+0.16 rad` safe landing tolerance |
| **Thermal & Rad Shield** | 1 | `¤260` | `-78%` star corona heat & radiation belt damage |
| **Kinetic Deflector** | 1 | `¤240` | Converts debris hits into `3.5` fuel pulses instead of hull damage |
| **Solar & Atmo Siphon** | 1 | `¤290` | Regenerates fuel near stars (`+2.4/s`) or gas giants (`+4.2/s`) |
| **Nav Computer Mk II** | 1 | `¤190` | `+60%` trajectory horizon (`80s`) & `+30%` salvage payouts |
| **Landing Autopilot** | 1 | `¤250` | Toggleable `[A]` real-physics RCS/engine descent assist |

### Scoring
- `score` equals cumulative credits earned from missions (including credits already spent on fuel, repairs, or upgrades, and never decreased by spending or rescue fees).
- `bestScore` persists in browser `localStorage` (`escape_v_best_score_v1`).
