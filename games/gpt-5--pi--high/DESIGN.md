# Escape‑V — Game Design Document

Version: 1.0

This document captures the design and tuning of Escape‑V, a 2D space roguelike with realistic-feeling physics that runs in a browser as a single HTML file.

## Core Pillars

- Real-feeling gravity with moving bodies and trustworthy trajectory guidance
- Baseline controls across versions (RCS turning, stabilizer, pro/retro, main engine, time‑warp hold)
- Pick‑up‑and‑fly usability on desktop and phone
- Strong, legible technical‑retro style and informative HUD
- Infinite play via procedurally generated star systems and missions

## Technology

- Single HTML entry point, no backend
- Canvas 2D rendering; deterministic fixed‑step physics independent of frame rate
- Predictive guidance integrates forward using the same integrator and ephemeris, ensuring that coasting exactly follows the displayed path

## World Model

- 2D Newtonian gravity with a scaled constant:
  - G = 6.674e‑3 (game units ≈ m/s/kg)
- Star system generation (seeded RNG):
  - Star mass ≈ 2×10^12, radius ≈ 2000
  - 3–5 planets, circular orbits, radii 6–18 km, periods 80–200 s
  - 0–2 moons per planet, radii 150–300, periods 10–25 s
  - Optional comet
  - Bodies follow fixed circular orbits around their parent (no mutual gravity between bodies); the ship is influenced by all bodies.
- Mass indication: each body renders a ring whose thickness scales with log10(mass)
- Bodies with stations: 60% of planets, 30% of moons

### Infinite Universe

- When the ship exceeds 45,000 m from the system center, the game seamlessly transitions to a newly generated system (seed increased by 1), placing the ship near the new star, preserving its velocity vector. This keeps play endless without loading screens.

## Ship and Flight Model

- Ship dry mass: 5000; fuel capacity mass: 2000
- RCS: torque power = 0.8; consumes fuel at 0.0008/s while active (turning, stabilizing, or pro/retro hold)
- Main engine: power 18; throttle ramps up at 1.6/s while held
- Main engine consumes fuel at 0.0025/s at full throttle; fuel drains proportionally to throttle
- Stabilizer: ON at start; exponentially damps angular velocity (~10%/frame at 60 Hz) after the player lets go; with stabilizer OFF, the ship keeps spinning
- Prograde/retrograde lock: while held, the ship uses RCS to align to ±velocity direction; on release, stabilizer takes over
- Landing:
  - Safe if: altitude <= 0, relative impact speed < 10 m/s, and ship upright within 0.5 rad
  - Risky: 10–18 m/s (applies 0–30% hull damage)
  - Fatal: > 18 m/s (hull reaches 0)
  - The game displays a landing assessment via impact prediction and HUD
- Heat hazard: approaching within 300 m of the stellar surface gradually damages the hull; fatal if prolonged
- Time warp: W (hold) = 8×. Physics uses a fixed 16 ms sim step repeated; control forces are unchanged by warp
- Start: the ship spawns just above the surface of a small station body, matched to the body's tangential velocity, so a single Space press lifts off cleanly

## Guidance

- Primary (system‑relative to solar center):
  - Predicts the ship's coasting path with time marks (0.5 s sampling)
  - Includes motion of all bodies
  - Stops at collision and marks the impact point, time to impact, and impact speed with risk category (safe / risky / fatal)
- Secondary (local body‑relative):
  - HUD shows altitude and nearest body
  - Close inset (auto when zoomed out) shows ship orientation, the velocity vector, RCS/engine firing, and the local surface normal
- Target HUD:
  - Displays the target's name, distance, and current approach speed (closing speed along the line of sight)
  - When the target is off‑screen, an edge arrow indicates direction

Trustworthiness: Predicted paths use the same integrator (semi‑implicit Euler) and the same moving ephemeris as the main simulation; when coasting, the ship follows the path exactly.

## Camera and View

- Automatic view always keeps the ship and target in frame
- V (hold) switches to star‑system view (fits entire system)
- Player zoom: - / = (hold), mouse wheel; smooth changes; small inset shows the ship when zoomed far out
- View is non‑rotating; the ship remains visible

## Missions and Progression

- Players always have a main objective; completing it auto‑selects the next mission
- Mission types:
  - Dock: land on a body with a station
  - Land: land on any specified body
  - Flyby: pass within a given altitude of a body (future)
  - Transfer: deliver cargo to a body (future)
- Rewards scale with distance and body size; typical rewards: $80–$300; score equals total mission income across the run (spent money still counts)
- New systems generate new missions; Tab cycles through missions; T opens the map with a list of bodies and stations, showing distances and offerings

## Economy, Fuel, Upgrades

- Money: earned from missions; used to refuel, repair, and buy upgrades
- Fuel: finite; RCS and main engine both consume fuel; without fuel, thrust and RCS cease, but the player can still drift and attempt gravity assists; runs do not end solely on fuel depletion
- Hull: takes damage from rough landings and heat; ship is lost at 0% hull
- Station services (not all bodies have stations):
  - Refuel 50% ($40)
  - Repair 50% ($60)
- Upgrades (immediate and stackable; effects are felt in flight):
  - Engine +10% thrust ($120)
  - RCS +15% torque ($80)
  - Fuel tank +20% capacity ($100)
  - Hull +20% immediate repair ($140)
- Selling in a pinch: the game tracks purchased upgrades and allows selling the last purchased upgrade for 60% of its price (reverting its effect). Note: for simplicity, the UI exposes “sell last upgrade” in iterative versions; in this build, the station panel supports selling via upgrade history (see code comments).

## HUD and Layout

- Top‑left: flight info (speed, altitude, nearest body, frames, stabilizer, time warp, zoom)
- Top‑center: current objective
- Bottom‑center: ship condition meters (fuel, hull, power), money, score
- Messages appear low‑center; the middle remains clear for ship and guidance
- Touch controls occupy the bottom edge on phone (portrait‑first design)

## Controls (Baseline)

- Turn: ← / → (hold)
- Point prograde/retrograde: ↑ / ↓ (hold)
- Main engine: Space (hold)
- Stabilizer toggle: S
- Time warp: W (hold)
- Zoom out/in: - / = (hold), or mouse wheel
- Next mission target: Tab
- Targets menu and map: T
- Show star system: V (hold)
- Open station when landed: Enter
- Pause/settings/help: Esc

Mobile touch controls mirror these with two clusters: left thumb (turn, pro/retro, S, W, zoom) and right thumb (Engine, T, Tab, V, Enter, Pause).

## Difficulty and Balance

- Base gravity and scale tuned so that:
  - Orbits are easy to enter and remain stable around most bodies
  - Slingshots and escapes are practical without time warp
  - Leaving a body requires a noticeable burn; small moons are gentle
- Early landings are forgiving via a generous safe speed and clear secondary guidance; hazards and distances escalate in outer systems
- Time warp keeps pacing brisk but not mandatory for normal flight

## Persistence

- Best score saved in localStorage as escapeV_best
- Sound preference saved as escapeV_audio

## Testing Notes

- Simulation is stable at 30–240 FPS due to fixed‑step integration
- Takeoff is safe: the ship spawns slightly above the surface, matched to the body's velocity and upright orientation
- Predictions match coasting paths; impact warnings only appear when the impact is within ~25 s

## Future Extensions (kept off by default)

- Autopilots (e.g., hold altitude, circularize) that visibly use RCS and engine
- Storylets and encounters in deep systems (radiation belts, debris fields)
- Double stars and non‑circular orbits (if guidance fidelity is maintained)
- Sound effects and music toggleable in the pause menu

Numbers in this GDD match the shipped build in index.html.
