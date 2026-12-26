/** Draws one frame of the world. Everything on the canvas comes from here. */
import { TAU, clamp, damp, lerp, motion, smoothstep } from '../core/math.ts';
import * as format from '../core/format.ts';
import type { Game, GameSignal } from '../game/game.ts';
import { currentStep, stepPlace, type Step } from '../game/missions.ts';
import { Ephemeris } from '../sim/ephemeris.ts';
import { insideLane } from '../sim/flow.ts';
import { BASE_STATS } from '../sim/ship.ts';
import { MASS_UNIT } from '../sim/tuning.ts';
import type { Body, Lane } from '../universe/types.ts';
import { whaleAt } from '../universe/whale.ts';
import { Attitude } from './attitude.ts';
import { drawBelt, drawBody, drawGravityContours, drawSite, drawStation, type BodyDrawContext } from './body-art.ts';
import type { Director, Rect } from './camera.ts';
import { GuidanceArt, drawBracket, drawEdgeArrow } from './guidance-art.ts';
import { drawHazards, drawLane } from './hazard-art.ts';
import { Inset } from './inset.ts';
import { Labels, type LabelRequest } from './labels.ts';
import { C, FONT, alpha } from './palette.ts';
import { Particles } from './particles.ts';
import { drawDrone, drawPod, drawShip, drawWhale, type ShipLook } from './ship-art.ts';
import { Sky } from './sky.ts';

/** Parts of the screen, measured by the user interface. */
export interface ScreenLayout {
  /** Free of instruments. */
  free: Rect;
  /** Squares that the close view can use, best first. */
  insets: Rect[];
  /** Panels that labels must not cover. */
  panels: Rect[];
}

const MAX_PIXEL_RATIO = 3;

export class Renderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private game: Game;
  private director: Director;
  private sky: Sky;
  private eph = new Ephemeris();
  private guidance: GuidanceArt;
  private attitude: Attitude;
  private inset: Inset;
  private labels = new Labels();
  private particles = new Particles();
  private w = 0;
  private h = 0;
  private ratio = 1;
  private time = 0;
  private legs = 1;
  private targetPulse = 0;
  private emission = 0;
  private hook = 0;

  constructor(canvas: HTMLCanvasElement, game: Game, director: Director) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.game = game;
    this.director = director;
    this.sky = new Sky(game.run.seed);
    this.guidance = new GuidanceArt(game);
    this.attitude = new Attitude(game);
    this.inset = new Inset(game);
  }

  resize(w: number, h: number, ratio: number): void {
    this.w = w;
    this.h = h;
    this.ratio = Math.min(ratio, MAX_PIXEL_RATIO);
    this.canvas.width = Math.round(w * this.ratio);
    this.canvas.height = Math.round(h * this.ratio);
  }

  /** Reacts to things that happen in the game. */
  signal(signal: GameSignal): void {
    const { ship } = this.game;
    switch (signal.type) {
      case 'destroyed': {
        // Wreckage keeps the motion of the place, so it stays in view.
        const { leaderMotion } = this.game.nav;
        const share = 0.25;
        this.particles.explode(ship.x, ship.y, lerp(leaderMotion.vx, ship.vx, share), lerp(leaderMotion.vy, ship.vy, share));
        break;
      }
      case 'touchdown': this.particles.shake = Math.max(this.particles.shake, clamp(signal.speed * 0.45, 0, 10)); break;
      case 'rock': case 'bounce': case 'flare': this.particles.shake = 9; break;
      case 'target': this.targetPulse = 1; break;
      default:
    }
  }

  render(dt: number, layout: ScreenLayout): void {
    const { ctx, game, director, w, h } = this;
    const { view, flight, system } = game;
    const { camera } = director;
    this.time += dt;
    this.eph.compute(system, view.t);
    this.guidance.update(dt);
    this.animate(dt);

    ctx.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    this.sky.draw(ctx, w, h, camera);
    const { shake } = this.particles;
    if (shake > 0.3) ctx.translate(Math.sin(this.time * 91) * shake, Math.cos(this.time * 77) * shake);

    const d: BodyDrawContext = { ctx, camera, view: { x: 0, y: 0, w, h }, t: view.t, eph: this.eph, system };
    const { travel } = game.nav;
    if (!flight.ship.landed && !flight.destroyed) this.sky.drawDust(ctx, w, h, clamp(camera.scale, 0.15, 3), travel.vx * game.warp, travel.vy * game.warp, dt);

    this.drawOrbits(d);
    this.drawLanes(d);
    drawHazards(d, flight.stats.heatShield);
    const contourFade = 1 - smoothstep(4, 9, camera.scale);
    for (const body of system.bodies) drawGravityContours(d, body, contourFade);
    for (const belt of system.belts) drawBelt(d, belt);
    this.drawMissionBand(d);
    this.guidance.drawPaths(d, layout.free);
    for (const body of system.bodies) {
      if (body.station) drawStation(d, body, body.station);
      drawBody(d, body);
    }
    this.drawMissionPlaces(d);
    this.particles.draw(ctx, camera);
    this.drawVessel(dt);
    this.guidance.drawMarks(d, this.labels, layout.free);
    this.drawTarget(layout);
    this.labelBodies(d, layout.free);

    this.labels.size = w < 600 ? 11 : 12;
    const keepOut = [...layout.panels, ...this.inset.taken, ...(this.attitude.readout && !flight.destroyed ? [this.attitude.readout] : []), this.shipRect()];
    this.labels.draw(ctx, layout.free, keepOut, dt);
    this.inset.choose(layout, this.labels.busy, this.shipRect(), dt);
    this.inset.draw(ctx, this.eph, this.look(), camera.scale, dt);
  }

  private shipRect(): Rect {
    const { camera } = this.director;
    const { ship } = this.game.view;
    return { x: camera.sx(ship.x) - 18, y: camera.sy(ship.y) - 18, w: 36, h: 36 };
  }

  // --- Ship -------------------------------------------------------------------------

  private look(): ShipLook {
    const { ship, flight, run, view } = this.game;
    return {
      angle: view.ship.angle, power: ship.power, strength: flight.stats.thrust / BASE_STATS.thrust,
      rcs: ship.rcs, legs: this.legs, modules: run.modules, time: this.time,
    };
  }

  private animate(dt: number): void {
    const { game, particles } = this;
    const { ship, flight, nav, view, warp } = game;
    const low = ship.landed !== null || (nav.altitude < 170 && !!flight.contact.body?.solid);
    this.legs = damp(this.legs, low ? 1 : 0, 3.5, dt);
    this.targetPulse = damp(this.targetPulse, 0, 5, dt);
    particles.update(dt * warp);
    if (ship.power <= 0.05 || flight.destroyed) return;

    this.emission += dt * 46 * ship.power;
    const back = view.ship.angle + Math.PI;
    while (this.emission > 1) {
      this.emission--;
      const a = back + (Math.random() - 0.5) * 0.35;
      const v = 45 + Math.random() * 30;
      particles.spawn({
        x: view.ship.x + Math.cos(back) * 9, y: view.ship.y + Math.sin(back) * 9,
        vx: ship.vx + Math.cos(a) * v, vy: ship.vy + Math.sin(a) * v,
        life: 0.3 + Math.random() * 0.35, size: 0.8, grow: 4, color: Math.random() < 0.5 ? '#ffb65c' : '#c9b9a6',
      });
      // The exhaust stirs up the ground.
      const { body } = flight.contact;
      if (body?.solid && nav.altitude < 38) {
        const up = Math.atan2(nav.travel.y, nav.travel.x);
        const side = Math.random() < 0.5 ? 1 : -1;
        const ground = nav.altitude + 6;
        const push = (22 + Math.random() * 30) * (1 - nav.altitude / 50);
        particles.spawn({
          x: view.ship.x - Math.cos(up) * ground, y: view.ship.y - Math.sin(up) * ground,
          vx: nav.leaderMotion.vx - Math.sin(up) * push * side + Math.cos(up) * 5, vy: nav.leaderMotion.vy + Math.cos(up) * push * side + Math.sin(up) * 5,
          life: 0.5 + Math.random() * 0.6, size: 1.2, grow: 4, color: body.palette.light,
        });
      }
    }
  }

  private drawVessel(dt: number): void {
    const { ctx, game } = this;
    const { camera } = this.director;
    const { view, flight } = game;
    if (flight.destroyed) return;
    const x = camera.sx(view.ship.x);
    const y = camera.sy(view.ship.y);
    if (game.tanker) {
      const { distance: far, angle: a, pumping } = game.tanker;
      drawDrone(ctx, x + Math.cos(a) * far * camera.scale, y + Math.sin(a) * far * camera.scale, camera.scale, x, y, pumping, this.time);
    }
    this.drawHook(x, y, dt);
    this.attitude.draw(ctx, x, y, camera.scale, dt);
    drawShip(ctx, x, y, camera.scale, this.look());
  }

  /** The line of the parcel hook while it reels something in. */
  private drawHook(x: number, y: number, dt: number): void {
    const { game, ctx } = this;
    const mission = game.activeMission;
    const step = mission ? currentStep(mission) : null;
    const reeling = step?.kind === 'grab' && mission!.progress > 0;
    this.hook = damp(this.hook, reeling ? 1 : 0, 9, dt);
    if (this.hook < 0.03 || !game.target || step?.kind !== 'grab') return;
    const { camera } = this.director;
    const p = game.target.motion(game.view.t, motion());
    ctx.strokeStyle = alpha(C.ink, 0.9);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (camera.sx(p.x) - x) * this.hook, y + (camera.sy(p.y) - y) * this.hook);
    ctx.stroke();
  }

  // --- The system -----------------------------------------------------------------------

  private drawOrbits(d: BodyDrawContext): void {
    const { ctx, camera, system, eph } = d;
    const targetBody = this.game.target?.body ?? null;
    ctx.lineWidth = 1;
    for (const body of system.bodies) {
      const { orbit, parent } = body;
      if (!orbit) continue;
      const a = orbit.a * camera.scale;
      if (a < 12) continue;
      const px = parent ? eph.x[parent.index]! : system.x;
      const py = parent ? eph.y[parent.index]! : system.y;
      const b = a * Math.sqrt(1 - orbit.e * orbit.e);
      const cx = camera.sx(px) - Math.cos(orbit.peri) * a * orbit.e;
      const cy = camera.sy(py) - Math.sin(orbit.peri) * a * orbit.e;
      const strong = body === targetBody;
      const fade = clamp((a - 12) / 30, 0, 1) * (body.kind === 'comet' ? 0.5 : 1);
      ctx.strokeStyle = strong ? alpha(C.target, 0.32 * fade) : alpha(C.steel, 0.26 * fade);
      ctx.beginPath();
      ctx.ellipse(cx, cy, a, b, orbit.peri, 0, TAU);
      ctx.stroke();
    }
  }

  private drawLanes(d: BodyDrawContext): void {
    const { game } = this;
    const { flight, system, view } = game;
    const { ship } = view;
    const draw = (lane: Lane): void => {
      const inside = flight.lane === lane && insideLane(lane, ship.x, ship.y);
      const along = ship.vx * lane.ux + ship.vy * lane.uy;
      const flow = inside && Math.abs(along) > 20 ? Math.sign(along) : lane.a === system.id ? 1 : -1;
      drawLane(d, lane, flow, inside);
      if (lane.whale) this.drawLaneWhale(d, lane);
    };
    for (const lane of system.lanes) draw(lane);
    if (flight.lane && !system.lanes.includes(flight.lane)) draw(flight.lane);
  }

  private drawLaneWhale(d: BodyDrawContext, lane: Lane): void {
    const { ctx, camera } = d;
    if (camera.scale < 0.035) return;
    const { x, y, heading } = whaleAt(lane, d.t);
    const sx = camera.sx(x);
    const sy = camera.sy(y);
    if (sx < -300 || sy < -300 || sx > this.w + 300 || sy > this.h + 300) return;
    drawWhale(ctx, sx, sy, Math.max(camera.scale, 0.12), heading, this.time);
  }

  /** Band in which a survey or a dive counts, with its progress. */
  private drawMissionBand(d: BodyDrawContext): void {
    const { game } = this;
    const { ctx, camera, eph, system } = d;
    const { intent, target } = game;
    if ((intent.kind !== 'orbit' && intent.kind !== 'dive') || !target?.body || !system.bodies.includes(target.body)) return;
    const k = target.body.index;
    const x = camera.sx(eph.x[k]!);
    const y = camera.sy(eph.y[k]!);
    const low = intent.low * camera.scale;
    const high = intent.high * camera.scale;
    if (high < 8) return;
    ctx.lineWidth = high - low;
    ctx.strokeStyle = alpha(C.target, 0.075);
    ctx.beginPath();
    ctx.arc(x, y, (low + high) / 2, 0, TAU);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = alpha(C.target, 0.45);
    ctx.setLineDash([4, 6]);
    for (const r of [low, high]) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const mission = game.activeMission;
    if (!mission || mission.progress <= 0 || currentStep(mission).kind === 'grab') return;
    // The part that is done trails behind the ship.
    const { ship } = game.view;
    const at = Math.atan2(ship.y - eph.y[k]!, ship.x - eph.x[k]!);
    const spin = Math.sign(game.nav.orbit?.tangentialSpeed ?? 1) || 1;
    ctx.strokeStyle = alpha(C.target, 0.9);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, (low + high) / 2, at, at - spin * mission.progress * TAU, spin > 0);
    ctx.stroke();
  }

  private drawMissionPlaces(d: BodyDrawContext): void {
    const { game } = this;
    const { ctx, camera, system } = d;
    for (const mission of game.run.missions) {
      const step: Step = currentStep(mission);
      if (step.kind === 'land' && step.longitude !== undefined) {
        const body = system.bodies.find((b) => b.id === step.bodyId);
        if (body) drawSite(d, body, step.longitude);
      } else if (step.kind === 'grab' && step.craft.systemId === system.id) {
        const p = stepPlace(game.universe, step).motion(d.t, motion());
        const x = camera.sx(p.x);
        const y = camera.sy(p.y);
        drawPod(ctx, x, y, camera.scale, this.time);
        const reach = game.loadout.hookRange * camera.scale;
        if (reach > 14 && mission === game.activeMission) {
          ctx.strokeStyle = alpha(C.target, 0.5);
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 6]);
          ctx.beginPath();
          ctx.arc(x, y, reach, 0, TAU);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  }

  // --- Target and names ------------------------------------------------------------------------

  private drawTarget({ free, panels }: ScreenLayout): void {
    const { game, ctx } = this;
    const { target, view, nav, flight } = game;
    if (!target || flight.destroyed) return;
    const { camera } = this.director;
    const p = target.motion(view.t, motion());
    const x = camera.sx(p.x);
    const y = camera.sy(p.y);
    const standing = flight.ship.landed?.body === target.body && target.body !== null;
    const closing = Math.round(nav.closing);
    const lines: LabelRequest['lines'] = [
      { text: game.targetName, color: C.target, bold: true, size: this.labels.size + 1 },
      { text: standing ? 'here' : `${format.distance(nav.targetDistance)}`, color: C.target },
    ];
    if (!standing && Math.abs(closing) >= 1) {
      lines.push({ text: closing > 0 ? `closing ${closing} m/s` : `receding ${-closing} m/s`, color: alpha(C.target, 0.8) });
    }
    const r = target.radius * camera.scale;
    const inView = x > free.x - r * 0.7 && x < free.x + free.w + r * 0.7 && y > free.y - r * 0.7 && y < free.y + free.h + r * 0.7;
    if (inView) {
      const big = r > Math.min(free.w, free.h) * 0.4;
      const half = big ? 0 : drawBracket(ctx, x, y, r, this.targetPulse);
      // Close up, the name moves out of the way of the landing.
      if (!big) this.labels.add({ id: 'target', x, y, gap: half + 8, priority: 100, lines, force: true });
      return;
    }
    const edge = drawEdgeArrow(ctx, camera, free, panels, p.x, p.y);
    this.labels.add({ id: 'target', x: edge.x, y: edge.y, gap: 16, priority: 100, lines, force: true });
  }

  private labelBodies(d: BodyDrawContext, free: Rect): void {
    const { game } = this;
    const { camera, eph, system } = d;
    const system_ = this.director.mode === 'system';
    const targetBody = game.target?.body ?? null;
    for (const body of system.bodies) {
      if (body === targetBody || body.kind === 'comet' && camera.scale < 0.02) continue;
      const x = camera.sx(eph.x[body.index]!);
      const y = camera.sy(eph.y[body.index]!);
      const r = body.radius * camera.scale;
      if (r > Math.min(free.w, free.h) * 0.42) continue;
      // Moons without room around their planet stay quiet.
      if (body.kind === 'moon' && body.orbit!.a * camera.scale < 46) continue;
      if (x < free.x || y < free.y || x > free.x + free.w || y > free.y + free.h) continue;
      const shown = Math.max(r, 3);
      this.labels.add({
        id: body.id, x, y, gap: shown + 9, priority: labelPriority(body, r),
        lines: [
          { text: body.name, color: alpha(C.ink, 0.85) },
          { text: `mass ${format.mass(body.mu / MASS_UNIT)}`, color: alpha(C.steel, 0.95), size: this.labels.size - 1 },
        ],
      });
    }
    if (system_ || camera.scale < 0.12) this.labelLanes(d);
  }

  private labelLanes(d: BodyDrawContext): void {
    const { ctx, camera, system } = d;
    ctx.font = `${this.labels.size - 1}px ${FONT}`;
    for (const lane of system.lanes) {
      if (this.game.target?.id.includes(lane.id)) continue;
      const outbound = lane.a === system.id;
      const mouth = outbound ? lane.from : lane.to;
      const other = this.game.universe.systemById(outbound ? lane.b : lane.a);
      this.labels.add({
        id: lane.id, x: camera.sx(mouth.x), y: camera.sy(mouth.y), gap: 12, priority: 20,
        lines: [{ text: `to ${other.name}`, color: alpha(C.path, 0.9) }],
      });
    }
  }
}

const labelPriority = (body: Body, r: number): number => (body.kind === 'star' ? 34 : body.kind === 'planet' ? 30 : 10) + Math.min(r, 40) / 10;
