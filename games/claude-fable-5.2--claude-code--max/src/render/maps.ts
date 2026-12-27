/**
 * Maps for the menus: a schematic of a star system and a chart of the galaxy.
 *
 * The system map is a schematic, not to scale: distances from the star are
 * compressed (so the inner planets do not vanish next to the fold limit) and
 * each planet's moons are drawn enlarged around it.  Directions are true, and
 * so is the order of everything.
 */

import { TAU, clamp } from '../core/math';
import type { Galaxy } from '../gen/galaxy';
import type { Target } from '../game/targets';
import { GATE_HALF_ANGLE } from '../game/balance';
import { orbitPoint, type Body, type Ephemeris, type StarSystem } from '../sim/system';
import { LabelLayer } from './labels';
import { C, font, label, withAlpha } from './style';

/** Size a canvas for its place in the page and the display's pixel density. */
export function fitCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const w = Math.max(1, canvas.clientWidth);
  const h = Math.max(1, canvas.clientHeight);
  const bw = Math.round(w * dpr);
  const bh = Math.round(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// ---------------------------------------------------------------------------
// Star system schematic

/** Exponent of the radial compression: 1 would be to scale. */
const RADIAL_POWER = 0.6;

export interface SystemMapOptions {
  system: StarSystem;
  /** Body positions now. */
  eph: Ephemeris;
  /** Names of the systems the gates lead to. */
  routeNames: string[];
  ship?: { x: number; y: number } | null;
  /** The current target, ringed in the target colour. */
  target?: Target | null;
  /** A second place to point out (the destination of an offer). */
  mark?: Target | null;
  /** Marked sites of active missions. */
  sites?: Array<{ body: number; angle: number }>;
  /** Small map: no names except the marked place. */
  small?: boolean;
}

interface Spot {
  x: number;
  y: number;
  r: number;
  target: Target;
}

/** The layout of one drawn system map: where things are, for drawing and for picking. */
export class SystemMap {
  private spots: Spot[] = [];
  private cx = 0;
  private cy = 0;
  private R = 1;
  private span = 1;
  private opts: SystemMapOptions | null = null;
  /** Enlargement of each planet's surroundings, pixels per metre. */
  private moonScale: number[] = [];
  private readonly labels = new LabelLayer();

  /** Chart position of a barycentric point that is not near a planet. */
  private far(x: number, y: number, out: { x: number; y: number }): void {
    const r = Math.hypot(x, y);
    if (r < 1e-9) {
      out.x = this.cx;
      out.y = this.cy;
      return;
    }
    const rho = this.R * Math.pow(Math.min(1.06, r / this.opts!.system.foldRadius), RADIAL_POWER);
    out.x = this.cx + (x / r) * rho;
    out.y = this.cy - (y / r) * rho;
  }

  /** Chart position of body `i`. */
  private bodyAt(i: number, out: { x: number; y: number }): void {
    const { system, eph } = this.opts!;
    const body = system.bodies[i]!;
    if (body.kind === 'moon') {
      const p = body.parent;
      this.far(eph.px[p]!, eph.py[p]!, out);
      const k = this.moonScale[p]!;
      out.x += (eph.px[i]! - eph.px[p]!) * k;
      out.y -= (eph.py[i]! - eph.py[p]!) * k;
    } else {
      this.far(eph.px[i]!, eph.py[i]!, out);
    }
  }

  /** Chart position of any point: enlarged when it lies inside a planet's sphere. */
  private pointAt(x: number, y: number, out: { x: number; y: number }): void {
    const { system, eph } = this.opts!;
    for (const p of system.planets) {
      const body = system.bodies[p]!;
      const dx = x - eph.px[p]!;
      const dy = y - eph.py[p]!;
      const d = Math.hypot(dx, dy);
      if (d > body.soiOut) continue;
      this.far(eph.px[p]!, eph.py[p]!, out);
      const reach = Math.min(d * this.moonScale[p]!, this.span * 1.25);
      // Never draw the point on top of the planet's dot.
      const shown = Math.max(reach, dotRadius(body, this.opts!.small ?? false) + 5);
      out.x += (dx / (d || 1)) * shown;
      out.y -= (dy / (d || 1)) * shown;
      return;
    }
    this.far(x, y, out);
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, opts: SystemMapOptions): void {
    this.opts = opts;
    const { system, eph } = opts;
    const small = opts.small ?? false;
    const margin = small ? 9 : 30;
    this.cx = w / 2;
    this.cy = h / 2;
    this.R = Math.max(10, Math.min(w, h) / 2 - margin);
    this.span = this.R * (small ? 0.12 : 0.1);
    this.spots = [];
    const R = this.R;
    const p = { x: 0, y: 0 };
    const q = { x: 0, y: 0 };

    // How much each planet's surroundings are enlarged.
    this.moonScale = system.bodies.map((b) => {
      if (b.kind !== 'planet') return 0;
      let reach = 0;
      for (const m of b.children) {
        const o = system.bodies[m]!.orbit!;
        reach = Math.max(reach, o.a * (1 + o.e));
      }
      return this.span / (reach > 0 ? reach * 1.12 : b.soiOut);
    });

    // The fold limit and its gates.
    ctx.lineWidth = 1;
    ctx.strokeStyle = withAlpha(C.gate, 0.28);
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, R, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    system.routes.forEach((route, k) => {
      const active = opts.target?.kind === 'gate' && opts.target.route === k;
      const marked = opts.mark?.kind === 'gate' && opts.mark.route === k;
      ctx.strokeStyle = active || marked ? C.target : C.gate;
      ctx.lineWidth = active || marked ? 3 : 2;
      ctx.beginPath();
      // Screen angles run clockwise, world bearings counter-clockwise.
      ctx.arc(this.cx, this.cy, R, -route.bearing - GATE_HALF_ANGLE, -route.bearing + GATE_HALF_ANGLE);
      ctx.stroke();
      const gx = this.cx + Math.cos(route.bearing) * R;
      const gy = this.cy - Math.sin(route.bearing) * R;
      this.spots.push({ x: gx, y: gy, r: 16, target: { kind: 'gate', route: k } });
      if (!small || marked) {
        const inward = small ? 12 : 13;
        this.labels.add({
          text: opts.routeNames[k] ?? '',
          x: this.cx + Math.cos(route.bearing) * (R - inward),
          y: this.cy - Math.sin(route.bearing) * (R - inward) + 6,
          gap: 0,
          color: active || marked ? C.target : C.gate,
          size: small ? 10 : 11,
          priority: active || marked ? 9 : 4,
        });
      }
    });

    // Debris belts.
    for (const belt of system.belts) {
      const r0 = R * Math.pow(belt.inner / system.foldRadius, RADIAL_POWER);
      const r1 = R * Math.pow(belt.outer / system.foldRadius, RADIAL_POWER);
      ctx.strokeStyle = withAlpha(C.debris, 0.16);
      ctx.lineWidth = Math.max(1, r1 - r0);
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, (r0 + r1) / 2, 0, TAU);
      ctx.stroke();
    }

    // Orbits.
    ctx.lineWidth = 1;
    for (const body of system.bodies) {
      const o = body.orbit;
      if (!o || body.kind === 'star') continue;
      ctx.strokeStyle = body.kind === 'minor' ? withAlpha('#96bee1', 0.14) : C.line;
      ctx.beginPath();
      const steps = body.kind === 'moon' ? 36 : 72;
      if (body.kind === 'moon') this.far(eph.px[body.parent]!, eph.py[body.parent]!, q);
      for (let k = 0; k <= steps; k++) {
        orbitPoint(o, (k / steps) * TAU, p);
        if (body.kind === 'moon') {
          const s = this.moonScale[body.parent]!;
          p.x = q.x + p.x * s;
          p.y = q.y - p.y * s;
        } else {
          const par = body.parent;
          this.far(p.x + (par >= 0 ? eph.px[par]! : 0), p.y + (par >= 0 ? eph.py[par]! : 0), p);
        }
        if (k === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }

    // Bodies.
    const markBody = opts.mark && opts.mark.kind !== 'gate' ? opts.mark.body : -1;
    const targetBody = opts.target && opts.target.kind !== 'gate' ? opts.target.body : -1;
    for (const body of system.bodies) {
      this.bodyAt(body.index, p);
      const r = dotRadius(body, small);
      if (body.kind === 'star') {
        const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3.2);
        glow.addColorStop(0, withAlpha(body.cls === 'hole' ? '#8a6cff' : body.look.fill, 0.5));
        glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 3.2, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = body.cls === 'hole' ? '#000' : body.look.fill;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.fill();
      if (body.cls === 'hole') {
        ctx.strokeStyle = '#b79cff';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      if (body.ring) {
        ctx.strokeStyle = withAlpha(C.debris, 0.7);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, r * 1.9, r * 0.6, -0.35, 0, TAU);
        ctx.stroke();
      }
      if (body.station) {
        // A port: a small square flag beside the dot.
        ctx.fillStyle = C.safe;
        ctx.fillRect(p.x + r * 0.7 + 1, p.y - r * 0.7 - 4, 3.5, 3.5);
      }
      this.spots.push({ x: p.x, y: p.y, r: Math.max(12, r + 6), target: { kind: 'body', body: body.index } });

      const isTarget = body.index === targetBody;
      const isMark = body.index === markBody;
      if (isTarget || isMark) {
        ctx.strokeStyle = C.target;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 4, 0, TAU);
        ctx.stroke();
      }
      const named = small ? isMark : body.kind !== 'moon' || isTarget || isMark || w >= 420;
      if (named) {
        this.labels.add({
          text: body.name,
          x: p.x,
          y: p.y,
          gap: r + 3,
          side: body.kind === 'moon' ? 'below' : 'above',
          color: isTarget || isMark ? C.target : body.kind === 'moon' ? C.textDim : C.text,
          size: small ? 10 : body.kind === 'moon' ? 10 : 11,
          bold: isMark && small,
          priority: isTarget || isMark ? 9 : body.kind === 'moon' ? 2 : body.kind === 'minor' ? 1 : 5,
        });
      }
    }

    // Marked sites of missions.
    for (const site of opts.sites ?? []) {
      this.bodyAt(site.body, p);
      const r = dotRadius(system.bodies[site.body]!, small) + 2;
      const sx = p.x + Math.cos(site.angle) * r;
      const sy = p.y - Math.sin(site.angle) * r;
      ctx.fillStyle = C.target;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 3.5);
      ctx.lineTo(sx + 3.5, sy);
      ctx.lineTo(sx, sy + 3.5);
      ctx.lineTo(sx - 3.5, sy);
      ctx.closePath();
      ctx.fill();
    }

    // The ship.
    if (opts.ship) {
      this.pointAt(opts.ship.x, opts.ship.y, p);
      ctx.strokeStyle = C.ship;
      ctx.fillStyle = C.bg;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 6);
      ctx.lineTo(p.x + 5, p.y + 5);
      ctx.lineTo(p.x, p.y + 2.5);
      ctx.lineTo(p.x - 5, p.y + 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      if (!small) this.labels.add({ text: 'YOU', x: p.x, y: p.y, gap: 8, side: 'right', color: C.ship, size: 10, priority: 8 });
    }
    this.labels.flush(ctx, w, h);

    if (!small) {
      ctx.font = font(10);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = C.textDim;
      ctx.fillText('SCHEMATIC, NOT TO SCALE', 8, h - 8);
    }
  }

  /** The place under a point of the map, if any. */
  pick(x: number, y: number): Target | null {
    let best: Spot | null = null;
    let bestD = Infinity;
    for (const s of this.spots) {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d <= s.r && d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best ? best.target : null;
  }
}

function dotRadius(body: Body, small: boolean): number {
  const k = small ? 0.8 : 1;
  if (body.kind === 'star') return 6 * k;
  if (body.cls === 'gas') return 5.5 * k;
  if (body.kind === 'planet') return 4 * k;
  if (body.kind === 'moon') return 2.4 * k;
  return 1.8 * k;
}

// ---------------------------------------------------------------------------
// Galaxy chart

export interface GalaxyChartOptions {
  galaxy: Galaxy;
  /** The system the ship is in. */
  current: string;
  visited: Set<string>;
  /** Systems to point out: destinations of missions. */
  marks: string[];
  /** Small chart: only the way from here to the first mark. */
  small?: boolean;
}

const STAR_COLORS: Record<string, string> = {
  yellow: '#ffd98a',
  red: '#ff8a66',
  blue: '#9cc4ff',
  white: '#f2f6ff',
  neutron: '#c7b3ff',
  hole: '#8a6cff',
};

/** Draw the part of the galaxy around the current system: every route out, two jumps deep, and the way home. */
export function drawGalaxyChart(ctx: CanvasRenderingContext2D, w: number, h: number, opts: GalaxyChartOptions): void {
  const { galaxy, current, visited } = opts;
  const small = opts.small ?? false;
  const shown = new Set<string>();
  const onPath = new Set<string>([current]);
  for (const id of opts.marks) for (const step of galaxy.path(current, id)) onPath.add(step);

  if (small) {
    for (const id of onPath) shown.add(id);
  } else {
    // Everything within two jumps of here.
    const visit = (id: string, left: number): void => {
      shown.add(id);
      if (left === 0) return;
      const node = galaxy.node(id);
      if (node.parent) visit(node.parent, left - 1);
      for (const c of node.children) visit(c, left - 1);
    };
    visit(current, 2);
    for (const id of onPath) shown.add(id);
    // The way home, and every system already visited nearby.
    for (const id of galaxy.path(current, '0')) shown.add(id);
    for (const id of visited) if (galaxy.path(current, id).length <= 3) shown.add(id);
  }

  // Fit the chart to the canvas.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const id of shown) {
    const n = galaxy.node(id);
    minX = Math.min(minX, n.x);
    maxX = Math.max(maxX, n.x);
    minY = Math.min(minY, n.y);
    maxY = Math.max(maxY, n.y);
  }
  const padX = small ? 26 : 56;
  const padY = small ? 22 : 34;
  const scale = Math.min((w - padX * 2) / Math.max(1e-6, maxX - minX), (h - padY * 2) / Math.max(1e-6, maxY - minY), small ? 13 : 22);
  const ox = w / 2 - ((minX + maxX) / 2) * scale;
  const oy = h / 2 + ((minY + maxY) / 2) * scale;
  const px = (id: string): number => ox + galaxy.node(id).x * scale;
  const py = (id: string): number => oy - galaxy.node(id).y * scale;

  // Routes.
  for (const id of shown) {
    const node = galaxy.node(id);
    if (node.parent && shown.has(node.parent)) {
      const hot = onPath.has(id) && onPath.has(node.parent);
      ctx.strokeStyle = hot ? C.target : C.lineStrong;
      ctx.lineWidth = hot ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(px(node.parent), py(node.parent));
      ctx.lineTo(px(id), py(id));
      ctx.stroke();
    }
    // Stubs: routes that lead on to systems not shown.
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    for (const c of node.children) {
      if (shown.has(c)) continue;
      const child = galaxy.node(c);
      const dx = child.x - node.x;
      const dy = child.y - node.y;
      const d = Math.hypot(dx, dy) || 1;
      ctx.beginPath();
      ctx.moveTo(px(id), py(id));
      ctx.lineTo(px(id) + (dx / d) * 16, py(id) - (dy / d) * 16);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Systems.
  for (const id of shown) {
    const node = galaxy.node(id);
    const x = px(id);
    const y = py(id);
    const seen = visited.has(id);
    const here = id === current;
    const marked = opts.marks.includes(id);
    const sum = galaxy.summary(id);
    const color = STAR_COLORS[sum.stars[0] ?? 'yellow'] ?? '#ffd98a';
    const r = here ? 5 : 4;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fillStyle = seen ? color : C.bg;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    if (sum.stars.length > 1) {
      ctx.beginPath();
      ctx.arc(x + 6, y - 3, 2.2, 0, TAU);
      ctx.fillStyle = seen ? STAR_COLORS[sum.stars[1]!] ?? color : C.bg;
      ctx.fill();
      ctx.stroke();
    }
    if (here || marked) {
      ctx.strokeStyle = marked ? C.target : C.ship;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, r + 4.5, 0, TAU);
      ctx.stroke();
    }
    const name = node.depth === 0 ? `${node.name} (home)` : node.name;
    const sub = here ? 'you are here' : small ? '' : `${node.depth} ${node.depth === 1 ? 'jump' : 'jumps'} out${sum.shipyard ? ' · yard' : ''}`;
    label(ctx, name, clamp(x, 40, w - 40), y - r - 10, { color: marked ? C.target : here ? C.ship : seen ? C.text : C.textDim, size: small ? 10 : 11, bold: here || marked });
    if (sub) label(ctx, sub, clamp(x, 40, w - 40), y + r + 10, { color: C.textDim, size: small ? 9 : 10 });
  }
}
