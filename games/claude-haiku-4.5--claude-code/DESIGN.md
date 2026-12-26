# Escape-V - Game Design Document

## Overview

Escape-V is a 2D space roguelike that combines arcade-style flight mechanics with realistic orbital physics. The player pilots a small ship through a procedurally generated infinite universe, completing missions, collecting resources, and upgrading their vessel. Each run ends when the ship is destroyed.

## Core Gameplay Loop

1. **Explore**: The player flies through a procedurally generated universe
2. **Target and Navigate**: Select a mission or destination and plot a course
3. **Land**: Approach a planet or station and land to refuel, repair, and buy upgrades
4. **Upgrade**: Purchase ship improvements to extend capabilities
5. **Repeat**: New missions lead to new destinations, expanding the game world

## Flight Model

### Physics Engine

The flight physics is a simplified orbital mechanics simulation designed for arcade gameplay:

- **Gravity Calculation**: Inverse-square law gravitational pull from all celestial bodies
- **Orbital Mechanics**: Ships can achieve stable orbits around planets and moons
- **Realistic Feel**: Gravity has real weight and shapes the flight path, but values are tuned for playability
- **Collision Detection**: Ships take damage on impact with bodies; collision speed determines damage

### Ship Control

**Rotation (RCS Thrusters)**
- Left/Right arrow keys rotate the ship
- Rotation continues until dampened or stopped by player input
- Stabilizer auto-dampens rotation when no input is detected

**Acceleration**
- Up/Down arrow keys point prograde (direction of travel) or retrograde (opposite)
- Main engine thrust is applied with the Space key (hold to build power)
- Engine power ramps up gradually; fuel is consumed based on thrust

**Advanced Controls**
- **Stabilizer** (S key): Toggles automatic rotation dampening. Useful for precise maneuvering
- **Time Warp** (W key): Speeds up time for long transit between distant bodies
- **Prograde/Retrograde** (↑/↓): Auto-rotates to face velocity vector or opposite

### Movement Physics

- Ships have continuous velocity and acceleration
- Gravity pulls the ship toward all nearby bodies
- The closest or most massive body dominates the trajectory
- Path prediction shows the trajectory for the next 50 simulation steps
- Landing requires smooth approach (< 50 m/s) for safe touchdown

## Universe Generation

### Procedural Generation

The universe is **infinite and procedurally generated** using seeded random number generation:

- **Sectors**: The universe is divided into sectors on an XY grid
- **Star Systems**: Each sector contains 1-3 procedurally generated star systems
- **Deterministic**: The same sector always generates the same systems (reproducible universe)
- **Lazy Loading**: Systems are only generated when the player approaches them

### Star System Structure

Each star system contains:
- **Primary Star**: A single main star (red dwarf, yellow dwarf, or blue giant)
- **Planets**: 2-5 planets in orbit around the star
- **Moons**: 0-3 moons around each planet
- **Stations**: Some planets/moons have habitable landing zones

### Celestial Body Properties

Bodies vary by type and are generated with realistic orbital mechanics:

- **Stars**: Massive, provide gravity and navigation anchors
- **Planets**: Habitable worlds with varying atmospheres and gravity
- **Moons**: Smaller bodies orbiting planets
- **Orbits**: Each body has realistic orbital parameters (semi-major axis, eccentricity, orbital period)

## Gameplay Mechanics

### Missions

Missions drive exploration and reward the player for reaching distant locations:

- **Mission Types**:
  - Cargo Delivery: Transport goods between planets
  - Rescue: Reach a stranded location quickly
  - Exploration: Reach unexplored systems for research bonuses

- **Rewards**: Cash (money) for mission completion based on difficulty and distance
- **Mission Chain**: One mission leads to the next; always have a goal
- **Tab Key**: Cycle through available missions at current location
- **Map (T key)**: View all available missions and their locations

### Landing and Docking

Landing requires careful approach:

- **Target Selection**: Only planets/moons with stations can be landed on
- **Safe Landing Speed**: < 50 m/s impact speed = safe landing with no damage
- **Hard Landing**: 50-150 m/s = moderate hull damage
- **Crash**: > 150 m/s or no station = ship destroyed

### Resources

**Fuel**
- Limited resource that restricts range
- Used by main engine thrust (more thrust = more fuel burned per second)
- Can be refueled at any planet with a station
- Refueling is instant but costs money
- Running out of fuel does not immediately end the run

**Hull**
- Represents ship integrity (0-100%)
- Damaged by collisions and hard landings
- Regenerates slowly over time (passive repair)
- Can be fully repaired at stations
- Ship destroyed when hull reaches 0%

**Money (Score)**
- Earned from mission completion
- Used to buy fuel, repairs, and upgrades
- Accumulates across the run
- Final score = total money earned (even if spent)

### Ship Upgrades

Upgrades enhance ship capabilities and are permanent for the current run:

1. **Engine Boost** (500 money)
   - Increases main engine thrust by 25%
   - Allows faster acceleration and reaching higher orbits

2. **Larger Fuel Tank** (300 money)
   - Increases fuel capacity by 50%
   - Extends range significantly

3. **Armor Plating** (400 money)
   - Increases hull capacity by 30%
   - Allows more punishment before destruction

4. **Better RCS** (250 money)
   - Increases rotation speed by 20%
   - Improves maneuverability for tight approaches

## Guidance Systems

### Primary Guidance (Solar System View)

When far from planets, the HUD shows:
- Current velocity and speed
- Altitude above nearest body
- Predicted trajectory 50 steps ahead
- Time marks on trajectory showing progress
- Target distance and closing speed
- Target name and status

### Secondary Guidance (Close Approach)

When near a landing body:
- Altitude above surface
- Descent rate
- Safe landing indicator (green = safe approach)
- Surface features and landing zones
- Orbital mechanics relative to the body

### Trajectory Prediction

The trajectory line shows:
- Current path assuming coasting (no thrust)
- Gravity influence from all bodies
- Impact points and collision warnings
- 50-step lookahead for planning

## User Interface

### HUD Layout

**Top Left**: Flight status
- Fuel / Capacity
- Hull / Max
- Current Speed
- Altitude above target

**Top Center**: Target information
- Target name
- Distance to target
- Closing speed (approach velocity)

**Top Right**: Score

**Bottom Left**: Ship status
- Stabilizer state
- Autopilot state (if implemented)

**Center**: Main game view (space and bodies)

**Bottom**: Input help and state information

### Screens

- **Flight**: Main gameplay view with physics simulation
- **Map**: System/mission map with selectable targets
- **Landed**: Station interface for refueling, repairs, and upgrades
- **Paused**: Pause menu with settings and restart option
- **Gameover**: Final score and return to main menu

## Difficulty and Progression

### Difficulty Increases With Distance

- **Near Sol (Sector 0,0)**: Easy systems with small gravity wells, forgiving landing
- **Middle Regions**: Moderate difficulty, more complex gravity interactions
- **Far Regions**: Difficult systems with tight approaches and dangerous orbits

### Scaling

- Difficulty does not scale with ship upgrades
- Early systems remain easy even with a fully upgraded ship
- Challenge comes from reaching further, more dangerous regions

## Visual Style

- **Retro-Technical**: Simple vector graphics inspired by classical computer graphics
- **Minimalist**: Essential information only; clean HUD
- **Calming Colors**: Dark space background with pastel body colors
- **Visible Physics**: Thruster flames show engine and RCS firing in proportion to power

## Technical Implementation

### Architecture

**Core Systems**:
- Physics Engine: Gravity, collision, trajectory prediction
- Universe Generator: Seeded procedural generation with caching
- Game State: Mission tracking, ship status, progression
- Input Manager: Keyboard and touch input abstraction
- Renderer: Canvas-based 2D rendering with camera system

### Key Numbers

| Parameter | Value | Rationale |
|-----------|-------|-----------|
| Gravity Scale | 1.0 (arcade) | Scaled down for playability |
| Initial Fuel | 1000 units | Enough for ~20 seconds of thrust |
| Initial Hull | 100% | Fully repaired at game start |
| Engine Thrust | 500 m/s² | Moderate acceleration |
| RCS Torque | 2.0 rad/s² | Responsive rotation |
| Landing Speed | < 50 m/s | Forgiving for new players |
| Time Warp | 10x | Speed up long transits |
| Trajectory Steps | 50 | Lookahead for planning |
| Sector Size | 1000 units | Contains 1-3 systems |
| Zoom Ranges | 1e-11 to 1e-9 | From close to system-wide view |

## Gameplay Goals

**For New Players**:
- Learn basic flight (rotation, acceleration, landing)
- Complete first few missions near starting system
- Understand fuel and repair mechanics

**For Experienced Players**:
- Master orbital mechanics (gravity assists, Hohmann transfers)
- Plan efficient routes through distant systems
- Maximize score by completing difficult missions
- Reach the edge of the generated universe

## Future Expansion Ideas

- NPC traders and rival pilots
- Combat (laser weapons, shields)
- Scientific discoveries (black holes, nebulae)
- Persistent universe (shared with other players)
- Story campaign with narrative missions
- Multiple ship types with different characteristics
- Asteroid mining and resource gathering
- Station building and orbital infrastructure

## Controls Reference

| Action | Keyboard | Gameplay |
|--------|----------|----------|
| Rotate Ship | ← → | Use RCS thrusters |
| Point Prograde | ↑ | Auto-align with velocity |
| Point Retrograde | ↓ | Auto-align opposite to velocity |
| Main Engine | Space | Thrust (hold to power up) |
| Stabilizer Toggle | S | Auto-dampen rotation |
| Time Warp | W | Speed up time (hold) |
| Next Mission | Tab | Cycle through targets |
| Mission Map | T | View system map |
| View System | V | Show full star system (hold) |
| Land | Enter | Attempt landing (if in range) |
| Pause | Esc | Pause and settings |

## Polish and Feel

**Audio**: Subtle engine sounds, landing feedback, mission success chime
**Screen Shake**: Subtle shake on impact or hard landing
**Particle Effects**: Engine flames scale with thrust; landing dust
**Smooth Camera**: Camera follows ship smoothly, zooms to show target
**Responsive Input**: Input feels snappy; lag-free response to controls

## Balance Notes

- Early game is forgiving to teach mechanics
- Difficulty increases gradually as player ventures outward
- Upgrades provide incremental improvements, not game-breaking power
- Running out of fuel strands the ship but doesn't end run
- Hull damage is permanent until repaired; encourages careful flying
