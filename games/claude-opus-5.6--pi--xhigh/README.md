# Escape-V

A 2D space roguelike for the browser. You fly a small rocket through an endless
universe, by real gravity, to deliver one very old letter.

**Play:** open `index.html`, from any folder on a web server or straight from
the disk. It is one file with everything inside, and needs no network.

- [DESIGN.md](DESIGN.md) describes the game: rules, numbers, and reasons.
- The controls are in the game, under `Esc` → Controls.
- `index.html#seed=123` always starts in the same universe.

## Work on it

`index.html` is built from `src/`. Do not edit it by hand.

```sh
npm install
npm run build          # writes index.html
npm run watch          # the same, on every change
npm run check          # types, tests, and build
npm run test:browser   # flies the first mission in Chrome, on two screen sizes
npm run bot -- 1 5 20 -v            # plays 5 runs of 20 minutes without a screen
npm run bot -- 1 5 20 -v --novice   # the same with a clumsy pilot and no autopilot
```

Node 22.18 or newer runs the TypeScript tests directly.

## Where things are

| Folder | What it does | Knows about |
|---|---|---|
| `src/core` | Maths, random numbers, text formats, events | nothing |
| `src/sim` | Bodies, orbits, gravity, the ship, one physics step, predicted paths | `core` |
| `src/gen` | Star systems, worlds, names, all from a seed | `sim` |
| `src/nav` | Guidance: courses, encounters, what a good pilot would do now | `sim`, reads `game` |
| `src/game` | A run: missions, money, parts, hazards, story | everything above |
| `src/render` | The canvas: world, ship, guidance, camera | reads `game` and `nav` |
| `src/ui` | The page: panels, menus, input, the frame loop | everything |
| `src/audio` | Sound and music, made on the spot | nothing |

Some rules keep the code honest:

- **One physics step.** `Stepper.step` in `src/sim/motion.ts` moves the real ship
  and every prediction. A new force goes there, and the paths know it at once.
- **The game does not know the screen.** `src/game` announces what happens
  through `game.events`. The tests and the bot play without a browser.
- **The guidance is the autopilot.** `Director` decides what a good pilot would
  do. The needle shows it, and the autopilot flies it, so the bot tests both.
- **Screen angles.** World y points down, as on the canvas. A growing angle is a
  turn to the right.
