/**
 * Drawing the star system: orbits, hazard zones, stars, worlds and ports.
 *
 * The look is flat and technical: thin lines, plain discs lit from the star's
 * side, a handful of surface marks.  Level of detail follows the size on
 * screen, so the same code draws a moon as a two-pixel dot in the system view
 * and as a horizon when the ship stands on it.
 */

import { TAU } from '../core/math';
import { Rng } from '../core/rng';
import type { Body, DebrisZone, Ephemeris, StarSystem } from '../sim/system';
import { C, withAlpha } from './style';
import type { Rect, View } from './view';

interface Mark {
  /** Position inside the disc: angle and distance as a fraction of the radius. */
  angle: number;
  dist: number;
  /** Size as a fraction of the radius. */
  size: number;
  /** Free parameter for variation. */
  k: number;
}

interface Particle {
  r: number;
  phase: number;
  size: number;
}

interface ZoneArt {
  zone: DebrisZone;
  /** Body the zone circles, or -1 for a belt around the barycentre. */
  body: number;
  gm: number;
  particles: Particle[];
}

/** Per-system cache of generated decoration. */
export class SceneArt {
  private readonly marks = new Map<number, Mark[]>();
  readonly zones: ZoneArt[] = [];

  constructor(readonly system: StarSystem) {
    let starGm = 0;
    for (const s of system.stars) starGm += system.bodies[s]!.gm;
    system.belts.forEach((zone, k) => this.zones.push(makeZone(zone, -1, starGm, system.seed + k * 31, 900)));
    for (const b of system.bodies) {
      if (b.ring) this.zones.push(makeZone(b.ring, b.index, b.gm, b.seed + 5, 420));
    }
  }

  marksOf(body: Body): Mark[] {
    let list = this.marks.get(body.index);
    if (!list) {
      const rng = new Rng(body.seed ^ 0x5bd1e995);
      list = [];
      for (let i = 0; i < body.look.marks; i++) {
        list.push({
          angle: rng.range(0, TAU),
          dist: Math.sqrt(rng.next()) * 0.82,
          size: rng.range(0.08, 0.26),
          k: rng.next(),
        });
      }
      this.marks.set(body.index, list);
    }
    return list;
  }
}

function makeZone(zone: DebrisZone, body: number, gm: number, seed: number, count: number): ZoneArt {
  const rng = new Rng(seed);
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    // Denser towards the middle of the band.
    const u = (rng.next() + rng.next()) / 2;
    particles.push({
      r: zone.inner + (zone.outer - zone.inner) * u,
      phase: rng.range(0, TAU),
      size: rng.chance(0.15) ? 1.8 : 1.1,
    });
  }
  return { zone, body, gm, particles };
}

/** Orbit lines of all bodies. `highlight` (a body index) is drawn brighter. */
export function drawOrbits(v: View, system: StarSystem, eph: Ephemeris, highlight: number): void {
  const ctx = v.ctx;
  ctx.lineWidth = 1;
  for (const body of system.bodies) {
    const o = body.orbit;
    if (!o) continue;
    const px = body.parent >= 0 ? eph.px[body.parent]! : 0;
    const py = body.parent >= 0 ? eph.py[body.parent]! : 0;
    const aPx = o.a * v.zoom;
    // Skip orbits too small to see, and huge ones seen from inside (they are almost straight lines).
    if (aPx < 6) continue;
    if (body.kind === 'star' && aPx < 3) continue;
    const b = o.a * Math.sqrt(1 - o.e * o.e);
    const cx = px - o.a * o.e * Math.cos(o.argPeri);
    const cy = py - o.a * o.e * Math.sin(o.argPeri);
    ctx.beginPath();
    ctx.ellipse(v.sx(cx), v.sy(cy), aPx, b * v.zoom, -o.argPeri, 0, TAU);
    ctx.strokeStyle = body.index === highlight ? C.lineStrong : C.line;
    if (body.kind === 'minor') ctx.setLineDash([2, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** Belts, rings, radiation belts and the heat limit around stars. */
export function drawZones(
  v: View,
  system: StarSystem,
  art: SceneArt,
  eph: Ephemeris,
  time: number,
  heatTolerance: number,
): void {
  const ctx = v.ctx;

  // Radiation belts: a soft violet band.
  for (const body of system.bodies) {
    const belt = body.radBelt;
    if (!belt) continue;
    const x = eph.px[body.index]!;
    const y = eph.py[body.index]!;
    const outer = belt.outer * v.zoom;
    if (outer < 5 || !v.visible(x, y, belt.outer)) continue;
    ctx.beginPath();
    ctx.arc(v.sx(x), v.sy(y), outer, 0, TAU);
    ctx.arc(v.sx(x), v.sy(y), Math.max(0.5, belt.inner * v.zoom), 0, TAU, true);
    ctx.fillStyle = withAlpha(C.radiation, 0.07);
    ctx.fill();
    ctx.strokeStyle = withAlpha(C.radiation, 0.35);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.arc(v.sx(x), v.sy(y), outer, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Heat limit: inside this line the hull burns in sunlight.
  for (const s of system.stars) {
    const star = system.bodies[s]!;
    if (star.heatRadius <= 0) continue;
    const r = (star.heatRadius / Math.sqrt(heatTolerance)) * v.zoom;
    if (r < 8) continue;
    ctx.beginPath();
    ctx.arc(v.sx(eph.px[s]!), v.sy(eph.py[s]!), r, 0, TAU);
    ctx.strokeStyle = withAlpha(C.heat, 0.3);
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 7]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Debris: a faint band and drifting grains on real circular orbits.
  for (const z of art.zones) {
    const x = z.body >= 0 ? eph.px[z.body]! : 0;
    const y = z.body >= 0 ? eph.py[z.body]! : 0;
    const outer = z.zone.outer * v.zoom;
    if (outer < 4 || !v.visible(x, y, z.zone.outer)) continue;
    const sx = v.sx(x);
    const sy = v.sy(y);
    ctx.beginPath();
    ctx.arc(sx, sy, outer, 0, TAU);
    ctx.arc(sx, sy, Math.max(0.5, z.zone.inner * v.zoom), 0, TAU, true);
    ctx.fillStyle = withAlpha(C.debris, 0.05);
    ctx.fill();
    const width = (z.zone.outer - z.zone.inner) * v.zoom;
    if (width < 3) continue;
    ctx.fillStyle = withAlpha(C.debris, 0.75);
    const step = width < 14 ? 3 : 1;
    for (let i = 0; i < z.particles.length; i += step) {
      const p = z.particles[i]!;
      const a = p.phase + z.zone.dir * Math.sqrt(z.gm / (p.r * p.r * p.r)) * time;
      const qx = sx + Math.cos(a) * p.r * v.zoom;
      const qy = sy - Math.sin(a) * p.r * v.zoom;
      if (qx < -2 || qy < -2 || qx > v.width + 2 || qy > v.height + 2) continue;
      ctx.fillRect(qx - p.size / 2, qy - p.size / 2, p.size, p.size);
    }
  }
}

/** A star, planet, moon or comet. (lx, ly) is the unit vector from the body towards its light. */
export function drawBody(
  v: View,
  art: SceneArt,
  body: Body,
  x: number,
  y: number,
  lx: number,
  ly: number,
  time: number,
): void {
  const ctx = v.ctx;
  const px = v.sx(x);
  const py = v.sy(y);
  const trueR = body.radius * v.zoom;
  const reach = trueR * (body.kind === 'star' ? 3.2 : 1.6) + 40;
  if (px + reach < 0 || px - reach > v.width || py + reach < 0 || py - reach > v.height) return;

  if (body.kind === 'star') {
    drawStar(ctx, body, px, py, Math.max(trueR, 3), time);
    return;
  }

  const r = Math.max(trueR, body.kind === 'planet' ? 2.2 : 1.6);

  // Comet tail: points away from the light.
  if (body.cls === 'comet') {
    const len = Math.max(10, r * 7);
    const g = ctx.createLinearGradient(px, py, px - lx * len, py + ly * len);
    g.addColorStop(0, withAlpha(body.look.glow, 0.5));
    g.addColorStop(1, withAlpha(body.look.glow, 0));
    ctx.strokeStyle = g;
    ctx.lineWidth = Math.max(1.5, r * 1.3);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px - lx * len, py + ly * len);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  // Atmosphere: a soft halo that thins out with height.
  const air = body.atmosphere;
  if (air && air.height * v.zoom > 1.5) {
    const outer = r + air.height * v.zoom;
    // Thinner-looking when seen from close up, so it never washes out the view.
    const a0 = Math.min(0.34, Math.max(0.15, 0.36 - (outer - r) / 1500));
    const g = ctx.createRadialGradient(px, py, r, px, py, outer);
    g.addColorStop(0, withAlpha(air.color, a0));
    g.addColorStop(0.35, withAlpha(air.color, a0 * 0.35));
    g.addColorStop(1, withAlpha(air.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, outer, 0, TAU);
    ctx.arc(px, py, r, 0, TAU, true);
    ctx.fill();
  }

  ctx.fillStyle = body.look.fill;
  ctx.beginPath();
  ctx.arc(px, py, r, 0, TAU);
  ctx.fill();

  if (r > 9) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.clip();
    drawMarks(ctx, art, body, px, py, r, time);
    // Night side: darken away from the light.
    const g = ctx.createLinearGradient(px + lx * r, py - ly * r, px - lx * r, py + ly * r);
    g.addColorStop(0, 'rgba(255,255,255,0.10)');
    g.addColorStop(0.42, 'rgba(0,0,0,0)');
    g.addColorStop(0.62, 'rgba(2,5,10,0.55)');
    g.addColorStop(1, 'rgba(2,5,10,0.78)');
    ctx.fillStyle = g;
    ctx.fillRect(px - r, py - r, r * 2, r * 2);
    ctx.restore();
    ctx.strokeStyle = withAlpha(body.look.glow, 0.55);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.stroke();
  } else if (r > 3) {
    // Small disc: a simple dark crescent.
    ctx.fillStyle = 'rgba(2,5,10,0.6)';
    ctx.beginPath();
    const a = Math.atan2(ly, lx);
    ctx.arc(px, py, r, -a + Math.PI / 2, -a - Math.PI / 2);
    ctx.fill();
  }

  if (body.station) drawStation(v, body, px, py, r, time);
}

function drawStar(ctx: CanvasRenderingContext2D, body: Body, px: number, py: number, r: number, time: number): void {
  const look = body.look;
  if (body.cls === 'hole') {
    // Accretion glow and a thin bright ring around a black disc.
    const glow = ctx.createRadialGradient(px, py, r, px, py, r * 4.5 + 10);
    glow.addColorStop(0, withAlpha(look.glow, 0.5));
    glow.addColorStop(0.4, withAlpha(look.glow, 0.14));
    glow.addColorStop(1, withAlpha(look.glow, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(px, py, r * 4.5 + 10, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = look.detail;
    ctx.lineWidth = Math.max(1, r * 0.08);
    ctx.beginPath();
    ctx.arc(px, py, r * 1.08, 0, TAU);
    ctx.stroke();
    return;
  }
  const pulse = 1 + 0.03 * Math.sin(time * 0.9 + body.seed);
  const halo = r * 3 * pulse + 8;
  const glow = ctx.createRadialGradient(px, py, r * 0.8, px, py, halo);
  glow.addColorStop(0, withAlpha(look.glow, 0.55));
  glow.addColorStop(0.3, withAlpha(look.glow, 0.16));
  glow.addColorStop(1, withAlpha(look.glow, 0));
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(px, py, halo, 0, TAU);
  ctx.fill();
  const disc = ctx.createRadialGradient(px, py, 0, px, py, r);
  disc.addColorStop(0, look.detail);
  disc.addColorStop(0.7, look.fill);
  disc.addColorStop(1, look.shade);
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(px, py, r, 0, TAU);
  ctx.fill();
  if (body.cls === 'neutron' && r > 2) {
    // Pulsar beams sweep around.
    const a = time * 2.4 + body.seed;
    ctx.strokeStyle = withAlpha(look.glow, 0.35);
    ctx.lineWidth = Math.max(1.5, r * 0.5);
    ctx.beginPath();
    ctx.moveTo(px + Math.cos(a) * r, py + Math.sin(a) * r);
    ctx.lineTo(px + Math.cos(a) * r * 9, py + Math.sin(a) * r * 9);
    ctx.moveTo(px - Math.cos(a) * r, py - Math.sin(a) * r);
    ctx.lineTo(px - Math.cos(a) * r * 9, py - Math.sin(a) * r * 9);
    ctx.stroke();
  }
}

function drawMarks(
  ctx: CanvasRenderingContext2D,
  art: SceneArt,
  body: Body,
  px: number,
  py: number,
  r: number,
  time: number,
): void {
  const look = body.look;
  const marks = art.marksOf(body);
  if (body.cls === 'gas') {
    // Cloud bands and one slow storm.
    const n = marks.length;
    for (let i = 0; i < n; i++) {
      const m = marks[i]!;
      const y = py - r + ((i + 0.5) / n) * 2 * r;
      const h = ((0.9 + 0.8 * m.k) * r) / n;
      ctx.fillStyle = withAlpha(i % 2 === 0 ? look.shade : look.detail, 0.22 + 0.22 * m.k);
      ctx.fillRect(px - r, y - h / 2, 2 * r, h);
    }
    const s = marks[0];
    if (s) {
      const sx = px + Math.cos(s.angle + time * 0.02) * r * 0.45;
      const sy = py + (s.k - 0.5) * r * 0.9;
      ctx.fillStyle = withAlpha(look.detail, 0.6);
      ctx.beginPath();
      ctx.ellipse(sx, sy, r * 0.16, r * 0.075, 0, 0, TAU);
      ctx.fill();
    }
    return;
  }
  for (const m of marks) {
    const mx = px + Math.cos(m.angle) * m.dist * r;
    const my = py - Math.sin(m.angle) * m.dist * r;
    const s = m.size * r;
    switch (body.cls) {
      case 'ocean': {
        // Land: a cluster of overlapping lobes, one filled shape.
        ctx.fillStyle = withAlpha(look.detail, 0.55);
        ctx.beginPath();
        ctx.arc(mx, my, s * 0.8, 0, TAU);
        for (let j = 1; j <= 5; j++) {
          const a = m.k * 17 + j * 2.4;
          const d = s * (0.55 + 0.35 * Math.sin(m.k * 31 + j * 1.7));
          const lx = mx + Math.cos(a) * d;
          const ly = my + Math.sin(a) * d * 0.8;
          const lr = s * (0.34 + 0.22 * Math.abs(Math.sin(m.k * 13 + j * 3.1)));
          ctx.moveTo(lx + lr, ly);
          ctx.arc(lx, ly, lr, 0, TAU);
        }
        ctx.fill();
        break;
      }
      case 'ice': {
        // Cracks.
        ctx.strokeStyle = withAlpha(look.detail, 0.7);
        ctx.lineWidth = Math.max(1, r * 0.012);
        ctx.beginPath();
        const a = m.k * TAU;
        ctx.moveTo(mx - Math.cos(a) * s * 2.2, my - Math.sin(a) * s * 2.2);
        ctx.lineTo(mx + Math.cos(a + 0.3) * s * 0.4, my + Math.sin(a + 0.3) * s * 0.4);
        ctx.lineTo(mx + Math.cos(a - 0.2) * s * 2.4, my + Math.sin(a - 0.2) * s * 2.4);
        ctx.stroke();
        break;
      }
      case 'lava': {
        // Glowing fissures.
        ctx.strokeStyle = withAlpha(look.detail, 0.55 + 0.25 * Math.sin(time * 1.3 + m.k * 9));
        ctx.lineWidth = Math.max(1.2, r * 0.03);
        ctx.lineCap = 'round';
        ctx.beginPath();
        const a = m.k * TAU;
        ctx.moveTo(mx - Math.cos(a) * s * 1.6, my - Math.sin(a) * s * 1.6);
        ctx.quadraticCurveTo(mx + s * 0.5, my - s * 0.5, mx + Math.cos(a) * s * 1.6, my + Math.sin(a) * s * 1.6);
        ctx.stroke();
        ctx.lineCap = 'butt';
        break;
      }
      case 'desert': {
        // Dune arcs.
        ctx.strokeStyle = withAlpha(look.shade, 0.6);
        ctx.lineWidth = Math.max(1, r * 0.02);
        ctx.beginPath();
        ctx.arc(mx, my, s * 1.6, m.k * TAU, m.k * TAU + 1.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(mx, my, s * 1.1, m.k * TAU + 0.3, m.k * TAU + 1.5);
        ctx.stroke();
        break;
      }
      default: {
        // Craters.
        ctx.fillStyle = withAlpha(look.shade, 0.5);
        ctx.beginPath();
        ctx.arc(mx, my, s * 0.8, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = withAlpha(look.glow, 0.35);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(mx, my, s * 0.8, 3.6, 5.6);
        ctx.stroke();
      }
    }
  }
}

/** Below this many pixels per metre of port art, a port is drawn as a dot. */
const STATION_ART_SCALE = 1.1;
/** How far the port art reaches along the ground either way from the middle of the pad, and how high: art metres. */
const STATION_SPAN = [-27, 18] as const;
const STATION_HEIGHT = 9.5;

/** Pixels per metre of port art: to scale on a world, smaller on a small moon. */
function stationScale(v: View, body: Body): number {
  return v.zoom * Math.min(1, Math.max(0.4, body.radius / 110));
}

/**
 * The part of the screen the port art of `body` covers, for labels to keep
 * out of; null when the body has no port or the port is only a dot.
 * (px, py) is the centre of the body on screen.
 */
export function stationArea(v: View, body: Body, px: number, py: number): Rect | null {
  const st = body.station;
  if (!st) return null;
  const z = stationScale(v, body);
  if (z < STATION_ART_SCALE) return null;
  const r = body.radius * v.zoom;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  // The ends and the middle of the strip of ground, at the ground and at roof height.
  for (const along of [STATION_SPAN[0], 0, STATION_SPAN[1]]) {
    const a = st.angle - (along * z) / r;
    for (const up of [0, STATION_HEIGHT * z]) {
      const x = px + Math.cos(a) * (r + up);
      const y = py - Math.sin(a) * (r + up);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * A port on the surface: a pad, a few buildings and a mast, or just a marker
 * when small.  The art is scaled to the body, and every piece stands on the
 * curved ground at its own place.
 */
function drawStation(v: View, body: Body, px: number, py: number, r: number, time: number): void {
  const ctx = v.ctx;
  const st = body.station!;
  const bx = px + Math.cos(st.angle) * r;
  const by = py - Math.sin(st.angle) * r;
  if (bx < -150 || by < -150 || bx > v.width + 150 || by > v.height + 150) return;
  const z = stationScale(v, body);
  if (z < STATION_ART_SCALE) {
    if (r < 4) return;
    ctx.fillStyle = C.gate;
    ctx.beginPath();
    ctx.arc(bx, by, 2.2, 0, TAU);
    ctx.fill();
    return;
  }
  // Run `draw` in a frame standing on the ground `x` art-metres along the
  // surface from the middle of the pad: +x along the ground, -y up.
  const at = (x: number, draw: () => void): void => {
    const a = st.angle - (x * z) / r;
    ctx.save();
    ctx.translate(px + Math.cos(a) * r, py - Math.sin(a) * r);
    ctx.rotate(Math.PI / 2 - a);
    draw();
    ctx.restore();
  };
  const box = (x: number, w: number, h: number): void =>
    at(x, () => {
      ctx.beginPath();
      ctx.rect((-w / 2) * z, -h * z, w * z, h * z + 1);
      ctx.fill();
      ctx.stroke();
    });

  ctx.strokeStyle = C.gate;
  ctx.fillStyle = C.shipFill;
  ctx.lineWidth = 1.2;
  ctx.lineJoin = 'round';

  // Landing pad: a strip on the ground with a light at each end.
  const half = (7 * z) / r;
  ctx.beginPath();
  ctx.arc(px, py, r + 0.35 * z, -st.angle - half, -st.angle + half);
  ctx.lineWidth = Math.max(1.5, 0.5 * z);
  ctx.stroke();
  ctx.lineWidth = 1.2;
  const lit = Math.sin(time * 2) > 0;
  for (const x of [-7, 7]) {
    at(x, () => {
      ctx.fillStyle = lit ? C.safe : withAlpha(C.safe, 0.3);
      ctx.beginPath();
      ctx.arc(0, -0.6 * z, Math.max(1, 0.35 * z), 0, TAU);
      ctx.fill();
    });
  }
  ctx.fillStyle = C.shipFill;

  box(-12, 5, 3);
  box(-17.5, 4, 5.2);
  // Mast with a blinking light on the tall building.
  at(-17.5, () => {
    ctx.beginPath();
    ctx.moveTo(0, -5.2 * z);
    ctx.lineTo(0, -9 * z);
    ctx.stroke();
    if (Math.sin(time * 3) > 0.3) {
      ctx.fillStyle = C.fatal;
      ctx.beginPath();
      ctx.arc(0, -9 * z, Math.max(1.2, 0.45 * z), 0, TAU);
      ctx.fill();
    }
  });
  ctx.fillStyle = C.shipFill;
  if (st.fuel) {
    // Fuel tanks.
    for (const x of [-22.5, -25.5]) {
      at(x, () => {
        ctx.beginPath();
        ctx.arc(0, -1.3 * z, 1.3 * z, 0, TAU);
        ctx.fill();
        ctx.stroke();
      });
    }
  }
  if (st.shipyard) {
    // Hangar with a gantry.
    box(13, 8, 4);
    at(13, () => {
      ctx.beginPath();
      ctx.moveTo(2.5 * z, -4 * z);
      ctx.lineTo(2.5 * z, -8 * z);
      ctx.lineTo(-2 * z, -8 * z);
      ctx.lineTo(-2 * z, -7 * z);
      ctx.stroke();
    });
  }
}

/** The umbra behind a body: where the star's heat does not reach. */
export function drawShadow(v: View, body: Body, x: number, y: number, star: Body, starX: number, starY: number): void {
  const r = body.radius * v.zoom;
  if (r < 6) return;
  const dx = x - starX;
  const dy = y - starY;
  const d = Math.hypot(dx, dy);
  const ux = dx / d;
  const uy = dy / d;
  const slope = (star.radius - body.radius) / d;
  const length = Math.min(slope > 0 ? body.radius / slope : body.radius * 12, body.radius * 12);
  const endR = Math.max(0, body.radius - length * slope);
  const ctx = v.ctx;
  const ax = x + -uy * body.radius;
  const ay = y + ux * body.radius;
  const bx = x - -uy * body.radius;
  const by = y - ux * body.radius;
  const ex = x + ux * length;
  const ey = y + uy * length;
  const g = ctx.createLinearGradient(v.sx(x), v.sy(y), v.sx(ex), v.sy(ey));
  g.addColorStop(0, 'rgba(0,0,0,0.34)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(v.sx(ax), v.sy(ay));
  ctx.lineTo(v.sx(ex + -uy * endR), v.sy(ey + ux * endR));
  ctx.lineTo(v.sx(ex - -uy * endR), v.sy(ey - ux * endR));
  ctx.lineTo(v.sx(bx), v.sy(by));
  ctx.closePath();
  ctx.fill();
}
