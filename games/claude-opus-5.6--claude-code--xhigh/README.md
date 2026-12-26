# Escape-V

A 2D space roguelike about gravity and undelivered mail. Fly a small rocket through an endless universe of moving worlds, and deliver what nobody else could.

**To play,** open `index.html` in a browser, or put that one file in any folder on a web server. It contains everything the game needs.

The game explains itself. `Esc` shows the controls. [DESIGN.md](DESIGN.md) describes the rules, the numbers, and the reasons for them.

## Development

Node.js 24 or newer is needed.

```
npm install      # once
npm run build    # writes index.html
npm run watch    # builds again after every change
npm run check    # type check
npm test         # flies the real simulation without a screen
```

`index.html` is generated. Change the files in `src` and build again.

## Where things are

| Folder | Content | Knows about |
|---|---|---|
| `src/core` | Math, random numbers, text formats | nothing |
| `src/universe` | Star systems, worlds, names, currents | core |
| `src/sim` | Gravity, ship, collisions, hazards, predicted paths | universe |
| `src/guidance` | Course plotter, landing, departures, autopilot | sim |
| `src/game` | Run, missions, money, modules, story, coach | guidance |
| `src/view` | Everything on the canvas, and the camera | game |
| `src/ui` | Instruments, menus, touch buttons (HTML) | game |
| `src/input`, `src/audio` | Keys and touch, sound and music | |
| `src/session.ts`, `src/main.ts` | Put it all together and run the clock | everything |

Good places to start:

- **The feel of the flight:** `src/sim/tuning.ts` and `BASE_STATS` in `src/sim/ship.ts`
- **A new module:** add an entry to `src/game/modules.ts`
- **A new kind of mission:** `src/game/missions.ts`
- **A new kind of star or world:** `src/universe/system-gen.ts`
- **Any text of the story:** `src/game/story.ts`
