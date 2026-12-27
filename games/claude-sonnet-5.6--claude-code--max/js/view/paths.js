// The predicted paths.
//
// Primary: the coasting path through the system, measured from its centre,
// with time marks and the moment it comes closest to the target.
// Secondary: the same path as seen from the nearest world (or a derelict being
// approached), with its low and high points.

import { closestApproach } from '../sim/predict.js';
import { SHIP_RADIUS } from '../sim/physics.js';
import { orbitElements } from '../sim/orbit.js';
import { EphemerisCache } from '../world/system.js';
import { fmtDistance, fmtTime } from '../core/format.js';
import { C, circle, alpha } from './theme.js';
import { labels, PRIORITY } from './labels.js';

const MARK_STEPS = [5, 10, 20, 30, 60, 120, 300];

export class Paths {
  constructor() {
    this.cache = null;
    this.key = '';
    this.closest = null;
    this.point = {};
  }

  draw(ctx, camera, game, state) {
    if (game.ship.mode !== 'flying' || game.trajectory.n < 2) return;
    this.drawRelative(ctx, camera, game, state);
    this.drawPrimary(ctx, camera, game, state);
    this.drawMeeting(ctx, camera, game, state);
  }

  /** Strokes the samples after `from`, starting at the ship. Returns pixels drawn. */
  trace(ctx, camera, traj, state, pointAt, until = Infinity) {
    let lastX = camera.sx(state.x);
    let lastY = camera.sy(state.y);
    let length = 0;
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    for (let i = traj.indexAt(state.t) + 1; i < traj.n && traj.t[i] <= until; i++) {
      const p = pointAt(i);
      const x = camera.sx(p.x);
      const y = camera.sy(p.y);
      const step = Math.abs(x - lastX) + Math.abs(y - lastY);
      if (step < 3 && i < traj.n - 1) continue;
      ctx.lineTo(x, y);
      length += Math.hypot(x - lastX, y - lastY);
      lastX = x;
      lastY = y;
    }
    ctx.stroke();
    return length;
  }

  drawPrimary(ctx, camera, game, state) {
    const traj = game.trajectory;
    ctx.strokeStyle = alpha(C.cyan, 0.8);
    ctx.lineWidth = 1.6;
    ctx.lineJoin = 'round';
    const point = this.point;
    const length = this.trace(ctx, camera, traj, state, (i) => {
      point.x = traj.x[i];
      point.y = traj.y[i];
      return point;
    });

    const total = traj.endTime - state.t;
    if (total <= 0) return;
    const perSecond = length / total;
    const step = MARK_STEPS.find((s) => s * perSecond >= 75) ?? 0;
    if (!step) return;
    const p = {};
    for (let k = 1; k <= 8 && k * step < total; k++) {
      traj.positionAt(state.t + k * step, p);
      const x = camera.sx(p.x);
      const y = camera.sy(p.y);
      if (x < 0 || y < 0 || x > camera.w || y > camera.h) continue;
      ctx.fillStyle = C.cyan;
      circle(ctx, x, y, 2.6);
      ctx.fill();
      const text = `+${fmtTime(k * step).replace('.0', '')}`;
      labels.add(PRIORITY.mark, [{ text, color: alpha(C.cyan, 0.85), size: 10 }], [{ x: x + 6, y: y - 7, align: 'left' }, { x: x - 6, y: y + 7, align: 'right' }], false, `mark:${k}`);
    }
  }

  /** Where the path and the target meet: the planet "will be here" when we are. */
  drawMeeting(ctx, camera, game, state) {
    const target = game.resolveTarget();
    if (!target) return;
    const traj = game.trajectory;
    if (target.kind === 'system') {
      if (!target.unreachable) this.drawRingCrossing(ctx, camera, game, state);
      return;
    }
    const key = `${traj.t[0]}:${game.targetKey()}`;
    if (key !== this.key) {
      this.key = key;
      if (!this.cache || this.cache.system !== game.system) this.cache = new EphemerisCache(game.system);
      this.closest = closestApproach(traj, (t, out) => game.targetState(target, t, out, this.cache), traj.t[0]);
    }
    const c = this.closest;
    if (!c || c.t < state.t + 2) return;
    const body = target.body;
    const solid = target.kind === 'body' || target.kind === 'surface';
    // A path that hits the target has its own impact marker.
    if (solid) {
      const eph = this.cache.at(c.t);
      const cx = eph.x[body.index];
      const cy = eph.y[body.index];
      if (Math.hypot(c.x - cx, c.y - cy) < body.radius + SHIP_RADIUS + 1) return;
      const px = camera.sx(cx);
      const py = camera.sy(cy);
      const R = Math.max(body.radius * camera.zoom, 6);
      if (R < camera.h) {
        ctx.strokeStyle = alpha(C.amber, 0.45);
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 5]);
        circle(ctx, px, py, R);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    const x = camera.sx(c.x);
    const y = camera.sy(c.y);
    const tx = camera.sx(c.tx);
    const ty = camera.sy(c.ty);
    if (Math.hypot(tx - x, ty - y) > 10) {
      ctx.strokeStyle = alpha(C.amber, 0.6);
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = C.amber;
      circle(ctx, tx, ty, 2.5);
      ctx.fill();
    }
    ctx.strokeStyle = C.amber;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x - 4, y - 4);
    ctx.lineTo(x + 4, y + 4);
    ctx.moveTo(x + 4, y - 4);
    ctx.lineTo(x - 4, y + 4);
    ctx.stroke();
    const gap = solid ? Math.hypot(c.x - c.tx, c.y - c.ty) : c.dist;
    if (x > 0 && x < camera.w && y > 0 && y < camera.h) {
      const text = `closest ${fmtDistance(gap)} in ${fmtTime(c.t - state.t)}`;
      const spots = [
        { x: x + 8, y: y + 10, align: 'left' },
        { x: x - 8, y: y + 10, align: 'right' },
        { x: x + 8, y: y - 10, align: 'left' },
      ];
      labels.add(PRIORITY.meeting, [{ text, color: C.amber, size: 11 }], spots, false, 'meeting');
    }
  }

  drawRingCrossing(ctx, camera, game, state) {
    const traj = game.trajectory;
    const radius = game.system.jumpRadius;
    if (Math.hypot(state.x, state.y) >= radius) return;
    for (let i = traj.indexAt(state.t); i < traj.n; i++) {
      if (Math.hypot(traj.x[i], traj.y[i]) < radius) continue;
      const x = camera.sx(traj.x[i]);
      const y = camera.sy(traj.y[i]);
      ctx.strokeStyle = C.amber;
      ctx.lineWidth = 2;
      circle(ctx, x, y, 6);
      ctx.stroke();
      const text = `jump ring in ${fmtTime(traj.t[i] - state.t)}`;
      labels.add(PRIORITY.meeting, [{ text, color: C.amber, size: 11 }], [{ x: x + 10, y, align: 'left' }, { x: x - 10, y, align: 'right' }], false, 'ring');
      return;
    }
  }

  drawRelative(ctx, camera, game, state) {
    const traj = game.trajectory;
    const body = game.system.bodies[traj.origin];
    const target = game.resolveTarget();
    if (target && ['object', 'station', 'tail'].includes(target.kind) && this.drawAgainstTarget(ctx, camera, game, state, target)) return;
    if (!body.mu || body.kind === 'star') return;
    const eph = state.eph;
    const bx = eph.x[body.index];
    const by = eph.y[body.index];
    const m = game.ship.motion;
    // One turn of an orbit is enough; more would only smear.
    let until = Infinity;
    if (m.ref === body.index) {
      const o = orbitElements(body.mu, m.x, m.y, m.vx, m.vy);
      if (Number.isFinite(o.period) && o.apoapsis < body.soi) until = state.t + o.period * 1.02;
    }
    let end = traj.indexAt(state.t);
    while (end < traj.n - 1 && traj.ref[end + 1] === body.index && traj.t[end + 1] <= until) end++;
    if (end <= traj.indexAt(state.t) + 1) return;

    ctx.strokeStyle = alpha(C.violet, 0.9);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([7, 4]);
    const point = this.point;
    this.trace(
      ctx,
      camera,
      traj,
      state,
      (i) => {
        point.x = bx + traj.rx[i];
        point.y = by + traj.ry[i];
        return point;
      },
      traj.t[end],
    );
    ctx.setLineDash([]);

    // Low and high points of the path around this world.
    const first = traj.indexAt(state.t);
    let low = first;
    let high = first;
    const radius = (i) => Math.hypot(traj.rx[i], traj.ry[i]);
    for (let i = first; i <= end; i++) {
      if (radius(i) < radius(low)) low = i;
      if (radius(i) > radius(high)) high = i;
    }
    const mark = (i, name) => {
      if (i <= first + 2 || i >= end - 2) return;
      const x = camera.sx(bx + traj.rx[i]);
      const y = camera.sy(by + traj.ry[i]);
      ctx.fillStyle = C.violet;
      circle(ctx, x, y, 3);
      ctx.fill();
      const text = `${name} ${fmtDistance(radius(i) - body.radius - SHIP_RADIUS)}`;
      const dy = name === 'Lo' ? 9 : -9;
      labels.add(PRIORITY.mark, [{ text, color: C.violet, size: 10 }], [{ x: x + 6, y: y + dy, align: 'left' }, { x: x - 6, y: y + dy, align: 'right' }], false, name);
    };
    if (!traj.impact) mark(low, 'Lo');
    mark(high, 'Hi');
  }

  /** The path as a nearby derelict or station sees it, for rendezvous. */
  drawAgainstTarget(ctx, camera, game, state, target) {
    const eph = state.eph;
    const i = target.bodyIndex;
    const nx = eph.x[i];
    const ny = eph.y[i];
    if (Math.hypot(state.x - nx, state.y - ny) > 700) return false;
    if (!this.cache || this.cache.system !== game.system) this.cache = new EphemerisCache(game.system);
    const traj = game.trajectory;
    const point = this.point;
    ctx.strokeStyle = alpha(C.violet, 0.9);
    ctx.lineWidth = 1.4;
    ctx.setLineDash([7, 4]);
    this.trace(
      ctx,
      camera,
      traj,
      state,
      (k) => {
        const sky = this.cache.at(traj.t[k]);
        point.x = traj.x[k] - sky.x[i] + nx;
        point.y = traj.y[k] - sky.y[i] + ny;
        return point;
      },
      state.t + 30,
    );
    ctx.setLineDash([]);
    return true;
  }
}
