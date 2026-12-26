# Escape‑V — Design Document

## Vision
Escape‑V is a fast, 2D space roguelike focused on convincing gravity and crisp piloting. The baseline controls and guidance are faithful to spec. Systems are compact and lively near the start and grow wider and harsher as players travel outward. No time warp is required to have fun, but a hold‑to‑warp is available for coasting.

## Flight Model
- Newtonian kinematics with softened N‑body gravity (star + planets + moons pull the ship). Bodies orbit their primaries on circular orbits; the star is fixed frame center. Tuning keeps play brisk while feeling natural.
- RCS rotation with inertia, stabilizer damping, and prograde/retrograde assist. Stabilizer is on by default and brakes rotation shortly after inputs stop.
- Main engine ramps power while held and stops on release. Fuel burns only with thrust. Engine and RCS effects are drawn on the ship.
- Landing checks relative speed and attitude vs. local surface normal. Touchdowns classify as safe/risky/fatal. Safe touchdown attaches the ship to the body and follows its rotation.
- Time warp multiplies simulation steps while held; controls do not strengthen with warp.

Key values (game units):
- G = 6.674e‑3 (scaled), engine thrust = 0.22 m/s² at 100%, RCS torque = 6.0 rad/s², stabilizer damping = 3.6, fuel burn = 0.06/s.
- Landing thresholds: safe < 2.6 m/s, risky < 6.5 m/s. Prediction horizon 120 s, step 0.2 s.

## Universe Generation
- Seeded RNG creates a star, 3–5 planets, and 0–2 moons each. Bodies have mass, radius, color, and circular orbits. Some planets host stations.
- Near start, orbital distances are compact for visible motion; outer systems are spaced wider with slower periods.

## Guidance
- Primary guidance: predicted trajectory shown relative to system center, with time tick marks and impact marker that includes ETA and impact speed classification.
- Secondary guidance: near the dominant body, draw velocity vector relative to it and an altitude line. HUD shows nearest body and altitude.
- Target indicators: marker on target with name, distance, and closing speed; edge arrow when off‑screen.

## Controls
- Keyboard per baseline: arrows for turn/pro/retro, Space engine, S stabilizer, W time warp (hold), -/= zoom, Tab next target, T map/menu, V system view (hold), Enter station when landed, Esc pause.
- Touch: left cluster for turning and pro/retro, right cluster for engine, stabilizer, warp, system view, next target, map, and enter.

## UI and Layout
- Top‑left: speed, altitude, nearest body, engine%, warp, zoom, stabilizer.
- Top‑center: current objective/target with distance and closing speed.
- Bottom: fuel/hull/power bars, money, score, best. Messages appear low on screen.
- Automatic camera includes ship and current target; smooth zoom. Holding V shows the whole system. A small close‑view inset appears when zoomed out to show ship orientation and local vectors. The main view never rotates.

## Gameplay Loop
- Explore: systems are endless in concept; current build has a single generated system sized for play. Traveling outward can be extended by generating gates or jumps to new seeds.
- Missions: generated at run start — visit station, land on a moon, approach a far planet. Completing a mission gives money and updates targets.
- Stations: available on some planets. Player can refuel, repair, and purchase upgrades.
- Upgrades: fuel tank +50%, engine +30%, RCS +30%, landing gear (softer landings). Upgrades are impactful and unlock access to tougher bodies and longer trips.
- Fuel: limited; depletion disables engine but run continues (coast and use gravity).
- Hull: impacts and hazards reduce hull; zero hull ends the run.
- Score: money earned from missions (including spent). Best score saved across runs.

## Balance and Feel
- Orbits are short enough to see motion constantly; slingshots and captures are possible due to consistent gravity. Softening radius avoids jitter and keeps CPU use low.
- Camera and target logic bias towards keeping action readable without manual zooming; landing zooms in; imminent impact zooms in.

## Future Extensions
- Procedural multi‑system travel via jump beacons beyond systemRadius.
- Heat/radiation belts, debris fields, and contracts with cargo mass.
- Autopilots purchasable as upgrades that fly burns through physics only.
- Storylets and encounters that present choices and rewards.

## Compliance Checklist
- Controls: all baseline keys and touch mapped and functional.
- Stabilizer and pro/retro behavior as specified.
- Main engine ramps; takeoff is one‑key and safe relative to moving bodies.
- Guidance shows predicted path including gravity and motion, with impact time/speed.
- Mass indication via ring thickness.
- Display includes speed, altitude, nearest body, fuel, hull, engine power, stabilizer state, time warp, zoom, money, score.
- View: automatic to include ship and target; V shows system; player zoom and smooth transitions; orientation fixed; close‑range info clear via inset.
- Gameplay: missions, refuel/repair/upgrade, fuel/hull consequences, score & best saved.
- Desktop and mobile layouts tested (1920×1080 and 390×844). Single‑file entry, no backend.

*** End ***

