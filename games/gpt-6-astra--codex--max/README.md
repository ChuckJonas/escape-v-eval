# Escape-V

A finished, static browser space roguelike. Start on Verdant, make a short burn toward Morrow, and follow the courier network into an endless outward frontier.

## Run

```sh
npm start
```

Open **http://localhost:5173**. The development server uses Node's standard library; no package installation is needed to play.

To deploy, upload **`index.html`**, **`styles.css`**, and **`src/`** together to any folder on a static web server. All paths are relative. There is no backend or build step. Use HTTP rather than opening the module-based entry point as a `file://` URL.

## Fly

Hold **Space** for about two seconds, then coast. **← / →** turn; **↑ / ↓** face along or against your local motion. **S** toggles the stabilizer. **T** opens destinations and the map, **Tab** cycles contracts, **Enter** opens a landed station, and **Esc** opens the complete manual and settings. Touch controls and pinch zoom are built in.

Read [DESIGN.md](DESIGN.md) for the finished mechanics, physics choices, generation, economy, and exact tuning.

## Verify

```sh
npm test
node tests/browser.mjs
```

The first command needs only Node. The browser suite additionally requires the running development server, Chrome, and Playwright. It finds a local Playwright installation or the globally supplied installation used in the build environment. `CHROME` and `GAME_URL` can override the browser executable and test URL. Screenshots are written to `artifacts/`.

The code is organized as native ES modules, with the predictor and live flight sharing the same physics. `window.escapeV` exposes the running simulation for inspection and deterministic browser tests.
