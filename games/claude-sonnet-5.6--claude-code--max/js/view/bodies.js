// Stars, worlds, stations and everything else that sits in a system. All of it
// is vector work, so it is sharp at any zoom and screen density.

import { TAU, clamp } from '../core/math.js';
import { Rng, hashSeed } from '../core/rng.js';
import { C, circle, alpha, mix } from './theme.js';
import { labels, PRIORITY } from './labels.js';

const WORLDS = {
  terran: { base: '#2c6690', mark: '#4c8a5a', air: '#7fc8ff' },
  ocean: { base: '#1d5285', mark: '#3c7d7c', air: '#8fd6ff' },
  rocky: { base: '#806e5d', mark: '#584a40' },
  desert: { base: '#b27e47', mark: '#86572f', air: '#ffcc8f' },
  ice: { base: '#9dbfd2', mark: '#e4f3fb' },
  lava: { base: '#46272a', mark: '#ff7436', air: '#ff8a5c' },
  crystal: { base: '#655394', mark: '#c0acf6' },
  heavy: { base: '#5d6658', mark: '#3b4237', air: '#b7c7a8' },
  dust: { base: '#8e8574', mark: '#676052' },
  rock: { base: '#7c808b', mark: '#53565f' },
  asteroid: { base: '#75685a', mark: '#4a4138' },
  comet: { base: '#b9dff0', mark: '#7fb2d4' },
};
const GIANTS = [
  { base: '#a97f5d', mark: '#dcbb92', air: '#e7c9a0' },
  { base: '#4f7694', mark: '#9cc3d4', air: '#a9d8ee' },
  { base: '#6d8260', mark: '#b5c495', air: '#cfe0ae' },
  { base: '#95647c', mark: '#d8a9b4', air: '#e8bcc8' },
];
export const STAR_COLOURS = {
  yellow: '#ffd27a',
  orange: '#ffa45c',
  red: '#ff6b52',
  blue: '#9fc4ff',
  white: '#eef3ff',
  neutron: '#bfe6ff',
  blackhole: '#ff9a4a',
};

const features = new WeakMap();

/** Craters, bands and surface pebbles, generated once per body. */
function featuresOf(body) {
  let f = features.get(body);
  if (f) return f;
  const rng = new Rng(hashSeed(body.seed, body.id, 'face'));
  f = { craters: [], bands: [], blobs: [], pebbles: [] };
  const count = body.type === 'gas' ? 0 : rng.int(9, 20);
  for (let i = 0; i < count; i++) {
    f.craters.push({ a: rng.range(0, TAU), d: Math.sqrt(rng.next()) * 0.9, r: rng.range(0.03, 0.14) });
  }
  if (body.type === 'gas') {
    f.palette = rng.pick(GIANTS);
    let y = -1;
    while (y < 1) {
      const h = rng.range(0.06, 0.22);
      f.bands.push({ y, h, tone: rng.range(0, 1) });
      y += h;
    }
  }
  if (body.type === 'terran' || body.type === 'ocean' || body.type === 'lava') {
    for (let i = 0; i < 6; i++) {
      const points = [];
      const size = rng.range(0.18, body.type === 'ocean' ? 0.26 : 0.42);
      for (let k = 0; k < 9; k++) points.push(size * rng.range(0.45, 1.15));
      f.blobs.push({ a: rng.range(0, TAU), d: rng.range(0.1, 0.8), points });
    }
  }
  const pebbles = Math.round((TAU * body.radius) / 11);
  for (let i = 0; i < pebbles; i++) {
    f.pebbles.push({ a: ((i + rng.range(0, 0.8)) / pebbles) * TAU, h: rng.range(0.3, 1.3), w: rng.range(1, 3.5), d: rng.range(3, 16) });
  }
  features.set(body, f);
  return f;
}

/** The colours of a body, used by the map and menus too. */
export function bodyColour(body) {
  if (body.kind === 'star') return STAR_COLOURS[body.type];
  if (body.type === 'gas') return featuresOf(body).palette.base;
  return WORLDS[body.type]?.base ?? '#9aa7bd';
}

/** Draws every body; `light` is where each one is lit from. */
export function drawBodies(ctx, camera, game, eph, time) {
  const system = game.system;
  const stars = system.bodies.filter((b) => b.kind === 'star');
  for (const body of system.bodies) {
    if (body.removed || body.kind === 'barycenter') continue;
    const x = eph.x[body.index];
    const y = eph.y[body.index];
    if (body.kind === 'star') drawStar(ctx, camera, body, x, y, time, eph.t);
    else {
      const star = stars[0];
      const light = star ? Math.atan2(eph.y[star.index] - y, eph.x[star.index] - x) : 0;
      if (body.kind === 'station') drawOrbitalStation(ctx, camera, x, y, time);
      else if (body.kind === 'derelict') drawDerelict(ctx, camera, body, x, y, time);
      else if (body.kind === 'leviathan') drawLeviathan(ctx, camera, body, x, y, time, eph);
      else {
        if (body.kind === 'comet') drawCometTail(ctx, camera, body, x, y, time);
        drawWorld(ctx, camera, body, x, y, light);
        if (body.station) drawSurfaceStation(ctx, camera, body, x, y, time);
      }
    }
  }
}

function drawStar(ctx, camera, body, x, y, time, simTime) {
  const px = camera.sx(x);
  const py = camera.sy(y);
  const colour = STAR_COLOURS[body.type];
  if (body.type === 'blackhole') {
    drawBlackHole(ctx, camera, body, px, py, time);
    return;
  }
  if (body.beams) drawBeams(ctx, camera, body, px, py, simTime);
  const R = Math.max(body.radius * camera.zoom, 4);
  const reach = R * (body.type === 'neutron' ? 5 : 2.3) * (1 + 0.02 * Math.sin(time * 1.7));
  if (px + reach < 0 || px - reach > camera.w || py + reach < 0 || py - reach > camera.h) return;
  const glow = ctx.createRadialGradient(px, py, R * 0.9, px, py, reach);
  glow.addColorStop(0, alpha(colour, 0.45));
  glow.addColorStop(1, alpha(colour, 0));
  ctx.fillStyle = glow;
  circle(ctx, px, py, reach);
  ctx.fill();
  const disc = ctx.createRadialGradient(px, py, 0, px, py, R);
  disc.addColorStop(0, mix(colour, '#ffffff', 0.75));
  disc.addColorStop(0.7, colour);
  disc.addColorStop(1, mix(colour, '#a03010', 0.35));
  ctx.fillStyle = disc;
  circle(ctx, px, py, R);
  ctx.fill();
}

function drawBeams(ctx, camera, body, px, py, t) {
  const { rate, width, reach } = body.beams;
  const length = reach * camera.zoom;
  for (const turn of [0, Math.PI]) {
    const a = -(rate * t + turn); // screen angles run the other way
    const g = ctx.createRadialGradient(px, py, 0, px, py, length);
    g.addColorStop(0, 'rgba(190, 230, 255, 0.55)');
    g.addColorStop(1, 'rgba(150, 190, 255, 0.04)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.arc(px, py, length, a - width / 2, a + width / 2);
    ctx.closePath();
    ctx.fill();
  }
}

function drawBlackHole(ctx, camera, body, px, py, time) {
  const z = camera.zoom;
  const R = Math.max(body.radius * z, 4);
  const inner = Math.max(body.disk.r1 * z, R * 1.6);
  const outer = Math.max(body.disk.r2 * z, R * 4);
  const g = ctx.createRadialGradient(px, py, inner * 0.8, px, py, outer);
  g.addColorStop(0, 'rgba(255, 240, 210, 0)');
  g.addColorStop(0.1, 'rgba(255, 214, 150, 0.55)');
  g.addColorStop(0.45, 'rgba(255, 130, 60, 0.28)');
  g.addColorStop(1, 'rgba(160, 50, 90, 0)');
  ctx.fillStyle = g;
  circle(ctx, px, py, outer);
  ctx.fill();
  ctx.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    const r = inner + ((outer - inner) * ((i * 0.618) % 1)) * 0.75;
    const a = i * 2.4 - time * (1.6 * Math.pow(inner / r, 1.5));
    ctx.strokeStyle = `rgba(255, 220, 170, ${0.35 - (0.25 * (r - inner)) / (outer - inner)})`;
    ctx.lineWidth = Math.max(1, R * 0.06);
    ctx.beginPath();
    ctx.arc(px, py, r, a, a + 0.9);
    ctx.stroke();
  }
  ctx.fillStyle = '#000000';
  circle(ctx, px, py, R);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 224, 180, 0.9)';
  ctx.lineWidth = Math.max(1, R * 0.05);
  circle(ctx, px, py, R * 1.22);
  ctx.stroke();
}

function drawWorld(ctx, camera, body, x, y, light) {
  const z = camera.zoom;
  const px = camera.sx(x);
  const py = camera.sy(y);
  const minimum = body.kind === 'planet' ? 4 : 2.5;
  const R = Math.max(body.radius * z, minimum);
  const top = body.atmo ? body.atmo.top * z : R;
  if (!camera.sees(x, y, Math.max(body.radius * 1.3, top / z))) return;
  const f = featuresOf(body);
  const look = body.type === 'gas' ? f.palette : WORLDS[body.type] ?? WORLDS.rock;

  if (look.air && body.atmo && top > R + 0.5) {
    const g = ctx.createRadialGradient(px, py, R * 0.98, px, py, top * 1.02);
    g.addColorStop(0, alpha(look.air, 0.34));
    g.addColorStop(1, alpha(look.air, 0.02));
    ctx.fillStyle = g;
    circle(ctx, px, py, top);
    ctx.fill();
  }

  if (R < 7) {
    ctx.fillStyle = look.base;
    circle(ctx, px, py, R);
    ctx.fill();
    return;
  }

  ctx.save();
  circle(ctx, px, py, R);
  ctx.clip();
  ctx.fillStyle = look.base;
  ctx.fillRect(px - R, py - R, R * 2, R * 2);
  for (const band of f.bands) {
    ctx.fillStyle = alpha(look.mark, 0.15 + band.tone * 0.6);
    ctx.fillRect(px - R, py + band.y * R, R * 2, band.h * R * 0.7);
  }
  ctx.fillStyle = body.type === 'lava' ? alpha(look.mark, 0.75) : look.mark;
  for (const blob of f.blobs) {
    const cx = px + Math.cos(blob.a) * blob.d * R;
    const cy = py + Math.sin(blob.a) * blob.d * R;
    smoothBlob(ctx, cx, cy, R, blob.points);
    ctx.fill();
  }
  if (!f.blobs.length && body.type !== 'gas') {
    for (const c of f.craters) {
      const cx = px + Math.cos(c.a) * c.d * R;
      const cy = py + Math.sin(c.a) * c.d * R;
      ctx.fillStyle = alpha(look.mark, 0.55);
      circle(ctx, cx, cy, c.r * R);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
      ctx.lineWidth = Math.max(1, c.r * R * 0.14);
      ctx.beginPath();
      ctx.arc(cx, cy, c.r * R, light * -1 + Math.PI - 1.2, light * -1 + Math.PI + 1.2);
      ctx.stroke();
    }
  }
  // Night side, away from the star.
  const lx = Math.cos(light) * R;
  const ly = -Math.sin(light) * R;
  const shade = ctx.createLinearGradient(px + lx, py + ly, px - lx, py - ly);
  shade.addColorStop(0, 'rgba(255, 250, 230, 0.1)');
  shade.addColorStop(0.45, 'rgba(0, 0, 0, 0)');
  shade.addColorStop(0.72, 'rgba(3, 5, 14, 0.5)');
  shade.addColorStop(1, 'rgba(3, 5, 14, 0.7)');
  ctx.fillStyle = shade;
  ctx.fillRect(px - R, py - R, R * 2, R * 2);
  ctx.restore();

  ctx.strokeStyle = alpha(mix(look.base, '#ffffff', 0.45), 0.8);
  ctx.lineWidth = 1.2;
  circle(ctx, px, py, R);
  ctx.stroke();

  if (z > 0.9 && body.type !== 'gas') drawPebbles(ctx, camera, body, f, x, y, look);
}

/** A rounded coastline through a ring of radii. */
function smoothBlob(ctx, cx, cy, R, sizes) {
  const n = sizes.length;
  const point = (k) => {
    const a = ((k % n) / n) * TAU;
    return [cx + Math.cos(a) * sizes[k % n] * R, cy + Math.sin(a) * sizes[k % n] * R * 0.75];
  };
  const mid = (k) => {
    const [ax, ay] = point(k);
    const [bx, by] = point(k + 1);
    return [(ax + bx) / 2, (ay + by) / 2];
  };
  ctx.beginPath();
  ctx.moveTo(...mid(n - 1));
  for (let k = 0; k < n; k++) ctx.quadraticCurveTo(...point(k), ...mid(k));
}

/** Small stones along the horizon give scale and a sense of motion up close. */
function drawPebbles(ctx, camera, body, f, x, y, look) {
  const z = camera.zoom;
  ctx.fillStyle = mix(look.base, '#000000', 0.25);
  const dots = mix(look.base, '#ffffff', 0.28);
  for (const p of f.pebbles) {
    const ux = Math.cos(p.a);
    const uy = Math.sin(p.a);
    const wx = x + ux * body.radius;
    const wy = y + uy * body.radius;
    const px = camera.sx(wx);
    const py = camera.sy(wy);
    if (px < -20 || px > camera.w + 20 || py < -20 || py > camera.h + 20) continue;
    const tx = -uy * p.w * z * 0.5;
    const ty = -ux * p.w * z * 0.5;
    ctx.beginPath();
    ctx.moveTo(px + tx, py + ty);
    ctx.lineTo(px + ux * p.h * z, py - uy * p.h * z);
    ctx.lineTo(px - tx, py - ty);
    ctx.fill();
    // A speck of soil below the surface.
    ctx.save();
    ctx.fillStyle = dots;
    ctx.globalAlpha = 0.35;
    ctx.fillRect(px - ux * p.d * z, py + uy * p.d * z, Math.max(1, z * 0.8), Math.max(1, z * 0.8));
    ctx.restore();
  }
}

/** Pad, dome, tanks and mast, each standing on its own patch of the curve. */
function drawSurfaceStation(ctx, camera, body, x, y, time) {
  const a = body.station.padAngle;
  const z = camera.zoom;
  const wx = x + Math.cos(a) * body.radius;
  const wy = y + Math.sin(a) * body.radius;
  if (!camera.sees(wx, wy, 90)) return;
  if (z < 0.3) {
    drawStationPin(ctx, camera.sx(wx), camera.sy(wy), a);
    return;
  }
  const blink = Math.sin(time * 4) > 0.2;
  // Small moons get small outposts.
  const size = clamp(body.radius / 170, 0.45, 1);
  const place = (offset, draw) => {
    const angle = a + (offset * size) / body.radius;
    ctx.save();
    ctx.translate(camera.sx(x + Math.cos(angle) * body.radius), camera.sy(y + Math.sin(angle) * body.radius));
    ctx.rotate(Math.PI / 2 - angle);
    ctx.scale(z * size, z * size); // metres from here on, with "up" as -y
    draw();
    ctx.restore();
  };
  place(0, () => {
    ctx.fillStyle = '#8b98ad';
    ctx.fillRect(-21, -0.9, 42, 1.8);
    ctx.fillStyle = blink ? C.amber : '#6d5533';
    for (const lx of [-20, -10, 10, 20]) ctx.fillRect(lx - 0.8, -1.8, 1.6, 1);
  });
  place(-40, () => {
    ctx.fillStyle = '#56627a';
    ctx.beginPath();
    ctx.arc(0, 0, 11, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = blink ? '#ffe7ac' : '#c9b47c';
    ctx.fillRect(-5, -5, 3, 3);
    ctx.fillRect(2, -5, 3, 3);
  });
  place(36, () => {
    ctx.fillStyle = '#667188';
    ctx.fillRect(-8, -9, 7, 9);
    ctx.fillRect(1, -12, 7, 12);
  });
  place(-60, () => {
    ctx.strokeStyle = '#aab6cc';
    ctx.lineWidth = Math.max(0.6, 1 / (z * size));
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -26);
    ctx.moveTo(-5, -20);
    ctx.lineTo(5, -20);
    ctx.stroke();
    ctx.fillStyle = blink ? C.red : '#6b2830';
    circle(ctx, 0, -27, Math.max(1.4, 2 / (z * size)));
    ctx.fill();
  });
}

/** A marker for a station seen from far away. */
function drawStationPin(ctx, px, py, a) {
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(Math.PI / 2 - a);
  ctx.fillStyle = C.green;
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(4, -5);
  ctx.lineTo(0, -1);
  ctx.lineTo(-4, -5);
  ctx.fill();
  ctx.restore();
}

function drawOrbitalStation(ctx, camera, x, y, time) {
  if (!camera.sees(x, y, 60)) return;
  const px = camera.sx(x);
  const py = camera.sy(y);
  const R = Math.max(16 * camera.zoom, 7);
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(time * 0.3);
  ctx.strokeStyle = '#b9c6dc';
  ctx.lineWidth = Math.max(1.5, R * 0.16);
  circle(ctx, 0, 0, R);
  ctx.stroke();
  ctx.lineWidth = Math.max(1, R * 0.07);
  ctx.beginPath();
  for (let i = 0; i < 4; i++) {
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos((i * Math.PI) / 2) * R, Math.sin((i * Math.PI) / 2) * R);
  }
  ctx.stroke();
  ctx.fillStyle = '#76839c';
  circle(ctx, 0, 0, R * 0.34);
  ctx.fill();
  ctx.fillStyle = Math.sin(time * 4) > 0 ? C.green : '#2d5a40';
  for (let i = 0; i < 4; i++) {
    circle(ctx, Math.cos((i * Math.PI) / 2) * R, Math.sin((i * Math.PI) / 2) * R, Math.max(1.2, R * 0.09));
    ctx.fill();
  }
  ctx.restore();
}

const DERELICT_SHAPES = {
  buoy: [[-3, -5], [3, -5], [4, 3], [0, 7], [-4, 3]],
  pod: [[-5, -4], [0, -7], [5, -4], [5, 4], [0, 8], [-5, 4]],
  antenna: [[-12, 4], [-7, -2], [0, -4], [7, -2], [12, 4], [2, 0], [2, -10], [-2, -10], [-2, 0]],
  vesper: [[0, 18], [6, 9], [7, -9], [13, -18], [5, -13], [-5, -13], [-13, -18], [-7, -9], [-6, 9]],
  wreck: [[0, 9], [4, 3], [1, 0], [5, -3], [2, -7], [-4, -5], [-2, -1], [-5, 2]],
};

function drawDerelict(ctx, camera, body, x, y, time) {
  if (!camera.sees(x, y, 60)) return;
  const shape = DERELICT_SHAPES[body.type] ?? DERELICT_SHAPES.pod;
  const scale = Math.max(camera.zoom, 0.8);
  const spin = body.type === 'vesper' ? 0.15 : time * 0.35;
  ctx.save();
  ctx.translate(camera.sx(x), camera.sy(y));
  ctx.rotate(spin);
  ctx.beginPath();
  shape.forEach(([a, b], i) => (i ? ctx.lineTo(a * scale, -b * scale) : ctx.moveTo(a * scale, -b * scale)));
  ctx.closePath();
  ctx.fillStyle = body.type === 'vesper' ? '#c9bfe8' : '#98a3b8';
  ctx.fill();
  ctx.strokeStyle = C.white;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
  if (body.type !== 'wreck' && Math.sin(time * 5) > 0.6) {
    ctx.fillStyle = C.amber;
    circle(ctx, camera.sx(x), camera.sy(y), Math.max(2, camera.zoom * 1.5));
    ctx.fill();
  }
}

/** A slow space whale, singing three short notes and a long one. */
function drawLeviathan(ctx, camera, body, x, y, time, eph) {
  if (!camera.sees(x, y, 400)) return;
  const px = camera.sx(x);
  const py = camera.sy(y);
  const heading = Math.atan2(eph.vy[body.index] - eph.vy[body.parentIndex], eph.vx[body.index] - eph.vx[body.parentIndex]);
  const k = Math.max(camera.zoom, 0.12);
  const beat = time % 8;
  for (const [at, strength] of [[0, 1], [0.45, 1], [0.9, 1], [1.5, 2.4]]) {
    const age = beat - at;
    if (age < 0 || age > 3) continue;
    ctx.strokeStyle = `rgba(150, 230, 220, ${(0.45 * (1 - age / 3)).toFixed(3)})`;
    ctx.lineWidth = strength * 1.2;
    circle(ctx, px, py, (50 + age * 70) * k);
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(-heading);
  ctx.scale(k, k);
  const sway = Math.sin(time * 1.3) * 7;
  ctx.fillStyle = '#3f8f94';
  ctx.beginPath();
  ctx.moveTo(48, 0);
  ctx.bezierCurveTo(44, -24, -6, -22, -44, -5 + sway * 0.3);
  ctx.lineTo(-72, -18 + sway);
  ctx.quadraticCurveTo(-60, sway, -72, 18 + sway);
  ctx.lineTo(-44, 5 + sway * 0.3);
  ctx.bezierCurveTo(-6, 22, 44, 22, 48, 0);
  ctx.fill();
  ctx.fillStyle = '#5fb4ae';
  ctx.beginPath();
  ctx.moveTo(8, 10);
  ctx.quadraticCurveTo(-8, 36 + sway, -24, 34 + sway);
  ctx.quadraticCurveTo(-10, 18, -6, 10);
  ctx.fill();
  ctx.fillStyle = '#dffcf4';
  circle(ctx, 32, -6, 2.6);
  ctx.fill();
  for (let i = 0; i < 5; i++) {
    ctx.globalAlpha = 0.5 + 0.5 * Math.sin(time * 2 - i);
    circle(ctx, 16 - i * 12, -9 + i * 1.4, 1.7);
    ctx.fill();
  }
  ctx.restore();
}

function drawCometTail(ctx, camera, body, x, y, time) {
  const d = Math.hypot(x, y) || 1;
  const ux = x / d;
  const uy = y / d;
  const length = body.tail * camera.zoom;
  const px = camera.sx(x);
  const py = camera.sy(y);
  const ex = px + ux * length;
  const ey = py - uy * length;
  const g = ctx.createLinearGradient(px, py, ex, ey);
  g.addColorStop(0, 'rgba(170, 225, 255, 0.45)');
  g.addColorStop(1, 'rgba(120, 170, 255, 0)');
  const near = 50 * camera.zoom;
  const far = (50 + body.tail * 0.12) * camera.zoom;
  const nx = uy;
  const ny = ux;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(px + nx * near, py + ny * near);
  ctx.lineTo(ex + nx * far, ey + ny * far);
  ctx.lineTo(ex - nx * far, ey - ny * far);
  ctx.lineTo(px - nx * near, py - ny * near);
  ctx.fill();
  ctx.fillStyle = 'rgba(220, 245, 255, 0.7)';
  for (let i = 0; i < 18; i++) {
    const f = (i * 0.618 + time * 0.12) % 1;
    const s = Math.sin(i * 12.9) * (near + (far - near) * f) * 0.8;
    ctx.fillRect(px + ux * length * f + nx * s, py - uy * length * f + ny * s, 1.5, 1.5);
  }
}

/** Names and masses, drawn after everything so they stay readable. */
export function drawBodyLabels(ctx, camera, game, state, compact) {
  const system = game.system;
  const eph = state.eph;
  const z = camera.zoom;
  const target = game.resolveTarget();
  // Heaviest first: they win when names compete for room.
  const order = system.bodies.filter((b) => !b.removed && b.kind !== 'barycenter').sort((a, b) => b.mu - a.mu);
  for (const body of order) {
    const x = eph.x[body.index];
    const y = eph.y[body.index];
    const R = body.radius * z;
    const px = camera.sx(x);
    const py = camera.sy(y) + Math.max(R, 6) + 12;
    const huge = R > camera.h * 0.45;
    if (huge ? !camera.sees(x, y, body.radius) : px < 0 || px > camera.w || py < 0 || py > camera.h) continue;
    const minor = body.kind !== 'planet' && body.kind !== 'star';
    if (minor && z < 0.09 && !body.station) continue;
    const size = compact ? 10 : 11;
    const lines = [];
    const name = body.kind === 'station' ? body.station.name : body.name;
    // The target marker already names it.
    if (!(target?.body === body && target.name === name)) lines.push({ text: name, color: C.ink, size });
    // Worlds and stars always say what they weigh; a distant moon need not.
    if (body.mu && (!minor || huge || z * body.soi > 26)) {
      const pips = massPips(body);
      lines.push({ text: `${'●'.repeat(pips)}${'○'.repeat(6 - pips)} ${massText(body)}`, color: C.dim, size: size - 1 });
    }
    if (!lines.length) continue;
    const above = camera.sy(y) - Math.max(R, 6) - 24;
    const spots = huge ? groundSpots(camera, state, x, y, R) : [{ x: px, y: py, align: 'center' }, { x: px, y: above, align: 'center' }];
    if (spots.length) labels.add(PRIORITY.name, lines, spots, false, `name:${body.id}`);
  }
}

/**
 * Places for the name of a world too big to fit under: on its own ground,
 * beneath the ship or beside that, and clear of the panels.
 */
function groundSpots(camera, state, x, y, R) {
  const cx = camera.sx(x);
  const cy = camera.sy(y);
  const dx = camera.sx(state.x) - cx;
  const dy = camera.sy(state.y) - cy;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const { x0, y0, x1, y1 } = camera.safe;
  const spots = [];
  for (const [depth, side] of [[50, 0], [50, 130], [50, -130], [110, 0], [110, 130], [110, -130]]) {
    const px = clamp(cx + ux * (R - depth) - uy * side, x0 + 70, x1 - 70);
    const py = clamp(cy + uy * (R - depth) + ux * side, y0 + 20, y1 - 30);
    if (Math.hypot(px - cx, py - cy) < R - 20) spots.push({ x: px, y: py, align: 'center' });
  }
  return spots;
}

/** One to six dots: how hard this body pulls, on a logarithmic scale. */
export function massPips(body) {
  return clamp(Math.round(Math.log10(body.mu / 1e4) * 1.4), 1, 6);
}

/** Surface gravity for worlds, suns' worth of mass for stars. */
export function massText(body) {
  if (body.kind === 'star') return `${(body.mu / 2e8).toFixed(1)} suns`;
  return `g ${Math.round(body.mu / (body.radius * body.radius))}`;
}
