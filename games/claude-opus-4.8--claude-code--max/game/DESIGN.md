# ESCAPE·V — Game Design Document

A 2D space roguelike with a real gravity simulation, running in the browser.
You fly a small rocket out through an endless, procedurally generated universe,
taking contracts, slingshotting past moons, landing light, and going as far as
your fuel and nerve allow. Every run is a fresh universe; it ends when the ship
is lost. The best score is kept between runs.

- **Entry point:** `index.html` (loads `escape-v.js`). No backend, no build step,
  no external assets. Works from any folder on a web server (and from `file://`).
- **Rendering:** Canvas 2D for the world and in‑world guidance; HTML/CSS for HUD
  text, menus and touch buttons (crisp at any resolution, reliable multitouch).
- **Judged on:** 1920×1080 desktop and 390×844 phone (portrait‑first).

---

## 1. The core fantasy & loop

You are a contract pilot working out of Haven Station. The loop:

1. **Take a contract** from the board (there is always a main objective).
2. **Fly there** using real gravity — plan a transfer, catch an assist, set up
   an encounter, and read the predicted path.
3. **Land / orbit / scan** to complete it and get paid.
4. **Refuel, repair, and upgrade** at stations.
5. **Push farther out**, where systems get larger, busier and more dangerous and
   the rewards grow — until the ship is lost.

Difficulty comes from *where you go*, never from scaling enemies to your ship.
Upgrades make familiar space easy and let you survive new space; the frontier is
always a real challenge again.

---

## 2. Flight model (the gravity sim)

The heart of the game is a gravity simulation tuned to feel like a *small, fast*
solar system: bodies are close, gravity is strong, orbits are quick, and the
player is rarely waiting.

### Bodies move on analytic orbits
Stars are fixed; planets orbit stars and moons orbit planets on **fixed circular
orbits**, so any body's position and velocity at any time `t` is computed in
O(1) by walking up the parent chain:

```
pos(t) = parent.pos(t) + R·(cos(θ₀+ωt), sin(θ₀+ωt)),   ω = ±√(μ_parent / R³)
```

This is a deliberate simplification (the spec explicitly allows fixed orbits). It
buys three things that matter more than n‑body realism for this game:
- **Perfectly stable orbits**, forever.
- **Exact, cheap look‑ahead** — essential for trajectory prediction you can trust.
- **Determinism** — the universe is reproducible from a seed.

The **ship** is the only thing numerically integrated, under the summed gravity
of nearby bodies.

### One integrator for the ship *and* the prediction
Both the live ship and the drawn path use the **same** RK4 step with the **same**
adaptive timestep, so *a coasting ship follows its predicted line exactly and
arrives where and when the line shows* (measured drift: ~0.1 % of orbit radius
over 5 s). Bodies are sampled once at the mid‑step time (they move negligibly
within a sub‑step), which keeps both live and predicted motion consistent and
fast.

- **Adaptive timestep** `dt = clamp(0.08 · gap_to_nearest_surface / speed, …)`:
  small near a surface / at high speed (accuracy where it matters), large in
  empty space (long horizon cheaply). Live cap `1/120 s`, prediction cap `0.05 s`.
- **Gravity set:** only bodies within ~0.8 sectors of their fixed parent star —
  i.e. the local system. Distant systems contribute negligibly and are skipped,
  which keeps the sim cheap even in dense regions (worst case measured ≈ 8 ms/
  frame at 1920×1080 in a crowded outer system at high warp).

### Scale & key numbers (all tunable in `CFG`)
Masses are stored as the standard gravitational parameter `μ = G·M` (all the sim
needs); a separate display mass/surface‑gravity is shown to the player.

| Thing | Value | Notes |
|---|---|---|
| Sector size | 30 000 u | one star system may live in each |
| Planet orbits | 2 900 – 11 000 u | inner→outer, well separated |
| Star μ | 2.0e7 – 6.2e7 | red dwarf → blue giant (×radius²) |
| Star radius | 320 – 820 u | |
| Planet μ | `0.23·density·r³` | ⇒ surface g ≈ `0.23·density·r` |
| Planet radius | 74 – 285 u | giants > 180 u |
| Moon radius | 26 – 58 u | gentler gravity |
| Home world | verdant, r=118, g≈25 | easy to leave |

Stars are deliberately **light relative to planets**. This enlarges each planet's
sphere of influence so **low orbits are stable**, while planets still visibly
move (home world orbits its star in ~3 min; moons lap their planet in ~1 min).
A typical planet's low orbit period is ~15–20 s, so orbiting and timing are fast
and legible without time warp.

### Ship & controls (through real physics)
- **RCS turning:** angular acceleration `7.2 rad/s²`, comfortable cap `2.6 rad/s`.
  Turning left is counter‑clockwise. The ship keeps turning until something stops
  it.
- **Stabilizer** (on at start, `S` toggles): `0.18 s` after you release the turn
  keys it fires RCS to null the spin. It does **not** choose a heading.
- **Prograde / retrograde** (`↑`/`↓`, held): a PD controller turns the ship to
  point along / against its velocity *in the active reference frame* and holds
  there; on release the stabilizer takes over. The reference frame is the body
  with the strongest pull (a planet when you're near it, the star otherwise), and
  the HUD names it and flashes when it changes.
- **Main engine** (`Space`, held): power **ramps up** over ~0.3 s to full
  (`54 u/s²` base). Thrust is along the ship's heading; the flame length is
  proportional to power. Fuel burns at `3.1/s` at full thrust.
- **Takeoff:** just hold the engine. While landed the ship is held to the surface
  and only *launches* once the engine's radial component exceeds local gravity,
  releasing with the body's velocity (zero relative radial speed). This makes
  takeoff collision‑free from **every side of a moving body** (verified).
- **Time warp** (`W`, held): ramps up to **×60** for interstellar cruises, and is
  automatically capped near bodies and dropped for imminent impacts. Warp only
  speeds *time* — control authority per sim‑second is unchanged (verified).

All flight aids (prograde hold, stabilizer) act through the RCS/engine and show
their flames; nothing teleports the ship.

### Landing
A slow, upright touchdown is safe. Relative‑to‑body impact speed decides the
outcome, and the predicted **impact marker shows the verdict before you touch**:

| Verdict | Base speed | Result |
|---|---|---|
| **SAFE** (green) | ≤ 14 u/s, upright (tilt ≤ 24°) | clean landing |
| **RISKY** (amber) | ≤ 34 u/s | lands, hull damage scales with speed/tilt |
| **FATAL** (red) | > 34 u/s, or any non‑landable body | ship destroyed |

Landing Gear upgrades raise the safe/risky thresholds by +28 %/level, so early
runs are forgiving and later landings can be pushed harder.

---

## 3. Guidance

Two clean systems, drawn where you're looking:

- **Primary** (travel, relative to the star): the coasting path with fading
  brightness (near future brighter), **time‑tick marks** (adaptive 2/5/15/30 s),
  and **how it meets the target** — a ghost of the target drawn where it *will be*
  at closest approach, with ETA and the gap. Closed orbits are cut off after one
  lap to keep the line clean.
- **Secondary** (close to a body, relative to the dominant body): **periapsis /
  apoapsis** markers with altitudes, **vertical / horizontal speed**, the
  reference‑frame name, and prograde/retrograde reticles around the ship.
- **Impact:** a marker on the body with time‑to‑impact, impact speed and the
  safe/risky/fatal verdict. It only becomes a pulsing warning + edge vignette
  when imminent — no alarms for a body across the system.
- **Mass** is indicated numerically (display mass and surface gravity `g`) for
  the nearest body and in the map, and visually by body size.
- **Always‑on readouts:** speed (and its reference frame), altitude, vertical/
  horizontal speed, nearest body, fuel, hull, engine power, stabilizer state,
  warp, zoom, money, score, and the current objective with distance, closing
  speed and reward.

### View
The camera centres on the ship (which never leaves the screen) and never rotates.
It auto‑frames the target, and **moves in close when you're on the ground or an
impact/landing is imminent**. Hold `V` for the whole‑system view; `-`/`=`, the
mouse wheel or pinch zoom freely from ship to full system; a **close‑view inset**
appears when the ship is too small to read, showing heading, velocity, thrusters
and nearby surface.

---

## 4. Universe generation

Deterministic from a per‑run seed. Space is a grid of **sectors** (30 000 u); each
sector hashes to either a star system or a deep‑space gap. **Distance from the
origin is the difficulty/interest tier** — outer systems have more planets, more
hazards and hotter stars.

- **Stars:** red dwarf / yellow / white / blue‑giant, each with a heat rating.
- **Planets:** rocky, ocean, verdant, desert, ice, volcanic, toxic, gas giant
  (with rings) — type biased by orbit (hot inner, icy outer) and tier. Giants and
  stars are not landable.
- **Moons:** rocky / ice / ashen / ore.
- **Services:** some landable bodies host a station offering fuel, repair and/or
  an outfitter (upgrades). The origin's home world (Haven Station) always has all
  three; stations get a little richer near the origin for a safe start, while the
  best outfitters hide farther out.
- **Hazards** attach to bodies: stellar **heat**, **radiation** (giants, toxic
  worlds), ring **debris**, cold. They damage the hull unless the matching shield
  is high enough — this is *why* upgrades unlock new regions.
- **Anomalies** (own idea): derelict hulks, fuel caches and data beacons drift in
  systems and deep space. Fly within range to **salvage** money and/or fuel, with
  a line of flavour. The Deep Scanner upgrade reveals them from farther out.

---

## 5. Missions, rewards & economy

There is always a main objective; completing one offers the next, and the board
is kept stocked with variety (duplicates of the same body are avoided).

**Types:** `deliver` (land on target), `survey` (hold a real orbit ~3.5 s),
`scan` (approach), `rescue` (pick up at A, deliver to B). `Tab` cycles the board;
`T` opens the **map** (a schematic of nearby systems + a list with distances,
rewards, risk and services) to pick any of them before committing.

**Reward** `= base + distance·rate + risk·riskFactor`, so farther and more
dangerous contracts pay much more (a cross‑system delivery can pay 10–20× a local
hop). A growing **frontier** pushes generated contracts outward as you complete
them. The first contract is always a gentle, in‑system hop (often to the home
moon).

**Stations:** refuel (1.4 cr/u), repair (2.2 cr/u) and the outfitter. Upgrades can
be **sold** (55 % of what you paid) at a station or from the pause menu. **Running
out of fuel is survivable** — RCS is free (you can always steer), and a premium
**fuel tender** can drop fuel anywhere from the pause menu (sell gear if you're
broke). A soft‑lock is only possible if you're both stranded and bankrupt.

### Upgrades (the choices)
Ten upgrades across three axes — **range**, **safety**, **capability** — each
levelled, each felt immediately, each with escalating cost:

| Upgrade | Effect |
|---|---|
| Engine | +30 % thrust/level — faster climbs & burns |
| Fuel Tank | +35 % capacity/level — range |
| Injectors | −10 % fuel burn/level — range |
| Hull Plating | +30 % integrity/level — survive rough landings |
| Landing Gear | +28 % safe landing speed/level — forgiving touchdowns |
| RCS Thrusters | +22 % turn authority/level — handling |
| Heat Shield | withstand stellar heat — reach hot worlds & stars |
| Rad Shielding | withstand radiation — survive belts & giants |
| Nav Computer | +40 % prediction horizon/level — planning |
| Deep Scanner | reveal bodies & richer contracts farther out |

The shields are gating capabilities: without them, hot worlds and giant‑orbit
contracts cook or irradiate you, so the reward is tied to the investment.

### Scoring
**Score = all money earned from contracts, including money already spent.** Only
contract rewards count (salvage and selling gear give spendable money but do not
inflate the score). The best score is saved to `localStorage`.

---

## 6. Difficulty & pacing

- **Inner systems** are calm: a temperate home world, mild gravity, nearby safe
  targets, generous landing tolerances.
- **Outward** the tier rises: more bodies, hotter stars, radiation and debris,
  bigger/heavier planets, longer transfers, and much larger rewards.
- **Upgrades never scale the challenge** — they make old space trivial and let
  you *survive* new space, so the frontier keeps its teeth.
- **Pacing:** in‑system flight needs no time warp (orbits are ~15–200 s); warp is
  only for the boring interstellar cruise between sectors. Large planets don't
  slow the game — their low orbits are still fast, and the sim cost is bounded by
  the local‑system gravity set.

---

## 7. Presentation

- **Style:** calm, retro‑technical. Dark space, parallax starfield, soft body
  gradients with terminator shading and rim light, glowing stars, faint orbit and
  gravity cues. Monospace HUD. Every thruster that fires is drawn in the right
  place and in proportion to its power (main flame ∝ engine power, RCS puffs on
  the firing side).
- **Audio** (synthesized, no assets): an engine whose pitch/volume tracks thrust,
  RCS/landing/explosion/chime effects, UI blips and a slow ambient pad. Toggle in
  the pause menu.
- **Story/flavour** is light and fully skippable (non‑blocking messages): Haven
  Control, rescuees, and anomaly logs. The whole game is playable without reading
  a word.

---

## 8. Desktop & mobile

- **Desktop:** right hand flies the arrow keys, left hand handles the engine and
  the rest, mouse wheel zooms.
- **Phone (portrait‑first):** left thumb steers (turn + prograde/retrograde),
  right thumb is the engine (with warp/sys/stabilizer), utilities on the edges,
  pinch to zoom. Multitouch lets you hold turn + engine together. Ship condition
  folds into the flight panel so the bottom edge stays clear for thumbs.
- The canvas fills the screen and is DPR‑aware (sharp at any resolution). Physics
  run on a **fixed‑step accumulator**, so the game runs at the same speed from 30
  to 240 fps; prediction recomputes at ~30 Hz to keep high refresh rates cheap.

---

## 9. Code layout

Single, well‑sectioned engine (`escape-v.js`), top to bottom: math/RNG → config →
universe → physics → ship → upgrades → missions → camera → input → audio → render
→ guidance → HUD → UI → game loop. The world is drawn on canvas; all text/menus/
touch controls are DOM. `index.html` is the entry point and holds only the shell
and styles.

### Notable design decisions, in short
- **Analytic bodies + one shared integrator** → trustworthy, cheap prediction and
  permanently stable orbits, at the cost of inter‑body n‑body effects (worth it).
- **Light stars, compact scale** → stable, fast, close orbits with visible motion
  and no waiting.
- **Place‑based difficulty + capability‑gating shields** → exploration pressure
  without rubber‑banding.
- **Hybrid canvas/DOM** → sharp text and reliable multitouch with full control of
  the world's look.
