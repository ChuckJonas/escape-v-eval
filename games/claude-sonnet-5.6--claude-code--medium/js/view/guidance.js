// Guidance overlays.
// Primary (system): the coasting path in the star's frame, time marks, closest approach.
// Secondary (local): the same path relative to the dominant body, orbit points, touchdown check.
import { TAU, hypot, clamp, wrapAngle, fmtDist, fmtTime, approach } from '../util.js';
import { COLORS, SAFE_TILT, CRASH_RATIO, RENDEZVOUS_SPEED } from '../config.js';
import { Path } from '../sim/path.js';
import { closestApproach } from '../guide/navigator.js';
import { missionHoldFraction, orbitElements } from '../game/missions.js';
import { circle, label } from './world.js';

export function verdict(speed, safe, solid = true) {
  if (!solid || speed > safe * CRASH_RATIO) return { word: 'FATAL', color: COLORS.red, level: 2 };
  if (speed > safe) return { word: 'RISKY', color: COLORS.amber, level: 1 };
  return { word: 'SAFE', color: COLORS.green, level: 0 };
}

export const impactSpeed = (hit) => hypot(hit.vn, hit.vt * 0.8);

/** Make sure the ship has a path and that it reaches the nav computer's horizon. */
export function updatePath(game) {
  const ship = game.ship;
  if (ship.landed) return null;
  ship.path ||= new Path(game.sys, ship);
  ship.path.extend(ship.t + game.perf.horizon, 2500);
  return ship.path;
}

function marks(horizon, scale) {
  const step = scale > 0.6 ? 5 : scale > 0.18 ? 15 : 30;
  return Array.from({ length: Math.floor(horizon / step) }, (_, i) => (i + 1) * step);
}

function stroke(ctx, pts, color, width, dash = []) {
  if (pts.length < 2) return;
  ctx.setLineDash(dash);
  ctx.strokeStyle = color; ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Nodes densified with Hermite samples so curves stay smooth when zoomed in. */
function screenPath(path, cam, from, until, offset = null) {
  const pts = [], n = path.nodes, s = {};
  const push = (p) => {
    const o = offset ? offset(p.t) : null;
    pts.push([cam.sx(p.x - (o ? o.x : 0)), cam.sy(p.y - (o ? o.y : 0)), p.t]);
  };
  push(path.sample(from, s));
  for (let i = path.indexAt(from) + 1; i < n.length && n[i - 1].t < until; i++) {
    const a = n[i - 1], b = n[i];
    const sub = clamp(Math.ceil((hypot(b.x - a.x, b.y - a.y) * cam.scale) / 14), 1, 8);
    for (let j = 1; j <= sub; j++) {
      const t = a.t + ((b.t - a.t) * j) / sub;
      if (t <= from) continue;
      if (t >= until) break;
      push(j === sub ? b : path.sample(t, s));
    }
  }
  return pts;
}

function cross(ctx, x, y, r, color) {
  ctx.strokeStyle = color; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke();
}

function primary(ctx, cam, game, path, dim) {
  const ship = game.ship, t0 = ship.t, until = t0 + game.perf.horizon;
  const pts = screenPath(path, cam, t0, until);
  ctx.globalAlpha = dim ? 0.35 : 1;
  // Three fading stretches: the far future is drawn fainter.
  const third = Math.ceil(pts.length / 3);
  [0.95, 0.65, 0.4].forEach((a, i) => stroke(ctx, pts.slice(i * third, (i + 1) * third + 1), `rgba(232,224,200,${a})`, 1.6, dim ? [6, 5] : []));
  const s = {};
  for (const dtm of marks(Math.min(path.end.t - t0, game.perf.horizon), cam.scale)) {
    const p = path.sample(t0 + dtm, s), x = cam.sx(p.x), y = cam.sy(p.y);
    circle(ctx, x, y, 2.6, COLORS.ink);
    if (!dim && (dtm % (cam.scale > 0.6 ? 10 : cam.scale > 0.18 ? 30 : 60)) === 0) label(ctx, `+${dtm}s`, x + 8, y - 9, COLORS.dim, 10, 'left');
  }
  ctx.globalAlpha = 1;
}

/** Where the path comes closest to the target, and where the target will be then. */
function meeting(ctx, cam, game, path, target) {
  if (target.goal === 'jump') return;
  const t0 = game.ship.t, ca = closestApproach(path, target.at, t0, t0 + game.perf.horizon);
  if (!ca || ca.t - t0 < 2) return;
  if (path.impact && path.impact.index === target.body) return;
  const g = target.at(ca.t), gx = cam.sx(g.x), gy = cam.sy(g.y), x = cam.sx(ca.x), y = cam.sy(ca.y);
  const R = Math.max(5, target.radius * cam.scale);
  ctx.setLineDash([4, 5]);
  circle(ctx, gx, gy, R, null, COLORS.amber, 1.2);
  ctx.setLineDash([]);
  stroke(ctx, [[x, y], [gx, gy]], COLORS.amber, 1, [2, 4]);
  circle(ctx, x, y, 4.5, null, COLORS.amber, 2);
  if (hypot(x - cam.sx(game.ship.x), y - cam.sy(game.ship.y)) > 50) {
    const gap = Math.max(0, ca.dist - target.radius);
    label(ctx, `closest ${fmtDist(gap)} in ${fmtTime(ca.t - t0)}`, x, y - 26, COLORS.amber, 11);
    label(ctx, `passing at ${Math.round(ca.speed)} m/s`, x, y - 13, COLORS.amber, 10);
  }
}

function secondary(ctx, cam, game, path) {
  const ship = game.ship, sys = game.sys, i = ship.dom, b = sys.bodies[i], t0 = ship.t;
  const now = sys.body(i, t0);
  // Follow the path while it stays near the body, for at most one revolution.
  let until = t0, swept = 0, prev = null, lo = null, hi = null;
  for (const n of path.nodes) {
    if (n.t < t0) continue;
    if (n.t > t0 + game.perf.horizon) break;
    const c = sys.body(i, n.t), dx = n.x - c.x, dy = n.y - c.y, d = hypot(dx, dy), a = Math.atan2(dy, dx);
    if (prev !== null) swept += wrapAngle(a - prev);
    prev = a; until = n.t;
    if (!lo || d < lo.d) lo = { d, dx, dy };
    if (!hi || d > hi.d) hi = { d, dx, dy };
    if (Math.abs(swept) > TAU || d > b.soi * 1.2) break;
  }
  const offset = (t) => { const c = sys.body(i, t); return { x: c.x - now.x, y: c.y - now.y }; };
  stroke(ctx, screenPath(path, cam, t0, until, offset), COLORS.teal, 2.2);
  if (Math.abs(swept) > 1 && !path.impact) {
    const stable = orbitElements(ship, i).stable;
    for (const [p, name] of [[lo, 'low'], [hi, 'high']]) {
      if (!p || (name === 'high' && p.d > b.soi)) continue;
      const x = cam.sx(now.x + p.dx), y = cam.sy(now.y + p.dy);
      if (hypot(x - cam.sx(ship.x), y - cam.sy(ship.y)) < 40) continue;
      circle(ctx, x, y, 3.5, COLORS.teal);
      label(ctx, `${name} ${fmtDist(Math.max(0, p.d - b.R))}`, x, y + (p.dy > 0 ? 13 : -13), COLORS.teal, 11);
    }
    if (stable) label(ctx, 'STABLE ORBIT', cam.sx(now.x), cam.sy(now.y) - Math.max(20, b.R * cam.scale * 0.35), COLORS.green, 13);
  }
}

/** A moving body that will be hit later: show where it will be when the path gets there. */
function impactGhost(ctx, cam, game, hit) {
  const sys = game.sys, dom = game.ship.dom, t = game.ship.t;
  if (hit.kind !== 'body' || hit.t - t < 2 || sys.bodies[hit.index].isStar || hit.index === dom) return;
  const p = sys.body(hit.index, hit.t), b = sys.bodies[hit.index];
  // Near a planet or moon the bright path is drawn relative to it, so the ghost is too.
  let x = p.x, y = p.y;
  if (!sys.bodies[dom].isStar) {
    const then = sys.body(dom, hit.t), now = sys.body(dom, t);
    x += now.x - then.x; y += now.y - then.y;
  }
  ctx.setLineDash([3, 4]);
  circle(ctx, cam.sx(x), cam.sy(y), Math.max(4, b.R * cam.scale), null, COLORS.dim, 1.2);
  ctx.setLineDash([]);
  label(ctx, `${b.name} at impact`, cam.sx(x), cam.sy(y) - Math.max(4, b.R * cam.scale) - 8, COLORS.dim, 10);
}

function impactMarker(ctx, cam, game, hit) {
  const sys = game.sys, t = game.ship.t;
  let x, y, v, name;
  if (hit.kind === 'body') {
    const b = sys.bodies[hit.index], p = sys.body(hit.index, t);
    x = cam.sx(p.x + hit.nx * b.R); y = cam.sy(p.y + hit.ny * b.R);
    v = verdict(impactSpeed(hit), game.perf.safeSpeed, b.landable); name = b.name;
  } else {
    const p = sys.rockAt(hit.belt, hit.rock, t);
    x = cam.sx(p.x); y = cam.sy(p.y);
    v = hit.speed < 14 ? verdict(0, 1) : verdict(1.5, 1); name = 'asteroid';
  }
  cross(ctx, x, y, 7, v.color);
  // Written on the far side of the contact point from the ship, clear of it.
  const onTarget = hit.kind === 'body' && game.resolveTarget()?.body === hit.index;
  const down = onTarget || hit.ny <= 0.3; // the target's own name sits above it
  const tx = clamp(x, 100, cam.area.w - 80);
  const top = down ? y + (onTarget ? 42 : 20) : y - 33;
  label(ctx, `IMPACT ${name} in ${fmtTime(hit.t - t)}`, tx, top, v.color, 11);
  label(ctx, `${Math.round(hit.kind === 'body' ? impactSpeed(hit) : hit.speed)} m/s · ${v.word}`, tx, top + 14, v.color, 12);
}

/** Live check for the last stretch before touchdown. */
export function touchdown(game) {
  const ship = game.ship, b = game.sys.bodies[ship.dom];
  if (ship.landed || b.isStar || !b.landable) return null;
  const r = ship.relative();
  if (r.alt > 170 || r.vr > 3) return null; // only on the way down
  const speed = hypot(Math.min(0, r.vr), r.vt * 0.8), tilt = ship.tilt();
  // What the speed will be at the ground if the engine stays off.
  const g = b.mu / (b.R * b.R);
  const final = Math.sqrt(speed * speed + 2 * g * Math.max(0, r.alt));
  // High up, judge what happens if nothing changes; in the last metres, judge the speed now.
  const hit = ship.path?.impact;
  const coasting = r.alt > 14 && hit?.kind === 'body' && hit.index === ship.dom ? impactSpeed(hit) : null;
  const v = verdict(coasting ?? speed, game.perf.safeSpeed);
  return { r, speed, tilt, final, coasting, v, upright: tilt <= SAFE_TILT };
}

function touchdownPanel(ctx, cam, game, w) {
  const d = touchdown(game);
  if (!d) return;
  const x = cam.sx(game.ship.x);
  let y = cam.sy(game.ship.y);
  // Beside the ship; on a narrow screen there is no room there, so above it, to one side.
  const narrow = w < 700;
  const side = narrow ? (x > w / 2 ? -1 : 1) : x > w - 260 ? -1 : 1;
  const px = narrow ? (side > 0 ? 12 : w - 12) : x + side * 100;
  const align = side > 0 ? 'left' : 'right';
  if (narrow) y = Math.max(cam.area.y + 180, y - 110);
  const ok = d.v.level === 0 && d.upright;
  const color = d.v.level === 2 ? COLORS.red : ok ? COLORS.green : COLORS.amber;
  const word = d.v.level === 0 ? (d.upright ? 'TOUCHDOWN: SAFE' : 'STRAIGHTEN UP') : d.coasting !== null ? 'BRAKE!' : d.v.level === 1 ? 'TOO FAST' : 'FAR TOO FAST';
  label(ctx, word, px, y - 26, color, 13, align);
  label(ctx, `down ${Math.max(0, -d.r.vr).toFixed(1)}  side ${Math.abs(d.r.vt).toFixed(1)}`, px, y - 10, COLORS.ink, 11, align);
  label(ctx, `safe ≤ ${game.perf.safeSpeed} m/s`, px, y + 5, COLORS.dim, 11, align);
  label(ctx, `tilt ${Math.round((d.tilt * 180) / Math.PI)}° ${d.upright ? '✓' : '✗ (max 30°)'}`, px, y + 20, d.upright ? COLORS.ink : COLORS.amber, 11, align);
  if (d.final > game.perf.safeSpeed && d.r.vr < -2) label(ctx, `engine off → ${Math.round(d.coasting ?? d.final)} m/s`, px, y + 35, COLORS.amber, 11, align);
}

let cueAngle = 0;
let refBody = null, refAge = 9;

/** Markers on a ring around the ship: travel direction and the navigator's cue. */
function shipRing(ctx, cam, game, cue, dt) {
  const ship = game.ship, x = cam.sx(ship.x), y = cam.sy(ship.y);
  const at = (a, r) => [x + Math.cos(a) * r, y + Math.sin(a) * r];
  // Say so when the body that speed, prograde and the teal path refer to changes.
  const ref = game.sys.bodies[ship.dom];
  if (ref !== refBody) { refAge = refBody ? 0 : 9; refBody = ref; }
  refAge += dt;
  if (refAge < 2.5) {
    ctx.globalAlpha = clamp((2.5 - refAge) * 2, 0, 1);
    label(ctx, `now relative to ${ref.name}`, x, y + 56, COLORS.teal, 12);
    circle(ctx, x, y, 44 + Math.max(0, 0.5 - refAge) * 120, null, COLORS.teal, 1);
    ctx.globalAlpha = 1;
  }
  if (!ship.landed && ship.relative().speed > 2) {
    const a = ship.travelAngle(1);
    const [px, py] = at(a, 44);
    circle(ctx, px, py, 5.5, null, COLORS.green, 1.6);
    circle(ctx, px, py, 1.5, COLORS.green);
    const [qx, qy] = at(a + Math.PI, 44);
    circle(ctx, qx, qy, 5.5, null, COLORS.blue, 1.6);
    cross(ctx, qx, qy, 2.6, COLORS.blue);
  }
  if (!cue || cue.angle === undefined || cue.coast) return;
  cueAngle += wrapAngle(cue.angle - cueAngle) * approach(12, dt);
  const aligned = Math.abs(wrapAngle(ship.angle - cue.angle)) < 0.13;
  const color = !cue.burn ? COLORS.dim : aligned ? COLORS.green : COLORS.amber;
  ctx.save();
  ctx.translate(...at(cueAngle, 64));
  ctx.rotate(cueAngle);
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-5, -8); ctx.lineTo(-1, 0); ctx.lineTo(-5, 8); ctx.closePath(); ctx.fill();
  ctx.restore();
  stroke(ctx, [at(cueAngle, 18), at(cueAngle, 52)], color, 1, [3, 4]);
  const [lx, ly] = at(cueAngle, 88);
  label(ctx, !cue.burn ? 'WAIT' : aligned ? 'BURN' : 'AIM', lx, ly - (cue.dv ? 6 : 0), color, 12);
  if (cue.dv) label(ctx, `${Math.round(cue.dv)} m/s`, lx, ly + 8, color, 10);
}

/** What the nav computer adds: where a two second burn along the nose would take you. */
function burnPreview(ctx, cam, game) {
  const ship = game.ship;
  if (!game.levels.nav || ship.landed || ship.power > 0 || game.fuel <= 0) return;
  const dv = game.perf.thrust * 0.8;
  const s = { t: ship.t, x: ship.x, y: ship.y, vx: ship.vx + Math.cos(ship.angle) * dv, vy: ship.vy + Math.sin(ship.angle) * dv };
  const path = new Path(game.sys, s);
  path.extend(s.t + 30);
  const until = path.impact ? path.impact.t : s.t + 30;
  stroke(ctx, screenPath(path, cam, s.t, until), 'rgba(183,156,255,0.55)', 1.2, [2, 6]);
}

function targetMarker(ctx, cam, game, target, w, h) {
  const ship = game.ship, p = (target.mark || target.at)(ship.t), radius = target.markRadius ?? target.radius;
  const x = cam.sx(p.x), y = cam.sy(p.y);
  const dx = p.x - ship.x, dy = p.y - ship.y, d = hypot(dx, dy) || 1;
  const closing = ((ship.vx - p.vx) * dx + (ship.vy - p.vy) * dy) / d;
  const dist = fmtDist(Math.max(0, d - radius));
  const speed = `${closing >= 0 ? '▼' : '▲'} ${Math.abs(Math.round(closing))} m/s`;
  const a = cam.area;
  if (x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) {
    const r = Math.max(14, Math.min(radius * cam.scale + 8, Math.min(w, h) * 0.42));
    ctx.strokeStyle = COLORS.amber; ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath(); ctx.arc(x, y, r, i * TAU / 4 + 0.55, i * TAU / 4 + 1.02); ctx.stroke();
    }
    const ty = clamp(y - r - 18, a.y + 10, a.y + a.h - 24);
    label(ctx, `◎ ${target.name}`, x, ty - 6, COLORS.amber, 12);
    label(ctx, `${dist}  ${speed}`, x, ty + 8, COLORS.ink, 11);
    const m = target.mission;
    if (m && m.hold > 0) {
      ctx.strokeStyle = COLORS.green; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(x, y, r + 5, -TAU / 4, -TAU / 4 + TAU * Math.min(1, missionHoldFraction(m))); ctx.stroke();
    }
    return;
  }
  // Off screen: an arrow on the edge of the clear area.
  const cx = cam.sx(ship.x), cy = cam.sy(ship.y), ux = x - cx, uy = y - cy;
  const k = Math.min(
    ux > 0 ? (a.x + a.w - 18 - cx) / ux : ux < 0 ? (a.x + 18 - cx) / ux : Infinity,
    uy > 0 ? (a.y + a.h - 18 - cy) / uy : uy < 0 ? (a.y + 18 - cy) / uy : Infinity);
  const ex = cx + ux * k, ey = cy + uy * k, ang = Math.atan2(uy, ux);
  ctx.save(); ctx.translate(ex, ey); ctx.rotate(ang);
  ctx.fillStyle = COLORS.amber;
  ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-6, -9); ctx.lineTo(-6, 9); ctx.fill();
  ctx.restore();
  const tx = clamp(ex, a.x + 75, a.x + a.w - 75), ty = clamp(ey + (uy > 0 ? -30 : 24), a.y + 14, a.y + a.h - 30);
  label(ctx, target.name, tx, ty, COLORS.amber, 11);
  label(ctx, `${dist}  ${speed}`, tx, ty + 13, COLORS.ink, 10);
}

/** Close to an object to be matched: show the relative motion. */
function rendezvous(ctx, cam, game, target) {
  const ship = game.ship, p = target.at(ship.t);
  if (hypot(p.x - ship.x, p.y - ship.y) > 600) return;
  const rvx = ship.vx - p.vx, rvy = ship.vy - p.vy, speed = hypot(rvx, rvy);
  const x = cam.sx(ship.x), y = cam.sy(ship.y);
  const color = speed < RENDEZVOUS_SPEED ? COLORS.green : COLORS.amber;
  stroke(ctx, [[x, y], [x + rvx * 1.6, y + rvy * 1.6]], color, 2);
  label(ctx, `relative ${Math.round(speed)} m/s (need <${RENDEZVOUS_SPEED})`, x, y + 108, color, 11);
  ctx.setLineDash([3, 5]);
  circle(ctx, cam.sx(p.x), cam.sy(p.y), 90 * cam.scale, null, color, 1);
  ctx.setLineDash([]);
}

export function drawGuidance(ctx, cam, game, cue, dt, w, h) {
  const ship = game.ship, target = game.resolveTarget(), path = updatePath(game);
  const local = !game.sys.bodies[ship.dom].isStar;
  if (path) {
    primary(ctx, cam, game, path, local);
    if (target) meeting(ctx, cam, game, path, target);
    if (local) secondary(ctx, cam, game, path);
    burnPreview(ctx, cam, game);
    if (path.impact) {
      impactGhost(ctx, cam, game, path.impact);
      impactMarker(ctx, cam, game, path.impact);
    }
  }
  if (target) {
    targetMarker(ctx, cam, game, target, w, h);
    if (target.goal === 'rendezvous') rendezvous(ctx, cam, game, target);
  }
  if (cam.system < 0.5) {
    shipRing(ctx, cam, game, cue, dt);
    touchdownPanel(ctx, cam, game, w);
  }
  if (game.jumpCharge > 0) {
    const x = cam.sx(ship.x), y = cam.sy(ship.y);
    ctx.strokeStyle = COLORS.violet; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(x, y, 30, -TAU / 4, -TAU / 4 + TAU * Math.min(1, game.jumpCharge / 3)); ctx.stroke();
    label(ctx, 'JUMPING', x, y - 42, COLORS.violet, 13);
  }
}
