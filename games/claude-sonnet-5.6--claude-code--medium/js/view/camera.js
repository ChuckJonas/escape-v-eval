// The automatic view, player zoom and the whole-system view. The view never rotates.
import { clamp, hypot, lerp, smooth, approach } from '../util.js';

export class Camera {
  constructor() {
    this.scale = 1;          // pixels per metre
    this.x = 0; this.y = 0;  // world point at the centre of the clear area
    this.ox = 0; this.oy = 0;
    this.base = 1;           // scale before the system-view blend
    this.manual = null;      // player zoom, or null for automatic
    this.detent = 0;
    this.system = 0;         // 0..1 blend to the star system view
    this.area = { x: 0, y: 0, w: 100, h: 100 };
    this.auto = 1;
    this.fresh = true;
    this.close = false;
    this.key = '';
  }

  get cx() { return this.area.x + this.area.w / 2; }
  get cy() { return this.area.y + this.area.h / 2; }
  sx(x) { return this.cx + (x - this.x) * this.scale; }
  sy(y) { return this.cy + (y - this.y) * this.scale; }

  limits(sys) {
    const size = Math.min(this.area.w, this.area.h);
    return { min: size / (sys.edge * 2.25), max: size / 70 };
  }

  zoomBy(factor, sys) {
    if (this.detent > 0) return;
    const { min, max } = this.limits(sys);
    const from = this.manual ?? this.base;
    const to = clamp(from * factor, min, max);
    // Zooming back through the automatic level clicks into AUTO.
    if (this.manual !== null && (from - this.auto) * (to - this.auto) <= 0) { this.manual = null; this.detent = 0.35; } else this.manual = to;
  }

  update(dt, game, showSystem) {
    const ship = game.ship, sys = game.sys, target = game.resolveTarget();
    const { w, h } = this.area, size = Math.min(w, h);
    this.detent = Math.max(0, this.detent - dt);

    // A new target or coming in to land or hit something hands control back to AUTO.
    const b = sys.bodies[ship.dom], rel = ship.relative();
    const impact = !ship.landed && ship.path?.impact;
    const soon = impact && impact.t - ship.t < 7;
    // "About to land": right above the ground, or coming down towards it.
    const low = !b.isStar && !ship.landed && rel.speed < 90
      && (rel.alt < (this.close ? 60 : 35) || (rel.alt < (this.close ? 150 : 100) && rel.vr < (this.close ? -1 : -5)));
    const close = !!(ship.landed || soon || low);
    const key = `${sys.id}|${game.target.type}|${game.target.id ?? game.target.index}`;
    if (key !== this.key || (close && !this.close)) this.manual = null;
    const jumped = this.key && key.split('|')[0] !== this.key.split('|')[0];
    this.key = key; this.close = close;

    let fx = 0, fy = 0, scale;
    const maxAuto = size / 190;
    if (close) {
      let span = 170;
      if (soon) {
        let px, py;
        if (impact.kind === 'body') {
          const body = sys.body(impact.index, ship.t), R = sys.bodies[impact.index].R;
          px = body.x + impact.nx * R; py = body.y + impact.ny * R;
        } else { const rock = sys.rockAt(impact.belt, impact.rock, ship.t); px = rock.x; py = rock.y; }
        fx = (px - ship.x) / 2; fy = (py - ship.y) / 2;
        span = Math.max(170, hypot(fx, fy) * 3.2);
      }
      scale = Math.min(maxAuto, size / span);
    } else {
      let tx = 0, ty = 0, R = 0;
      if (target) { const p = target.at(ship.t); tx = p.x - ship.x; ty = p.y - ship.y; R = target.radius; }
      else { const p = sys.body(ship.dom, ship.t); tx = p.x - ship.x; ty = p.y - ship.y; R = b.R; }
      scale = Math.min((w * 0.78) / (Math.abs(tx) + R * 2 + 60), (h * 0.74) / (Math.abs(ty) + R * 2 + 60));
      scale = clamp(scale, this.limits(sys).min * 1.1, maxAuto);
      fx = tx / 2; fy = ty / 2;
    }
    this.auto = scale;
    if (this.fresh || jumped) { this.base = this.manual ?? scale; this.ox = fx; this.oy = fy; this.fresh = false; }
    const wanted = this.manual ?? scale;
    const k = approach(this.manual === null ? 2.6 : 12, dt);
    this.base = Math.exp(lerp(Math.log(this.base), Math.log(wanted), k));
    this.ox = lerp(this.ox, fx, approach(3, dt));
    this.oy = lerp(this.oy, fy, approach(3, dt));
    // The ship always stays in view.
    const limX = (w * 0.4) / this.base, limY = (h * 0.4) / this.base;
    const ox = clamp(this.ox, -limX, limX), oy = clamp(this.oy, -limY, limY);

    this.system = clamp(this.system + (showSystem ? dt : -dt) * 2.6, 0, 1);
    const s = smooth(this.system);
    this.scale = Math.exp(lerp(Math.log(this.base), Math.log(this.limits(sys).min), s));
    this.x = lerp(ship.x + ox, 0, s);
    this.y = lerp(ship.y + oy, 0, s);
  }
}
