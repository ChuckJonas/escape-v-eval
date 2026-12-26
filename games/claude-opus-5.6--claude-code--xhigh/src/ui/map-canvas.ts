/** The chart in the map menu: one star system, or the neighbourhood of systems. */
import { TAU, clamp, motion } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import { currentStep, stepPlace, stepSystemId, type Mission } from '../game/missions.ts';
import type { Place } from '../guidance/place.ts';
import { Ephemeris } from '../sim/ephemeris.ts';
import { SECTOR } from '../sim/tuning.ts';
import type { Archetype, Body, StarSystem } from '../universe/types.ts';
import { sectorId } from '../universe/universe.ts';
import { Camera } from '../view/camera.ts';
import { drawHazards } from '../view/hazard-art.ts';
import { C, FONT, alpha } from '../view/palette.ts';

export const STAR_COLORS: Record<Archetype, string> = {
  home: '#ffe3a3', yellow: '#ffd98a', orange: '#ffa765', giant: '#a9ccff', binary: '#ffd0b0', flare: '#ff7a5c', pulsar: '#d5e9ff', blackhole: '#c9a4ff',
};

interface Hit {
  id: string;
  x: number;
  y: number;
  r: number;
}

export class MapCanvas {
  readonly el: HTMLCanvasElement;
  onPick: (id: string) => void = () => {};
  private game: Game;
  private ctx: CanvasRenderingContext2D;
  private eph = new Ephemeris();
  private camera = new Camera();
  private hits: Hit[] = [];
  private w = 0;
  private h = 0;

  constructor(game: Game) {
    this.game = game;
    this.el = document.createElement('canvas');
    this.el.className = 'chart';
    this.ctx = this.el.getContext('2d')!;
    this.el.addEventListener('click', (e) => {
      const box = this.el.getBoundingClientRect();
      const x = e.clientX - box.x;
      const y = e.clientY - box.y;
      const near = this.hits.map((hit) => ({ hit, d: Math.hypot(hit.x - x, hit.y - y) - hit.r })).sort((a, b) => a.d - b.d)[0];
      if (near && near.d < 26) this.onPick(near.hit.id);
    });
  }

  private begin(): void {
    const ratio = Math.min(devicePixelRatio, 3);
    const { clientWidth, clientHeight } = this.el;
    if (this.el.width !== Math.round(clientWidth * ratio) || this.el.height !== Math.round(clientHeight * ratio)) {
      this.el.width = Math.round(clientWidth * ratio);
      this.el.height = Math.round(clientHeight * ratio);
    }
    this.w = clientWidth;
    this.h = clientHeight;
    this.hits.length = 0;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.ctx.clearRect(0, 0, this.w, this.h);
  }

  // --- One system -----------------------------------------------------------------------------

  drawSystem(selected: Place | null): void {
    this.begin();
    const { ctx, game, w, h } = this;
    const { system, flight } = game;
    const { t } = flight;
    this.eph.compute(system, t);
    const reach = Math.max(system.edge * 1.08, Math.hypot(game.ship.x - system.x, game.ship.y - system.y) * 1.05);
    const s = (Math.min(w, h) / 2 - 8) / reach;
    const { camera } = this;
    Object.assign(camera, { x: system.x, y: system.y, scale: s, cx: w / 2, cy: h / 2 });
    const sx = (x: number): number => camera.sx(x);
    const sy = (y: number): number => camera.sy(y);

    drawHazards({ ctx, camera, eph: this.eph, system, t }, game.loadout.heatShield);
    this.debris(system, s, sx, sy);
    ctx.lineWidth = 1;
    ctx.strokeStyle = alpha(C.path, 0.25);
    ctx.setLineDash([2, 6]);
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, system.edge * s, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    for (const lane of system.lanes) {
      const out = lane.a === system.id;
      const mouth = out ? lane.from : lane.to;
      const x = sx(mouth.x);
      const y = sy(mouth.y);
      const dir = Math.atan2(lane.uy, lane.ux) + (out ? 0 : Math.PI);
      const name = game.universe.systemById(out ? lane.b : lane.a).name;
      ctx.fillStyle = C.path;
      triangle(ctx, x, y, dir, 7);
      const right = Math.cos(dir) > 0.35;
      const left = Math.cos(dir) < -0.35;
      this.text(name, clamp(x, 46, w - 46), y + (Math.sin(dir) > 0.35 ? -16 : Math.sin(dir) < -0.35 ? 18 : -14), alpha(C.path, 0.9), 10, right ? 'right' : left ? 'left' : 'center');
    }

    for (const body of system.planets) {
      const { orbit } = body;
      if (!orbit) continue;
      const a = orbit.a * s;
      ctx.lineWidth = 1;
      ctx.strokeStyle = alpha(C.steel, body.kind === 'comet' ? 0.2 : 0.35);
      ctx.beginPath();
      ctx.ellipse(w / 2 - Math.cos(orbit.peri) * a * orbit.e, h / 2 - Math.sin(orbit.peri) * a * orbit.e, a, a * Math.sqrt(1 - orbit.e ** 2), orbit.peri, 0, TAU);
      ctx.stroke();
    }
    for (const body of system.bodies) this.body(body, sx(this.eph.x[body.index]!), sy(this.eph.y[body.index]!), s, body === selected?.body);

    for (const mission of game.run.missions) this.pin(mission, sx, sy, t);
    this.path(sx, sy);
    this.ship(sx(game.ship.x), sy(game.ship.y));
    if (selected?.system === system) {
      const p = selected.motion(t, motion());
      this.bracket(sx(p.x), sy(p.y), Math.max(8, selected.radius * s + 5));
    }
  }

  /** Bands of loose rock, around the star or around a planet. */
  private debris(system: StarSystem, s: number, sx: (x: number) => number, sy: (y: number) => number): void {
    const { ctx, eph } = this;
    for (const belt of system.belts) {
      const x = belt.host ? sx(eph.x[belt.host.index]!) : sx(system.x);
      const y = belt.host ? sy(eph.y[belt.host.index]!) : sy(system.y);
      ctx.strokeStyle = alpha(C.steel, 0.5);
      ctx.lineWidth = Math.max(2, (belt.outer - belt.inner) * s);
      ctx.setLineDash([1.5, 3.5]);
      ctx.beginPath();
      ctx.arc(x, y, ((belt.inner + belt.outer) / 2) * s, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private body(body: Body, x: number, y: number, s: number, selected: boolean): void {
    const { ctx } = this;
    const moon = body.kind === 'moon';
    const parent = body.parent;
    // Moons sit too close to see on the chart, so they get a little distance.
    if (moon && parent) {
      const px = this.w / 2 + (this.eph.x[parent.index]! - this.game.system.x) * s;
      const py = this.h / 2 + (this.eph.y[parent.index]! - this.game.system.y) * s;
      const d = Math.hypot(x - px, y - py) || 1;
      const k = parent.moons.indexOf(body);
      const want = Math.max(d, 12 + k * 6);
      x = px + ((x - px) / d) * want;
      y = py + ((y - py) / d) * want;
    }
    const r = Math.max(body.radius * s * 1.6, body.kind === 'star' ? 7 : moon ? 2.4 : body.kind === 'comet' ? 2.4 : 4);
    ctx.fillStyle = body.surface === 'void' ? '#000' : body.kind === 'star' ? body.palette.light : body.palette.base;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    if (body.surface === 'void') {
      ctx.strokeStyle = '#ffc58a';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    if (body.station) {
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, r + 2.5, 0, TAU);
      ctx.stroke();
    }
    this.hits.push({ id: body.id, x, y, r });
    if (moon && selected) this.text(body.name, x + r + 12, y - 2, C.target, 10.5, 'left');
    else if (!moon) this.text(body.name, x, y + r + 11, selected ? C.target : alpha(C.ink, 0.85), 10.5);
  }

  /** Magenta diamond at the next place of an accepted job. */
  private pin(mission: Mission, sx: (x: number) => number, sy: (y: number) => number, t: number): void {
    const { game, ctx } = this;
    const place = stepPlace(game.universe, currentStep(mission));
    if (place.system !== game.system) return;
    const p = place.motion(t, motion());
    ctx.fillStyle = C.target;
    diamond(ctx, sx(p.x), sy(p.y) - 11, mission.main ? 5 : 3.5);
  }

  private path(sx: (x: number) => number, sy: (y: number) => number): void {
    const { ctx } = this;
    const { path } = this.game.nav;
    if (path.empty) return;
    ctx.strokeStyle = C.path;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let k = path.first; k < path.count; k++) ctx.lineTo(sx(path.x[k]!), sy(path.y[k]!));
    ctx.stroke();
  }

  private ship(x: number, y: number): void {
    const { ctx, game } = this;
    ctx.fillStyle = C.ink;
    triangle(ctx, x, y, game.ship.angle, 7);
    ctx.strokeStyle = alpha(C.ink, 0.5);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, 12, 0, TAU);
    ctx.stroke();
  }

  private bracket(x: number, y: number, r: number): void {
    const { ctx } = this;
    ctx.strokeStyle = C.target;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      ctx.moveTo(x + a * r, y + b * (r - 5));
      ctx.lineTo(x + a * r, y + b * r);
      ctx.lineTo(x + a * (r - 5), y + b * r);
    }
    ctx.stroke();
  }

  // --- The neighbourhood ---------------------------------------------------------------------------

  drawStars(selectedId: string | null): void {
    this.begin();
    const { ctx, game, w, h } = this;
    const { universe, system, run } = game;
    const spacing = Math.max(62, Math.min(w, h) / 6.2);
    const s = spacing / SECTOR;
    const sx = (x: number): number => w / 2 + (x - system.x) * s;
    const sy = (y: number): number => h / 2 + (y - system.y) * s;
    const ni = Math.ceil(w / spacing / 2) + 1;
    const nj = Math.ceil(h / spacing / 2) + 1;

    const line = (i0: number, j0: number, i1: number, j1: number): void => {
      const a = universe.sketch(i0, j0);
      const b = universe.sketch(i1, j1);
      ctx.moveTo(sx(a.x), sy(a.y));
      ctx.lineTo(sx(b.x), sy(b.y));
    };
    ctx.strokeStyle = alpha(C.path, 0.2);
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = system.i - ni; i <= system.i + ni; i++) {
      for (let j = system.j - nj; j <= system.j + nj; j++) {
        line(i, j, i + 1, j);
        line(i, j, i, j + 1);
      }
    }
    ctx.stroke();

    // The route through the currents.
    if (selectedId && selectedId !== system.id) {
      ctx.strokeStyle = C.target;
      ctx.lineWidth = 2;
      ctx.beginPath();
      let here = system;
      for (let n = 0; n < 40 && here.id !== selectedId; n++) {
        const next = universe.systemById(universe.nextHop(here, selectedId));
        line(here.i, here.j, next.i, next.j);
        here = next;
      }
      ctx.stroke();
    }

    const targets = new Set(run.missions.map((m) => stepSystemId(currentStep(m))));
    for (let i = system.i - ni; i <= system.i + ni; i++) {
      for (let j = system.j - nj; j <= system.j + nj; j++) {
        const sketch = universe.sketch(i, j);
        const x = sx(sketch.x);
        const y = sy(sketch.y);
        const visited = run.visitedSystems.includes(sketch.id);
        const near = Math.abs(i - system.i) + Math.abs(j - system.j) <= 2;
        const r = visited ? 6 : 4;
        ctx.fillStyle = sketch.archetype === 'blackhole' ? '#000' : STAR_COLORS[sketch.archetype];
        ctx.globalAlpha = visited ? 1 : 0.6;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
        if (sketch.archetype === 'blackhole') {
          ctx.strokeStyle = '#ffc58a';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
        this.hits.push({ id: sketch.id, x, y, r });
        const id = sectorId(i, j);
        if (targets.has(id)) {
          ctx.fillStyle = C.target;
          diamond(ctx, x, y - 13, 5);
        }
        if (near || visited || targets.has(id) || id === selectedId) {
          this.text(sketch.name, x, y + r + 11, id === selectedId ? C.target : alpha(C.ink, visited ? 0.95 : 0.6), 10);
        }
        if (id === selectedId) this.bracket(x, y, 11);
      }
    }
    this.ship(sx(game.ship.x), sy(game.ship.y));
  }

  private text(text: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'center'): void {
    const { ctx } = this;
    ctx.font = `${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8,11,17,0.85)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }
}

function triangle(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, r: number): void {
  ctx.beginPath();
  for (const [a, k] of [[0, 1], [2.5, 0.8], [-2.5, 0.8]] as const) ctx.lineTo(x + Math.cos(angle + a) * r * k, y + Math.sin(angle + a) * r * k);
  ctx.fill();
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.fill();
}
