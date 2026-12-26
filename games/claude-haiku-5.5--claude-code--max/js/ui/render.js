/**
 * Draws one frame of the game. Layers, back to front: background, orbits, debris belts, gates,
 * bodies, predicted path, secondary path, marks, ship, close-up inset. Reads the game and the
 * camera; changes neither.
 */

import { SHIP, VIEW } from '../core/config.js';
import { KIND } from '../sim/system.js';
import { makeStars, drawBackground, drawOrbits, drawBelts, drawGates, drawBody, drawLabel } from './world.js';
import {
  drawPredicted,
  drawImpact,
  drawRelative,
  drawTarget,
  drawApproach,
  drawPrograde,
  drawShip,
  drawInset,
  drawSphere,
} from './overlay.js';

export const FONT = '12px ui-monospace, Menlo, Consolas, monospace';
export const FONT_SMALL = '11px ui-monospace, Menlo, Consolas, monospace';

const INSET_MARGIN = 12;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 800;
    this.h = 600;
    this.dpr = 1;
    this.stars = makeStars(260);
  }

  /** Size the canvas for the window, at the device pixel ratio. */
  resize(cssW, cssH, dpr) {
    this.w = cssW;
    this.h = cssH;
    this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
  }

  /**
   * @param {import('../game/game.js').Game} game
   * @param {import('./camera.js').Camera} cam
   * @param {number} t  seconds, for flicker and puffs
   */
  draw(game, cam, t) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.textBaseline = 'alphabetic';
    drawBackground(ctx, this.stars, this.w, this.h);
    const system = game.system;
    const flight = game.flight;
    if (!system || !flight) return;

    const state = flight.now;
    drawOrbits(ctx, cam, system, state);
    drawBelts(ctx, cam, system);
    drawGates(ctx, cam, system, FONT_SMALL);
    this.drawBodies(ctx, cam, system, state);

    drawSphere(ctx, cam, game, FONT_SMALL);
    drawPredicted(ctx, cam, game, FONT_SMALL);
    drawRelative(ctx, cam, game, FONT_SMALL);
    drawApproach(ctx, cam, game, FONT_SMALL);
    drawImpact(ctx, cam, game, FONT_SMALL);
    drawTarget(ctx, cam, game, FONT);
    drawPrograde(ctx, cam, game);

    const ship = game.ship;
    const length = Math.max(SHIP.LENGTH * cam.scale, VIEW.MIN_SHIP_PX);
    drawShip(ctx, cam.toScreenX(ship.x), cam.toScreenY(ship.y), ship.heading, length, ship, t, game.stats().rcsAlpha);
    if (length < VIEW.INSET_SHIP_PX && !ship.landed) {
      // Top right. On narrow screens it sits below the full-width objective bar.
      const narrow = this.w < 600;
      const size = narrow ? 120 : 176;
      const y = narrow ? 74 : INSET_MARGIN;
      drawInset(ctx, game, cam, { x: this.w - size - INSET_MARGIN, y, w: size, h: size }, t);
    }
  }

  drawBodies(ctx, cam, system, state) {
    const sunX = state[0];
    const sunY = state[1];
    for (let i = 0; i < system.count; i++) {
      const b = system.bodies[i];
      const o = 4 * i;
      const sx = cam.toScreenX(state[o]);
      const sy = cam.toScreenY(state[o + 1]);
      const rPx = system.radius[i] * cam.scale;
      if (rPx < 0.6 && i > 0 && b.kind !== KIND.STATION && b.kind !== KIND.DERELICT) {
        // Too small to draw as a disc: a dot, so it still shows where it is.
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.arc(sx, sy, 1.2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      // Light comes from the star. Stations and wrecks are drawn as symbols, not lit discs.
      const dx = sunX - state[o];
      const dy = sunY - state[o + 1];
      const d = Math.hypot(dx, dy) || 1;
      drawBody(ctx, b, sx, sy, rPx, [dx / d, dy / d]);
      if (i > 0 && (rPx > 3 || b.kind === KIND.PLANET || b.kind === KIND.GASGIANT || b.kind === KIND.STATION)) {
        drawLabel(ctx, b.name, sx, sy, Math.max(rPx, 3), FONT_SMALL);
      }
    }
  }
}
