# Escape-V — Game Design Document

A 2D space roguelike in a single HTML file (`index.html`, no backend, no assets).
You fly a small rocket through an endless chain of living star systems.
Every run is generated fresh; every run ends when the ship is lost.

## 1. Core loop

1. **Launch** from a landed start (safe home planet). You always have a mission.
2. **Fly** on real gravity: coast along the predicted trajectory, burn to change it,
   use planets and moons for slingshots, warp only when you choose to.
3. **Complete missions** (survey, delivery, flyby, collect, rescue, gate jump).
   Rewards grow with distance, depth, and risk.
4. **Land** on planets/moons to refuel, repair, and — at station planets —
   buy upgrades. Landings are judged on speed and attitude.
5. **Jump** through gates to deeper systems: larger, more eccentric, more
   hazardous, better paid. Difficulty comes from *where you go*, never from
   scaling against your ship.

The run ends when the hull reaches 0 (crash, rough landing, debris, heat,
radiation, or a black hole). The end screen shows score, missions, depth and
distance flown, and offers a **New Run** button (no key binding).

## 2. Flight model

### Simulation
- Bodies move on **analytic Kepler ellipses**: every body's position and
  velocity are a deterministic function of absolute simulation time
  (Newton-solved Kepler equation, elliptical orbits, moons orbit planets).
  Orbits are therefore perfectly stable forever, and large planets cost no
  per-step integration.
- The ship integrates with **fixed-step velocity-Verlet, DT = 0.02 s**,
  using the same gravity function as the prediction code. Both live flight
  and predicted trajectories step identically from identical state, so a
  coasting ship follows its displayed path *exactly* (verified by an
  in-page test: 0.0000 km error over a 4.8 s coast).
- Time warp multiplies the number of fixed steps per frame (×2 / ×4 / ×10,
  escalating after 1.5 s / 3.5 s of holding `W`). Controls are applied per
  sim-step, so thrust and turning feel identical at any warp.

### Ship numbers (base)
| Quantity | Value |
|---|---|
| Thrust acceleration | 26 km/s² (35 with Ion Drive) |
| Engine power spool | up in ~0.35 s, down in ~0.18 s |
| RCS torque | 2.6 rad/s², max spin 3.6 rad/s (4.16 with Reaction Pack) |
| Fuel capacity / burn | 100 (160 with tank), 2.6/s × power |
| Hull | 100 (145 with plating) |
| Speed fade | thrust fades above 55 km/s to 25% at 100+ km/s — fast, but one held burn cannot leave the system by accident |

### Controls and feel
- `←`/`→`: RCS turn. The ship **keeps spinning** until stopped.
- Stabilizer (on at run start): after 0.25 s without turn input it brakes
  rotation to zero. It never picks a direction. `S` toggles.
- `↑`/`↓`: hold to point prograde / retrograde and stay there (PD steering).
  On release, the stabilizer takes over again.
- `Space`: engine. Power spools up while held, drops on release.
- **Takeoff**: holding `Space` while landed spools up; past ~35% power the
  ship launches vertically away from the surface (launch assist), carrying
  the body's velocity — so it works from every side of a moving body and
  never collides with the world it leaves. After launch, normal physics.
- `Tab`: cycle mission targets. `T`: map/targets menu. `V` (hold): whole
  system. `-`/`=` hold or mouse wheel / pinch: smooth zoom. `Enter`:
  station services when landed. `Esc`: pause/help. Full touch equivalents.

### Landing
Judged on radial speed relative to the body and tilt from local vertical:
- Safe: ≤ 7 km/s (9.5 with Heat Shield), tilt ≤ 38°.
- Fatal: > 14 km/s (16 shielded), or > 11 km/s with tilt > 60°, or any
  impact with a star / gas giant / black hole.
- Risky in between: hull damage = excess speed × 2.4 + tilt excess × 0.22,
  clamped 4–34. A landing forecast (SAFE / RISKY / PULLING AWAY) shows
  before touchdown whenever you are within ~220 km of a body.

## 3. Guidance

- **Primary guidance** (system frame): cyan predicted trajectory from the
  live state, amber rings every 10 s, green intercept ring when the coast
  passes within 90 km of the target, and "closest approach in Xs" readout.
  Horizon 50 s (95 s with Long-Range Scanner). The path stops at the first
  surface it would hit.
- **Secondary guidance** (local frame): appears near a body — altitude,
  descent rate, tilt, landing forecast, closest approach to the dominant
  (strongest-gravity) body. Dominant body is recomputed live as you move.
- **Impact**: red marker on the predicted impact point with ETA, speed and
  SAFE / RISKY / FATAL class. A flashing banner appears only when impact
  is < 20 s away — no alarms for distant bodies.
- **Close-view inset**: appears when the ship would be < ~26 px on screen;
  shows heading, prograde arrow, engine/RCS firing, and nearby surface.
- **Mass**: every body label and HUD entry shows its gravitational parameter
  μ; without a scanner you get a mass class (moon-mass / planet-mass …),
  with the scanner the exact μ.
- **Autopilot** (purchased upgrade, `A`): a feedback controller that steers
  with the RCS and throttles the real engine toward a rendezvous velocity
  for the current target. It works through physics only — flame included.

## 4. Universe generation

Seeded per run; deeper systems use larger seeds. All orbits are in one plane.
- **Start system** (hand-tuned): habitable station planet with a moon
  (first mission: survey the moon), second station planet, gas giant, one gate.
- Random systems: star μ ≈ 620k–780k, r 125–155 km. Planets start at
  ~1000 km × (1 + 5.5% per depth, cap 1.45), spaced ×1.42–1.56, radii
  34–64 km solid (gas giants 72–96 km, unlandable). Planet μ =
  1500 + (r−34)×85 ± 400. Eccentricity up to ~0.35 in deep systems.
- Moons: r 11–23 km at planet radius +52–114 km, Kepler periods from the
  planet's μ (typically 60–120 s — visibly moving).
- **Binary stars** (depth ≥ 2, 26%): two μ=380k stars orbiting a barycenter;
  planets orbit the barycenter. **Black holes** (depth ≥ 4, 14%):
  μ = 950k, event horizon r = 20 km, accretion ring.
- Asteroid belts (depth ≥ 1) at 1.6× the first planet's orbit,
  10 + 3×depth rocks — debris hazards and collect missions.
- **Jump gates** at system edge +170–250 km (r = 26). Flying through one
  generates the next system; you spawn 620 km from its centre drifting inward.

## 5. Missions, rewards, upgrades

Mission types: **Survey** (stay within 2.2 radii for 3 s), **Delivery**
(land on a station planet), **Flyby** (pass within 1.9 radii, no landing),
**Collect** (within 14 km of an asteroid, rel. speed < 14), **Rescue**
(rendezvous with a drifting beacon, < 18 km, rel. speed < 12, hold 2 s),
**Gate** (jump). One main mission plus two side missions at all times.

Reward = base (survey 90 / delivery 130 / flyby 110 / collect 100 /
rescue 140 / gate 180) × (0.6 + distance/2200) × (1 + 0.32 × depth)
× risk (hazard target ×1.55, flyby ×1.35), rounded to nearest 5 cr.

Services on landing: refuel +25 for 30 cr, repair +25 hull for 38 cr,
or full service at 1.2 cr/fuel-unit + 1.5 cr/hull-point.
Upgrades (station planets only, sellable at 70%):

| Upgrade | Cost | Effect |
|---|---|---|
| Ion Drive Mk II | 260 | +35% thrust |
| Reaction Pack | 180 | +60% RCS torque |
| Auxiliary Tank | 160→+60 cap | +60 fuel capacity |
| Hull Plating | 240 | +45 max hull, +30 hull on install |
| Heat Shield | 220 | safer landing limits, half heat damage |
| Long-Range Scanner | 230 | prediction 50 s → 95 s, exact mass readout |
| Autopilot Module | 320 | `A` toggles physics-true autopilot |

## 6. Hazards, fuel, scoring

- Heat (lava planets, < 1.7 r): 2.4 hull/s. Radiation (toxic planets,
  < 1.8 r): 1.4 hull/s. Star corona (< 3.2 r): 0.8 hull/s.
- Asteroid strikes damage by speed and bounce you off; fast ones kill.
- Fuel out is serious but not fatal: thrust stops, gravity still works —
  and after 20 s a rescue drone delivers 30 fuel for up to 60 cr.
- **Score** = all credits ever earned (including spent). Best score
  persists in `localStorage`. Sound on/off and inset visibility persist too.

## 7. Presentation

Calm retro-technical style: monospace HUD, dark panels, cyan/amber/pink
accents. Engine flame at the tail and RCS puffs at the thruster positions,
scaled with power. Flight info top-left, objective top-centre, ship
condition along the bottom, messages low on screen; middle stays clear.
Canvas rendering at DPR ≤ 2; fixed-step simulation means identical speed
from 30 to 240 fps. Touch controls (bottom edge + utility cluster) appear
on coarse pointers and narrow viewports; portrait layout is first-class.

## 8. Testing performed

Headless Chrome (`google-chrome --headless=new`), desktop 1920×1080 and
phone 390×844: title, gameplay, touch layout screenshots; deterministic
hash-gated self-tests in the page — prediction exactness (err 0),
safe landing on a moving planet, gate jump to depth 1, station shop (7
upgrades), targets map (missions + places), keyboard zoom. Console clean.
