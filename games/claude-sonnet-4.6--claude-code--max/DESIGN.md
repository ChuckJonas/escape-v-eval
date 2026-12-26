# Escape-V Design Document

## Overview

Escape-V is a 2D space roguelike that runs entirely in the browser as a single HTML file. The player pilots a spacecraft in a procedurally generated solar system, using real Newtonian gravity to navigate between planets, completing missions, upgrading the ship, and optionally traveling to new, more dangerous systems.

Each run generates a fresh universe from a time-based seed. Death is permanent. Score is total money earned, saved as a high score in localStorage.

---

## Gameplay Loop

1. Start landed on a station planet in System 0 (a safe inner system)
2. Open the station (Enter) to buy fuel, repair hull, accept missions, buy upgrades
3. Launch, navigate to mission targets using orbital mechanics and thrust
4. Complete missions for money; use trajectory prediction to plan burns
5. Land on destination bodies to collect/deliver mission items
6. Return to stations to resupply and upgrade
7. Travel to outer systems (requires Jump Drive upgrade) for greater rewards and tougher enemies
8. Survive as long as possible; death ends the run

---

## Physics Model

### Constants

| Constant | Value | Notes |
|----------|-------|-------|
| GC | 1.0 | Gravitational constant (dimensionless game units) |
| THRUST_BASE | 25 px/s² | Base thrust acceleration |
| RCS_BASE | 2.5 rad/s² | Base angular acceleration |
| MAX_FUEL_BASE | 1000 units | Base fuel capacity |
| FUEL_BURN_RATE | 15 units/s | At full thrust |
| RCS_FUEL_RATE | 0.5 units/s | Per radian/s turn |
| HULL_BASE | 100 HP | Base hull integrity |
| SAFE_SPEED | 8 px/s | Landing speed threshold (no damage) |
| RISKY_SPEED | 20 px/s | Above this: hull damage on landing |
| FATAL_SPEED | 25 px/s | Above this: instant destruction |
| TIME_WARP | 10x | Speed multiplier when W held |

### Body Masses and Radii

| Body | Mass | Radius |
|------|------|--------|
| Star | 5,000,000 | 300–450 px |
| Large planet | 60,000–120,000 | 100–180 px |
| Small planet | 15,000–40,000 | 60–100 px |
| Moon | 1,000–8,000 | 20–50 px |

### Integration

Semi-implicit (symplectic) Euler integration:
1. Compute gravity acceleration from all bodies at current ship position
2. Apply thrust acceleration
3. Update velocity: `v += a * dt`
4. Update position: `x += v * dt`

Frame delta time is capped at 0.1 s to prevent spiral-of-death.

### Orbital Mechanics

Circular orbits with pre-computed constant angular speed:

```
orbitSpeed = sqrt(GC * parentMass / orbitRadius)   (rad/s)
orbitAngle += orbitSpeed * dt   (each frame)
body.x = parent.x + orbitRadius * cos(orbitAngle)
body.y = parent.y + orbitRadius * sin(orbitAngle)
```

No N-body interactions between bodies — only the ship is affected by gravity from all bodies.

Orbit distances from star: inner 1500–3500 px, middle 3500–7000 px, outer 7000–14000 px.
Moon orbit distances from planet: 180–500 px.

### Landing

Approach speed is the radial velocity component toward the body (relative to the body's own orbital velocity). On contact:
- approach < SAFE_SPEED × landMult: safe landing
- approach between SAFE and FATAL: hull damage 10–30 HP
- approach > FATAL_SPEED: ship destroyed

When landed, ship tracks body position and velocity each frame.
Takeoff: thrust fires when ship angle points away from body (dot product >= 0).

---

## All Controls

### Keyboard

| Key | Action |
|-----|--------|
| Arrow Left | Turn counter-clockwise |
| Arrow Right | Turn clockwise |
| Arrow Up | Prograde attitude (align to velocity) |
| Arrow Down | Retrograde attitude |
| Space (hold) | Main engine thrust |
| S | Toggle stabilizer (auto-damp rotation) |
| W (hold) | Time warp 10x |
| V (hold) | System overview zoom |
| - (hold) | Zoom out |
| = (hold) | Zoom in |
| Tab | Cycle to next target body |
| T | Open system map overlay |
| Enter | Open station (when landed on station body) |
| Escape | Pause / close overlay |

### Touch Controls (on-canvas buttons)

- Bottom-left: Turn Left, Turn Right buttons (100×100 px each)
- Bottom-right: Thrust button (120 px diameter circle)
- Bottom-center row (40×40 px each): Stabilizer toggle, Time Warp (hold), System View (hold), Tab (next target), Pause

Up to 5 simultaneous touches tracked.

---

## Trajectory Prediction

Every 3 frames, the future path is simulated:
- 300 steps at dt = 0.4 s (120 s lookahead)
- At each step: advance all body orbit angles, sum gravity from all bodies, integrate velocity and position
- Drawn as cyan fading dots on screen (every other dot drawn for performance)
- If intersection with any body is detected: stop, draw red X at impact point
- Impact warning bar shown at top of screen when time-to-impact < 30 s

A secondary close-view inset (150×150 px, zoom=4) is shown in the top-right corner whenever the main camera zoom drops below 0.5.

---

## Upgrade System

| Upgrade | Price | Effect | Requirement |
|---------|-------|--------|-------------|
| Engine Boost | $800 | Thrust ×1.35 | — |
| Fuel Tank Mk2 | $600 | +500 max fuel | — |
| Fuel Tank Mk3 | $1,200 | +500 max fuel | Fuel Tank Mk2 |
| Hull Plating | $750 | +50 max hull | — |
| RCS Upgrade | $500 | Turn speed ×1.5 | — |
| Ion Drive | $2,000 | Fuel burn ×0.6 | — |
| Landing Assist | $700 | Safe landing speed ×1.5 | — |
| Scanner | $500 | Mission ranges visible on map | — |
| Jump Drive | $5,000 | Enables system-to-system travel | — |

Upgrades can be purchased at any station. Without the Jump Drive, the ship is repelled at the system boundary.

---

## Mission System

Four mission types are available:

### DELIVERY
- Collect item from body A, deliver to body B
- Reward: $100–500 based on distance
- Two-step: land on A (collect), then land on B (deliver)

### SURVEY
- Orbit a body within 2× its radius for X seconds (20–60 s)
- Reward: $200–600
- Progress shown as a bar on-screen

### RESCUE
- Fly to a marked location within a time limit (90–180 s)
- Reward: $300–800
- Marker shown on-screen; approach within 60 px to complete

### CARGO_HAUL
- Buy resource at body A (costs money), sell at body B
- Net reward: $80–250 (sell price minus buy cost)
- Auto-buys when landing on A (if money available)

Three missions are always available at each station. Accepting a mission sets it as the active mission shown in the HUD. Tab cycles the camera target between mission bodies.

---

## Scoring System

- Score = all money ever earned (including money spent on upgrades/fuel/repairs)
- Money spent still counts toward score (it tracks economic throughput, not savings)
- High score saved in `localStorage` under key `escV_hi`
- Score displayed bottom-left alongside current cash

---

## Procedural Generation

### Seeded RNG

LCG (Lehmer/Park-Miller variant):
```javascript
class RNG {
  constructor(seed) { this.s = seed >>> 0; }
  next() { this.s = (Math.imul(1664525, this.s) + 1013904223) >>> 0; return this.s / 0xFFFFFFFF; }
}
```

### System Generation

Each system is seeded from `UNIVERSE_SEED XOR (systemIndex * 2654435769)`:
- 1 star at origin
- 3–6 planets (4 for system 0) in spaced orbit bands
- 0–2 moons per planet
- 1–2 station-bearing planets per system (2 for system 0)

Planet types: rocky, gas, ice, lava, ocean — each with a distinct HSL color palette. Gas giants may have rings. Moons are numbered suffixes of their parent (e.g. "Kerath-1").

### Name Generation

Planet names are built from two syllable lists:
- Prefix syllables: kel, vor, ath, ren, mir, tos, vel, dar, keth, nur, sel, pro, ven, tor, az, kyr, eln, sol, nex, ral
- Suffix syllables: is, um, ar, en, ix, os, al, us, an, or, el, ith, on, ian, ys, ax, ur, em

30% chance of a numeric suffix (-1 through -5), e.g. "Tornian-3".

### Multi-System Universe

Systems are arranged linearly. When the ship moves beyond 20,000 px from the star center:
- 3-second countdown begins (requires Jump Drive to proceed)
- On completion: system index increments, new system generated, ship placed near new star

Difficulty scaling with system index:
- More planets, faster orbits, stronger enemy presence
- Enemies (red triangle drones) appear in systems 3+
- Up to `min(systemIndex, 8)` patrol drones per system
- Drones orbit a planet and fire at the player within 4000 px range

---

## Camera System

The camera smoothly lerps toward its target:
- With a target body selected: camera midpoints between ship and target, zooms to fit both with 40% margin
- Without target: camera follows ship only
- V key: zoom out to fit entire solar system
- Manual zoom with - and = keys

Zoom range: 0.05 (fully zoomed out) to 8.0 (maximum detail)
Smooth lerp rate: position 7%/frame, zoom 5%/frame

Orbit lines become visible when zoom < 0.5.

---

## Audio

All sounds synthesized via Web Audio API (no external assets):

| Sound | Implementation |
|-------|---------------|
| Engine rumble | Sawtooth oscillator + lowpass filter, volume/pitch proportional to thrust |
| RCS puff | Short triangle wave burst (rate-limited to 150ms) |
| Safe landing | Rising 3-note chord (C5-E5-G5) |
| Risky landing | Descending chord (G4-F4-E4) |
| Fatal crash | Noise burst with exponential decay |
| Mission complete | 4-note ascending arpeggio (C5-E5-G5-C6) |
| Explosion | White noise with lowpass filter |

Audio context initialized on first user interaction (browser autoplay policy).
Sound toggle available in pause menu.

---

## Key Design Decisions

1. **Physics first**: Gravity always applies, even during time warp. Players must learn orbital mechanics to succeed. The game teaches without tutorials — the trajectory line shows consequences before they happen.

2. **Trajectory prediction**: The 120-second lookahead gives players agency over dangerous approaches. The impact warning prevents surprise deaths while still requiring skill.

3. **Time warp**: 10x speed makes long orbital journeys feasible without trivializing the physics. Engine thrust during warp has proportionally larger effect per frame but the same real-world energy expenditure.

4. **Stabilizer**: Auto-rotation damping lets beginners focus on translation while advanced players turn it off for precise RCS control.

5. **Landing speed window**: The three-tier landing system (safe/risky/fatal) creates decision moments — do you spend extra fuel to slow down perfectly, or accept some hull damage?

6. **Roguelike permadeath**: Each run is seeded at start time, so no two runs are identical. The upgrade system creates meaningful progression within a run, while death resets everything. High score persists across runs.

7. **Progressive difficulty**: System 0 is intentionally gentle. Each subsequent system adds complexity — more bodies, faster orbits, enemies. Players must decide when to invest in the Jump Drive ($5000) to pursue higher rewards.

8. **Single file**: The entire game is one HTML file with no external dependencies. This maximizes portability and ensures it runs anywhere a browser is available.
