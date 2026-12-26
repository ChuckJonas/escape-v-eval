# Escape-V: Game Design Document

## Overview

Escape-V is a 2D space roguelike where the player flies a small rocket through an endless, procedurally generated universe with realistic orbital physics. Each run is different and ends when the ship's hull is destroyed. The goal is to earn money by completing missions, upgrade the ship, and push farther into increasingly difficult star systems.

## Flight Model

### Physics

The simulation runs at a fixed 60 Hz timestep with variable-rate rendering. All celestial bodies follow pre-computed Kepler orbits (solved analytically via Newton's method on the Kepler equation), while the ship uses numerical integration under the gravitational influence of all bodies simultaneously.

**Gravity constant (G):** 80. Tuned so that:
- Inner planets orbit in ~30-60 seconds (visible motion at all times)
- Moons orbit in ~10-20 seconds
- The ship can reach escape velocity from any planet with a few seconds of thrust
- Orbital mechanics (slingshots, gravity assists, stable orbits) work naturally

**Body parameters:**
| Body type | Mass range | Radius range | Orbit distance |
|-----------|-----------|-------------|----------------|
| Star | 60,000-104,000 | 77-104 | Center |
| Planet | 500-8,000 | 20-65 | 380-3,000+ |
| Moon | 18-120 | 7-17 | 45-200 from parent |

### Ship Controls

- **RCS turning:** Angular acceleration of 5 rad/s². The ship continues turning until stopped. RCS thrusters fire visually at the correct corners of the ship.
- **Stabilizer:** On by default. After the player releases turn keys, automatically dampens rotation at 8 rad/s² using RCS. Does not choose a direction.
- **Prograde/retrograde hold:** While held, the ship auto-rotates to align with (or against) its velocity vector using the RCS. On release, the stabilizer takes over.
- **Main engine:** Power ramps from 0 to 100% over 0.5 seconds while Space is held. Maximum acceleration: 280 m/s² (before upgrades). The engine flame scales with power.
- **Takeoff:** Pressing Space while landed fires the engine and launches the ship away from the surface at 35 m/s relative to the body. The ship is immediately moved 6 units away from the surface to prevent re-collision with the moving body.
- **Time warp:** 5x speed while W is held. Physics steps accumulate but each step applies the same forces — controls do not grow stronger.

### Landing

Landing speed thresholds (before upgrades):
- **Safe:** < 25 m/s relative to surface — no damage
- **Rough:** 25-50 m/s — hull damage proportional to excess speed
- **Fatal:** > 80 m/s — ship destroyed

The impact prediction on the HUD shows the landing safety classification (SAFE/ROUGH/FATAL) along with time and speed.

## Guidance System

### Primary Guidance

A predicted trajectory line extends from the ship for up to 90 seconds (extendable with Nav Computer upgrades). The prediction uses the **same physics timestep** (1/60 s) and gravity model as the actual simulation, including the future positions of all moving bodies. A coasting ship follows the predicted path exactly.

Time marks appear at 10s, 30s, and 60s along the path. If the path intersects a body, an impact marker (X) shows the point, time, speed, and safety classification.

### Secondary Guidance

When near a body with significant gravitational influence, the HUD shows orbital information:
- **Bound orbit:** orbital ellipse drawn in green, with periapsis (Pe) and apoapsis (Ap) markers showing altitude
- **Escape trajectory:** labeled as ESCAPE
- **Eccentricity** value for the current orbit
- **Periapsis altitude** — shows IMPACT if the orbit intersects the surface

### Impact Warning

Impact predictions appear on the trajectory line with color coding:
- Green + "SAFE" for survivable landings
- Yellow + "ROUGH" for damaging landings  
- Red + "FATAL" for destructive impacts
- A pulsing ring appears for imminent dangerous impacts (< 15 seconds)

### Target Indicator

The active target is marked with a double circle when on-screen. When off-screen, an arrow at the screen edge shows direction, distance, and approach speed (green for closing, red for receding).

## Universe Generation

### Star Systems

Each system is generated from a seed and a difficulty level. Systems contain:
- 1 star (varying mass, radius, color)
- 3-8 planets (more at higher difficulty)
- 0-3 moons per planet (more for gas giants)
- Stations on some planets/moons (fuel, repair, upgrades)
- 1 jump gate beyond the outer orbit

Planet properties (mass, radius, orbital elements, eccentricity, atmosphere) are randomized within ranges. At least one planet in every system has a station.

### Interstellar Travel

A jump gate appears beyond the outermost planet orbit. Flying through it transitions the player to a newly generated star system with increased difficulty. The ship enters the new system at the edge, moving inward. Systems visited is tracked.

Higher difficulty means:
- More planets (more complex navigation)
- Higher fuel/repair costs
- Better mission rewards
- Rarer upgrades appear more often

### Body Rendering

Bodies have:
- Gradient shading (lighter side facing away from center)
- Procedural surface texture (craters/features from seeded RNG)
- Atmospheric glow rings (for planets with atmospheres)
- Station markers (diamond shape above surface)
- Mass indicator rings (subtle outer ring proportional to mass)
- Orbit paths drawn as dashed circles

## Missions

### Types

| Type | Requirement | Base Reward |
|------|------------|-------------|
| Delivery | Land on destination | $80 |
| Survey | Fly near destination | $100 |
| Rescue | Land on destination | $150 |
| Courier | Land on destination | $120 |
| Explore | Land on destination | $90 |
| Salvage | Land on destination | $130 |
| Scan | Fly near destination | $110 |
| Passenger | Land on destination | $100 |

Rewards scale with difficulty (×1.3 per level) and distance (bonus for farther targets). The player always has an active mission. Completing one auto-advances to the next. New missions are generated when the pool runs low.

### Navigation

Tab cycles through active missions. T opens the map showing all bodies, missions, the jump gate, and the ship's position. Any body or the jump gate can be set as a navigation target from the map.

## Upgrades

Purchased at stations with upgrade capability. Each upgrade has prerequisites forming upgrade chains.

| Upgrade | Effect | Cost | Requires |
|---------|--------|------|----------|
| Engine Boost I-III | +30/60/100% thrust | $120/350/800 | Chain |
| Tank Expansion I-II | +50/100% fuel | $100/300 | Chain |
| Fuel Efficiency I-II | -25/45% burn rate | $150/450 | Chain |
| Hull Plating I-II | +50/100% hull HP | $100/350 | Chain |
| Landing Gear I-II | +40/80% landing tolerance | $120/350 | Chain |
| Nav Computer I-II | 1.5x/2x prediction range | $200/500 | Chain |

Upgrades can be sold at 50% value. Selling an upgrade also removes dependent upgrades in the chain.

Difficulty does not scale with the ship: returning to earlier areas with upgrades makes them easier. Challenge comes from pushing into new, harder systems.

## Scoring

**Score = total money earned from missions** (including money already spent). The best score is saved to localStorage between runs.

## Fuel

- Starting capacity: 200 units
- Engine burn rate: 8 units/s at full power
- RCS burn rate: 0.3 units/s
- Full burn time: ~25 seconds (before upgrades)

Running out of fuel does not end the run. The ship drifts on its current trajectory, and the player can still use gravity and landing to reach a station for refueling. A "NO FUEL - DRIFTING" warning appears. Upgrades can be sold at a station to buy fuel in a pinch.

## Camera

- **Auto-zoom:** Frames the ship and target. Zooms in close near surfaces.
- **Player override:** Mouse wheel or ±keys override auto-zoom.
- **System view (V hold):** Shows the entire star system.
- **Inset view:** When zoomed out far, a small box in the top-right shows the ship close-up with heading, velocity vector, engine flame, and RCS activity.

## Visual Style

Calm, retro-technical space aesthetic:
- Dark background (#070b12)
- Monospace font throughout
- Muted color palette (soft cyan, amber, greens)
- Clean dashed lines for paths and orbits
- Subtle star parallax background
- Every thruster flame visible and correctly positioned
- Engine flame scales with power, RCS flames appear on the correct side of the ship for the rotation direction

## Desktop and Mobile

The game detects touch capability and screen width. On mobile:
- Touch control buttons appear at the bottom
- D-pad (left thumb) for turning and prograde/retrograde
- Large ENGINE button (right thumb) for thrust
- Utility row for stabilizer, warp, system view, target, map, station, pause
- Pinch-to-zoom on the game canvas
- Font sizes and HUD spacing adjusted for smaller screens

All controls and gameplay work identically on both platforms.
