import { clamp, TAU } from '../core/math.ts';
import { Rng } from '../core/rng.ts';
import type { Body, Terrain } from '../sim/body.ts';
import { alpha, COLORS, mix } from './palette.ts';

/** A closed shape on the unit disc. */
type Blob = Array<[number, number]>;

interface Marking {
  kind: 'blob' | 'crater' | 'band' | 'crack' | 'spot';
  tone: 'dark' | 'light';
  strength: number;
  points: Blob;
  x: number;
  y: number;
  r: number;
}

interface RimItem {
  angle: number;
  kind: 'tree' | 'rock' | 'spike' | 'dome' | 'mast' | 'tower' | 'hut' | 'vent';
  size: number;
}

/** The drawing of one body, rolled once from its seed. */
interface BodyArt {
  markings: Marking[];
  rim: RimItem[];
}

const cache = new Map<string, BodyArt>();

function blob(rng: Rng, x: number, y: number, r: number, rough: number): Blob {
  const n = 11;
  const phase = rng.range(0, TAU);
  return Array.from({ length: n }, (_, i) => {
    const a = phase + (i / n) * TAU;
    const d = r * (1 + rng.range(-rough, rough));
    return [x + Math.cos(a) * d, y + Math.sin(a) * d * 0.85];
  });
}

const RIM_ITEMS: Partial<Record<Terrain, ReadonlyArray<RimItem['kind']>>> = {
  terra: ['tree', 'tree', 'tree', 'rock'],
  ocean: ['tree', 'rock'],
  desert: ['rock', 'spike', 'rock'],
  ice: ['spike', 'spike', 'rock'],
  rock: ['rock'],
  lava: ['vent', 'rock', 'vent'],
  toxic: ['dome', 'spike'],
  iron: ['spike', 'rock'],
  crystal: ['spike'],
};

function makeArt(body: Body): BodyArt {
  const rng = new Rng(body.look.seed, body.id, 'art');
  const markings: Marking[] = [];
  const add = (part: Partial<Marking> & Pick<Marking, 'kind'>) => markings.push({
    tone: 'dark', strength: 1, points: [], x: 0, y: 0, r: 0, ...part,
  });
  const scatter = (count: number, make: (x: number, y: number) => void) => {
    for (let i = 0; i < count; i++) {
      const a = rng.range(0, TAU);
      const d = Math.sqrt(rng.next()) * 0.92;
      make(Math.cos(a) * d, Math.sin(a) * d);
    }
  };
  const craters = (count: number, largest: number) => scatter(count, (x, y) => add({
    kind: 'crater', x, y, r: rng.range(0.03, largest), strength: rng.range(0.5, 1),
  }));

  switch (body.terrain) {
    case 'terra':
      scatter(5, (x, y) => add({ kind: 'blob', points: blob(rng, x, y, rng.range(0.16, 0.42), 0.35) }));
      scatter(4, (x, y) => add({ kind: 'blob', tone: 'light', strength: 0.5, points: blob(rng, x, y, rng.range(0.06, 0.14), 0.4) }));
      add({ kind: 'blob', tone: 'light', strength: 0.9, points: blob(rng, 0, 0, 0.13, 0.25) });
      break;
    case 'ocean':
      scatter(6, (x, y) => add({ kind: 'blob', tone: 'light', strength: 0.55, points: blob(rng, x, y, rng.range(0.04, 0.12), 0.4) }));
      for (let i = 0; i < 4; i++) add({ kind: 'band', r: rng.range(0.3, 0.95), strength: 0.3 });
      break;
    case 'desert':
      for (let i = 0; i < 6; i++) add({ kind: 'band', r: 0.18 + i * 0.14 + rng.range(-0.04, 0.04), strength: rng.range(0.25, 0.6) });
      craters(6, 0.09);
      break;
    case 'gas':
      for (let i = 0; i < 9; i++) {
        add({ kind: 'band', tone: i % 2 ? 'dark' : 'light', r: 0.14 + i * 0.1 + rng.range(-0.02, 0.02), strength: rng.range(0.35, 0.8) });
      }
      scatter(3, (x, y) => add({ kind: 'spot', x, y, r: rng.range(0.05, 0.12), tone: rng.chance(0.5) ? 'dark' : 'light' }));
      break;
    case 'lava':
      for (let i = 0; i < 9; i++) {
        let a = rng.range(0, TAU);
        let d = rng.range(0, 0.3);
        const points: Blob = [];
        for (let s = 0; s < 6; s++) {
          points.push([Math.cos(a) * d, Math.sin(a) * d]);
          a += rng.range(-0.35, 0.35);
          d += rng.range(0.08, 0.2);
        }
        add({ kind: 'crack', points, strength: rng.range(0.6, 1) });
      }
      break;
    case 'ice':
      for (let i = 0; i < 7; i++) {
        const a = rng.range(0, TAU);
        const b = a + rng.range(1.2, 2.6);
        add({ kind: 'crack', points: [[Math.cos(a), Math.sin(a)], [rng.range(-0.2, 0.2), rng.range(-0.2, 0.2)], [Math.cos(b), Math.sin(b)]], strength: 0.4 });
      }
      craters(5, 0.08);
      break;
    case 'toxic':
      for (let i = 0; i < 5; i++) add({ kind: 'band', r: rng.range(0.2, 0.95), strength: 0.5 });
      scatter(5, (x, y) => add({ kind: 'blob', strength: 0.5, points: blob(rng, x, y, rng.range(0.1, 0.25), 0.3) }));
      break;
    case 'crystal':
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + rng.range(-0.1, 0.1);
        add({ kind: 'crack', tone: i % 2 ? 'dark' : 'light', points: [[0, 0], [Math.cos(a), Math.sin(a)]], strength: 0.7 });
      }
      break;
    case 'metal':
      break;
    default:
      craters(14, 0.16);
      scatter(3, (x, y) => add({ kind: 'blob', strength: 0.35, points: blob(rng, x, y, rng.range(0.15, 0.3), 0.3) }));
  }

  const rim: RimItem[] = [];
  const kinds = RIM_ITEMS[body.terrain];
  if (kinds) {
    const count = Math.round(body.radius * rng.range(0.16, 0.26));
    for (let i = 0; i < count; i++) {
      rim.push({ angle: rng.range(0, TAU), kind: rng.pick(kinds), size: rng.range(2, 6.5) });
    }
  }
  if (body.port && body.kind !== 'station') {
    // Settlements all around, because ships may land anywhere.
    for (let c = 0; c < 5; c++) {
      const middle = (c / 5) * TAU + rng.range(-0.2, 0.2);
      const spread = 9 / body.radius;
      const row: RimItem['kind'][] = ['hut', 'mast', 'dome', 'tower', 'hut', 'dome'];
      row.forEach((kind, i) => rim.push({
        angle: middle + (i - 2.5) * spread * rng.range(0.9, 1.3), kind, size: rng.range(5, 9),
      }));
    }
  }
  return { markings, rim };
}

function artOf(body: Body): BodyArt {
  let art = cache.get(body.id + body.look.seed);
  if (!art) {
    if (cache.size > 300) cache.clear();
    cache.set(body.id + body.look.seed, (art = makeArt(body)));
  }
  return art;
}

export interface BodyPose {
  /** Screen position and pixels per metre. */
  x: number;
  y: number;
  zoom: number;
  /** Current rotation of the surface. */
  turn: number;
  /** Screen direction from the body to its sun, in radians. */
  sunAngle: number;
  time: number;
}

/** Draws a planet, a moon, a station, a wreck, or a comet. */
export function drawBody(ctx: CanvasRenderingContext2D, body: Body, pose: BodyPose): void {
  const r = Math.max(body.radius * pose.zoom, body.kind === 'moon' || body.radius < 50 ? 2 : 3);
  if (body.kind === 'comet') drawTail(ctx, body, pose, r);
  if (body.look.ring) drawRing(ctx, body, pose);
  if (body.atmosphere) drawAir(ctx, body, pose, r);
  if (body.kind === 'station') {
    drawStation(ctx, body, pose, r);
    return;
  }
  if (body.kind === 'derelict') {
    drawWreck(ctx, body, pose, r);
    return;
  }
  const art = artOf(body);
  if (r > 26) drawRim(ctx, body, art, pose, r);

  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.fillStyle = body.look.base;
  ctx.fill();
  if (r > 7) {
    ctx.save();
    ctx.clip();
    ctx.rotate(pose.turn);
    for (const marking of art.markings) drawMarking(ctx, body, marking, r, pose.time);
    ctx.restore();
  }
  shadeNight(ctx, r, pose.sunAngle);
  if (r > 5) {
    ctx.beginPath();
    ctx.arc(0, 0, r, pose.sunAngle - 1.35, pose.sunAngle + 1.35);
    ctx.strokeStyle = alpha(body.look.light, 0.85);
    ctx.lineWidth = clamp(r * 0.02, 1, 2.5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawMarking(ctx: CanvasRenderingContext2D, body: Body, m: Marking, r: number, time: number): void {
  const color = m.tone === 'dark' ? body.look.dark : body.look.light;
  switch (m.kind) {
    case 'blob': {
      const p = m.points;
      ctx.beginPath();
      const last = p[p.length - 1]!;
      ctx.moveTo(((last[0] + p[0]![0]) / 2) * r, ((last[1] + p[0]![1]) / 2) * r);
      for (let i = 0; i < p.length; i++) {
        const a = p[i]!;
        const b = p[(i + 1) % p.length]!;
        ctx.quadraticCurveTo(a[0] * r, a[1] * r, ((a[0] + b[0]) / 2) * r, ((a[1] + b[1]) / 2) * r);
      }
      ctx.fillStyle = alpha(color, m.strength);
      ctx.fill();
      break;
    }
    case 'crater':
      if (m.r * r < 1) return;
      ctx.beginPath();
      ctx.arc(m.x * r, m.y * r, m.r * r, 0, TAU);
      ctx.fillStyle = alpha(body.look.dark, 0.55 * m.strength);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(m.x * r, m.y * r, m.r * r, 0.4, 2.8);
      ctx.strokeStyle = alpha(body.look.light, 0.5 * m.strength);
      ctx.lineWidth = Math.max(0.7, m.r * r * 0.12);
      ctx.stroke();
      break;
    case 'band':
      ctx.beginPath();
      ctx.arc(0, 0, m.r * r, 0, TAU);
      ctx.strokeStyle = alpha(color, m.strength);
      ctx.lineWidth = r * (body.terrain === 'gas' ? 0.062 : 0.022);
      ctx.stroke();
      break;
    case 'spot':
      ctx.beginPath();
      ctx.ellipse(m.x * r, m.y * r, m.r * r * 1.5, m.r * r, Math.atan2(m.y, m.x) + Math.PI / 2, 0, TAU);
      ctx.fillStyle = alpha(color, 0.9);
      ctx.fill();
      break;
    case 'crack': {
      ctx.beginPath();
      m.points.forEach(([x, y], i) => (i ? ctx.lineTo(x * r, y * r) : ctx.moveTo(x * r, y * r)));
      const pulse = body.terrain === 'lava' ? 0.75 + 0.25 * Math.sin(time * 1.3 + m.strength * 20) : 1;
      ctx.strokeStyle = alpha(color, m.strength * pulse);
      ctx.lineWidth = Math.max(0.8, r * (body.terrain === 'lava' ? 0.026 : 0.012));
      ctx.stroke();
      break;
    }
  }
}

/** The night side, seen from above the pole: a straight edge in three flat steps, as on an old poster. */
function shadeNight(ctx: CanvasRenderingContext2D, r: number, sunAngle: number): void {
  ctx.save();
  ctx.rotate(sunAngle);
  for (const [edge, strength] of [[0.16, 0.24], [0, 0.32], [-0.16, 0.34]] as const) {
    const corner = Math.acos(edge);
    ctx.beginPath();
    ctx.arc(0, 0, r + 0.5, corner, -corner);
    ctx.closePath();
    ctx.fillStyle = `rgba(6, 9, 18, ${strength})`;
    ctx.fill();
  }
  ctx.restore();
}

function drawAir(ctx: CanvasRenderingContext2D, body: Body, pose: BodyPose, r: number): void {
  const air = body.atmosphere!;
  const top = r * (1 + air.height / body.radius);
  if (top - r < 1) return;
  const glow = ctx.createRadialGradient(pose.x, pose.y, r * 0.98, pose.x, pose.y, top);
  glow.addColorStop(0, alpha(air.color, 0.5));
  glow.addColorStop(0.35, alpha(air.color, 0.2));
  glow.addColorStop(1, alpha(air.color, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(pose.x, pose.y, top, 0, TAU);
  ctx.fill();
  if (r > 18) {
    ctx.beginPath();
    ctx.arc(pose.x, pose.y, top, 0, TAU);
    ctx.setLineDash([2, 6]);
    ctx.strokeStyle = alpha(air.color, 0.35);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawRing(ctx: CanvasRenderingContext2D, body: Body, pose: BodyPose): void {
  const ring = body.look.ring!;
  const width = (ring.outer - ring.inner) * pose.zoom;
  if (width < 1) return;
  for (const [at, share, strength] of [[0.2, 0.34, 0.22], [0.6, 0.24, 0.32], [0.9, 0.12, 0.2]] as const) {
    ctx.beginPath();
    ctx.arc(pose.x, pose.y, (ring.inner + (ring.outer - ring.inner) * at) * pose.zoom, 0, TAU);
    ctx.strokeStyle = alpha(ring.color, strength);
    ctx.lineWidth = width * share;
    ctx.stroke();
  }
}

/** Trees, rocks, and buildings that stand on the edge of the disc. */
function drawRim(ctx: CanvasRenderingContext2D, body: Body, art: BodyArt, pose: BodyPose, r: number): void {
  const { zoom } = pose;
  for (const item of art.rim) {
    const angle = item.angle + pose.turn;
    const x = pose.x + Math.cos(angle) * r;
    const y = pose.y + Math.sin(angle) * r;
    const h = item.size * zoom;
    if (h < 1.4 || x < -40 || y < -40 || x > ctx.canvas.width || y > ctx.canvas.height) continue;
    const lit = Math.cos(angle - pose.sunAngle) > -0.1;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle + Math.PI / 2);
    drawRimItem(ctx, body, item, h, lit, pose.time);
    ctx.restore();
  }
}

function drawRimItem(
  ctx: CanvasRenderingContext2D, body: Body, item: RimItem, h: number, lit: boolean, time: number,
): void {
  const tone = (color: string) => (lit ? color : mix(color, '#0a0f1a', 0.55));
  ctx.beginPath();
  switch (item.kind) {
    case 'tree':
      ctx.fillStyle = tone(mix(body.look.dark, '#2f5a3c', 0.5));
      ctx.moveTo(-h * 0.32, 1);
      ctx.lineTo(0, -h * 1.15);
      ctx.lineTo(h * 0.32, 1);
      break;
    case 'rock':
      ctx.fillStyle = tone(body.look.dark);
      ctx.moveTo(-h * 0.55, 1);
      ctx.lineTo(-h * 0.25, -h * 0.4);
      ctx.lineTo(h * 0.2, -h * 0.5);
      ctx.lineTo(h * 0.55, 1);
      break;
    case 'spike':
      ctx.fillStyle = tone(body.look.light);
      ctx.moveTo(-h * 0.2, 1);
      ctx.lineTo(h * 0.06, -h * 1.2);
      ctx.lineTo(h * 0.24, 1);
      break;
    case 'vent':
      ctx.fillStyle = tone(mix(body.look.base, '#000000', 0.3));
      ctx.moveTo(-h * 0.7, 1);
      ctx.lineTo(-h * 0.15, -h * 0.7);
      ctx.lineTo(h * 0.15, -h * 0.7);
      ctx.lineTo(h * 0.7, 1);
      ctx.fill();
      ctx.beginPath();
      ctx.fillStyle = alpha('#ff9a4a', 0.6 + 0.3 * Math.sin(time * 3 + item.angle * 9));
      ctx.arc(0, -h * 0.75, h * 0.2, 0, TAU);
      break;
    case 'dome':
      ctx.fillStyle = tone('#d8d2c0');
      ctx.arc(0, 0, h * 0.62, Math.PI, 0);
      break;
    case 'hut':
      ctx.fillStyle = tone('#c9bfa8');
      ctx.rect(-h * 0.5, -h * 0.62, h, h * 0.65);
      break;
    case 'tower':
      ctx.fillStyle = tone('#b9ad95');
      ctx.rect(-h * 0.22, -h * 1.5, h * 0.44, h * 1.55);
      break;
    case 'mast':
      ctx.fillStyle = tone('#e8e0cc');
      ctx.rect(-h * 0.05, -h * 2, h * 0.1, h * 2.05);
      break;
  }
  ctx.fill();
  if (h < 5) return;
  // Lights in the windows, and a beacon on the mast.
  if (item.kind === 'hut' || item.kind === 'tower') {
    ctx.fillStyle = lit ? '#5d6a72' : '#ffd98a';
    ctx.fillRect(-h * 0.12, -h * (item.kind === 'tower' ? 1.25 : 0.42), h * 0.24, h * 0.2);
  } else if (item.kind === 'mast' && Math.sin(time * 4 + item.angle * 5) > 0.2) {
    ctx.fillStyle = '#ff6a55';
    ctx.beginPath();
    ctx.arc(0, -h * 2, h * 0.16, 0, TAU);
    ctx.fill();
  }
}

/** A round deck with arms and lamps. The deck is where ships touch down. */
function drawStation(ctx: CanvasRenderingContext2D, body: Body, pose: BodyPose, r: number): void {
  ctx.save();
  ctx.translate(pose.x, pose.y);
  if (r < 5) {
    ctx.fillStyle = body.look.light;
    ctx.fillRect(-2.5, -2.5, 5, 5);
    ctx.restore();
    return;
  }
  ctx.rotate(pose.turn);
  ctx.strokeStyle = body.look.dark;
  ctx.lineWidth = r * 0.12;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.9, 0, TAU);
  ctx.strokeStyle = body.look.base;
  ctx.lineWidth = r * 0.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.42, 0, TAU);
  ctx.fillStyle = body.look.base;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.2, 0, TAU);
  ctx.fillStyle = '#3f6f7b';
  ctx.fill();
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * TAU;
    const on = (Math.floor(pose.time * 3) + i) % 12 < 2;
    ctx.fillStyle = on ? '#ffe29a' : '#7a705e';
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9, r * 0.045, 0, TAU);
    ctx.fill();
  }
  ctx.rotate(-pose.turn);
  shadeNight(ctx, r, pose.sunAngle);
  ctx.restore();
}

function drawWreck(ctx: CanvasRenderingContext2D, body: Body, pose: BodyPose, r: number): void {
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.turn);
  const s = Math.max(r, 3);
  ctx.fillStyle = mix(body.look.base, '#6a5344', 0.55);
  ctx.beginPath();
  ctx.moveTo(-s, -s * 0.5);
  ctx.lineTo(s * 0.45, -s * 0.62);
  ctx.lineTo(s * 0.98, -s * 0.1);
  ctx.lineTo(s * 0.6, s * 0.55);
  ctx.lineTo(-s * 0.35, s * 0.72);
  ctx.lineTo(-s * 0.98, s * 0.3);
  ctx.closePath();
  ctx.fill();
  if (r > 8) {
    ctx.strokeStyle = '#3a2f28';
    ctx.lineWidth = r * 0.07;
    ctx.beginPath();
    ctx.moveTo(-s * 0.4, -s * 0.55);
    ctx.lineTo(-s * 0.25, s * 0.68);
    ctx.moveTo(s * 0.2, -s * 0.58);
    ctx.lineTo(s * 0.3, s * 0.6);
    ctx.stroke();
    ctx.fillStyle = Math.sin(pose.time * 2.4) > 0.86 ? '#ff7a5c' : '#4b3d34';
    ctx.beginPath();
    ctx.arc(s * 0.62, 0, s * 0.12, 0, TAU);
    ctx.fill();
  }
  ctx.rotate(-pose.turn);
  ctx.restore();
}

function drawTail(ctx: CanvasRenderingContext2D, body: Body, pose: BodyPose, r: number): void {
  const away = pose.sunAngle + Math.PI;
  const length = Math.max(26, body.radius * 9 * pose.zoom);
  const tail = ctx.createLinearGradient(
    pose.x, pose.y, pose.x + Math.cos(away) * length, pose.y + Math.sin(away) * length,
  );
  tail.addColorStop(0, 'rgba(190, 232, 240, 0.42)');
  tail.addColorStop(1, 'rgba(190, 232, 240, 0)');
  ctx.fillStyle = tail;
  ctx.beginPath();
  ctx.moveTo(pose.x + Math.cos(away + Math.PI / 2) * r, pose.y + Math.sin(away + Math.PI / 2) * r);
  ctx.lineTo(pose.x + Math.cos(away + 0.09) * length, pose.y + Math.sin(away + 0.09) * length);
  ctx.lineTo(pose.x + Math.cos(away - 0.09) * length, pose.y + Math.sin(away - 0.09) * length);
  ctx.lineTo(pose.x + Math.cos(away - Math.PI / 2) * r, pose.y + Math.sin(away - Math.PI / 2) * r);
  ctx.closePath();
  ctx.fill();
}

/** Draws a sun, a pulsar, or a black hole. */
export function drawStar(ctx: CanvasRenderingContext2D, body: Body, x: number, y: number, zoom: number, time: number): void {
  const r = Math.max(body.radius * zoom, 4);
  if (body.kind === 'blackhole') {
    drawBlackHole(ctx, body, x, y, r, time);
    return;
  }
  const reach = r * (body.kind === 'pulsar' ? 7 : 3.2);
  const glow = ctx.createRadialGradient(x, y, r * 0.8, x, y, reach);
  glow.addColorStop(0, alpha(body.look.base, 0.55));
  glow.addColorStop(0.25, alpha(body.look.base, 0.18));
  glow.addColorStop(1, alpha(body.look.base, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, y, reach, 0, TAU);
  ctx.fill();
  ctx.fillStyle = body.look.base;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  if (r < 8) return;
  // Slow rings of convection, like a contour map of light.
  for (let i = 0; i < 3; i++) {
    const breathe = 0.86 - i * 0.24 + 0.012 * Math.sin(time * (0.7 + i * 0.3) + i);
    ctx.beginPath();
    ctx.arc(x, y, r * breathe, 0, TAU);
    ctx.fillStyle = alpha(body.look.light, 0.24);
    ctx.fill();
  }
  // Prominences.
  ctx.strokeStyle = alpha(body.look.base, 0.7);
  ctx.lineWidth = Math.max(1, r * 0.018);
  for (let i = 0; i < 7; i++) {
    const a = i * 0.9 + time * 0.02 + Math.sin(i * 7.1) * 0.4;
    const size = r * (0.06 + 0.05 * Math.sin(time * 0.3 + i * 2.2));
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * r, y + Math.sin(a) * r, Math.abs(size) + 1, a - 1.7, a + 1.7);
    ctx.stroke();
  }
}

function drawBlackHole(ctx: CanvasRenderingContext2D, body: Body, x: number, y: number, r: number, time: number): void {
  const outer = (body.star!.heatRadius / body.radius) * r;
  const disc = ctx.createRadialGradient(x, y, r * 1.3, x, y, outer);
  disc.addColorStop(0, 'rgba(255, 214, 150, 0.6)');
  disc.addColorStop(0.3, 'rgba(255, 140, 80, 0.26)');
  disc.addColorStop(1, 'rgba(120, 60, 90, 0)');
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(x, y, outer, 0, TAU);
  ctx.fill();
  if (r > 5) {
    for (let i = 0; i < 9; i++) {
      const radius = r * (1.5 + i * 0.42);
      const speed = 2.6 / (1 + i * 0.6);
      const start = -time * speed + i * 2.1;
      ctx.beginPath();
      ctx.arc(x, y, radius, start, start + 2.4 - i * 0.1);
      ctx.strokeStyle = alpha(mix('#ffe7b8', '#c9594a', i / 9), 0.65 - i * 0.05);
      ctx.lineWidth = Math.max(1, r * 0.07);
      ctx.stroke();
    }
  }
  ctx.beginPath();
  ctx.arc(x, y, r * 1.12, 0, TAU);
  ctx.fillStyle = '#020308';
  ctx.fill();
  ctx.strokeStyle = '#fff1cf';
  ctx.lineWidth = Math.max(1.5, r * 0.05);
  ctx.stroke();
}

/** Colour of a body on the map and in lists. */
export function bodyColor(body: Body): string {
  return body.kind === 'blackhole' ? COLORS.inkDim : body.look.base;
}
