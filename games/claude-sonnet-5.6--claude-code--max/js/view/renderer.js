// Puts a frame together: sky, system, paths, ship, then guidance on top.

import { ease } from '../core/math.js';
import { Camera, TITLE_STRIP } from './camera.js';
import { Sky } from './sky.js';
import { drawStructures } from './structures.js';
import { drawBodies, drawBodyLabels } from './bodies.js';
import { Paths } from './paths.js';
import { drawShip } from './shipview.js';
import { drawInset } from './inset.js';
import { Effects, drawTow, drawJump, drawHazardTint } from './effects.js';
import { drawTarget, drawOtherMissions, drawImpact, drawVelocity, drawCue, drawTouchdown, drawReferenceFlash, shipRadius } from './markers.js';
import { C, label, setTextScale } from './theme.js';
import { labels } from './labels.js';

/** Below this many pixels for the whole ship, it is drawn as an arrowhead. */
const SHIP_PIXELS = 17;
const JUMP_SECONDS = 3.2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.camera = new Camera();
    this.sky = new Sky();
    this.paths = new Paths();
    this.effects = new Effects();
    this.state = {};
    this.time = 0;
    this.dpr = 1;
    this.layout = null;
    this.flash = null;
    this.lastRef = null;
  }

  /** Sizes the backing store to the device's pixels. */
  resize(layout) {
    this.layout = layout;
    const { width, height } = layout;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.camera.resize(width, height, layout.insets, layout.inset);
    setTextScale(width >= 1500 && height >= 850 ? 1.15 : 1);
  }

  /** Forget everything tied to the previous run or system. */
  reset() {
    this.camera.auto();
    this.camera.snap = true;
    this.effects.clear();
    this.flash = null;
    this.lastRef = null;
  }

  render(dt, game, { showSystem = false, showKeys = false, guidance = true } = {}) {
    const { ctx, camera } = this;
    this.time += dt;
    const time = this.time;
    const state = game.renderState(this.state);
    camera.update(dt, game, state, showSystem);
    this.effects.update(dt);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    labels.begin(camera.w);
    for (const box of this.layout.insets.blocks ?? []) labels.reserve(box.x, box.y, box.width, box.height);
    if (game.ship.mode !== 'dead') {
      const r = shipRadius(camera.zoom) + 4;
      labels.reserve(camera.sx(state.x) - r, camera.sy(state.y) - r, 2 * r, 2 * r);
    }

    this.sky.draw(ctx, camera, game.systemId, this.dpr);
    drawStructures(ctx, camera, game, state.eph);
    drawBodies(ctx, camera, game, state.eph, time);
    drawBodyLabels(ctx, camera, game, state, this.layout.compact);
    if (guidance) {
      drawOtherMissions(ctx, camera, game, state);
      this.paths.draw(ctx, camera, game, state);
    }
    this.effects.draw(ctx, camera, state);
    const alive = game.status === 'playing';
    if (alive) {
      drawTow(ctx, camera, game, state, time);
      this.drawOwnShip(game, state);
    }
    if (guidance && alive) {
      this.trackReference(dt, game, state);
      drawTarget(ctx, camera, game, state, time);
      drawImpact(ctx, camera, game, state, time);
      // The system view is for planning: leave out the close-quarters aids.
      if (camera.systemBlend < 0.5) {
        drawReferenceFlash(ctx, camera, game, state, this.flash);
        drawVelocity(ctx, camera, game, state);
        drawCue(ctx, camera, game, state, time, showKeys);
        drawTouchdown(ctx, camera, game, state);
      } else this.drawViewBadge(game);
      // Whenever the ship is too small to read, show it up close.
      if (camera.zoom * 13 < SHIP_PIXELS) {
        const box = this.insetAt(dt);
        labels.reserve(box.x - box.r, box.y - box.r, 2 * box.r, 2 * box.r + 16);
        drawInset(ctx, game, state, box, time);
      }
    }
    labels.flush(ctx);
    drawHazardTint(ctx, camera, game.hazard, time);
    if (this.effects.flash > 0) {
      ctx.fillStyle = `rgba(255, 220, 180, ${this.effects.flash * 0.7})`;
      ctx.fillRect(0, 0, camera.w, camera.h);
    }
    if (game.status === 'jumping') drawJump(ctx, camera, 1 - game.statusTimer / JUMP_SECONDS);
    else if (this.effects.arrival > 0) {
      ctx.fillStyle = `rgba(220, 235, 255, ${this.effects.arrival})`;
      ctx.fillRect(0, 0, camera.w, camera.h);
    }
  }

  drawOwnShip(game, state) {
    const { ctx, camera } = this;
    const ship = game.ship;
    const x = camera.sx(state.x);
    const y = camera.sy(state.y);
    const look = { power: ship.power, rcs: ship.rcs, levels: game.levels, booster: ship.booster > 0, time: this.time };
    if (camera.zoom * 13 >= SHIP_PIXELS) {
      drawShip(ctx, x, y, state.angle, camera.zoom, look);
      return;
    }
    // Too small for detail: a bright arrowhead, and a stub of flame.
    const r = shipRadius(camera.zoom);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-state.angle);
    if (ship.power > 0) {
      ctx.strokeStyle = C.amber;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-r * 0.55, 0);
      ctx.lineTo(-r * (0.8 + ship.power), 0);
      ctx.stroke();
    }
    ctx.fillStyle = C.white;
    ctx.strokeStyle = C.bg;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(-r * 0.75, -r * 0.62);
    ctx.lineTo(-r * 0.35, 0);
    ctx.lineTo(-r * 0.75, r * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /** Flags the moment guidance starts measuring from another world. */
  trackReference(dt, game, state) {
    const ref = game.ship.motion.ref;
    if (this.lastRef !== null && ref !== this.lastRef) {
      // Flash the world being entered, or the one being left.
      const body = game.system.bodies[ref];
      this.flash = { index: body.kind === 'star' ? this.lastRef : ref, age: 0 };
    }
    this.lastRef = ref;
    if (this.flash) this.flash.age += dt;
  }

  /** The close view glides when the panels around it change size. */
  insetAt(dt) {
    const goal = this.layout.inset;
    const box = this.insetPos;
    if (!box || box.r !== goal.r || Math.hypot(box.x - goal.x, box.y - goal.y) > 200) this.insetPos = { ...goal };
    else {
      const k = ease(6, dt);
      box.x += (goal.x - box.x) * k;
      box.y += (goal.y - box.y) * k;
    }
    return this.insetPos;
  }

  /** Names the system view, in the strip above the chart. */
  drawViewBadge(game) {
    const { ctx, camera } = this;
    const y = camera.chartArea().y0 - TITLE_STRIP / 2;
    labels.reserve(camera.w / 2 - 110, y - 11, 220, 22);
    label(ctx, `${game.system.name.toUpperCase()} SYSTEM`, camera.w / 2, y, C.dim, 'center', 13, 700);
  }
}
