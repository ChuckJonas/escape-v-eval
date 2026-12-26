/**
 * Guidance and ship drawing on top of the world: the predicted path with time marks, the
 * secondary path around the reference body, target and impact marks, prograde markers, the
 * ship with its engine flame and RCS puffs, and the close-up inset.
 */

import { SIM, SHIP, UNIVERSE } from '../core/config.js';
import { fitText } from './text.js';

/** Colours for a predicted contact, by outcome. */
export const OUTCOME_COLOR = {
  safe: '#8fdc8a',
  rough: '#f2b84b',
  fatal: '#ff6a5c',
};

/** The words shown to the player: a rough touchdown is a risky one. */
export const OUTCOME_WORD = {
  safe: 'SAFE',
  rough: 'RISKY',
  fatal: 'FATAL',
};

const PATH_COLOR = 'rgba(111, 211, 230, 0.95)';
const REL_COLOR = 'rgba(181, 140, 255, 0.85)';

/** Predicted coast path in the solar-system frame, with a mark every 10 s (labelled each 30 s). */
export function drawPredicted(ctx, cam, game, font) {
  const p = game.predictor;
  const ship = game.ship;
  if (!p || p.n < 2 || ship.landed) return;
  const h = SIM.STEP;
  const k0 = p.start;

  ctx.lineWidth = 1.6;
  ctx.strokeStyle = PATH_COLOR;
  ctx.beginPath();
  for (let k = k0; k < p.n; k += 2) {
    const sx = cam.toScreenX(p.px[k]);
    const sy = cam.toScreenY(p.py[k]);
    if (k === k0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.stroke();

  // Time marks. Entry k is the ship's state (p.baseStep + k - ship.step) steps from now.
  let next = 10;
  ctx.font = font;
  for (let k = k0; k < p.n; k++) {
    const t = (p.baseStep + k - ship.step) * h;
    if (t < next) continue;
    const sx = cam.toScreenX(p.px[k]);
    const sy = cam.toScreenY(p.py[k]);
    const major = Math.round(next) % 30 === 0;
    ctx.fillStyle = PATH_COLOR;
    ctx.beginPath();
    ctx.arc(sx, sy, major ? 3 : 2, 0, Math.PI * 2);
    ctx.fill();
    if (major) {
      ctx.fillStyle = 'rgba(160, 230, 240, 0.9)';
      fitText(ctx, cam, `+${Math.round(next)}s`, sx + 6, sy + 12);
    }
    next += 10;
    if (next > 420) break;
  }
}

/** The predicted contact, if any, drawn as a mark with its time, speed and verdict. */
export function drawImpact(ctx, cam, game, font) {
  const impact = game.guide.impact;
  if (!impact || game.ship.landed) return;
  const sx = cam.toScreenX(impact.x);
  const sy = cam.toScreenY(impact.y);
  const color = OUTCOME_COLOR[impact.outcome] || OUTCOME_COLOR.fatal;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(sx - 7, sy - 7);
  ctx.lineTo(sx + 7, sy + 7);
  ctx.moveTo(sx + 7, sy - 7);
  ctx.lineTo(sx - 7, sy + 7);
  ctx.stroke();
  ctx.font = font;
  ctx.fillStyle = color;
  const verdict = OUTCOME_WORD[impact.outcome] || 'FATAL';
  fitText(ctx, cam, `${impact.body.name}  T+${impact.eta.toFixed(1)}s  ${impact.speed.toFixed(1)} km/s  ${verdict}`, sx + 10, sy - 10);
}

/** Secondary guidance: the predicted path relative to the reference body, drawn around it. */
export function drawRelative(ctx, cam, game, font) {
  const rel = game.guide.relPath;
  if (!rel || game.ship.landed) return;
  const state = game.flight.now;
  const o = 4 * rel.body;
  const cx = state[o];
  const cy = state[o + 1];
  ctx.lineWidth = 1.2;
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = REL_COLOR;
  ctx.beginPath();
  for (let i = 0; i < rel.x.length; i++) {
    const sx = cam.toScreenX(cx + rel.x[i]);
    const sy = cam.toScreenY(cy + rel.y[i]);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  const name = game.system.bodies[rel.body].name;
  const sx = cam.toScreenX(cx);
  const sy = cam.toScreenY(cy);
  const r = game.system.radius[rel.body] * cam.scale;
  ctx.font = font;
  ctx.fillStyle = REL_COLOR;
  const label = `relative to ${name}`;
  fitText(ctx, cam, label, sx - ctx.measureText(label).width / 2, sy + r + 16);
}

/** Target: a bracket on the target, or an arrow at the screen edge when it is off screen. */
export function drawTarget(ctx, cam, game, font) {
  const t = game.guide.target;
  if (!t) return;
  const sx = cam.toScreenX(t.x);
  const sy = cam.toScreenY(t.y);
  const margin = 34;
  const top = cam.topInset + margin;
  const bottom = cam.h - cam.bottomInset - margin;
  const inside = sx > margin && sx < cam.w - margin && sy > top && sy < bottom;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = 1.4;
  ctx.font = font;
  if (inside) {
    const r = 11;
    ctx.beginPath();
    for (const [ax, ay] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      ctx.moveTo(sx + ax * r, sy + ay * (r - 4));
      ctx.lineTo(sx + ax * r, sy + ay * r);
      ctx.lineTo(sx + ax * (r - 4), sy + ay * r);
    }
    ctx.stroke();
    fitText(ctx, cam, targetLabel(t), sx + r + 8, sy + 4);
    return;
  }
  // Arrow pinned to the edge of the clear area, pointing toward the target.
  const cx = cam.w / 2;
  const cy = (top + bottom) / 2;
  const dx = sx - cx;
  const dy = sy - cy;
  const k = Math.min(
    (cam.w / 2 - margin) / Math.max(Math.abs(dx), 1e-9),
    ((bottom - top) / 2) / Math.max(Math.abs(dy), 1e-9),
  );
  const ex = cx + dx * k;
  const ey = cy + dy * k;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  ctx.beginPath();
  ctx.moveTo(ex + ux * 10, ey + uy * 10);
  ctx.lineTo(ex - uy * 6, ey + ux * 6);
  ctx.lineTo(ex + uy * 6, ey - ux * 6);
  ctx.closePath();
  ctx.fill();
  const label = targetLabel(t);
  const tx = ex - ux * 14 - (ux < 0 ? 0 : ctx.measureText(label).width);
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(4, 6, 12, 0.85)';
  ctx.strokeText(label, tx, ey - uy * 14 + 4);
  ctx.fillText(label, tx, ey - uy * 14 + 4);
}

/** Closest approach of the predicted path to the target, drawn as a small ring. */
export function drawApproach(ctx, cam, game, font) {
  const a = game.guide.approach;
  if (!a || game.ship.landed) return;
  const sx = cam.toScreenX(a.x);
  const sy = cam.toScreenY(a.y);
  ctx.strokeStyle = 'rgba(200, 214, 232, 0.8)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(sx, sy, 5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.font = font;
  ctx.fillStyle = 'rgba(200, 214, 232, 0.8)';
  const above = game.guide.target && game.guide.target.index >= 0 ? ' above surface' : '';
  fitText(ctx, cam, `closest ${formatKm(a.surface)}${above} at +${a.t.toFixed(0)}s`, sx + 8, sy + 14);
}

/** Prograde (along the velocity) and retrograde markers, relative to the reference body. */
export function drawPrograde(ctx, cam, game) {
  const ship = game.ship;
  if (ship.landed || ship.dead) return;
  const state = game.flight.now;
  const ref = ship.ref >= 0 ? 4 * ship.ref : -1;
  const rvx = ship.vx - (ref >= 0 ? state[ref + 2] : 0);
  const rvy = ship.vy - (ref >= 0 ? state[ref + 3] : 0);
  const speed = Math.hypot(rvx, rvy);
  if (speed < 0.05) return;
  const sx = cam.toScreenX(ship.x);
  const sy = cam.toScreenY(ship.y);
  const ux = rvx / speed;
  const uy = -rvy / speed; // screen y points down
  const d = 46;
  const px = sx + ux * d;
  const py = sy + uy * d;
  ctx.strokeStyle = 'rgba(127, 224, 255, 0.85)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(px, py, 5, 0, Math.PI * 2);
  ctx.moveTo(px - 9, py);
  ctx.lineTo(px - 5, py);
  ctx.moveTo(px + 5, py);
  ctx.lineTo(px + 9, py);
  ctx.moveTo(px, py - 9);
  ctx.lineTo(px, py - 5);
  ctx.moveTo(px, py + 5);
  ctx.lineTo(px, py + 9);
  ctx.stroke();
  // Retrograde: a small cross on the opposite side.
  const rx = sx - ux * d;
  const ry = sy - uy * d;
  ctx.beginPath();
  ctx.moveTo(rx - 4, ry - 4);
  ctx.lineTo(rx + 4, ry + 4);
  ctx.moveTo(rx + 4, ry - 4);
  ctx.lineTo(rx - 4, ry + 4);
  ctx.stroke();
}

/**
 * The ship: hull, cockpit, engine flame, and RCS puffs at the nozzles that are firing.
 * Drawn at a size of at least VIEW.MIN_SHIP_PX so it never vanishes.
 * @param {number} lengthPx  drawn length of the ship, px
 */
export function drawShip(ctx, sx, sy, heading, lengthPx, ship, t, rcsMax = SHIP.BASE.rcsAlpha) {
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  // Ship-local point (u along the nose, v to the left) to screen.
  const P = (u, v) => [
    sx + (u * cosH - v * sinH) * lengthPx,
    sy - (u * sinH + v * cosH) * lengthPx,
  ];

  // Engine flame, behind the tail, length follows the power actually applied.
  const power = ship.thrustNow || 0;
  if (power > 0.01) {
    const flicker = 0.9 + 0.15 * Math.sin(t * 61) + 0.05 * Math.sin(t * 23);
    const len = (0.35 + 1.4 * power) * flicker;
    const [bx, by] = P(-0.46, 0);
    const [tx, ty] = P(-0.46 - len, 0);
    const [ax, ay] = P(-0.46, 0.07);
    const [cx2, cy2] = P(-0.46, -0.07);
    const g = ctx.createLinearGradient(bx, by, tx, ty);
    g.addColorStop(0, 'rgba(255, 250, 220, 0.95)');
    g.addColorStop(0.35, 'rgba(255, 170, 70, 0.8)');
    g.addColorStop(1, 'rgba(255, 90, 30, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(tx, ty);
    ctx.lineTo(cx2, cy2);
    ctx.closePath();
    ctx.fill();
  }

  // Hull: a slim arrow with swept wings. Nose along +u.
  const hull = [
    [0.5, 0],
    [0.18, 0.12],
    [-0.32, 0.26],
    [-0.46, 0.18],
    [-0.36, 0],
    [-0.46, -0.18],
    [-0.32, -0.26],
    [0.18, -0.12],
  ];
  ctx.beginPath();
  hull.forEach(([u, v], i) => {
    const [x, y] = P(u, v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.fillStyle = ship.dead ? '#664' : '#d9e2ee';
  ctx.fill();
  ctx.strokeStyle = '#6f84a0';
  ctx.lineWidth = Math.max(1, lengthPx * 0.04);
  ctx.stroke();

  // Cockpit.
  const [cx, cy] = P(0.2, 0);
  ctx.fillStyle = '#7fe0ff';
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(1.2, lengthPx * 0.07), 0, Math.PI * 2);
  ctx.fill();

  // RCS puffs, drawn over the hull so the ones at the nozzles are visible. Positive angular
  // acceleration is counter-clockwise (a left turn): the nose-right nozzle fires to the right,
  // pushing the nose left. Negative fires the other side. Size and brightness follow the firing
  // level (relative to the fitted gyro), so a nudge looks smaller than a full turn.
  const a = ship.alpha || 0;
  // A floor keeps any firing thruster readable: the puff never drops below 60% of its full strength.
  const firing = Math.min(1, Math.abs(a) / rcsMax);
  if (firing > 0.02) {
    // Exhaust direction in ship-local v (left is +v). A left turn (a > 0) fires the right-hand
    // nozzle, which exhausts to the right; the reaction pushes the nose left. A right turn is the reverse.
    const exhaust = a > 0 ? -1 : 1;
    for (let i = 0; i < 3; i++) {
      const age = (t * 5 + i / 3) % 1;
      const [px, py] = P(0.3 + 0.02 * i, exhaust * (0.5 + 0.5 * firing) * (0.12 + age * 0.18));
      // Puff size scales with the ship's drawn length, so it reads at every zoom (1.6 px at least).
      const r = Math.max(1.6, lengthPx * (0.07 + 0.08 * age) * (0.6 + 0.4 * firing));
      ctx.fillStyle = `rgba(200, 235, 255, ${(1 - 0.5 * age) * (0.6 + 0.4 * firing)})`;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Close-up inset in the top-right corner: the ship at a size it can be read at. */
export function drawInset(ctx, game, cam, rect, t) {
  const ship = game.ship;
  const { x, y, w, h } = rect;
  ctx.fillStyle = 'rgba(8, 12, 20, 0.86)';
  ctx.strokeStyle = 'rgba(120, 146, 180, 0.5)';
  ctx.lineWidth = 1;
  ctx.fillRect(x, y, w, h);
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  const len = w * 0.42;
  // Surface nearby: the reference body's disc at the inset's scale (km to pixels).
  if (ship.ref >= 0) {
    const world = game.flight.now;
    const o = 4 * ship.ref;
    const pxPerKm = len / SHIP.LENGTH;
    const cx = x + w / 2 + (world[o] - ship.x) * pxPerKm;
    const cy = y + h / 2 - (world[o + 1] - ship.y) * pxPerKm;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.beginPath();
    ctx.arc(cx, cy, game.system.radius[ship.ref] * pxPerKm, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(70, 92, 116, 0.35)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(170, 200, 230, 0.8)';
    ctx.stroke();
    ctx.restore();
  }
  drawShip(ctx, x + w / 2, y + h / 2, ship.heading, len, ship, t, game.stats().rcsAlpha);
  // Velocity arrow relative to the reference body (scaled, capped).
  const state = game.flight.now;
  const o = ship.ref >= 0 ? 4 * ship.ref : -1;
  const rvx = ship.vx - (o >= 0 ? state[o + 2] : 0);
  const rvy = ship.vy - (o >= 0 ? state[o + 3] : 0);
  const speed = Math.hypot(rvx, rvy);
  if (speed > 0.05 && !ship.landed) {
    const k = Math.min(w * 0.4, 14 * Math.log2(1 + speed));
    const ux = rvx / speed;
    const uy = -rvy / speed;
    const ax = x + w / 2 + ux * k;
    const ay = y + h / 2 + uy * k;
    ctx.strokeStyle = 'rgba(127, 224, 255, 0.8)';
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y + h / 2);
    ctx.lineTo(ax, ay);
    ctx.stroke();
  }
  ctx.font = '11px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillStyle = 'rgba(200, 214, 232, 0.75)';
  const magnification = Math.round((len / SHIP.LENGTH / cam.scale) * 10) / 10;
  ctx.fillText(`close-up  x${magnification}`, x + 8, y + h - 8);
}

/** A body's mass as a multiple of Earth's, from its gravitational parameter. */
export function formatMass(mu) {
  const m = mu / UNIVERSE.EARTH_MU;
  const shown = m >= 100 ? Math.round(m) : m >= 1 ? Math.round(m * 10) / 10 : Math.round(m * 1000) / 1000;
  return `${shown.toLocaleString('en-US')} × Earth`;
}

/** The target's name, its distance, and how fast the ship closes on it (or opens from it). */
function targetLabel(t) {
  const rate = `${t.closing >= 0 ? 'closing' : 'opening'} ${Math.abs(t.closing).toFixed(1)} km/s`;
  return `${t.label}  ${formatKm(t.dist)}  ${rate}`;
}

/**
 * Dashed ring at the reference body's sphere of influence: crossing it changes the reference,
 * so the player can see where that happens.
 */
export function drawSphere(ctx, cam, game, font) {
  const ship = game.ship;
  if (!ship || ship.landed || ship.ref <= 0) return;
  const sys = game.system;
  const state = game.flight.now;
  const o = 4 * ship.ref;
  const sx = cam.toScreenX(state[o]);
  const sy = cam.toScreenY(state[o + 1]);
  const r = sys.soi[ship.ref] * cam.scale;
  if (r < 8) return;
  ctx.save();
  ctx.setLineDash([6, 8]);
  ctx.strokeStyle = 'rgba(160, 200, 255, 0.3)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  ctx.font = font;
  ctx.fillStyle = 'rgba(190, 215, 245, 0.6)';
  const text = `sphere of influence · ${sys.bodies[ship.ref].name}`;
  fitText(ctx, cam, text, sx - ctx.measureText(text).width / 2, sy - r - 6);
}

/** Distance in km or Mkm, short form for labels. */
export function formatKm(km) {
  if (km >= 10000) return `${Math.round(km / 1000)}k km`;
  return `${Math.round(km).toLocaleString('en-US')} km`;
}
