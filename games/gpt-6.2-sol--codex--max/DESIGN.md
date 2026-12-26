# Escape-V

Escape-V is a browser-based orbital flight roguelike about becoming a better pilot while making a living as a courier. The first trip is a short flight to a moving moon. Later trips cross planetary orbits, pass through radiation and debris, and lead into an endless chain of star systems.

Serve this folder with any static web server and open `index.html`. The entry point uses relative paths and works under a nested server URL. The game starts when the page loads. It uses plain JavaScript, Canvas 2D, and Web Audio. There is no runtime network dependency. A URL with `?seed=123456` can reproduce the opening run for testing.

## Run loop

1. Start docked at Kepler with 100 fuel, 100 hull, 180 credits, and the Iona relay on the chart. The pad is safe to wait on while the moon continues moving.
2. Lift off, build an intercept, coast, brake, and land. A successful contract deposits its credits immediately and selects the next primary objective.
3. Open the station to buy fuel and repairs. Outfitters sell equipment. Depots accept used equipment, so a stranded pilot can trade capability for supplies.
4. Take a more dangerous contract or make for the next sector. The navigation chart shows each destination and contract before the pilot chooses it.
5. Lose the ship at zero hull. The results panel shows score, best score, and completed contracts. Its new-run button only starts a run when activated.

Score is the sum of all mission and contract payouts on the current run. Starting cash, equipment resale, and spending have no effect on score. Best score is saved locally as soon as it is exceeded. Sound and dispatch-message preferences also persist. A new run starts with the stabilizer on and approach assist off.

## Controls and flight display

| Flight action | Keyboard | Touch |
| --- | --- | --- |
| Turn | Hold left or right arrow | Hold either large turn button |
| Point along or against travel | Hold up or down arrow | Hold PRO or RETRO |
| Main engine | Hold Space | Hold THRUST |
| Stabilizer | S | SAS |
| Time warp | Hold W | Hold Warp |
| Zoom | Hold minus or equals, or use the wheel | Pinch |
| Next mission target | Tab | Target |
| Navigation chart | T | Crosshair icon |
| Whole system view | Hold V | Hold orbit icon |
| Station while landed | Enter | Dock |
| Pause and controls help | Escape | Pause icon |
| Optional approach assist | A | Assist in the attitude inset |

The zoom readout is a button that restores automatic tracking. Flight controls help is also available from the desktop shortcut bar. Modal panels can be navigated with standard browser button focus and activation.

During flight, the camera fits the rocket and target as space allows. On a pad or when impact is near, it moves in to show the ship and surface. Zoom and camera movement ease smoothly. The camera stays upright. The chart pauses play for planning, and the held system view keeps simulation live.

Flight telemetry is at the upper left, the current objective is above the playfield, and ship condition is along the bottom. The attitude inset gives magnified heading, local travel direction, engine and RCS activity, and nearby ground. Bottom-edge controls support simultaneous touch holds. Dispatch messages can be dismissed or disabled. Port services and the mission sequence are usable without dialogue.

## Flight model

The simulation uses kilometers and simulation seconds with a fixed step of 1/96 s. Rendering interpolates the craft between steps. The moving ephemerides are circular, analytic orbits with angular rate derived from the parent’s gravitational parameter and orbit radius. A moon inherits its parent's position and velocity. Each body pulls on the ship with inverse-square acceleration. Gravity sums across the current sector and nearby sectors, with continuous smooth falloff for distant influences. Near a body, a Hill-radius blend corrects the difference between its prescribed orbital acceleration and the combined external pull at its center. This keeps local orbits stable while retaining external tidal variation and a smooth transition to interplanetary flight.

Ship motion and trajectory prediction call the same kick-drift-kick integrator. It samples the bodies at both ends of the step and sweeps the rocket against their moving surfaces. A settled ship follows its rotating pad and inherits the pad's linear and tangential velocity. Thrust releases it once the outward force exceeds the local inward acceleration. The takeoff starts just 65 m above the contact boundary and uses the same swept collision checks as the rest of the flight.

Touchdown cuts a held braking burn. The next press of the engine can launch from the pad.

Kepler is about 300 km in radius, with a gravitational parameter of 420,000 km³/s². Its surface pull is about 4.7 km/s² and escape speed about 53 km/s. Iona is about 80 km in radius, with a gravitational parameter around 11,900 km³/s². It orbits Kepler at about 1,010 km, completing an orbit in about 5 minutes and moving about 20 km/s relative to Kepler. The player can see this motion over a 15–25 second transfer. Circular speed and orbital stability come from the same model as encounters and gravity assists. Compact distances and high thrust keep the usual flight pace fast in real time.

Full engine power supplies 17.5 km/s². It takes about 0.69 s to build from idle to full power, and a full-power engine uses 1.78 fuel units per real second. The baseline tank holds about 56 seconds of full thrust. Left and right fire opposing RCS pairs at the nose and tail. Manual angular acceleration is 5.35 rad/s², capped at 2.75 rad/s. The stabilizer waits 125 ms after manual input and then brakes rotation. Prograde and retrograde use the same RCS and hold the chosen travel direction. Near the dominant planet or moon they reference that body’s motion. The inset labels the current frame.

Warp advances the physics clock by 3× while held. A real second of held input still provides the same commanded thrust impulse and RCS rotation. Gravity, the bodies, and hazards continue advancing at the warped simulation rate. The player can fly normal transfers entirely at 1×.

Approach assist is optional. It steers with RCS and fires the real engine to achieve a closing speed it can brake from. It climbs clear of the launch surface, can detour around intervening bodies, and turns upright near touchdown. Directional or engine input returns control to the player. The nozzle and RCS jets indicate the actual authority being used.

## Guidance

- The solid amber path is inertial in the system frame. It shows an unpowered flight forecast up to 50 simulation seconds, with marks at 5, 10, 20, and 35 seconds and a 50-second endpoint. When docked, it shows the pad's motion for 13 seconds. The forecast terminates on swept contact. A dashed connector can show the separation and time at the nearest predicted pass of the target.
- The dashed mint path is expressed in the frame of the strongest nearby gravitating body. The telemetry names that reference and highlights a change. A mint vector shows local travel, and the altitude readout identifies the nearest body.
- The target bracket gives range to the surface and signed closing speed. An edge arrow shows its bearing when it leaves the usable view. The chart displays mass for any selected body in units of Kepler's mass, `M₀`.
- The dotted launch bearing accounts for the launch pad's drift and the target’s movement. In flight, the director gives a lead cue, a coast-to-contact cue, or a braking and upright-attitude cue. This helps the player time a burn without chasing the target’s current dot.
- A contact marker follows the surface point where the forecast intersects. It shows contact time, relative speed, and safe, risky, or fatal status. An alert appears at 3.8 seconds or less when that body is within 650 km of the ship. Heat, ring debris, and radiation report hull damage while the ship is exposed.

## Touchdowns, hazards, and recovery

Landing speed is measured relative to the moving, rotating surface. Kepler and Iona allow safe touchdowns up to 16 km/s and 50° off upright. Other ports allow 12 km/s and 42°. Impacts at 44 km/s on the beginner bodies or 35 km/s elsewhere are fatal. An angle beyond 122° coupled with speed over 13 km/s is also fatal. Between safe and fatal, the contact does 12–95 hull damage according to speed and tilt. Forecasts also flag a contact as fatal if its expected damage would use the remaining hull.

Stellar heat, volcanic thermal flux, radiation, and ring or fractured-world debris occupy visible shells around bodies. They damage the hull continuously while in flight. The damage rate changes across each shell, with the highest exposure in the middle of debris belts and closer to the surface for heat and radiation. Landed pads shelter the craft. Hazards are properties of locations and remain the same when the player buys equipment.

Fuel reaching zero cuts thrust while the craft keeps moving under gravity. Once per run the pause panel can transfer a 16-unit emergency reserve when fuel falls below 18 units. A landed depot can issue 14 units once when fuel is below 12 and the wallet holds less than 24 credits. A stranded pilot can also abandon the ship from the pause menu, which ends the run and opens the results panel.

## Universe and difficulty

Each run rolls a fresh universe seed. Vesper preserves its familiar map silhouette and port names. Radii, orbital phases, several orbital sizes, and the systems beyond it vary. The first orbit pairs Kepler with Iona for an early moving-body encounter. Vesper also has the ocean world Pelagos, the hot mining world Cinder, and the ringed giant Sable with its moon Nacre.

Every frontier sector supplies a star, an outfitter colony, its survey moon, an inner hazardous world, and an outer giant with a moon. Most sectors include a fractured world. The types, palettes, orbital phases, facilities, belts, and hazard strengths vary with seed and distance. Sector centers are initially separated by 21,800 km, growing by 820 km per sector up to 37,600 km. Planetary orbital radii grow by up to 48%. Hazards strengthen with depth. Caps on orbital scale and planet gravity preserve workable launch times and stable low orbits. Longer crossings reward higher transfer speeds, fuel planning, and use of distant ports.

A passage marker identifies the frontier between neighboring star systems. A rocket crosses it in continuous space with its position and velocity intact. The simulation streams the sector and neighboring ephemerides as needed. Previously visited sectors stay tied to their seed for the run and can be revisited. The eastward chain has no final sector.

## Missions and economy

The primary path starts with **The Iona Relay** for 320 CR, **Return Signal** on Kepler for 370 CR, **The Cinder Sample** for 610 CR, and **Beyond the Beacon** for 480 CR. These teach a short transfer, a return or resupply, a hazard landing, and a longer sector crossing. Further sectors ask the player to register at an outfitter, land at a survey or hazardous depot, and cross onward. Their base rewards are 420, 490 or 740, and 480 CR. Each frontier primary adds `105 × sector index + round(125 × log₂(sector index + 1))` CR, with Vesper at index zero.

A pilot can take one side contract at a time from the navigation chart. **Silent Outpost** pays 480 CR for an outer moon landing, while **Ringbreak** pays 770 CR for a landing through the giant's hazard area. The Survey Receiver unlocks **Signal Skim**, worth 930 CR for passing within 105 km of the giant's surface and climbing back above 320 km. Each side payout adds 105 CR per sector index. Payment is available once per side contract per sector. Tab or Target cycles the primary objective, active side contract, and offers for preview. Selecting a destination in the chart can temporarily replace the tracked mission target. Reaching that destination returns tracking to the primary contract.

Fuel costs 2 CR per unit in Vesper, with location uplifts for hazardous ports and some outer sectors. Repairs cost 4 CR per hull point, or 5 CR at a hazardous port. The station buys as much as the ship needs and the wallet can afford in one action. Outfitters sell the following equipment. Every port buys it back at 65% of purchase cost rounded down.

| Equipment | Cost | Effect |
| --- | ---: | --- |
| Vector Nozzle | 420 CR | 27% more thrust with 15% higher fuel consumption while burning |
| Drop Tank | 320 CR | Raises capacity from 100 to 140 fuel units |
| Flux Tiles | 390 CR | Cuts heat, radiation, and debris damage by 55% |
| Soft-Landing Gear | 290 CR | Adds 7 km/s and 12° to the safe landing envelope and raises the fatal speed limit by 8 km/s |
| Survey Receiver | 360 CR | Extends the coast forecast to 74 seconds and unlocks Signal Skim |

The closest contracts let pilots spend their first payout on endurance, safer landings, or maintenance. The nozzle makes departure and braking faster, the drop tank supports longer burns, and the tiles and receiver reward hazardous exploration. Equipment changes the rocket's capabilities while each destination keeps its original difficulty.

## Implementation and art

`js/flight.js` owns the orbital model, vehicle, and progression. `js/render.js` draws the world, forecast, chart, and attitude inset. `js/main.js` handles the fixed-step clock, input, menus, audio, and local preferences. `style.css` adapts the console to desktop and portrait touch layouts. Canvas resolution follows display density. In-game sound consists of responsive engine and RCS noise and short event cues.

Chrome playthroughs covered a keyboard-only flight and touchdown at 1920 × 1080 and a touch playthrough at 390 × 844 with a 3× pixel ratio. Flight checks covered 320 launches from different sides of moving bodies, exact coast forecast samples, stable low orbits, sector crossings, and equivalent simulation results at 30, 60, 144, and 240 fps.

The three raster assets were made with the built-in image generation tool and optimized to WebP for deployment.

<details>
<summary>Planet and starfield artwork paths and prompts</summary>

**`assets/kepler.webp`**

```text
Use case: stylized-concept. Production game sprite, one full pristine terrestrial planet disk (a fictional Kepler), orthographic and perfectly round, centered and large with roughly 5 percent padding on all four edges. Truly transparent background; no stars, no ring, no shadow outside the disk, no text. Sophisticated realistic NASA orbit photograph and retro aerospace cover art: top-right illumination reveals rich jade-teal seas, frost-turquoise at the limb, marble-like copper, ochre and champagne rocky continents, textured windblown cream cloud streaks, and fine grain. The southwest quarter shades gradually into deep navy, but the shadow still shows detail; the north and east are bright and dramatically detailed. An exceptionally thin cool turquoise atmosphere defines the silhouette, with minimal outward glow. It should feel like a living alien world, subdued natural colors, high relief and high contrast with a subtle film look, with a clean circular edge for compositing on a dark game stage.
```

**`assets/iona.webp`**

```text
Use case: stylized-concept. One full pristine smaller rocky ice moon disk for a realistic spaceflight 2D game. True transparent background, no stars, no object outside the disk. Perfectly circular orthographic sphere, centered, disk nearly fills square with about 5 percent padding. Top-right illumination. Finely detailed rugged pockmarks, layered dusty lilac slate ice and graphite, hints of desaturated mauve and frosted pearl on the brightest north-east edge, and a visible but shadowed southwest area. Strong directional grazing light, subdued colors, intricate photographic geology. A clean, sharp disk silhouette. No rings, no lettering, no interface, no framing elements.
```

**`assets/deep-field.webp`**

```text
Use case: stylized-concept. A landscape 3:2 edge-to-edge deep space background for an elegant retro-technical spacecraft dashboard. It is a very dark, refined navy-black sky, mostly open dark negative space, seen in a long exposure astronomy image with hundreds of tiny fine sharp stars in varying brightness and just a few tiny four-point bright scintillations. Subtle feathered diagonal swaths of distant dusty cobalt, deep petrol teal and a trace of slate violet near the center-right, a whisper of dark rust dust near the far-left edge. Very low-key tonal contrast, deep clear blacks across the bottom and top, no bold milky way stripe, no planets, no sun, no foreground, no horizon, no shapes, no text. The frame should look like a realistic dark starfield texture that will sit behind fine line orbital trajectories, with a mysterious indigo glow and lovely fine detail that withstands a large screen.
```

</details>
