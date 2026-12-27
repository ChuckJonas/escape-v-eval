/**
 * Draws one frame of the flight view.
 *
 * Layers, back to front: backdrop, fold limit, hazard zones, orbits, spheres
 * of influence, bodies, mission sites, guidance paths, particles, the ship
 * with its ring of directions, labels, the close-view inset and full-screen
 * effects.
 */

import { TAU, angleDiff, approach, clamp, smooth01, smoothstep } from '../core/math';
import type { Guidance } from '../game/guidance';
import type { Target } from '../game/targets';
import { departureAngle } from '../game/windows';
import { chuteOpen } from '../sim/field';
import type { Body, Ephemeris, StarSystem } from '../sim/system';
import type { World } from '../sim/world';
import { Backdrop } from './backdrop';
import { SceneArt, drawBody, drawOrbits, drawShadow, drawZones } from './bodies';
import { Camera, type CameraInput } from './camera';
import { Effects } from './effects';
import { LabelLayer } from './labels';
import { drawBodyLabels, drawDeparture, drawFoldLimit, drawNavRing, drawSites, drawSpheres, drawTarget, type SiteMark } from './overlay';
import { PathArt } from './paths';
import { drawShip, drawShipIcon, shipScreenRadius, type ShipDrawState } from './shipart';
import { C, withAlpha } from './style';
import { View } from './view';

/** Below this zoom (pixels per metre) the ship is drawn as an icon and the inset appears. */
const SHIP_ICON_ZOOM = 2.2;
/** The ship icon with its ring and marks keeps this far from the rim of the inset, pixels. */
const INSET_CLEARANCE = 50;
/** An impact this many seconds away pulls the automatic view in close. */
const CLOSE_VIEW_TIME = 14;

/** Everything the renderer needs to know about the game for one frame. */
export interface Scene {
  world: World;
  guidance: Guidance;
  target: Target;
  targetName: string;
  /** Names of the systems the routes lead to, by route index. */
  routeNames: string[];
  sites: SiteMark[];
  /** Jump in progress: 0..1, otherwise -1. */
  fold: number;
  /** Recent hull damage, 0..1, for the warning flash. */
  hurt: number;
  /** Seconds since the ship was destroyed, or -1. */
  wreckAge: number;
  /** View controls. */
  zoomDir: number;
  zoomFactor: number;
  systemView: boolean;
  /** Seconds of real time, for animation. */
  clock: number;
  /** Backdrop for the title screen: no target marker, no inset. */
  attract: boolean;
  /** Launch boosters are burning. */
  boost: boolean;
  /** The tanker: 0 = just called .. 1 = alongside; pumping while it fills the tank. -1 = none. */
  tow: number;
  towPumping: boolean;
}

export class Renderer {
  readonly view: View;
  readonly camera = new Camera();
  readonly effects = new Effects();
  /** Small screen: fewer labels, smaller inset. */
  compact = false;

  private art: SceneArt | null = null;
  private backdrop: Backdrop | null = null;
  private readonly paths = new PathArt();
  private readonly labels = new LabelLayer();
  private insetAlpha = 0;
  /** The bottom corner of the free area that holds the inset: -1 left, 1 right. */
  private insetSide = -1;
  /** Direction of travel as shown on the ring around the ship: eased, so a change of reference turns it instead of jumping. */
  private travelShown: number | null = null;
  private frameDt = 0;
  private refFlash = 0;
  private lastRef = -2;
  private readonly cam: CameraInput = {
    shipX: 0,
    shipY: 0,
    points: [],
    close: true,
    closeX: 0,
    closeY: 0,
    systemRadius: 1,
    zoomDir: 0,
    zoomFactor: 1,
    systemView: false,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.view = new View(canvas);
  }

  /** The view scale as a round distance and its length on screen, for the zoom readout. */
  scaleBar(maxPixels: number): { metres: number; pixels: number } {
    const raw = maxPixels / this.view.zoom;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const lead = raw / pow;
    const metres = (lead >= 5 ? 5 : lead >= 2 ? 2 : 1) * pow;
    return { metres, pixels: metres * this.view.zoom };
  }

  draw(scene: Scene, dt: number): void {
    const v = this.view;
    const ctx = v.ctx;
    const { world, guidance: g, target } = scene;
    const { system, eph, tele } = world;

    if (!this.art || this.art.system !== system) {
      this.art = new SceneArt(system);
      this.backdrop = new Backdrop(system.seed);
      this.camera.reset();
      this.effects.clear();
      this.lastRef = tele.ref;
    }
    if (tele.ref !== this.lastRef) {
      this.lastRef = tele.ref;
      this.refFlash = 1;
    }
    this.refFlash = Math.max(0, this.refFlash - dt / 1.6);
    this.frameDt = dt;

    this.updateCamera(scene, dt);

    v.begin();
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, v.width, v.height);
    this.backdrop!.draw(v, scene.clock);

    const labels = this.labels;
    labels.scale = this.compact ? 1 : 1.15;
    const targetBody = target.kind === 'gate' ? -1 : target.body;
    drawFoldLimit(v, system, scene.routeNames, target.kind === 'gate' ? target.route : -1, scene.clock, labels);
    drawZones(v, system, this.art, eph, world.time, world.hazards.tolerance.heat);
    drawOrbits(v, system, eph, targetBody);
    drawSpheres(v, system, eph, tele.ref, this.refFlash);
    this.drawBodies(system, eph, world.time);
    drawSites(v, eph, system, scene.sites, scene.target, scene.clock, labels);

    if (scene.wreckAge < 0) {
      // No label covers the ship.
      const r = shipScreenRadius(v.zoom);
      labels.reserve(v.sx(world.ship.x) - r, v.sy(world.ship.y) - r, 2 * r, 2 * r);
      this.paths.draw(v, world, g, target, scene.targetName, scene.routeNames, labels, dt, this.compact);
    }
    this.effects.draw(v);
    this.drawShip(scene);
    if (scene.tow >= 0 && scene.wreckAge < 0) this.drawTanker(scene);

    // No marker while standing on the target itself.
    const onTarget = target.kind === 'body' && world.ship.landed === target.body;
    if (!scene.attract && !onTarget) drawTarget(v, g.targetState, scene.targetName, labels, this.compact);
    drawBodyLabels(v, system, eph, targetBody, scene.targetName, tele.ref, labels);

    // The inset: wanted when the ship is too small to see at this zoom.  It
    // sits in a bottom corner of the free area.  When the ship and its ring
    // come too close, it fades out and returns in the other corner.
    const wantInset = v.zoom < SHIP_ICON_ZOOM * 0.9 && scene.wreckAge < 0 && scene.fold < 0 && !scene.attract;
    const insetR = this.compact ? 50 : 82;
    const edge = insetR + (this.compact ? 8 : 16);
    const corner = (side: number): number => (side < 0 ? v.safe.x + edge : v.safe.x + v.safe.w - edge);
    const iy = v.safe.y + v.safe.h - edge;
    const crowded = Math.hypot(v.sx(world.ship.x) - corner(this.insetSide), v.sy(world.ship.y) - iy) < insetR + INSET_CLEARANCE;
    this.insetAlpha = approach(this.insetAlpha, wantInset && !crowded ? 1 : 0, crowded ? 14 : 6, dt);
    if (this.insetAlpha < 0.01) {
      if (crowded) this.insetSide = -this.insetSide;
      this.insetAlpha = wantInset && !crowded ? 0.01 : 0;
    }
    const ix = corner(this.insetSide);
    if (this.insetAlpha > 0) labels.reserve(ix - insetR, iy - insetR, insetR * 2, insetR * 2);
    for (const r of v.covered) labels.reserve(r.x, r.y, r.w, r.h);
    labels.flush(ctx, v.width, v.height);
    if (this.insetAlpha > 0) this.drawInset(scene, ix, iy, insetR);

    this.drawScreenEffects(scene);
  }

  /** Feed the camera: what the automatic view should contain. */
  private updateCamera(scene: Scene, dt: number): void {
    const { world, guidance: g, target } = scene;
    const { eph, ship, tele, system } = world;
    const cam = this.cam;
    cam.shipX = ship.x;
    cam.shipY = ship.y;
    cam.systemRadius = system.foldRadius * 1.06;
    cam.zoomDir = scene.zoomDir;
    cam.zoomFactor = scene.zoomFactor;
    cam.systemView = scene.systemView;

    cam.points.length = 0;
    const ts = g.targetState;
    cam.points.push({ x: ts.x, y: ts.y, r: ts.radius * 1.15 + 4 });
    // The place where the path meets the target, as it is drawn.
    const meet = this.paths.meeting;
    if (meet.valid && g.hasPath && target.kind !== 'gate') {
      cam.points.push({ x: meet.x, y: meet.y, r: meet.r });
      cam.points.push({ x: meet.shipX, y: meet.shipY, r: 0 });
    }
    if (target.kind === 'gate' && g.traj.exit && g.hasPath) {
      cam.points.push({ x: g.traj.exit.x, y: g.traj.exit.y, r: 0 });
    }

    const landed = ship.landed >= 0;
    const imp = g.impact;
    cam.close = landed;
    cam.closeX = ship.x;
    cam.closeY = ship.y;
    if (!landed && scene.wreckAge >= 0) {
      cam.close = true;
    } else if (!landed && imp && imp.eta < CLOSE_VIEW_TIME) {
      const b = imp.impact.body;
      cam.close = true;
      cam.closeX = eph.px[b]! + imp.impact.x - imp.impact.bx;
      cam.closeY = eph.py[b]! + imp.impact.y - imp.impact.by;
    } else if (!landed && g.landing) {
      const b = tele.nearest;
      const body = system.bodies[b]!;
      const dx = ship.x - eph.px[b]!;
      const dy = ship.y - eph.py[b]!;
      const d = Math.hypot(dx, dy) || 1;
      cam.close = true;
      cam.closeX = eph.px[b]! + (dx / d) * body.radius;
      cam.closeY = eph.py[b]! + (dy / d) * body.radius;
    }
    this.camera.update(this.view, cam, dt);
  }

  private drawBodies(system: StarSystem, eph: Ephemeris, time: number): void {
    const v = this.view;
    const art = this.art!;
    const bodies = system.bodies;
    // Shadows first, so they fall behind every disc.
    for (const body of bodies) {
      if (body.kind === 'star') continue;
      const s = nearestStar(system, eph, body);
      if (s < 0 || bodies[s]!.cls === 'hole') continue;
      const x = eph.px[body.index]!;
      const y = eph.py[body.index]!;
      if (!v.visible(x, y, body.radius * 13)) continue;
      drawShadow(v, body, x, y, bodies[s]!, eph.px[s]!, eph.py[s]!);
    }
    for (const body of bodies) {
      const i = body.index;
      const x = eph.px[i]!;
      const y = eph.py[i]!;
      let lx = 1;
      let ly = 0;
      const s = body.kind === 'star' ? -1 : nearestStar(system, eph, body);
      if (s >= 0) {
        const dx = eph.px[s]! - x;
        const dy = eph.py[s]! - y;
        const d = Math.hypot(dx, dy) || 1;
        lx = dx / d;
        ly = dy / d;
      }
      drawBody(v, art, body, x, y, lx, ly, time);
    }
  }

  private shipState(scene: Scene): ShipDrawState {
    const { world } = scene;
    const { ship, spec, tele, eph } = world;
    const state: ShipDrawState = { angle: ship.angle, power: ship.power, rcs: ship.rcs, time: scene.clock, boost: scene.boost };
    if (spec.chute && tele.rho > 0 && tele.atmoBody >= 0 && ship.landed < 0) {
      const ax = ship.vx - eph.vx[tele.atmoBody]!;
      const ay = ship.vy - eph.vy[tele.atmoBody]!;
      const air = Math.hypot(ax, ay);
      state.chute = chuteOpen(air, -tele.vertSpeed);
      state.chuteAngle = Math.atan2(-ay, -ax);
    }
    return state;
  }

  private drawShip(scene: Scene): void {
    if (scene.wreckAge >= 0) return;
    const v = this.view;
    const ctx = v.ctx;
    const { world, guidance: g } = scene;
    const { ship, tele } = world;
    const px = v.sx(ship.x);
    const py = v.sy(ship.y);
    const state = this.shipState(scene);

    // Heat: the hull glows before it burns.
    const heat = Math.max(tele.heat, tele.aero);
    if (heat > 0.6) {
      const glow = clamp((heat - 0.6) / 0.8, 0, 1);
      const r = Math.max(14, v.zoom * 7);
      const grad = ctx.createRadialGradient(px, py, 0, px, py, r);
      grad.addColorStop(0, withAlpha(C.heat, 0.55 * glow));
      grad.addColorStop(1, withAlpha(C.heat, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, TAU);
      ctx.fill();
    }

    // To scale when close, an icon when far, cross-faded in between.
    const real = smoothstep(SHIP_ICON_ZOOM * 0.8, SHIP_ICON_ZOOM * 1.15, v.zoom);
    if (real < 1) {
      ctx.globalAlpha = 1 - real;
      drawShipIcon(ctx, px, py, state);
    }
    if (real > 0) {
      ctx.globalAlpha = real;
      drawShip(ctx, px, py, v.zoom, state);
    }
    ctx.globalAlpha = 1;

    if (tele.travelAngle === null || ship.landed >= 0) this.travelShown = null;
    else if (this.travelShown === null) this.travelShown = tele.travelAngle;
    else this.travelShown += angleDiff(this.travelShown, tele.travelAngle) * (1 - Math.exp(-this.frameDt * 16));
    if (ship.landed < 0) {
      const ts = g.targetState;
      drawNavRing(ctx, px, py, clamp(v.zoom * 4.2 + 18, 34, 78), {
        heading: ship.angle,
        travel: this.travelShown,
        local: tele.ref >= 0,
        target: Math.atan2(ts.y - ship.y, ts.x - ship.x),
        up: g.landing ? tele.gravAngle + Math.PI : null,
        departure: departureAngle(world, scene.target),
      });
    }
  }

  /**
   * Tully's tanker drone, coming alongside and pumping fuel.  It is drawn
   * relative to the ship and has no part in the physics.
   */
  private drawTanker(scene: Scene): void {
    const v = this.view;
    const ctx = v.ctx;
    const ship = scene.world.ship;
    const px = v.sx(ship.x);
    const py = v.sy(ship.y);
    // It arrives from the upper right, slowing as it closes in.
    const away = 1 - smooth01(scene.tow);
    const dist = 34 + 460 * away * away;
    const x = px + dist * 0.82;
    const y = py - dist * 0.57;
    if (scene.towPumping) {
      ctx.strokeStyle = C.secondary;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      ctx.lineDashOffset = -scene.clock * 30;
      ctx.beginPath();
      ctx.moveTo(x - 8, y + 5);
      ctx.quadraticCurveTo((x + px) / 2, (y + py) / 2 + 12, px, py);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = C.secondary;
    ctx.fillStyle = C.shipFill;
    // Braking flame towards the ship while closing in.
    if (away > 0.03) {
      ctx.fillStyle = withAlpha(C.flame, 0.85);
      ctx.beginPath();
      ctx.moveTo(-11, -3);
      ctx.lineTo(-11 - 14 * Math.min(1, away * 3), 0);
      ctx.lineTo(-11, 3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = C.shipFill;
    }
    ctx.beginPath();
    ctx.rect(-11, -5, 22, 10);
    ctx.fill();
    ctx.stroke();
    for (const cx of [-5.5, 5.5]) {
      ctx.beginPath();
      ctx.arc(cx, 0, 4, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();
    this.labels.add({ text: 'TULLY', x, y, color: C.secondary, size: 10, side: 'above', gap: 9, priority: 3 });
  }

  /** A close view of the ship for when the main view is far out. */
  private drawInset(scene: Scene, cx: number, cy: number, R: number): void {
    const v = this.view;
    const ctx = v.ctx;
    const { world, guidance: g } = scene;
    const { ship, tele, system, eph } = world;
    const saved = { cx: v.cx, cy: v.cy, zoom: v.zoom, safe: v.safe };
    const zoom = R / 15;

    ctx.save();
    ctx.globalAlpha = this.insetAlpha;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.clip();
    ctx.fillStyle = '#070d15';
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    v.safe = { x: cx - R, y: cy - R, w: R * 2, h: R * 2 };
    v.cx = ship.x;
    v.cy = ship.y;
    v.zoom = zoom;
    // The surface, if it is within reach of the inset.
    const reach = (R / zoom) * 1.5;
    for (const body of system.bodies) {
      const d = Math.hypot(ship.x - eph.px[body.index]!, ship.y - eph.py[body.index]!);
      const air = body.atmosphere ? body.atmosphere.height : 0;
      if (d - body.radius - air > reach) continue;
      let lx = 1;
      let ly = 0;
      const s = body.kind === 'star' ? -1 : nearestStar(system, eph, body);
      if (s >= 0) {
        const dx = eph.px[s]! - eph.px[body.index]!;
        const dy = eph.py[s]! - eph.py[body.index]!;
        const dd = Math.hypot(dx, dy) || 1;
        lx = dx / dd;
        ly = dy / dd;
      }
      drawBody(v, this.art!, body, eph.px[body.index]!, eph.py[body.index]!, lx, ly, world.time);
    }
    v.cx = saved.cx;
    v.cy = saved.cy;
    v.zoom = saved.zoom;
    v.safe = saved.safe;

    drawShip(ctx, cx, cy, zoom, this.shipState(scene));

    // Direction of travel, and the direction to the target on the rim.
    if (tele.travelAngle !== null) {
      const color = tele.ref >= 0 ? C.secondary : C.primary;
      const ux = Math.cos(tele.travelAngle);
      const uy = -Math.sin(tele.travelAngle);
      const r0 = R * 0.52;
      const r1 = R * 0.84;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const tipX = cx + ux * r1;
      const tipY = cy + uy * r1;
      ctx.moveTo(cx + ux * r0, cy + uy * r0);
      ctx.lineTo(tipX, tipY);
      ctx.moveTo(tipX - ux * 6 - uy * 4, tipY - uy * 6 + ux * 4);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(tipX - ux * 6 + uy * 4, tipY - uy * 6 - ux * 4);
      ctx.stroke();
    }
    const ts = g.targetState;
    const ta = Math.atan2(ts.y - ship.y, ts.x - ship.x);
    ctx.fillStyle = C.target;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(ta) * (R - 5), cy - Math.sin(ta) * (R - 5), 3, 0, TAU);
    ctx.fill();
    const departure = departureAngle(world, scene.target);
    if (departure !== null) {
      ctx.translate(cx, cy);
      drawDeparture(ctx, R - 26, departure);
    }
    ctx.restore();

    ctx.globalAlpha = this.insetAlpha;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.strokeStyle = C.lineStrong;
    ctx.lineWidth = 1.25;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** Full-screen effects: the jump, damage, the loss of the ship. */
  private drawScreenEffects(scene: Scene): void {
    const v = this.view;
    const ctx = v.ctx;
    if (scene.hurt > 0.01) {
      const g = ctx.createRadialGradient(
        v.width / 2,
        v.height / 2,
        Math.min(v.width, v.height) * 0.35,
        v.width / 2,
        v.height / 2,
        Math.max(v.width, v.height) * 0.75,
      );
      g.addColorStop(0, withAlpha(C.fatal, 0));
      g.addColorStop(1, withAlpha(C.fatal, 0.5 * scene.hurt));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, v.width, v.height);
    }
    if (scene.fold >= 0) {
      const p = scene.fold;
      const px = v.sx(scene.world.ship.x);
      const py = v.sy(scene.world.ship.y);
      // Space stretches into streaks, whites out at the middle, and settles again.
      const stretch = Math.sin(p * Math.PI);
      const reach = Math.hypot(v.width, v.height);
      ctx.strokeStyle = withAlpha(C.gate, 0.5 * stretch);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < 64; i++) {
        const a = i * 2.399963 + 0.3;
        const r0 = (40 + ((i * 53) % 160)) * (1 - 0.6 * stretch);
        const r1 = r0 + reach * 0.5 * stretch * (0.4 + ((i * 37) % 60) / 100);
        ctx.moveTo(px + Math.cos(a) * r0, py + Math.sin(a) * r0);
        ctx.lineTo(px + Math.cos(a) * r1, py + Math.sin(a) * r1);
      }
      ctx.stroke();
      const flash = Math.pow(stretch, 5);
      ctx.fillStyle = withAlpha('#e8f8ff', flash);
      ctx.fillRect(0, 0, v.width, v.height);
    }
  }
}

/** The star that lights a body: the nearest one. */
function nearestStar(system: StarSystem, eph: Ephemeris, body: Body): number {
  let best = -1;
  let bestD = Infinity;
  for (const s of system.stars) {
    const d = Math.hypot(eph.px[s]! - eph.px[body.index]!, eph.py[s]! - eph.py[body.index]!);
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}
