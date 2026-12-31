import { clamp, easeFactor, smoothstep, TAU } from '../core/math.ts';
import type { Game } from '../game/game.ts';
import { readOutlook, type Outlook } from '../nav/outlook.ts';
import { surfaceAngle, type Body } from '../sim/body.ts';
import { SHIP_FOOT } from '../sim/constants.ts';
import type { StarSystem } from '../sim/system.ts';
import { Background } from './background.ts';
import { drawBody, drawStar } from './bodyArt.ts';
import { Camera, type ZoomInput } from './camera.ts';
import type { DrawContext } from './drawContext.ts';
import { GuidanceLayer } from './guidance.ts';
import { drawSystemBackdrop } from './hazardArt.ts';
import { Labels } from './labels.ts';
import { alpha, COLORS } from './palette.ts';
import { Particles } from './particles.ts';
import { drawShip, drawTanker, SHIP_LENGTH } from './shipArt.ts';
import { Snapshot } from './snapshot.ts';

/** The ship is never drawn smaller than this. */
const MIN_SHIP_PIXELS = 17;
/** Below this true size the close view opens. */
const INSET_BELOW_PIXELS = 20;

export interface InsetSlot {
  x: number;
  y: number;
  radius: number;
}

/** Draws the world, the guidance, and the close view. */
export class Scene {
  readonly camera = new Camera();
  readonly guidance = new GuidanceLayer();
  readonly particles = new Particles();
  /** Areas of the page that cover the view, such as messages. Labels keep out of them. */
  covered: Array<{ x: number; y: number; width: number; height: number }> = [];
  /** Where the page has room for the close view. */
  insetSlot: InsetSlot = { x: 0, y: 0, radius: 60 };
  /**
   * On a small screen the close view changes sides when the ship comes near it.
   * On a large one it has a strip of its own, and the ship never gets there.
   */
  insetChangesSides = false;
  insetOnLeft = false;
  outlook: Outlook | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly insetCamera = new Camera();
  private readonly labels = new Labels();
  private background = new Background(1);
  private game!: Game;
  private snapshot!: Snapshot;
  private legs = 1;
  private insetShown = 0;
  private shake = 0;
  private flash = 0;
  private pixelRatio = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  setGame(game: Game): void {
    this.game = game;
    this.snapshot = new Snapshot(game);
    this.background = new Background(game.universe.seed);
    this.particles.clear();
    this.camera.reset();
    this.guidance.reset();
    this.legs = 1;
    this.listen(game);
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.pixelRatio = pixelRatio;
    this.canvas.width = Math.round(width * pixelRatio);
    this.canvas.height = Math.round(height * pixelRatio);
    this.camera.width = width;
    this.camera.height = height;
    const small = Math.min(width, height) < 600;
    const large = width >= 1700 && height >= 950;
    const huge = width >= 2300 && height >= 1250;
    this.guidance.scale = small ? 1 : huge ? 1.5 : large ? 1.22 : 1.1;
  }

  /** Effects that follow from events of the game. */
  private listen(game: Game): void {
    const { ship } = game;
    const dust = (body: Body, count: number, speed: number) => {
      const up = Math.atan2(
        ship.y - game.universe.systemOf(body).bodyY(body, game.step),
        ship.x - game.universe.systemOf(body).bodyX(body, game.step),
      );
      for (let i = 0; i < count; i++) {
        const side = Math.random() < 0.5 ? -1 : 1;
        const a = up + side * (1.1 + Math.random() * 0.45);
        const s = speed * (0.3 + Math.random());
        this.particles.spawn({
          x: ship.x - Math.cos(up) * SHIP_FOOT, y: ship.y - Math.sin(up) * SHIP_FOOT,
          vx: ship.vx + Math.cos(a) * s, vy: ship.vy + Math.sin(a) * s,
          life: 0.5 + Math.random() * 0.9, size: 0.8 + Math.random() * 1.4, color: body.look.light,
        });
      }
    };
    game.events.on('liftoff', ({ body }) => dust(body, 26, 22));
    game.events.on('landed', ({ body, speed, damage }) => {
      dust(body, 14 + Math.min(40, speed * 2), 10 + speed);
      this.shake = Math.max(this.shake, clamp(damage / 12, 0, 7));
    });
    game.events.on('hit', ({ damage }) => {
      this.shake = Math.max(this.shake, clamp(damage / 6, 1.5, 9));
      this.particles.burst(ship.x, ship.y, ship.vx, ship.vy, 24, 30, 0.8, 1.1, ['#cbb894', '#8d7b62', '#ffd27a']);
    });
    game.events.on('destroyed', () => {
      this.flash = 1;
      this.shake = 10;
      this.particles.burst(ship.x, ship.y, ship.vx * 0.3, ship.vy * 0.3, 90, 55, 1.6, 2.4,
        ['#fff3cf', '#ffb454', '#ff6d43', COLORS.ship, COLORS.shipAccent, '#6b7683']);
    });
  }

  frame(dt: number, zoomInput: ZoomInput): void {
    const { snapshot, camera, ctx, game } = this;
    snapshot.update();
    camera.update(dt, snapshot, zoomInput);
    this.outlook = readOutlook(game);
    this.guidance.update(dt, game, this.outlook);
    this.animate(dt);

    ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    this.background.draw(ctx, camera);
    if (this.shake > 0.1) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
    }
    this.background.drawGrid(ctx, camera);
    this.drawWorld(ctx, camera);
    this.drawInset(dt);
    if (this.flash > 0.01) {
      ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
      ctx.fillStyle = `rgba(255, 236, 200, ${(this.flash * 0.65).toFixed(3)})`;
      ctx.fillRect(0, 0, camera.width, camera.height);
    }
  }

  private animate(dt: number): void {
    const { game } = this;
    const { ship } = game;
    this.shake *= Math.exp(-dt * 6);
    this.flash *= Math.exp(-dt * 3.5);
    this.particles.update(dt * game.warp);
    const contact = game.path.timeToContact(game.step);
    const wanted = ship.landed || contact < 7 ? 1 : 0;
    this.legs += (wanted - this.legs) * easeFactor(dt, 0.35);

    if (ship.power > 0 && !game.over && Math.random() < dt * 70) {
      const back = ship.angle + Math.PI + (Math.random() - 0.5) * 0.3;
      const speed = 60 + 40 * ship.power;
      this.particles.spawn({
        x: ship.x + Math.cos(ship.angle) * -9, y: ship.y + Math.sin(ship.angle) * -9,
        vx: ship.vx + Math.cos(back) * speed, vy: ship.vy + Math.sin(back) * speed,
        life: 0.25 + 0.3 * ship.power, size: 0.35 + 0.5 * ship.power, color: '#ffb469',
      });
    }
  }

  /** Systems that can be seen from here: this one, the target's, and the neighbours. */
  private visibleSystems(): StarSystem[] {
    const { game, camera } = this;
    const targetSystem = game.universe.systemOf(game.log.targetBody);
    const list = new Set<StarSystem>([targetSystem, ...game.universe.neighbours(game.system), game.system]);
    return [...list].filter((s) => camera.sees(s.x, s.y, s.radius * 1.1));
  }

  private drawWorld(ctx: CanvasRenderingContext2D, camera: Camera): void {
    const { snapshot, game, labels, guidance } = this;
    const systems = this.visibleSystems();
    const shipPixels = Math.max(camera.zoom, MIN_SHIP_PIXELS / SHIP_LENGTH) * SHIP_LENGTH;
    const draw: DrawContext = {
      ctx, camera, snapshot, labels, game,
      outlook: this.outlook!, scale: guidance.scale, nearness: guidance.nearness(camera, game),
    };
    labels.begin(ctx, camera.width, camera.height);
    this.reserveLabelSpace();

    for (const system of systems) {
      if (system.radius * camera.zoom > 24) drawSystemBackdrop(ctx, camera, snapshot, system);
    }
    for (const body of game.system.bodies) guidance.drawGravity(draw, body);
    for (const system of systems) {
      for (const star of system.stars) {
        const x = snapshot.bodyX(star);
        const y = snapshot.bodyY(star);
        if (camera.sees(x, y, star.radius * 8)) {
          drawStar(ctx, star, camera.toScreenX(x), camera.toScreenY(y), camera.zoom, snapshot.time);
        }
      }
      if (system.radius * camera.zoom > 24) this.drawBodies(ctx, camera, system);
    }

    guidance.placeCue(draw, shipPixels);
    guidance.drawTarget(draw);
    guidance.drawSlings(draw);
    guidance.drawPaths(draw);
    this.particles.draw(ctx, (x) => camera.toScreenX(x), (y) => camera.toScreenY(y), camera.zoom);
    if (!game.over) this.drawShipAt(ctx, camera);
    guidance.drawRing(draw, shipPixels);
    this.drawBodyLabels(systems);
  }

  private drawBodies(ctx: CanvasRenderingContext2D, camera: Camera, system: StarSystem): void {
    const { snapshot } = this;
    for (const body of system.bodies) {
      if (body.star) continue;
      const x = snapshot.bodyX(body);
      const y = snapshot.bodyY(body);
      if (!camera.sees(x, y, body.radius * 1.7 + 14)) continue;
      // Tiny moons of far planets only clutter the view.
      if (body.parent && body.orbit!.a * camera.zoom < 9) continue;
      const star = system.stars[0]!;
      drawBody(ctx, body, {
        x: camera.toScreenX(x),
        y: camera.toScreenY(y),
        zoom: camera.zoom,
        turn: surfaceAngle(body, 0, snapshot.time),
        sunAngle: Math.atan2(snapshot.bodyY(star) - y, snapshot.bodyX(star) - x),
        time: snapshot.time,
      });
    }
  }

  private drawShipAt(ctx: CanvasRenderingContext2D, camera: Camera): void {
    const { game, snapshot } = this;
    const scale = Math.max(camera.zoom, MIN_SHIP_PIXELS / SHIP_LENGTH);
    let x = camera.toScreenX(snapshot.shipX);
    let y = camera.toScreenY(snapshot.shipY);
    if (game.ship.landed) {
      // A ship drawn larger than life still stands on the ground, not in it.
      const lift = (scale - camera.zoom) * SHIP_FOOT;
      x += Math.cos(snapshot.shipAngle) * lift;
      y += Math.sin(snapshot.shipAngle) * lift;
    }
    if (game.tanker) {
      drawTanker(
        ctx, x + game.tanker.x * camera.zoom, y + game.tanker.y * camera.zoom, scale, snapshot.time, game.tanker.thrust,
      );
    }
    const heat = game.exposure.glow;
    if (heat > 0.05) this.drawGlow(ctx, x, y, scale, heat);
    drawShip(ctx, game.ship, game.loadout, {
      x, y, scale, legs: this.legs, time: performance.now() / 1000, angle: snapshot.shipAngle, heat,
    });
  }

  /** Hot air in front of a fast ship, or the glare of a close sun. */
  private drawGlow(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, heat: number): void {
    const r = 13 * scale;
    const glow = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
    glow.addColorStop(0, alpha(COLORS.heat, 0.55 * heat));
    glow.addColorStop(1, alpha(COLORS.heat, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  private reserveLabelSpace(): void {
    const { camera, labels, snapshot } = this;
    const { insets, width, height } = camera;
    labels.block(0, 0, width, insets.top * 0.98);
    labels.block(0, height - insets.bottom, width, insets.bottom);
    labels.block(camera.toScreenX(snapshot.shipX) - 24, camera.toScreenY(snapshot.shipY) - 24, 48, 48);
    for (const r of this.covered) labels.block(r.x, r.y, r.width, r.height);
    if (this.insetShown > 0.1) {
      const { x, y } = this.insetPlace;
      const { radius } = this.insetSlot;
      labels.block(x - radius, y - radius, radius * 2, radius * 2);
    }
  }

  private drawBodyLabels(systems: StarSystem[]): void {
    const { camera, snapshot, labels, guidance, game } = this;
    const target = this.outlook?.target;
    for (const system of systems) {
      const here = system === game.system;
      for (const body of system.bodies) {
        if (body === target) continue;
        const wx = snapshot.bodyX(body);
        const wy = snapshot.bodyY(body);
        if (!camera.sees(wx, wy, body.radius)) continue;
        const orbit = body.orbit ? body.orbit.a * camera.zoom : Infinity;
        if (body.star ? system.stars[0] !== body : orbit < (body.parent ? 46 : 38)) continue;
        if (!here && !body.star) continue;
        const r = Math.max(body.radius * camera.zoom, 4);
        // The name of the ground under the ship is in the panel already.
        if (r > camera.width * 0.45) continue;
        const detail = body.star ? here && r > 10 : body.influence * camera.zoom > 64;
        const strength = body.star ? 0.9 : smoothstep(38, 80, orbit) * 0.9;
        labels.place(
          body.id, camera.toScreenX(wx), camera.toScreenY(wy), r + 7, guidance.bodyLabel(body, detail), strength,
        );
      }
    }
  }

  private get insetPlace(): { x: number; y: number } {
    const { x, y } = this.insetSlot;
    return { x: this.insetOnLeft ? this.camera.width - x : x, y };
  }

  /** Width of the strip that the close view takes from the main view on a large screen. */
  get insetStrip(): number {
    return this.insetChangesSides ? 0 : (this.camera.width - this.insetSlot.x + this.insetSlot.radius) * this.insetShown;
  }

  private updateInset(dt: number): void {
    const { camera, snapshot, insetSlot, game } = this;
    let needed = camera.zoom * SHIP_LENGTH < INSET_BELOW_PIXELS && !game.over;
    if (!this.insetChangesSides) this.insetOnLeft = false;
    else {
      const near = (x: number) => Math.hypot(
        camera.toScreenX(snapshot.shipX) - x, camera.toScreenY(snapshot.shipY) - insetSlot.y,
      ) < insetSlot.radius + 46;
      const here = this.insetPlace.x;
      if (near(here) && !near(camera.width - here)) {
        // Fade out, change sides, fade in.
        needed = false;
        if (this.insetShown < 0.08) this.insetOnLeft = !this.insetOnLeft;
      }
    }
    this.insetShown += ((needed ? 1 : 0) - this.insetShown) * easeFactor(dt, 0.14);
  }

  /** The close view: the ship, large, with its dial and whatever is near. */
  private drawInset(dt: number): void {
    const { ctx, insetCamera, game, snapshot } = this;
    this.updateInset(dt);
    if (this.insetShown < 0.02) return;
    const { x, y } = this.insetPlace;
    const radius = this.insetSlot.radius * (0.7 + 0.3 * this.insetShown);

    insetCamera.width = x * 2;
    insetCamera.height = y * 2;
    insetCamera.zoom = radius / 27;
    insetCamera.x = snapshot.shipX;
    insetCamera.y = snapshot.shipY;

    ctx.save();
    ctx.globalAlpha = this.insetShown;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fillStyle = COLORS.space;
    ctx.fill();
    ctx.save();
    ctx.clip();
    this.background.drawGrid(ctx, insetCamera);
    this.drawBodies(ctx, insetCamera, game.system);
    this.particles.draw(ctx, (px) => insetCamera.toScreenX(px), (py) => insetCamera.toScreenY(py), insetCamera.zoom);
    this.drawShipAt(ctx, insetCamera);
    ctx.restore();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.strokeStyle = alpha(COLORS.ink, 0.45);
    ctx.lineWidth = 1.4;
    ctx.stroke();
    const { dial, scale } = this.guidance;
    dial.draw(ctx, game, snapshot.shipAngle, x, y, radius - 13 * scale, scale);
    ctx.restore();
  }
}
