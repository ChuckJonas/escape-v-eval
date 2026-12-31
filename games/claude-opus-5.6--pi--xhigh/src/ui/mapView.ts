import { clamp, easeFactor, lerp, TAU } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import { bodyColor } from '../render/bodyArt.ts';
import { alpha, COLORS, FONT } from '../render/palette.ts';
import type { Body } from '../sim/body.ts';
import type { StarSystem } from '../sim/system.ts';
import { h } from './dom.ts';

/** What the map highlights. */
export type MapSelection =
  | { kind: 'body'; body: Body }
  | { kind: 'star'; system: StarSystem }
  | null;

/** A chart of the star system, or of the stars around it. It turns to whatever is selected. */
export class MapView {
  readonly element: HTMLElement;
  selection: MapSelection = null;
  /** Further stops to mark, for missions with several. */
  stops: Body[] = [];
  onPick: (selection: NonNullable<MapSelection>) => void = () => {};

  private readonly canvas = h('canvas', {});
  private readonly game: Game;
  private x: number;
  private y: number;
  private reach: number;
  private started = false;
  private spots: Array<{ x: number; y: number; r: number; pick: NonNullable<MapSelection> }> = [];

  constructor(game: Game) {
    this.game = game;
    this.element = h('div', { class: 'map' }, this.canvas);
    this.x = game.system.x;
    this.y = game.system.y;
    this.reach = game.system.radius;
    this.canvas.addEventListener('click', (e) => this.pick(e.offsetX, e.offsetY));
  }

  frame(dt: number): void {
    const { canvas } = this;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 10 || height < 10) return;
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    this.aim(dt);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = COLORS.spaceDeep;
    ctx.fillRect(0, 0, width, height);
    this.spots = [];
    this.draw(ctx, width, height);
  }

  /** Glides to the system, or out to the stars around it. */
  private aim(dt: number): void {
    const { game, selection } = this;
    const here = game.system;
    let x = here.x;
    let y = here.y;
    let reach = here.radius * 1.02;
    const far = selection?.kind === 'star' ? selection.system
      : selection ? game.universe.systemOf(selection.body) : here;
    if (selection?.kind === 'star') {
      // All the stars that can be chosen, at one glance.
      const distances = game.universe.neighbours(here).map((s) => Math.hypot(s.x - here.x, s.y - here.y));
      reach = Math.max(...distances) * 0.86 + here.radius * 0.5;
    } else if (far !== here) {
      x = (here.x + far.x) / 2;
      y = (here.y + far.y) / 2;
      reach = Math.hypot(far.x - here.x, far.y - here.y) * 0.72 + here.radius * 0.3;
    }
    const t = this.started ? easeFactor(dt, 0.18) : 1;
    this.started = true;
    this.x = lerp(this.x, x, t);
    this.y = lerp(this.y, y, t);
    this.reach = lerp(this.reach, reach, t);
  }

  private draw(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    const { game, selection } = this;
    const zoom = Math.min(width, height) / (2 * this.reach);
    const toX = (x: number) => (x - this.x) * zoom + width / 2;
    const toY = (y: number) => (y - this.y) * zoom + height / 2;
    const { step, universe } = game;
    const chosen = selection?.kind === 'body' ? selection.body : null;
    const text = (value: string, x: number, y: number, color: string, bold = false) => {
      ctx.font = `${bold ? '700 ' : ''}11px ${FONT}`;
      ctx.textAlign = x > width * 0.72 ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(6, 9, 15, 0.85)';
      const tx = x + (ctx.textAlign === 'right' ? -9 : 9);
      ctx.strokeText(value, tx, y);
      ctx.fillStyle = color;
      ctx.fillText(value, tx, y);
    };

    for (const system of [...universe.neighbours(game.system), game.system]) {
      const sx = toX(system.x);
      const sy = toY(system.y);
      const px = system.radius * zoom;
      if (sx + px < 0 || sy + px < 0 || sx - px > width || sy - px > height) continue;
      const here = system === game.system;
      const near = here || (chosen !== null && universe.systemOf(chosen) === system);
      ctx.beginPath();
      ctx.arc(sx, sy, px, 0, TAU);
      ctx.fillStyle = 'rgba(130, 165, 190, 0.05)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(130, 165, 190, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();
      for (const belt of system.belts) {
        ctx.beginPath();
        ctx.arc(sx, sy, ((belt.inner + belt.outer) / 2) * zoom, 0, TAU);
        ctx.strokeStyle = 'rgba(200, 180, 150, 0.16)';
        ctx.lineWidth = Math.max(1.5, (belt.outer - belt.inner) * zoom);
        ctx.stroke();
      }
      for (const sling of system.slings) {
        ctx.beginPath();
        ctx.moveTo(toX(sling.x), toY(sling.y));
        const other = universe.system(sling.toSystemId);
        ctx.lineTo(toX((sling.x + other.x) / 2), toY((sling.y + other.y) / 2));
        ctx.setLineDash([2, 4]);
        ctx.strokeStyle = 'rgba(183, 166, 255, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (px > 40) this.drawPlanets(ctx, system, zoom, toX, toY, near ? text : null);
      const star = system.stars[0]!;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(4, star.radius * zoom), 0, TAU);
      ctx.fillStyle = star.kind === 'blackhole' ? '#000' : star.look.base;
      ctx.fill();
      if (star.kind === 'blackhole') {
        ctx.strokeStyle = '#ffdca0';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      this.spots.push({ x: sx, y: sy, r: 16, pick: { kind: 'star', system } });
      const isChosen = selection?.kind === 'star' && selection.system === system;
      if (px < 200 || isChosen) {
        const visited = game.visited.has(system.id);
        text(system.name, sx, sy, isChosen ? COLORS.target : visited ? COLORS.inkDim : COLORS.ink, isChosen);
      }
      if (isChosen) this.ring(ctx, sx, sy, 13);
    }

    for (const stop of this.stops) {
      if (stop === chosen) continue;
      const system = universe.systemOf(stop);
      this.ring(ctx, toX(system.bodyX(stop, step)), toY(system.bodyY(stop, step)), 8, 0.6);
    }
    if (chosen) {
      const system = universe.systemOf(chosen);
      const x = toX(system.bodyX(chosen, step));
      const y = toY(system.bodyY(chosen, step));
      this.ring(ctx, x, y, Math.max(9, chosen.radius * zoom + 5));
      text(chosen.name, x + 4, y - 14, COLORS.target, true);
    }

    // The ship.
    const x = toX(game.ship.x);
    const y = toY(game.ship.y);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(game.ship.vy, game.ship.vx));
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-5, -5);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fillStyle = COLORS.primary;
    ctx.fill();
    ctx.restore();
  }

  private drawPlanets(
    ctx: CanvasRenderingContext2D, system: StarSystem, zoom: number,
    toX: (x: number) => number, toY: (y: number) => number,
    text: ((value: string, x: number, y: number, color: string) => void) | null,
  ): void {
    const { step } = this.game;
    for (const body of system.bodies) {
      if (body.star) continue;
      const orbit = body.orbit!;
      const px = orbit.a * zoom;
      if (body.parent && px < 7) continue;
      const parentX = body.parent ? toX(system.bodyX(body.parent, step)) : toX(system.x);
      const parentY = body.parent ? toY(system.bodyY(body.parent, step)) : toY(system.y);
      const e = orbit.eccentricity;
      ctx.beginPath();
      ctx.ellipse(
        parentX - Math.cos(orbit.periapsisAngle) * px * e, parentY - Math.sin(orbit.periapsisAngle) * px * e,
        px, px * Math.sqrt(1 - e * e), orbit.periapsisAngle, 0, TAU,
      );
      ctx.strokeStyle = 'rgba(160, 185, 205, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();
      const x = toX(system.bodyX(body, step));
      const y = toY(system.bodyY(body, step));
      const r = clamp(body.radius * zoom, body.parent ? 1.8 : 3, 40);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.fillStyle = bodyColor(body);
      ctx.fill();
      if (body.port) {
        ctx.beginPath();
        ctx.arc(x, y, r + 2.5, 0, TAU);
        ctx.strokeStyle = alpha(COLORS.safe, 0.85);
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      this.spots.push({ x, y, r: Math.max(12, r), pick: { kind: 'body', body } });
      if (text && !body.parent) text(body.name, x + r, y, COLORS.inkDim);
    }
  }

  private ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, strength = 1): void {
    const wave = 1 + 0.12 * Math.sin(performance.now() / 180);
    ctx.beginPath();
    ctx.arc(x, y, r * wave, 0, TAU);
    ctx.strokeStyle = alpha(COLORS.target, strength);
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }

  private pick(x: number, y: number): void {
    let best: { pick: NonNullable<MapSelection>; d: number } | null = null;
    for (const spot of this.spots) {
      const d = Math.hypot(spot.x - x, spot.y - y);
      if (d < spot.r + 10 && (!best || d < best.d)) best = { pick: spot.pick, d };
    }
    if (best) this.onPick(best.pick);
  }
}
