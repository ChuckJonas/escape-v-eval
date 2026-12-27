// Guidance drawn over the world: the target, the impact point, the direction
// of travel, the navigation computer's arrow and the touchdown readout.

import { TAU, wrapAngle, clamp } from '../core/math.js';
import { fmtDistance, fmtSpeed, fmtTime, fmtLightYears } from '../core/format.js';
import { impactReport, touchdownReadout } from '../game/readouts.js';
import { C, circle, alpha, font, scaled } from './theme.js';
import { labels, PRIORITY } from './labels.js';

/** On-screen size of the ship, for keeping markers clear of it. */
export const shipRadius = (zoom) => Math.max(zoom * 7, 9);

const GRADE_COLOUR = { safe: C.green, rough: C.yellow, fatal: C.red };
const GRADE_WORD = { safe: 'SAFE', rough: 'RISKY', fatal: 'FATAL' };

export function drawTarget(ctx, camera, game, state, time) {
  const target = game.resolveTarget();
  if (!target) return;
  const p = game.targetState(target, state.t, {}, game.viewCache);
  const dx = p.x - state.x;
  const dy = p.y - state.y;
  const d = Math.hypot(dx, dy);
  const approach = (v) => `${v > -0.5 ? 'closing' : 'opening'} ${fmtSpeed(Math.abs(v))}`;
  let detail; // lines under the name: how far, and how fast we are getting there
  if (target.kind === 'system') {
    const r = Math.hypot(state.x, state.y) || 1;
    const ring = game.system.jumpRadius - r;
    const ly = game.galaxy.distance(game.systemId, target.to);
    const outward = (state.x * state.vx + state.y * state.vy) / r;
    detail = target.unreachable
      ? [`${fmtLightYears(ly)} · out of range`]
      : [`${fmtLightYears(ly)} · ${ring > 0 ? `ring ${fmtDistance(ring)}` : 'past ring'}`, approach(outward)];
  } else {
    const closing = ((state.vx - p.vx) * dx + (state.vy - p.vy) * dy) / (d || 1);
    detail = [`${fmtDistance(d)} · ${approach(closing)}`];
  }
  drawBeaconZone(ctx, camera, game, state, target);
  // Standing on it: nothing to point at.
  if (game.ship.mode === 'landed' && game.landedBody === target.body && d < 80) return;

  const x = camera.sx(p.x);
  const y = camera.sy(p.y);
  const size = target.kind === 'body' ? Math.max(target.body.radius * camera.zoom + 6, 12) : 12;
  const { x0, y0, x1, y1 } = camera.safe;
  if (camera.visible(x, y)) {
    if (size < camera.h * 0.4) {
      brackets(ctx, x, y, size, C.amber);
      // Other text keeps off the corner marks.
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) labels.reserve(x + sx * size - 5, y + sy * size - 5, 10, 10);
    }
    // In the system view things are packed tight: name the target beside it,
    // on the side away from the star.
    if (camera.systemBlend > 0.5) {
      const side = x >= camera.sx(0) ? 1 : -1;
      const fits = side > 0 ? x + size + 130 < camera.w : x - size - 130 > 0;
      const dir = fits ? side : -side;
      const align = dir > 0 ? 'left' : 'right';
      const spot = (side) => ({ x: x + side * (size + 6), y: y - 8, align: side > 0 ? 'left' : 'right' });
      nameTarget(target, detail, [
        { x: x + dir * (size + 6), y: y - 8, align },
        spot(-dir),
        { x, y: y + size + 14, align: 'center' },
        { x, y: y - size - 44, align: 'center' },
      ]);
      return;
    }
    const reach = Math.min(size, camera.h * 0.4);
    const lx = clamp(x, x0 + 90, x1 - 90);
    // Above the target, the name sits high enough for every line under it to
    // clear the corner marks.
    const above = y - reach - 8 - scaled(13) / 2 - detail.length * (scaled(11) + 2);
    const spots = [
      { x: lx, y: above, align: 'center' },
      { x: lx, y: y + reach + 14, align: 'center' },
      { x: x + reach + 8, y: y - 8, align: 'left' },
      { x: x - reach - 8, y: y - 8, align: 'right' },
      { x: lx, y: y + reach + 48, align: 'center' },
      { x: lx, y: y + reach + 84, align: 'center' },
      { x: lx, y: above - 36, align: 'center' },
      { x: lx, y: above - 72, align: 'center' },
    ];
    if (spots[0].y < y0) spots.shift();
    nameTarget(target, detail, spots);
    return;
  }
  // Off screen: an arrow on the edge of the clear area.
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const a = Math.atan2(y - cy, x - cx);
  const scale = Math.min((x1 - x0) / 2 / Math.abs(Math.cos(a) || 1e-6), (y1 - y0) / 2 / Math.abs(Math.sin(a) || 1e-6));
  const ex = cx + Math.cos(a) * scale;
  const ey = cy + Math.sin(a) * scale;
  ctx.save();
  ctx.translate(ex, ey);
  ctx.rotate(a);
  ctx.fillStyle = C.amber;
  ctx.globalAlpha = 0.8 + 0.2 * Math.sin(time * 4);
  ctx.beginPath();
  ctx.moveTo(8, 0);
  ctx.lineTo(-7, -8);
  ctx.lineTo(-3, 0);
  ctx.lineTo(-7, 8);
  ctx.fill();
  ctx.restore();
  const align = Math.cos(a) > 0.4 ? 'right' : Math.cos(a) < -0.4 ? 'left' : 'center';
  const tx = clamp(ex - Math.cos(a) * 18, x0 + 4, x1 - 4);
  const ty = clamp(ey - Math.sin(a) * 26, y0 + 8, y1 - 22);
  nameTarget(target, detail, [0, -34, 34, 68, 102, 136].map((dy) => ({ x: tx, y: ty + dy, align })));
}

function nameTarget(target, detail, spots) {
  const lines = [{ text: target.name, color: C.amber, size: 13, weight: 700 }, ...detail.map((text) => ({ text, color: C.ink, size: 11 }))];
  labels.add(PRIORITY.target, lines, spots, true, 'target');
}

/** The stretch of ground that counts for a beacon or a pad. */
function drawBeaconZone(ctx, camera, game, state, target) {
  if (target.kind !== 'surface' || target.need) return;
  const mission = game.target?.type === 'mission' ? game.missions.get(game.target.id) : null;
  const stage = mission?.stages[mission.stage];
  const reach = stage?.near ?? (stage?.pad ? 90 : 0);
  const body = target.body;
  const R = body.radius * camera.zoom;
  if (!reach || R < 30 || R > 3e4) return;
  const half = Math.min(reach / body.radius, Math.PI);
  ctx.strokeStyle = alpha(stage.near ? C.amber : C.green, 0.8);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(camera.sx(state.eph.x[body.index]), camera.sy(state.eph.y[body.index]), R + 2, -target.angle - half, -target.angle + half);
  ctx.stroke();
}

function brackets(ctx, x, y, r, colour) {
  const k = Math.min(r * 0.5, 9);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    ctx.moveTo(x + sx * r, y + sy * (r - k));
    ctx.lineTo(x + sx * r, y + sy * r);
    ctx.lineTo(x + sx * (r - k), y + sy * r);
  }
  ctx.stroke();
}

/** Small diamonds for the other missions on the list. */
export function drawOtherMissions(ctx, camera, game, state) {
  for (const mission of game.missions.active) {
    if (game.target?.type === 'mission' && game.target.id === mission.id) continue;
    const spec = game.missions.stageTarget(mission);
    if (spec.system !== game.systemId || !spec.body) continue;
    const body = game.system.body(spec.body);
    if (!body || body.removed) continue;
    const x = camera.sx(state.eph.x[body.index] + (spec.angle != null ? Math.cos(spec.angle) * body.radius : 0));
    const y = camera.sy(state.eph.y[body.index] + (spec.angle != null ? Math.sin(spec.angle) * body.radius : 0));
    if (x < 0 || y < 0 || x > camera.w || y > camera.h) continue;
    ctx.strokeStyle = alpha(C.amber, 0.65);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y - 6);
    ctx.lineTo(x + 6, y);
    ctx.lineTo(x, y + 6);
    ctx.lineTo(x - 6, y);
    ctx.closePath();
    ctx.stroke();
  }
}

/** The point of impact on whatever the path runs into. */
export function drawImpact(ctx, camera, game, state, time) {
  const report = impactReport(game);
  if (!report) return;
  const { hit, grade, speed, imminent } = report;
  // The point rides on the body, which is still on its way there.
  const x = camera.sx(state.eph.x[hit.body] + hit.relX);
  const y = camera.sy(state.eph.y[hit.body] + hit.relY);
  if (x < -40 || y < -40 || x > camera.w + 40 || y > camera.h + 40) return;
  const colour = GRADE_COLOUR[grade];
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 6, y - 6);
  ctx.lineTo(x + 6, y + 6);
  ctx.moveTo(x + 6, y - 6);
  ctx.lineTo(x - 6, y + 6);
  ctx.stroke();
  circle(ctx, x, y, imminent ? 13 + 4 * Math.sin(time * 12) : 10);
  ctx.stroke();
  labels.reserve(x - 13, y - 13, 26, 26);
  const left = clamp(x, 70, camera.w - 70);
  const lines = [
    { text: `impact in ${fmtTime(Math.max(0, report.time - (state.t - game.ship.motion.t)))}`, color: colour, size: 11 },
    { text: `${GRADE_WORD[grade]} ${fmtSpeed(speed)}`, color: colour, size: 12, weight: 700 },
  ];
  labels.add(
    PRIORITY.impact,
    lines,
    [
      { x: left, y: y - 39, align: 'center' },
      { x: left, y: y + 22, align: 'center' },
      { x: x + 18, y: y - 7, align: 'left' },
      { x: x - 18, y: y - 7, align: 'right' },
      { x: x - 44, y: y - 7, align: 'right' },
      { x: x + 44, y: y - 7, align: 'left' },
      { x: left, y: y + 56, align: 'center' },
    ],
    true,
    'impact',
  );
}

/** Prograde and retrograde, relative to what the arrow keys use. */
export function drawVelocity(ctx, camera, game, state) {
  if (game.ship.mode !== 'flying') return;
  const eph = game.cache.at(game.ship.motion.t);
  const v = game.relativeVelocity(eph);
  if (Math.hypot(v.x, v.y) < 2) return;
  const a = Math.atan2(v.y, v.x);
  const r = shipRadius(camera.zoom) + 20;
  const cx = camera.sx(state.x);
  const cy = camera.sy(state.y);
  const draw = (angle, retro) => {
    const x = cx + Math.cos(angle) * r;
    const y = cy - Math.sin(angle) * r;
    ctx.strokeStyle = retro ? alpha(C.violet, 0.75) : alpha(C.green, 0.95);
    ctx.lineWidth = 1.4;
    circle(ctx, x, y, 4.5);
    ctx.stroke();
    ctx.beginPath();
    if (retro) {
      ctx.moveTo(x - 3, y - 3);
      ctx.lineTo(x + 3, y + 3);
      ctx.moveTo(x + 3, y - 3);
      ctx.lineTo(x - 3, y + 3);
    } else {
      for (const t of [-Math.PI / 2, 0, Math.PI]) {
        ctx.moveTo(x + Math.cos(t) * 4.5, y + Math.sin(t) * 4.5);
        ctx.lineTo(x + Math.cos(t) * 8.5, y + Math.sin(t) * 8.5);
      }
    }
    ctx.stroke();
  };
  draw(a, false);
  draw(a + Math.PI, true);
}

/** The navigation computer's arrow. It turns green when the nose is on it. */
export function drawCue(ctx, camera, game, state, time, showKeys) {
  const cue = game.navigator.cue;
  if (!cue || !game.save.settings.navArrow) return;
  if (cue.mode === 'release') {
    // Nothing to point at: just the word, over the ship, while the key is down.
    const x = camera.sx(state.x);
    const y = camera.sy(state.y);
    const r = shipRadius(camera.zoom);
    const spots = [
      { x, y: y - r - 34, align: 'center' },
      { x: x + r + 26, y, align: 'left' },
      { x: x - r - 26, y, align: 'right' },
      { x, y: y + r + 34, align: 'center' },
    ];
    labels.add(PRIORITY.cue, [{ text: 'LET GO', color: C.amber, size: 14, weight: 700 }], spots, true, 'cue');
    return;
  }
  let angle = cue.angle;
  if (angle === null && cue.mode === 'liftoff') angle = game.ship.landed.angle;
  if (angle === null) return;
  const ship = game.ship;
  const aligned = Math.abs(wrapAngle(angle - ship.angle)) < 0.14;
  const colour = aligned ? C.green : C.amber;
  const r = shipRadius(camera.zoom) + 40 + 3 * Math.sin(time * 5);
  const cx = camera.sx(state.x);
  const cy = camera.sy(state.y);
  const ux = Math.cos(angle);
  const uy = -Math.sin(angle);
  ctx.save();
  ctx.translate(cx + ux * r, cy + uy * r);
  ctx.rotate(-angle);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const offset of [-5, 3]) {
    ctx.moveTo(offset - 3, -7);
    ctx.lineTo(offset + 4, 0);
    ctx.lineTo(offset - 3, 7);
  }
  ctx.stroke();
  ctx.restore();
  let text = cue.text.toUpperCase();
  if (cue.amount !== null && cue.amount > 3 && cue.mode !== 'brake') text += ` ${Math.round(cue.amount)}`;
  if (aligned && showKeys && (cue.mode === 'burn' || cue.mode === 'liftoff' || cue.mode === 'climb') && !ship.thrusting) text += ' · SPACE';
  const tx = clamp(cx + ux * (r + 20), 60, camera.w - 60);
  const ty = clamp(cy + uy * (r + 20), camera.safe.y0, camera.safe.y1);
  const align = ux > 0.45 ? 'left' : ux < -0.45 ? 'right' : 'center';
  // Beside the arrow if it can be, else above or below the ship.
  const spots = [0, 16, -16].map((dy) => ({ x: tx, y: ty + dy, align }));
  spots.push({ x: cx, y: cy - r - 16, align: 'center' }, { x: cx, y: cy + r + 16, align: 'center' });
  spots.push(...[0, 20, -20].map((dy) => ({ x: cx + r + 4, y: cy + dy, align: 'left' })));
  labels.add(PRIORITY.cue, [{ text, color: colour, size: 11, weight: 700 }], spots, true, 'cue');
}

let cardSide = 1;

/** A card beside the ship: would a touchdown right now be safe? */
export function drawTouchdown(ctx, camera, game, state) {
  const info = touchdownReadout(game);
  if (!info) return;
  const { limits } = info;
  const tone = (value, safe, max) => (value <= safe ? C.green : value <= max ? C.yellow : C.red);
  const rows = [['ALT', fmtDistance(Math.max(info.altitude, 0)), C.ink]];
  if (info.docking) {
    rows.push(['CLOSING', fmtSpeed(info.sink), tone(info.sink, limits.safeVn, limits.maxVn)]);
  } else {
    rows.push(['SINK', fmtSpeed(info.sink), tone(info.sink, limits.safeVn, limits.maxVn)]);
    rows.push(['DRIFT', fmtSpeed(info.drift), tone(info.drift, limits.safeVt, limits.maxVt)]);
    const tilt = Math.abs(info.tilt);
    rows.push(['TILT', `${Math.round((tilt * 180) / Math.PI)}°`, tone(tilt, limits.safeTilt, limits.maxTilt)]);
  }
  if (info.coast) rows.push(['IF YOU COAST', GRADE_WORD[info.coast], GRADE_COLOUR[info.coast]]);
  const width = scaled(156);
  const line = scaled(15);
  const height = scaled(24) + rows.length * line;
  const sx = camera.sx(state.x);
  const gap = shipRadius(camera.zoom) + 70;
  const fits = (side) => (side > 0 ? sx + gap + width <= camera.safe.x1 : sx - gap - width >= camera.safe.x0);
  if (!fits(cardSide) && fits(-cardSide)) cardSide = -cardSide;
  const x = clamp(cardSide > 0 ? sx + gap : sx - gap - width, 6, camera.w - width - 6);
  const y = clamp(camera.sy(state.y) - height / 2, camera.safe.y0, camera.safe.y1 - height);
  labels.reserve(x, y, width, height);
  ctx.fillStyle = 'rgba(8, 13, 24, 0.82)';
  ctx.strokeStyle = GRADE_COLOUR[info.grade];
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 6);
  ctx.fill();
  ctx.stroke();
  ctx.font = font(11, 700);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillStyle = GRADE_COLOUR[info.grade];
  ctx.fillText(info.verdict, x + width / 2, y + scaled(12), width - 8);
  ctx.font = font(11);
  rows.forEach(([name, value, colour], i) => {
    const ry = y + scaled(27) + i * line;
    ctx.textAlign = 'left';
    ctx.fillStyle = C.dim;
    ctx.fillText(name, x + 10, ry);
    ctx.textAlign = 'right';
    ctx.fillStyle = colour;
    ctx.fillText(value, x + width - 10, ry);
  });
}

/** A ring that sweeps out from a world when guidance starts measuring from it. */
export function drawReferenceFlash(ctx, camera, game, state, flash) {
  if (!flash || flash.age > 1.4) return;
  const body = game.system.bodies[flash.index];
  if (!body || body.kind === 'star') return;
  const x = camera.sx(state.eph.x[flash.index]);
  const y = camera.sy(state.eph.y[flash.index]);
  const R = Math.max(body.radius * camera.zoom, 6);
  if (R > camera.h * 2) return;
  const f = flash.age / 1.4;
  ctx.strokeStyle = alpha(C.violet, 0.8 * (1 - f));
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, R + 6 + f * 50, 0, TAU);
  ctx.stroke();
}
