import { Game } from "./game.js";
import { Renderer } from "./render.js";
import { AudioSystem } from "./audio.js";
import { UI } from "./ui.js";

let audio;
const game = new Game((type) => audio?.event(type));
const canvas = document.getElementById("game");
const renderer = new Renderer(canvas, game);
audio = new AudioSystem(game);
const ui = new UI(game, renderer, audio);
const keys = new Set(),
  touchPointers = new Map(),
  pinchPointers = new Map();
const input = { wheelDelta: 0 };
let pinchDistance = 0,
  lastTime = performance.now(),
  fps = 60,
  frames = 0,
  fpsClock = 0;

const keyActions = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "prograde",
  ArrowDown: "retrograde",
  Space: "thrust",
  KeyW: "warp",
  KeyV: "systemView",
  Minus: "zoomOut",
  Equal: "zoomIn",
  NumpadSubtract: "zoomOut",
  NumpadAdd: "zoomIn",
  KeyR: "target",
};
const CONTROL_KEYS = new Set([
  ...Object.keys(keyActions),
  "Tab",
  "KeyT",
  "KeyS",
  "Enter",
  "Escape",
]);

function clearInput() {
  keys.clear();
  touchPointers.clear();
  pinchPointers.clear();
  input.wheelDelta = 0;
  document
    .querySelectorAll(".touch-controls .pressed")
    .forEach((button) => button.classList.remove("pressed"));
}

function snapshot() {
  const active = (action) =>
    keys.has(action) || [...touchPointers.values()].includes(action);
  if (game.modal || !game.started)
    return {
      turn: 0,
      prograde: false,
      retrograde: false,
      thrust: false,
      warp: false,
      systemView: false,
      zoomOut: false,
      zoomIn: false,
      wheelDelta: 0,
    };
  return {
    turn: (active("left") ? 1 : 0) - (active("right") ? 1 : 0),
    targetAngle:
      active("target") && game.targetState()
        ? Math.atan2(
            game.targetState().y - game.ship.y,
            game.targetState().x - game.ship.x,
          )
        : null,
    prograde: active("prograde"),
    retrograde: active("retrograde"),
    thrust: active("thrust"),
    warp: active("warp"),
    systemView: active("systemView"),
    zoomOut: active("zoomOut"),
    zoomIn: active("zoomIn"),
    wheelDelta: input.wheelDelta,
  };
}

window.addEventListener(
  "keydown",
  (event) => {
    if (CONTROL_KEYS.has(event.code) || CONTROL_KEYS.has(event.key))
      event.preventDefault();
    if (!game.started || game.over) return;
    audio.unlock();
    if (event.code === "Escape" && !event.repeat) {
      game.modal = game.modal ? null : "pause";
      ui.syncModal(true);
      clearInput();
      return;
    }
    if (event.code === "Tab" && !event.repeat) {
      event.preventDefault();
      ui.command("next");
      if (game.modal === "map") {
        ui.mapTab = "contracts";
        ui.mapSelection = { kind: "mission", index: game.missionIndex };
        ui.syncMapButtons();
      }
      return;
    }
    if (game.modal) {
      if (event.code === "KeyT" && game.modal === "map" && !event.repeat) {
        game.modal = null;
        ui.syncModal(true);
        return;
      }
      if (event.code === "Enter" && game.modal === "station" && !event.repeat) {
        game.modal = null;
        ui.syncModal(true);
        return;
      }
      ui.handleMenuKey(event);
      return;
    }
    if (keyActions[event.code]) keys.add(keyActions[event.code]);
    if (!event.repeat && event.code === "KeyS") ui.command("stabilizer");
    if (!event.repeat && event.code === "KeyT") ui.command("map");
    if (!event.repeat && event.code === "Enter") ui.command("station");
  },
  { passive: false },
);
window.addEventListener(
  "keyup",
  (event) => {
    if (keyActions[event.code]) {
      keys.delete(keyActions[event.code]);
      event.preventDefault();
    }
  },
  { passive: false },
);
window.addEventListener("blur", clearInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    clearInput();
    if (game.started && !game.over) {
      game.modal = "pause";
      ui.syncModal(true);
    }
  }
  lastTime = performance.now();
});

// Every hold button owns its pointer; independent pointers allow thrust + steering + warp.
document.querySelectorAll(".touch-controls [data-action]").forEach((button) => {
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    audio.unlock();
    const action = button.dataset.action;
    if (button.dataset.hold) {
      touchPointers.set(event.pointerId, action);
      button.setPointerCapture(event.pointerId);
      button.classList.add("pressed");
    } else {
      button.classList.add("pressed");
      setTimeout(() => button.classList.remove("pressed"), 140);
      ui.command(action);
    }
  });
  const release = (event) => {
    const action = touchPointers.get(event.pointerId);
    if (!action) return;
    touchPointers.delete(event.pointerId);
    if (![...touchPointers.values()].includes(action))
      document
        .querySelectorAll(`[data-action="${action}"]`)
        .forEach((b) => b.classList.remove("pressed"));
  };
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("lostpointercapture", release);
});
canvas.addEventListener("contextmenu", (event) => event.preventDefault());
canvas.addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    input.wheelDelta += event.deltaY;
  },
  { passive: false },
);
canvas.addEventListener("pointerdown", (event) => {
  if (event.pointerType !== "touch") return;
  pinchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  canvas.setPointerCapture(event.pointerId);
  if (pinchPointers.size === 2) {
    const [a, b] = [...pinchPointers.values()];
    pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
  }
});
canvas.addEventListener("pointermove", (event) => {
  if (!pinchPointers.has(event.pointerId)) return;
  pinchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pinchPointers.size === 2) {
    const [a, b] = [...pinchPointers.values()],
      next = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDistance > 0 && next > 0)
      input.wheelDelta -= Math.log(next / pinchDistance) / 0.0012;
    pinchDistance = next;
  }
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
  canvas.addEventListener(type, (event) => {
    pinchPointers.delete(event.pointerId);
    pinchDistance = 0;
  });

function resize() {
  const coarse = matchMedia("(pointer: coarse)").matches || innerWidth <= 700;
  renderer.resize(innerWidth, innerHeight, devicePixelRatio, coarse);
}
window.addEventListener("resize", resize);
resize();

function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  const controls = snapshot();
  game.update(dt, controls);
  game.updateCamera(
    dt,
    controls,
    renderer.width,
    renderer.height,
    renderer.coarse,
  );
  renderer.draw();
  ui.update(controls);
  audio.update();
  frames++;
  fpsClock += dt;
  if (fpsClock >= 1) {
    fps = frames / fpsClock;
    frames = 0;
    fpsClock = 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Read-only-ish diagnostics are deliberately available for deterministic playtests.
window.__escapeV = {
  game,
  renderer,
  ui,
  input,
  keys,
  touchPointers,
  get fps() {
    return fps;
  },
};
