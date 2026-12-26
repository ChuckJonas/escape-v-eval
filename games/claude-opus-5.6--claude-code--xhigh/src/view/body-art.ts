/** Stars, planets, moons, stations, and rocks, drawn as clean vector shapes. */
import { TAU, clamp } from '../core/math.ts';
import { Rng, hashSeed } from '../core/rng.ts';
import { spinAngle, type Ephemeris } from '../sim/ephemeris.ts';
import type { Body, DebrisBelt, Rock, Station, StarSystem } from '../universe/types.ts';
import type { Camera, Rect } from './camera.ts';
import { C, alpha } from './palette.ts';

/** Surface marks in units of the body radius, in the body's own frame. */
interface Marks {
  fills: { path: Path2D; color: string }[];
  lines: { path: Path2D; color: string; width: number }[];
}

const marksCache = new Map<string, Marks>();

function blob(rng: Rng, x: number, y: number, size: number, lobes: number): Path2D {
  const path = new Path2D();
  const phase = rng.range(0, TAU);
  const wobble = rng.range(0.15, 0.32);
  for (let k = 0; k <= 26; k++) {
    const a = (k / 26) * TAU;
    const r = size * (1 + wobble * Math.sin(a * lobes + phase) + 0.12 * Math.sin(a * (lobes + 3) + phase * 2));
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r * 0.8;
    if (k === 0) path.moveTo(px, py);
    else path.lineTo(px, py);
  }
  path.closePath();
  return path;
}

function makeMarks(body: Body): Marks {
  const rng = new Rng(hashSeed(body.seed, 21));
  const { light, dark, accent, base } = body.palette;
  const marks: Marks = { fills: [], lines: [] };
  const spot = (reach = 0.85): [number, number] => {
    const a = rng.range(0, TAU);
    const r = Math.sqrt(rng.next()) * reach;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  const craters = (count: number, size: [number, number]): void => {
    for (let k = 0; k < count; k++) {
      const [x, y] = spot(0.88);
      const r = rng.range(...size);
      const hole = new Path2D();
      hole.arc(x, y, r, 0, TAU);
      marks.fills.push({ path: hole, color: alpha(dark, 0.35) });
      const rim = new Path2D();
      rim.arc(x, y, r, 0.6, 3.4);
      marks.lines.push({ path: rim, color: alpha(light, 0.5), width: 0.012 });
    }
  };
  switch (body.surface) {
    case 'ocean':
    case 'jungle': {
      for (let k = 0; k < 6; k++) marks.fills.push({ path: blob(rng, ...spot(0.75), rng.range(0.14, 0.34), rng.int(2, 4)), color: alpha(k % 3 === 2 ? light : accent, 0.55) });
      for (let k = 0; k < 7; k++) {
        const cloud = new Path2D();
        const r = rng.range(0.25, 0.92);
        const a = rng.range(0, TAU);
        cloud.arc(0, 0, r, a, a + rng.range(0.35, 1));
        marks.lines.push({ path: cloud, color: alpha('#f4f6f0', 0.34), width: rng.range(0.02, 0.05) });
      }
      break;
    }
    case 'desert':
      for (let k = 0; k < 9; k++) {
        const dune = new Path2D();
        const y = -0.85 + k * 0.21;
        dune.moveTo(-1, y);
        for (let q = 1; q <= 10; q++) dune.lineTo(-1 + q * 0.2, y + 0.05 * Math.sin(q * 1.3 + k * 2 + (body.seed % 7)));
        marks.lines.push({ path: dune, color: alpha(k % 2 ? light : dark, 0.4), width: rng.range(0.015, 0.045) });
      }
      craters(4, [0.04, 0.1]);
      break;
    case 'ice':
      for (let k = 0; k < 11; k++) {
        const crack = new Path2D();
        let [x, y] = spot();
        let a = rng.range(0, TAU);
        crack.moveTo(x, y);
        for (let q = 0; q < 5; q++) {
          a += rng.range(-0.8, 0.8);
          x += Math.cos(a) * 0.14;
          y += Math.sin(a) * 0.14;
          crack.lineTo(x, y);
        }
        marks.lines.push({ path: crack, color: alpha(k % 2 ? '#ffffff' : dark, 0.42), width: 0.014 });
      }
      break;
    case 'lava':
      for (let k = 0; k < 5; k++) marks.fills.push({ path: blob(rng, ...spot(0.7), rng.range(0.14, 0.3), 3), color: alpha(dark, 0.6) });
      for (let k = 0; k < 9; k++) {
        const river = new Path2D();
        let [x, y] = spot();
        let a = rng.range(0, TAU);
        river.moveTo(x, y);
        for (let q = 0; q < 6; q++) {
          a += rng.range(-1, 1);
          x += Math.cos(a) * 0.11;
          y += Math.sin(a) * 0.11;
          river.lineTo(x, y);
        }
        marks.lines.push({ path: river, color: alpha(accent, 0.85), width: rng.range(0.012, 0.03) });
      }
      break;
    case 'iron':
      for (let k = 0; k < 12; k++) {
        const seam = new Path2D();
        const y = -0.95 + k * 0.17;
        seam.moveTo(-1, y - 0.2);
        seam.lineTo(1, y + 0.2);
        marks.lines.push({ path: seam, color: alpha(k % 4 === 0 ? accent : dark, 0.4), width: k % 4 === 0 ? 0.03 : 0.012 });
      }
      craters(5, [0.05, 0.13]);
      break;
    case 'gas': {
      let y = -1;
      for (let k = 0; y < 1; k++) {
        const band = new Path2D();
        const height = rng.range(0.1, 0.26);
        band.rect(-1.05, y, 2.1, height);
        marks.fills.push({ path: band, color: alpha([light, dark, accent, base][k % 4]!, 0.42) });
        y += height;
      }
      const storm = new Path2D();
      storm.ellipse(rng.range(-0.4, 0.4), rng.range(-0.4, 0.5), 0.2, 0.1, 0, 0, TAU);
      marks.fills.push({ path: storm, color: alpha(accent, 0.7) });
      marks.lines.push({ path: storm, color: alpha(light, 0.7), width: 0.015 });
      break;
    }
    default:
      for (let k = 0; k < 3; k++) marks.fills.push({ path: blob(rng, ...spot(0.6), rng.range(0.2, 0.36), 3), color: alpha(dark, 0.28) });
      craters(body.kind === 'moon' ? 9 : 14, [0.04, body.kind === 'moon' ? 0.19 : 0.14]);
  }
  return marks;
}

function marksOf(body: Body): Marks {
  const key = `${body.id}:${body.seed}`;
  let marks = marksCache.get(key);
  if (!marks) {
    marks = makeMarks(body);
    marksCache.set(key, marks);
    if (marksCache.size > 160) marksCache.delete(marksCache.keys().next().value!);
  }
  return marks;
}

/** Outline of the visible ground. Far away the body is a plain circle. */
function traceGround(ctx: CanvasRenderingContext2D, body: Body, x: number, y: number, r: number, scale: number, turn: number, view: Rect, sink = 0): void {
  ctx.beginPath();
  const heights = body.terrain;
  if (!heights || r < 60) {
    ctx.arc(x, y, Math.max(0, r - sink * scale), 0, TAU);
    return;
  }
  const n = heights.length;
  // Close up, only the part near the screen gets full detail.
  const seen = Math.hypot(view.w / 2, view.h / 2) + 40;
  const toScreen = Math.atan2(view.y + view.h / 2 - y, view.x + view.w / 2 - x) - turn;
  const half = r > seen * 1.5 ? Math.min(Math.PI, (seen * 1.4) / r) : Math.PI;
  const step = TAU / n;
  const from = Math.floor((toScreen - half) / step);
  const to = Math.ceil((toScreen + half) / step);
  for (let k = from; k <= to; k++) {
    const a = k * step + turn;
    const rr = r + (heights[((k % n) + n) % n]! - sink) * scale;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (k === from) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  if (half < Math.PI) {
    const mid = toScreen + turn + Math.PI;
    ctx.lineTo(x + Math.cos(mid - 1) * r * 0.2, y + Math.sin(mid - 1) * r * 0.2);
  }
  ctx.closePath();
}

export interface BodyDrawContext {
  ctx: CanvasRenderingContext2D;
  camera: Camera;
  /** Part of the screen to draw on. */
  view: Rect;
  t: number;
  eph: Ephemeris;
  system: StarSystem;
}

const outside = (view: Rect, x: number, y: number, margin: number): boolean =>
  x < view.x - margin || y < view.y - margin || x > view.x + view.w + margin || y > view.y + view.h + margin;

export function drawBody(d: BodyDrawContext, body: Body): void {
  const { ctx, camera, view, t, eph, system } = d;
  const x = camera.sx(eph.x[body.index]!);
  const y = camera.sy(eph.y[body.index]!);
  const r = body.radius * camera.scale;
  const margin = r + (body.air?.height ?? 0) * camera.scale + (body.heat ? r * 4 : 60);
  if (outside(view, x, y, margin)) return;
  if (body.kind === 'star') return drawStar(d, body, x, y, r);
  const shown = Math.max(r, body.kind === 'planet' ? 3 : 2);
  const turn = spinAngle(body, t);
  const sun = Math.atan2(system.y - eph.y[body.index]!, system.x - eph.x[body.index]!);

  if (body.kind === 'comet') drawTail(ctx, x, y, shown, sun, camera.scale);
  if (body.air) drawAir(ctx, body, x, y, shown, camera.scale);

  ctx.save();
  traceGround(ctx, body, x, y, shown, camera.scale, turn, view);
  ctx.fillStyle = body.palette.base;
  ctx.fill();
  if (shown > 7) {
    ctx.clip();
    ctx.save();
    ctx.translate(x, y);
    // Cloud bands stay level. Solid ground turns.
    if (body.surface !== 'gas') ctx.rotate(turn);
    ctx.scale(shown, shown);
    const marks = marksOf(body);
    for (const f of marks.fills) {
      ctx.fillStyle = f.color;
      ctx.fill(f.path);
    }
    for (const l of marks.lines) {
      ctx.strokeStyle = l.color;
      ctx.lineWidth = Math.max(l.width, 0.7 / shown);
      ctx.stroke(l.path);
    }
    ctx.restore();
  }
  // Night side.
  const lx = Math.cos(sun);
  const ly = Math.sin(sun);
  const shade = ctx.createLinearGradient(x + lx * shown, y + ly * shown, x - lx * shown, y - ly * shown);
  shade.addColorStop(0, 'rgba(255,248,225,0.16)');
  shade.addColorStop(0.42, 'rgba(6,9,15,0.05)');
  shade.addColorStop(0.62, 'rgba(6,9,15,0.52)');
  shade.addColorStop(1, 'rgba(6,9,15,0.8)');
  ctx.fillStyle = shade;
  if (shown > 7) ctx.fillRect(x - shown * 1.1, y - shown * 1.1, shown * 2.2, shown * 2.2);
  else ctx.fill();
  if (body.solid && r > 160) {
    // Strata below the ground, as in a geology chart.
    ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) {
      traceGround(ctx, body, x, y, r, camera.scale, turn, view, k * 4.2);
      ctx.strokeStyle = alpha(body.palette.light, 0.2 - k * 0.045);
      ctx.stroke();
    }
  }
  ctx.restore();

  traceGround(ctx, body, x, y, shown, camera.scale, turn, view);
  ctx.strokeStyle = alpha(body.palette.light, 0.85);
  ctx.lineWidth = r > 60 ? 1.5 : 1;
  ctx.stroke();
  if (body.hasRings) drawRingLines(ctx, x, y, r);
}

function drawStar(d: BodyDrawContext, body: Body, x: number, y: number, r: number): void {
  const { ctx, t } = d;
  const { base, light, dark } = body.palette;
  if (body.surface === 'void') return drawHole(ctx, x, y, r, t);
  const shown = Math.max(r, 5);
  const reach = shown * (body.surface === 'pulsar' ? 7 : 2.6) + 20;
  const glow = ctx.createRadialGradient(x, y, shown * 0.6, x, y, reach);
  glow.addColorStop(0, alpha(base, 0.5));
  glow.addColorStop(0.35, alpha(base, 0.16));
  glow.addColorStop(1, alpha(base, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(x - reach, y - reach, reach * 2, reach * 2);
  const face = ctx.createRadialGradient(x, y, 0, x, y, shown);
  face.addColorStop(0, light);
  face.addColorStop(0.7, base);
  face.addColorStop(1, dark);
  ctx.fillStyle = face;
  ctx.beginPath();
  ctx.arc(x, y, shown, 0, TAU);
  ctx.fill();
  if (shown < 16) return;
  // Slow granules and a corona of fine lines.
  ctx.lineWidth = 1;
  ctx.strokeStyle = alpha(light, 0.45);
  for (let k = 0; k < 4; k++) {
    ctx.beginPath();
    ctx.arc(x, y, shown * (0.3 + k * 0.17), t * 0.05 * (k % 2 ? 1 : -1) + k, t * 0.05 * (k % 2 ? 1 : -1) + k + 1.6 + k * 0.3);
    ctx.stroke();
  }
  ctx.strokeStyle = alpha(base, 0.35);
  ctx.beginPath();
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * TAU + t * 0.01;
    const l = shown * (1.05 + 0.09 * (1 + Math.sin(k * 5.3 + t * 0.7)));
    ctx.moveTo(x + Math.cos(a) * shown * 1.03, y + Math.sin(a) * shown * 1.03);
    ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
  }
  ctx.stroke();
}

function drawHole(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, t: number): void {
  const shown = Math.max(r, 4);
  const reach = shown * 4.4;
  const disc = ctx.createRadialGradient(x, y, shown, x, y, reach);
  disc.addColorStop(0, 'rgba(255,214,150,0.95)');
  disc.addColorStop(0.12, 'rgba(255,170,90,0.6)');
  disc.addColorStop(0.45, 'rgba(200,90,60,0.2)');
  disc.addColorStop(1, 'rgba(120,50,50,0)');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(x, y, reach, 0, TAU);
  ctx.fill();
  if (shown > 6) {
    ctx.lineWidth = 1;
    for (let k = 0; k < 9; k++) {
      const rr = shown * (1.25 + k * 0.33);
      const a = -t * (2.6 / (1 + k * 0.5)) + k * 1.9;
      ctx.strokeStyle = alpha('#ffd9a0', 0.5 - k * 0.045);
      ctx.beginPath();
      ctx.arc(x, y, rr, a, a + 2.1);
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.arc(x, y, shown, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#fff1d6';
  ctx.lineWidth = Math.max(1.2, shown * 0.05);
  ctx.stroke();
}

function drawAir(ctx: CanvasRenderingContext2D, body: Body, x: number, y: number, r: number, scale: number): void {
  const top = r + body.air!.height * scale;
  if (top - r < 1) return;
  const haze = ctx.createRadialGradient(x, y, r * 0.98, x, y, top);
  haze.addColorStop(0, alpha(body.air!.color, 0.42));
  haze.addColorStop(0.5, alpha(body.air!.color, 0.12));
  haze.addColorStop(1, alpha(body.air!.color, 0));
  ctx.fillStyle = haze;
  ctx.beginPath();
  ctx.arc(x, y, top, 0, TAU);
  ctx.fill();
  if (top > 40) {
    ctx.strokeStyle = alpha(body.air!.color, 0.3);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawRingLines(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  if (r < 4) return;
  ctx.lineWidth = 1;
  for (let k = 0; k < 6; k++) {
    ctx.strokeStyle = alpha(C.ink, 0.1 + 0.05 * (k % 3));
    ctx.beginPath();
    ctx.arc(x, y, r * (1.43 + k * 0.07), 0, TAU);
    ctx.stroke();
  }
}

function drawTail(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, sun: number, scale: number): void {
  const length = Math.max(26, 420 * scale);
  const away = sun + Math.PI;
  const ex = x + Math.cos(away) * length;
  const ey = y + Math.sin(away) * length;
  const fade = ctx.createLinearGradient(x, y, ex, ey);
  fade.addColorStop(0, 'rgba(200,232,240,0.42)');
  fade.addColorStop(1, 'rgba(200,232,240,0)');
  ctx.fillStyle = fade;
  const nx = -Math.sin(away);
  const ny = Math.cos(away);
  ctx.beginPath();
  ctx.moveTo(x + nx * r, y + ny * r);
  ctx.lineTo(ex + nx * length * 0.13, ey + ny * length * 0.13);
  ctx.lineTo(ex - nx * length * 0.13, ey - ny * length * 0.13);
  ctx.lineTo(x - nx * r, y - ny * r);
  ctx.fill();
}

/** Lines of equal pull. More rings, farther out: more mass. */
export function drawGravityContours(d: BodyDrawContext, body: Body, strength: number): void {
  if (body.kind === 'star' || strength <= 0) return;
  const { ctx, camera, eph } = d;
  const x = camera.sx(eph.x[body.index]!);
  const y = camera.sy(eph.y[body.index]!);
  ctx.lineWidth = 1;
  for (const g of [8, 4, 2, 1, 0.5]) {
    const r = Math.sqrt(body.mu / g);
    if (r < body.radius * 1.12 || r > body.zone * 1.02) continue;
    const px = r * camera.scale;
    if (px < 14) continue;
    ctx.strokeStyle = alpha(C.steel, strength * (g >= 4 ? 0.26 : 0.18) * clamp((px - 14) / 30, 0, 1));
    ctx.setLineDash([1, 7]);
    ctx.beginPath();
    ctx.arc(x, y, px, 0, TAU);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

// --- Stations -----------------------------------------------------------------

/** Buildings beside the pad. The origin is on the ground, up is -y, units are metres. */
export function drawStation(d: BodyDrawContext, body: Body, station: Station): void {
  const { ctx, camera, eph, t } = d;
  const angle = station.longitude + spinAngle(body, t);
  const ground = body.radius + groundLevel(body, station.longitude);
  const x = camera.sx(eph.x[body.index]! + Math.cos(angle) * ground);
  const y = camera.sy(eph.y[body.index]! + Math.sin(angle) * ground);
  const s = camera.scale;
  if (outside(d.view, x, y, 90 * s)) return;
  if (s < 0.45) {
    // A lit dot is enough from far away.
    if (body.radius * s > 12) {
      ctx.fillStyle = C.ink;
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle + Math.PI / 2);
  ctx.scale(s, s);
  const line = Math.max(0.35, 1 / s);
  ctx.lineWidth = line;
  ctx.lineJoin = 'round';

  // Pad: an airmail stripe.
  for (let k = -6; k < 6; k++) {
    ctx.fillStyle = k % 2 === 0 ? C.mailRed : ((k + 6) >> 1) % 2 ? C.mailBlue : C.ink;
    ctx.beginPath();
    ctx.moveTo(k * 2, 0.9);
    ctx.lineTo(k * 2 + 2, 0.9);
    ctx.lineTo(k * 2 + 2.6, -0.3);
    ctx.lineTo(k * 2 + 0.6, -0.3);
    ctx.fill();
  }
  const blink = (t * 0.8) % 1 < 0.5;
  for (const px of [-13.5, 13.5]) {
    ctx.fillStyle = blink ? C.risky : alpha(C.risky, 0.3);
    ctx.beginPath();
    ctx.arc(px, -1.2, 0.8, 0, TAU);
    ctx.fill();
  }

  const wall = '#2a3440';
  const box = (bx: number, bw: number, bh: number): void => {
    ctx.fillStyle = wall;
    ctx.strokeStyle = alpha(C.ink, 0.85);
    ctx.beginPath();
    ctx.rect(bx, -bh, bw, bh + 1);
    ctx.fill();
    ctx.stroke();
  };
  const window = (wx: number, wy: number): void => {
    ctx.fillStyle = '#ffd98a';
    ctx.fillRect(wx, wy, 1.4, 1.6);
  };
  const mast = (mx: number, height: number): void => {
    ctx.strokeStyle = alpha(C.ink, 0.85);
    ctx.beginPath();
    ctx.moveTo(mx, 0);
    ctx.lineTo(mx, -height);
    ctx.stroke();
    ctx.fillStyle = blink ? C.mailRed : alpha(C.mailRed, 0.35);
    ctx.beginPath();
    ctx.arc(mx, -height, 0.9, 0, TAU);
    ctx.fill();
  };

  if (station.tier === 'port') {
    box(19, 13, 7);
    box(34, 8, 12);
    ctx.fillStyle = wall;
    ctx.beginPath();
    ctx.arc(25.5, -7, 5, Math.PI, 0);
    ctx.fill();
    ctx.stroke();
    for (let k = 0; k < 4; k++) window(20.5 + k * 3, -4.6);
    for (let k = 0; k < 3; k++) window(37.2, -10.4 + k * 3);
    mast(44, 21);
    // Flag of the Office.
    ctx.fillStyle = C.mailRed;
    ctx.beginPath();
    ctx.moveTo(44, -19);
    ctx.lineTo(50, -17.6 + Math.sin(t * 3) * 0.5);
    ctx.lineTo(44, -15.5);
    ctx.fill();
  } else if (station.tier === 'depot') {
    for (const tx of [19, 27.5]) {
      ctx.fillStyle = wall;
      ctx.strokeStyle = alpha(C.ink, 0.85);
      ctx.beginPath();
      ctx.roundRect(tx, -9, 7, 10, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = alpha(C.mailBlue, 0.95);
      ctx.beginPath();
      ctx.moveTo(tx, -5);
      ctx.lineTo(tx + 7, -5);
      ctx.stroke();
    }
    box(37, 6, 5);
    window(39, -3.8);
    mast(47, 13);
  } else {
    // A pillar box, exactly as it looked on Earth.
    ctx.fillStyle = C.mailRed;
    ctx.strokeStyle = alpha(C.ink, 0.9);
    ctx.beginPath();
    ctx.rect(20, -7.5, 4.6, 8.5);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(22.3, -7.5, 3, 1.6, 0, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#140d0d';
    ctx.fillRect(21, -6.2, 2.6, 0.7);
    mast(30, 14);
  }
  ctx.restore();
}

/** Height of the ground at a longitude, without a time. */
function groundLevel(body: Body, longitude: number): number {
  const heights = body.terrain;
  if (!heights) return 0;
  const n = heights.length;
  return heights[Math.floor((((longitude / TAU) % 1) + 1) % 1 * n) % n]!;
}

/** Red flag with a circle of light at a mission mark. */
export function drawSite(d: BodyDrawContext, body: Body, longitude: number): void {
  const { ctx, camera, eph, t } = d;
  const angle = longitude + spinAngle(body, t);
  const ground = body.radius + groundLevel(body, longitude);
  const x = camera.sx(eph.x[body.index]! + Math.cos(angle) * ground);
  const y = camera.sy(eph.y[body.index]! + Math.sin(angle) * ground);
  const s = Math.max(camera.scale, 0.55);
  if (body.radius * camera.scale < 9) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle + Math.PI / 2);
  ctx.scale(s, s);
  ctx.strokeStyle = C.target;
  ctx.fillStyle = C.target;
  ctx.lineWidth = Math.max(0.4, 1.2 / s);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -15);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -15);
  ctx.lineTo(8, -12.5);
  ctx.lineTo(0, -10);
  ctx.fill();
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.ellipse(0, 0, 14, 2.4, 0, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

// --- Rocks ----------------------------------------------------------------------

export function drawBelt(d: BodyDrawContext, belt: DebrisBelt): void {
  const { ctx, camera, eph, t, system, view } = d;
  const k = belt.host ? belt.host.index : -1;
  const hx = k < 0 ? system.x : eph.x[k]!;
  const hy = k < 0 ? system.y : eph.y[k]!;
  const cx = camera.sx(hx);
  const cy = camera.sy(hy);
  const mid = ((belt.inner + belt.outer) / 2) * camera.scale;
  const width = (belt.outer - belt.inner) * camera.scale;
  if (mid > 12 && !belt.host) {
    ctx.strokeStyle = alpha(C.steel, 0.055);
    ctx.lineWidth = Math.max(1, width);
    ctx.beginPath();
    ctx.arc(cx, cy, mid, 0, TAU);
    ctx.stroke();
  }
  for (const rock of belt.rocks) {
    const a = rock.phase + rock.rate * t;
    const x = cx + Math.cos(a) * rock.orbitRadius * camera.scale;
    const y = cy + Math.sin(a) * rock.orbitRadius * camera.scale;
    const r = rock.size * camera.scale;
    if (outside(view, x, y, r)) continue;
    if (r < 1.6) {
      ctx.fillStyle = alpha(C.steel, 0.65);
      ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6);
      continue;
    }
    traceRock(ctx, rock, x, y, r, a * 3);
    ctx.fillStyle = '#4a4742';
    ctx.fill();
    ctx.strokeStyle = alpha('#cfc3ab', 0.8);
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function traceRock(ctx: CanvasRenderingContext2D, rock: Rock, x: number, y: number, r: number, turn: number): void {
  ctx.beginPath();
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * TAU + turn;
    const rr = r * (0.82 + 0.2 * Math.sin(k * 2.7 + (rock.seed % 10)));
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}
