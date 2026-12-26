# Escape-V: Game Design Document

## Overview

Escape-V is a 2D space roguelike with realistic orbital mechanics. Players pilot a small rocket through a procedurally generated star system, completing missions, managing resources, and upgrading their ship. Each run is unique, and the game ends when the ship is destroyed.

## Core Gameplay Loop

1. **Start landed** at a station on a planet or moon
2. **Accept missions** from the navigation menu
3. **Launch** using the main engine
4. **Navigate** using orbital mechanics, gravity assists, and careful fuel management
5. **Complete missions** by landing on targets or surveying from orbit
6. **Earn credits** to refuel, repair, and upgrade
7. **Repeat** until the ship is lost

## Flight Model

### Physics Constants
- **Gravitational constant (G):** 2×10⁻³ (scaled for gameplay)
- **Time warp factor:** 8× normal speed
- **Ship mass:** 1 unit
- **Base thrust:** 400 N
- **Base RCS thrust:** 4 rad/s²
- **Fuel consumption:** 0.08 units/second at full power

### Ship Controls
| Action | Effect |
|--------|--------|
| Main Engine | Accelerates ship in facing direction, power builds over ~0.5s |
| Left/Right | Applies RCS torque to rotate ship |
| Prograde | Auto-rotates to face velocity direction |
| Retrograde | Auto-rotates to face opposite velocity |
| Stabilizer | When enabled, dampens rotation after control release |

### Landing Mechanics
- **Safe landing:** < 25 m/s impact, upright (within 45° of vertical)
- **Rough landing:** 25-50 m/s, causes 0-25 hull damage
- **Hard landing:** 50-80 m/s, causes 25-75 hull damage
- **Fatal crash:** > 80 m/s or non-upright orientation

### Orbital Mechanics
- Full n-body gravity simulation with all celestial bodies
- Planets and moons orbit on Keplerian paths around their parents
- Orbital velocities calculated from: v = √(GM/r)
- Escape velocities from: v = √(2GM/r)
- Bodies visibly move; orbits complete in 30-120 seconds
- Gravity assists and slingshots are possible and rewarding

## Guidance Systems

### Primary Guidance (System Scale)
- Predicted trajectory line showing future path
- Time markers at 30s, 60s, 2m, 5m intervals
- Accounts for gravity from all bodies
- Path stops at predicted collision points

### Secondary Guidance (Local)
- Relative velocity to nearest body
- Altitude above nearest surface
- Approach/departure speed to target

### Impact Warnings
- Displays impact point, time, and speed
- Color coded: green (safe), orange (risky), red (fatal)
- Only shows for imminent impacts (within prediction window)

### Additional Guidance
- Off-screen target indicators with distance
- Station markers (cyan triangles)
- Target highlighting (yellow dashed circle)
- Mass display for all visible bodies

## Universe Generation

### Star System Structure
- 1 star (various spectral types/colors)
- 3-6 planets per system
- 0-3 moons per planet
- Optional asteroid belt
- Planets spaced 15-35 km apart
- System radius typically 100-200 km

### Procedural Parameters
| Element | Range |
|---------|-------|
| Star mass | 5×10¹³ - 1×10¹⁴ kg |
| Star radius | 6-9 km |
| Planet mass | 1.5×10¹⁰ - 1.5×10¹¹ kg |
| Planet radius | 1.2-3.7 km |
| Moon mass | 1×10⁸ - 4×10⁹ kg |
| Moon radius | 200-800 m |

### Stations
- 60-75% of planets have stations
- 40% of moons have stations
- Each station has unique pricing
- Upgrade availability varies by station

## Missions

### Mission Types
1. **Delivery:** Land on target body (40-60% of missions)
2. **Survey:** Approach target within 400m (20-30%)
3. **Rescue:** Same as survey, urgent theming (10-20%)
4. **Explore:** Land and document (10-20%)

### Rewards
- Base: $40 + (distance/800) × difficulty
- Variance: ±20%
- Typical range: $80-200 per mission
- 3 active missions at any time

## Economy

### Starting Resources
- Fuel: 100 units
- Hull: 100 points
- Credits: $150

### Station Services
| Service | Base Price | Notes |
|---------|------------|-------|
| Fuel | $4-12/unit | Varies by station |
| Repair | $6-18/point | Varies by station |

### Upgrades
| Upgrade | Effect | Base Price | Max Level |
|---------|--------|------------|-----------|
| Engine | +35% thrust | $80-160 | 5 |
| Fuel Tank | +35% capacity | $80-160 | 5 |
| Hull Plating | +35% durability | $80-160 | 5 |
| RCS | +35% turn rate | $80-160 | 5 |
| Scanner | +50% range | $80-160 | 5 |

Price increases 50% per level owned.

### Selling
- Upgrades can be sold for 50% of purchase price
- Useful for emergency fuel/repairs

## Scoring

- Score = Total credits earned from missions
- High score saved to localStorage
- Score displayed on game over and main menu

## UI Layout

### Desktop (1920×1080)
- **Top left:** Flight info (speed, altitude, reference, target data)
- **Top center:** Current mission objective
- **Center:** Clear for gameplay
- **Bottom left:** Fuel/Hull bars
- **Bottom center:** Ship state (stabilizer, warp, engine power)
- **Bottom right:** Score, money, zoom level
- **Inset (bottom right):** Close-up ship view with velocity vector

### Mobile (Portrait)
- Same information hierarchy
- Touch controls occupy bottom 180px
- Larger touch targets (60-90px buttons)
- Safe area insets respected

## Visual Style

### Aesthetic
- Calm, retro-technical space style
- Dark blue-black background (#000912)
- Cyan accent color (#0ff) for UI
- Monospace font (Courier New)
- No unnecessary decoration

### Ship Rendering
- White triangular ship body
- Orange-yellow engine flame (gradient, size varies with power)
- Cyan RCS thruster puffs
- All thrusters visible in correct positions

### Celestial Bodies
- Circular with simple shading
- Stars have radial glow
- Planets may have atmosphere haze
- Optional planetary rings
- Orbit lines shown faintly
- Station markers above bodies with stations

## Technical Details

### Performance
- Fixed timestep: 1/60 second
- Variable rendering (requestAnimationFrame)
- Path prediction: 400 steps × 0.4s = 160 seconds ahead
- Runs at 30-240 FPS

### Responsive Design
- Canvas scales to fill viewport
- DPR-aware rendering for crisp display
- Touch controls auto-enable on touch devices

### Data Storage
- High score in localStorage (`escapeV_hs`)
- No other persistent data

## Design Decisions

### Why These Physics Values?
The gravitational constant and body masses are scaled so that:
- Orbits are fast enough to be visible (30-120 second periods)
- Escape burns are substantial but not excessive
- Gravity assists provide meaningful delta-v
- The star system fits in ~200km radius

### Why These Controls?
- Prograde/retrograde pointing is essential for orbital maneuvers
- Stabilizer prevents drift but allows skilled rotation control when off
- Time warp keeps travel interesting without tedium
- Smooth power buildup prevents sudden accelerations

### Why This Economy?
- Starting credits allow 1-2 missions worth of fuel margin
- Upgrade costs require multiple missions to afford
- Selling at 50% loss creates meaningful choices
- Variable station prices reward exploration

## Future Considerations

If expanding the game:
- Multiple star systems with interstellar travel
- Combat or hazard encounters
- Ship customization and classes
- Story campaign mode
- Multiplayer racing/missions
